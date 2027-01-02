package membership

import (
	"bytes"
	"context"
	"errors"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"
)

// Only references and evidence live here. In particular a partnerInput
// (which can contain a transient user grant) must never be marshalled.
type accountState struct {
	ProvisionSent        bool
	Expected             int64
	Managed              bool
	Wallet               bool
	Active               string
	Latest, Applied      int64
	LastEvent, Contract  string
	Until                time.Time
	ActiveFromActivation bool
	TargetFromActivation bool
	DispatchAt           time.Time
	Rows                 map[string]*subscription
	Keys                 partnerKeyPair
	Scheduled            *event
	InProgress           *event
	Phase                string
	Disabled             bool
	NextFree             time.Time
}
type journal struct {
	db           *pgx.Conn
	id, external string
	uid          int64
	data         accountState
	in           partnerInput
	result       reply
	status       int
}

func (s *server) process(ctx context.Context, i partnerInput) (int, reply, error) {
	if i.external == "" {
		err := s.cfg.Pool.QueryRow(ctx, `SELECT external_id FROM cheapbuddy_integration.partner_bindings WHERE environment=$1 AND partner=$2 AND id=$3`, s.cfg.Environment, i.partner.Name, i.id).Scan(&i.external)
		if errors.Is(err, pgx.ErrNoRows) {
			return 0, reply{}, errMissing
		}
		if err != nil {
			return 0, reply{}, err
		}
	}
	if !slices.Contains(i.partner.Allowed, i.external) {
		return 0, reply{}, errForbidden
	}
	var j journal
	err := s.withAccount(ctx, i, func(c *pgx.Conn) error {
		j = journal{db: c, in: i, external: i.external}
		if err := j.open(ctx, s.cfg.Environment); err != nil {
			return err
		}
		if j.status >= 200 && j.status != 202 {
			if i.action == "users" && i.token != "" {
				id, err := s.native.partnerProfile(ctx, i.token)
				if err != nil || id != j.uid {
					return errConflict
				}
			}
			if i.subKey > 0 && (j.data.Keys.WalletID != i.walletKey || j.data.Keys.SubscriptionID != i.subKey) {
				return errConflict
			}
			return nil
		}
		ctx = ctxID(ctx, j.result.Request)
		switch i.action {
		case "users":
			return s.bind(ctx, &j)
		case "groups":
			if j.uid <= 0 || j.data.Disabled {
				return errConflict
			}
			if err := s.native.checkWalletGroup(ctx, 4); err != nil {
				return err
			}
			j.data.Wallet = true
			j.result.Wallet = "default"
			return j.finish(ctx, 200, "configured")
		default:
			return s.syncEvent(ctx, &j)
		}
	})
	return j.status, j.result, err
}

