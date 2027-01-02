package store

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
)

// Some existing integration databases have a migration record for version
// six without these tables. Under the startup lock, inspect the actual pair.
// Never rewrite existing receipts or silently repair a partial installation.
func ensureOnesagentSchema(ctx context.Context, tx pgx.Tx) error {
	var accounts, grants bool
	err := tx.QueryRow(ctx, `SELECT to_regclass('cheapbuddy_integration.onesagent_accounts') IS NOT NULL,
		to_regclass('cheapbuddy_integration.onesagent_grants') IS NOT NULL`).Scan(&accounts, &grants)
	if err != nil {
		return err
	}
	if accounts != grants {
		return errors.New("incomplete managed account schema")
	}
	if !accounts {
		if _, err := tx.Exec(ctx, onesagentMigration); err != nil {
			return err
		}
	}
	_, err = tx.Exec(ctx, `SELECT a.environment, a.external_id, a.active, a.disabled,
		a.key_hash, a.key_box, a.valid_until, a.retry_at, a.in_flight, g.period, g.status, g.native_receipt
		FROM cheapbuddy_integration.onesagent_accounts a
		JOIN cheapbuddy_integration.onesagent_grants g ON g.account_id=a.id LIMIT 0`)
	return err
}

// Only integration identities and dispatch receipts live here. Native user
// balances and usage remain authoritative in Sub2API.
const onesagentMigration = `
CREATE TABLE cheapbuddy_integration.onesagent_accounts (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 environment text NOT NULL,
 external_id text NOT NULL,
 email text NOT NULL UNIQUE,
 marker text NOT NULL UNIQUE,
 user_id bigint UNIQUE CHECK (user_id > 0),
 key_id bigint UNIQUE CHECK (key_id > 0),
 key_hash text NOT NULL UNIQUE,
 key_box text NOT NULL,
 key_version integer NOT NULL DEFAULT 1,
 pending_password_box text,
 disabled boolean NOT NULL DEFAULT false,
 active boolean NOT NULL DEFAULT false,
 in_flight integer NOT NULL DEFAULT 0 CHECK (in_flight >= 0),
 valid_from timestamptz,
 valid_until timestamptz,
 retry_at timestamptz NOT NULL DEFAULT now(),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(environment, external_id),
 CHECK (NOT active OR (user_id IS NOT NULL AND key_id IS NOT NULL AND pending_password_box IS NULL
   AND valid_from IS NOT NULL AND valid_until IS NOT NULL AND valid_until > valid_from))
);
CREATE INDEX onesagent_due ON cheapbuddy_integration.onesagent_accounts(environment, retry_at, valid_until)
 WHERE NOT disabled;
CREATE TABLE cheapbuddy_integration.onesagent_grants (
 account_id bigint NOT NULL REFERENCES cheapbuddy_integration.onesagent_accounts(id),
 period text NOT NULL,
 operation_key text NOT NULL UNIQUE,
 request_id text,
 amount numeric(14,2) NOT NULL CHECK (amount > 0),
 timezone text NOT NULL,
 policy_version integer NOT NULL DEFAULT 1,
 status text NOT NULL CHECK (status IN ('pending','dispatched','reconciliation_required','confirmed')),
 old_balance numeric,
 native_receipt text,
 dispatched_at timestamptz,
 confirmed_at timestamptz,
 PRIMARY KEY(account_id,period),
 CHECK (status = 'pending' OR (request_id IS NOT NULL AND old_balance IS NOT NULL AND dispatched_at IS NOT NULL)),
 CHECK (status <> 'confirmed' OR (native_receipt IS NOT NULL AND confirmed_at IS NOT NULL))
);
CREATE INDEX onesagent_period ON cheapbuddy_integration.onesagent_grants(period);
`
