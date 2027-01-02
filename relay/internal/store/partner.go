package store

// The version-six pilot tables are immutable migration evidence. No wallet
// values, native passwords, model keys or OAuth grants belong in this schema.
const partnerMigration = `
CREATE TABLE cheapbuddy_integration.partner_bindings (
 id text PRIMARY KEY,
 environment text NOT NULL,
 partner text NOT NULL,
 external_id text NOT NULL,
 user_id bigint CHECK (user_id > 0),
 state jsonb NOT NULL DEFAULT '{}',
 due_at timestamptz,
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE (environment,partner,external_id),
 UNIQUE (environment,partner,user_id)
);
CREATE INDEX partner_due ON cheapbuddy_integration.partner_bindings(environment,due_at) WHERE due_at IS NOT NULL;
CREATE TABLE cheapbuddy_integration.partner_key_refs (
 binding_id text NOT NULL REFERENCES cheapbuddy_integration.partner_bindings(id),
 purpose text NOT NULL CHECK (purpose IN ('subscription','wallet')),
 native_id bigint UNIQUE NOT NULL CHECK (native_id > 0),
 group_id bigint NOT NULL CHECK (group_id > 0),
 enabled boolean NOT NULL,
 PRIMARY KEY (binding_id,purpose)
);
CREATE TABLE cheapbuddy_integration.partner_receipts (
 binding_id text NOT NULL REFERENCES cheapbuddy_integration.partner_bindings(id),
 action text NOT NULL,
 idem text NOT NULL,
 request_id text NOT NULL UNIQUE,
 digest bytea NOT NULL,
 version bigint,
 phase text NOT NULL,
 http_status int,
 result jsonb,
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(binding_id,action,idem),
 UNIQUE(binding_id,version)
);
`