// Session locks span committed checkpoints. Never return a locked or
// uncertain connection to the pool, including on timeout or cancellation.
func (s *server) withAccount(ctx context.Context, i partnerInput, run func(*pgx.Conn) error) error {
	c, err := s.cfg.Pool.Acquire(ctx)
	if err != nil {
		return err
	}
	defer c.Release()
	db := c.Conn()
	scope := i.partner.Name + "/" + s.cfg.Environment + "/" + i.external
	var locked bool
	if err = db.QueryRow(ctx, `SELECT pg_try_advisory_lock(hashtextextended($1,0))`, scope).Scan(&locked); err != nil {
		_ = db.Close(context.Background())
		return err
	}
	if !locked {
		return errBusy
	}
	defer func() {
		cleanup, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		var ok bool
		if err := db.QueryRow(cleanup, `SELECT pg_advisory_unlock(hashtextextended($1,0))`, scope).Scan(&ok); err != nil || !ok {
			_ = db.Close(cleanup)
		}
	}()
	return run(db)
}
func (j *journal) load(ctx context.Context, env string) error {
	i := j.in
	err := j.db.QueryRow(ctx, `SELECT id,coalesce(user_id,0),state FROM cheapbuddy_integration.partner_bindings WHERE environment=$1 AND partner=$2 AND external_id=$3`, env, i.partner.Name, i.external).Scan(&j.id, &j.uid, &j.data)
	if err != nil {
		return err
	}
	if i.id != "" && i.id != j.id {
		return errMissing
	}
	if j.data.Rows == nil {
		j.data.Rows = make(map[string]*subscription)
	}
	return nil
}
func (j *journal) open(ctx context.Context, env string) error {
	i := j.in
	if i.action == "users" {
		if _, err := j.db.Exec(ctx, `INSERT INTO cheapbuddy_integration.partner_bindings(id,environment,partner,external_id)
  VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING`, opaque("pa_"), env, i.partner.Name, i.external); err != nil {
			return err
		}
	}
	if err := j.load(ctx, env); err != nil {
		return err
	}
	var digest []byte
	var previous *reply
	var req string
	err := j.db.QueryRow(ctx, `SELECT request_id,digest,coalesce(http_status,0),result FROM cheapbuddy_integration.partner_receipts
 WHERE binding_id=$1 AND action=$2 AND idem=$3`, j.id, i.action, i.key).Scan(&req, &digest, &j.status, &previous)
	if err == nil {
		if !bytes.Equal(digest, i.digest) {
			return errConflict
		}
		if previous != nil && j.status >= 200 && j.status != 202 {
			j.result = *previous
			return nil
		}
	} else if errors.Is(err, pgx.ErrNoRows) {
		req = opaque("req_")
	} else {
		return err
	}
	j.result = reply{ID: j.id, Request: req, Version: i.event.Version}
	return nil
}

func (j *journal) finish(ctx context.Context, status int, name string) error {
	j.status = status
	j.result.Status = name
	return j.save(ctx, name)
}
func (j *journal) save(ctx context.Context, phase string) error {
	d := &j.data
	var due *time.Time
	if d.Scheduled != nil {
		at := d.dispatchTime(*d.Scheduled)
		due = &at
	}
	if !d.NextFree.IsZero() && (due == nil || d.NextFree.Before(*due)) {
		due = &d.NextFree
	}
	if d.InProgress != nil {
		retry := time.Now().Add(5 * time.Minute)
		due = &retry
	}
	if d.Managed && d.Keys.SubscriptionID == 0 {
		// The first issue request needs the Gateway's original candidates.
		// Background jobs do not keep model credentials.
		due = nil
	}
	return pgx.BeginFunc(ctx, j.db, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `UPDATE cheapbuddy_integration.partner_bindings SET user_id=NULLIF($2::bigint,0),state=$3,due_at=$4,updated_at=now() WHERE id=$1`, j.id, j.uid, d, due); err != nil {
			return err
		}
		keys := d.Keys
		if keys.SubscriptionID > 0 {
			cmd, err := tx.Exec(ctx, `INSERT INTO cheapbuddy_integration.partner_key_refs(binding_id,purpose,native_id,group_id,enabled)
    VALUES ($1,'wallet',$2,$3,$6),($1,'subscription',$4,$5,$6)
    ON CONFLICT (binding_id,purpose) DO UPDATE SET group_id=excluded.group_id,enabled=excluded.enabled
    WHERE partner_key_refs.native_id=excluded.native_id`, j.id, keys.WalletID, keys.WalletGroup, keys.SubscriptionID, keys.SubscriptionGroup, !d.Disabled)
			if err != nil {
				return err
			}
			if cmd.RowsAffected() != 2 {
				return errConflict
			}
		}
		if j.in.action == "" {
			return nil
		}
		cmd, err := tx.Exec(ctx, `INSERT INTO cheapbuddy_integration.partner_receipts(binding_id,action,idem,digest,request_id,version,phase,http_status,result)
   VALUES ($1,$2,$3,$4,$5,NULLIF($6::bigint,0),$7,$8,$9)
   ON CONFLICT(binding_id,action,idem) DO UPDATE SET phase=excluded.phase,http_status=excluded.http_status,result=excluded.result,updated_at=now()
   WHERE partner_receipts.digest=excluded.digest AND partner_receipts.request_id=excluded.request_id`, j.id, j.in.action, j.in.key, j.in.digest, j.result.Request, j.in.event.Version, phase, j.status, j.result)
		if err != nil {
			return err
		}
		if cmd.RowsAffected() != 1 {
			return errConflict
		}
		return nil
	})
}

func (s *server) bind(ctx context.Context, j *journal) error {
	i := j.in
	if j.data.Disabled {
		return errConflict
	}
	// An OAuth completion can consume only the registration intent that
	// preceded this browser's single-use state and PKCE exchange.
	if i.token != "" && (i.registration != j.result.Request || j.status != 202) {
		return errConflict
	}
	if j.uid == 0 && i.partner.AutoCreate && i.email != "" && j.data.Expected == 0 {
		sent := j.data.ProvisionSent
		j.data.ProvisionSent = true
		if err := j.save(ctx, "create-intent"); err != nil {
			return err
		}
		uid, err := s.native.provisionPartner(ctx, i.email, "cb-"+j.id, sent)
		if err != nil && !errors.Is(err, errPartnerConsent) {
			return j.finish(ctx, 202, "pending")
		}
		if uid > 0 {
			j.data.Expected = uid
		}
	}
	if i.managed && j.uid == 0 && j.data.ProvisionSent && j.data.Expected > 0 {
		if err := s.checkManagedOwner(ctx, j); err != nil {
			return j.finish(ctx, 202, "pending")
		}
		blocked, err := s.priorPartnerGrant(ctx, j, j.data.Expected)
		if err != nil {
			return err
		}
		if blocked {
			return j.finish(ctx, 202, "pending")
		}
		j.uid, j.data.Managed = j.data.Expected, true
		j.result.Managed, j.result.ManagedUserID = true, j.uid
		j.result.Authorization = new(bool)
		return j.finish(ctx, 201, "created")
	}
	if i.token == "" {
		return j.finish(ctx, 202, "authorization_required")
	}
	uid, err := s.native.partnerProfile(ctx, i.token)
	if errors.Is(err, errPartnerConsent) {
		return j.finish(ctx, 202, "authorization_required")
	}
	if err != nil {
		return err
	}
	if uid <= 0 || j.data.Expected != 0 && uid != j.data.Expected || j.uid != 0 && uid != j.uid {
		return errConflict
	}
	if j.uid == 0 {
		held, err := s.priorPartnerGrant(ctx, j, uid)
		if err != nil {
			return err
		}
		if held {
			return j.finish(ctx, 202, "pending")
		}
	}
	j.result.Authorization = new(bool)
	if j.uid != 0 {
		return j.finish(ctx, 200, "existing")
	}
	j.uid = uid
	return j.finish(ctx, 201, "created")
}

func (s *server) priorPartnerGrant(ctx context.Context, j *journal, uid int64) (bool, error) {
	if j.in.partner.Name != "onesagent" {
		return false, nil
	}
	// Do not activate a second entitlement while an earlier trial has work in flight.
	var held bool
	err := j.db.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM cheapbuddy_integration.onesagent_accounts a
   WHERE environment=$1 AND (external_id=$2 OR user_id=$3) AND
   (external_id<>$2 OR user_id IS DISTINCT FROM $3 OR active OR NOT disabled OR in_flight<>0 OR valid_until IS NULL OR valid_until>now()
    OR EXISTS(SELECT 1 FROM cheapbuddy_integration.onesagent_grants g WHERE g.account_id=a.id AND g.status<>'confirmed')))`, s.cfg.Environment, j.in.external, uid).Scan(&held)
	return held, err
}
