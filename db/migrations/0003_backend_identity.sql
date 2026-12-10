-- ===========================================================================
-- 0003 — Backend identity: server-side sessions, replay protection, the
--        permission catalogue, and one attempt ledger for every credential.
--
-- WHY THIS EXISTS
--   Until now the app had no backend: `sign-in` pushed the router to
--   /dashboard without checking anything, and every "permission" on the role
--   screen decided nothing. Anything that reaches the money has to be decided
--   server-side, because a browser is a suggestion, not a control.
--
-- DECISIONS WORTH READING BEFORE YOU CHANGE THIS FILE
--   * Sessions are stored, not self-contained. A signed JWT cannot be
--     revoked, and a till operator who is fired or moves branch must stop
--     being able to sell the moment that happens, not when the token expires.
--     The database is the only place that can say "this session is over".
--   * The session cookie holds 256 bits of randomness; the *hash* of it is
--     what is stored. A database dump therefore cannot be used to sign in,
--     which is the same reason cards store a PIN hash and never a PIN.
--   * `password_hash` and `pos_pin_hash` hold a PHC string
--     ($argon2id$v=…$m=…,t=…,p=…$salt$digest): algorithm, parameters and salt
--     travel with the hash so the work factor can be raised on next login
--     without a second column and without invalidating anyone's password.
--   * Idempotency is a table, not a header read. See the notes on
--     `idempotency_keys` for why the primary key is the claim.
-- ===========================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- One attempt ledger for both credentials
--
-- `pos_login_attempts` already existed for the counter PIN and was the right
-- shape: who, from which device, did it pass, when. Back-office sign-in by
-- email+password is the same question with a different door, so it is recorded
-- in the same table rather than a second one — two attempt ledgers means two
-- answers to "how many times has someone tried this account", and lockout has
-- to have exactly one.
-- ---------------------------------------------------------------------------
ALTER TABLE pos_login_attempts
    ADD COLUMN scope text NOT NULL DEFAULT 'pos'
        CHECK (scope IN ('pos', 'web')),
    -- Unknown emails and unknown PINs have no staff row to lock, so the counter
    -- has to be able to sit on the identifier that was typed instead.
    ADD COLUMN attempted_identifier text;

COMMENT ON COLUMN pos_login_attempts.scope IS
    'pos = counter PIN keypad, web = back-office email+password. Lockout windows are computed per scope: a cashier locked out of the till is not locked out of the office, and a password spray against the office must not freeze the counter.';

-- The lockout query is always "recent failures for this subject", never the
-- whole table. This is the index that makes it a lookup instead of a scan.
CREATE INDEX pos_login_attempts_failures_idx
    ON pos_login_attempts (scope, staff_id, at DESC)
    WHERE NOT ok;
CREATE INDEX pos_login_attempts_identifier_idx
    ON pos_login_attempts (scope, attempted_identifier, at DESC)
    WHERE NOT ok AND attempted_identifier IS NOT NULL;

-- ---------------------------------------------------------------------------
-- Sessions
--
-- `expires_at` is the idle deadline and moves forward on use;
-- `absolute_expires_at` never moves and is the backstop that stops a
-- never-closed laptop from being a permanent credential. A read of a session
-- row must check BOTH and treat expiry as revocation.
-- ---------------------------------------------------------------------------
CREATE TABLE app_sessions (
    id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    staff_id            uuid NOT NULL REFERENCES staff (id) ON DELETE CASCADE,
    -- sha256(token), hex. The token itself is never stored, never logged and
    -- never sent in a URL or a response body.
    token_hash          text NOT NULL UNIQUE,
    created_at          timestamptz NOT NULL DEFAULT now(),
    last_seen_at        timestamptz NOT NULL DEFAULT now(),
    expires_at          timestamptz NOT NULL,
    absolute_expires_at timestamptz NOT NULL,
    revoked_at          timestamptz,
    revoked_reason      text CHECK (revoked_reason IN
                            ('signed_out', 'password_changed', 'pin_changed',
                             'role_changed', 'staff_disabled', 'administrative',
                             'rotated', 'expired', 'stolen_token')),
    -- Rotation lineage: a rotated session points at the row it replaced. When a
    -- day does not balance, this is how you tell one continuous login from two.
    rotated_from_id     uuid REFERENCES app_sessions (id) ON DELETE SET NULL,
    ip                  inet,
    user_agent          text,
    -- A session belongs to the branch its member belongs to. The composite FK
    -- makes a session for a branch the member cannot work in unrepresentable,
    -- the same trick pos_sessions uses.
    branch_id           uuid NOT NULL,
    CONSTRAINT app_sessions_branch_is_their_branch
        FOREIGN KEY (staff_id, branch_id) REFERENCES staff (id, branch_id)
);

COMMENT ON TABLE app_sessions IS
    'Server-side, revocable login sessions. Never cache these; never serve a balance from one.';

CREATE INDEX app_sessions_active_idx
    ON app_sessions (staff_id)
    WHERE revoked_at IS NULL;
-- The sweeper deletes expired rows in batches; without this index it is a full
-- scan of a table that grows with every login of every till in every branch.
CREATE INDEX app_sessions_expiry_idx ON app_sessions (expires_at);
CREATE INDEX app_sessions_absolute_idx ON app_sessions (absolute_expires_at);

-- ---------------------------------------------------------------------------
-- Idempotency: the claim IS the guard
--
-- The primary key is (staff_id, key). Claiming is a single INSERT: two
-- concurrent retries of the same intent collide on the key and exactly one
-- caller proceeds. A SELECT-then-INSERT here would be a race, and a race in
-- this table is a duplicated charge, a duplicated stock deduction and a drawer
-- that will not balance at close.
--
--   * request_hash guards the payload: same key + different body is a client
--     bug and is refused loudly (422) rather than answered with the first
--     caller's response.
--   * state 'in_progress' with no completed_at means another attempt is still
--     running. The second caller gets 409 and retries later; nobody is let
--     through because an attempt "looks stuck", which is precisely when
--     duplicating costs the most.
--   * expires_at is the retention window, deliberately longer than any retry
--     path that can re-deliver the same intent.
--   * response holds the exact body already returned, so a replay returns the
--     first answer instead of re-running the effect.
-- ---------------------------------------------------------------------------
CREATE TABLE idempotency_keys (
    staff_id     uuid NOT NULL REFERENCES staff (id) ON DELETE CASCADE,
    key          text NOT NULL CHECK (char_length(key) BETWEEN 8 AND 200),
    -- The operation the key was offered to. A key is not a general-purpose
    -- nonce: reusing one against a different route is refused.
    route        text NOT NULL,
    request_hash text NOT NULL,
    state        text NOT NULL DEFAULT 'in_progress'
                     CHECK (state IN ('in_progress', 'succeeded', 'failed')),
    http_status  integer,
    response     jsonb,
    created_at   timestamptz NOT NULL DEFAULT now(),
    completed_at timestamptz,
    expires_at   timestamptz NOT NULL,
    PRIMARY KEY (staff_id, key)
);

COMMENT ON TABLE idempotency_keys IS
    'Replay cache for state-changing writes. The (staff_id,key) primary key is the atomic claim; sales.idempotency_key remains the permanent business stamp on the receipt, which outlives this row''s retention.';

CREATE INDEX idempotency_expiry_idx ON idempotency_keys (expires_at);
-- "What is still in flight for this staff member" is the query a stuck attempt
-- shows up in; without it that investigation scans every key since launch.
CREATE INDEX idempotency_inflight_idx
    ON idempotency_keys (staff_id, created_at DESC)
    WHERE state = 'in_progress';

-- ---------------------------------------------------------------------------
-- The permission catalogue
--
-- `role_permissions` was modelled properly from the start (a real join table)
-- but nothing ever populated it, so roles were decoration. These are the
-- permission ids the server recognises. A permission that is not in this table
-- cannot be granted to a role: adding one is a migration, which is the point —
-- an unlisted permission is a typo, and a typo that grants access is a defect.
--
-- Namespaces are the unit a wildcard may cover (`sales.*`); a bare `*` is
-- reserved for the owner role and is matched only by the server's matcher.
-- ---------------------------------------------------------------------------
INSERT INTO permissions (id, label) VALUES
    ('dashboard.view',        'See the back-office dashboard'),
    ('dashboard.till',        'See the till summary on the counter screen'),
    ('pos.access',            'Open and operate a counter'),
    ('pos.override',          'Approve a second credential at the counter'),
    ('sales.view',            'See every sale'),
    ('sales.view_own',        'See own sales'),
    ('sales.create',          'Ring a sale'),
    ('sales.discount',        'Apply a discount beyond the till limit'),
    ('sales.void',            'Void any sale'),
    ('sales.void_own',        'Void own sale, same shift'),
    ('sales.backdate',        'Post a sale into an earlier open period'),
    ('sales.returns.create',  'Take a return and refund it'),
    ('products.view',         'Read the catalog'),
    ('products.manage',       'Create and edit catalog items'),
    ('inventory.view',        'See stock levels'),
    ('inventory.adjust',      'Raise a stock adjustment'),
    ('inventory.approve',     'Approve adjustments, transfers and counts'),
    ('inventory.backdate',    'Post a stock movement into an earlier period'),
    ('purchasing.view',       'See supplier documents'),
    ('purchasing.receive',    'Receive a purchase invoice and post stock'),
    ('purchasing.pay',        'Record a supplier payment'),
    ('accounting.view',       'Read the ledger and statements'),
    ('accounting.post',       'Write journal entries'),
    ('accounting.backdate',   'Post into an earlier open period'),
    ('accounting.close',      'Close and reopen accounting periods'),
    ('customers.view',        'Read the customer register'),
    ('customers.manage',      'Create and edit customers and dues'),
    ('loyalty.manage',        'Issue, adjust and void loyalty and gift cards'),
    ('staff.view',            'Read the staff register'),
    ('staff.manage',          'Invite staff and change their role'),
    ('reports.sales',         'Run sales reports'),
    ('reports.inventory',     'Run inventory reports'),
    ('reports.finance',       'Run financial reports'),
    ('settings.view',         'Read store settings'),
    ('settings.manage',       'Change store settings')
ON CONFLICT (id) DO NOTHING;

-- The owner role's `*` is deliberately not inserted as a permission row: it is
-- a wildcard the matcher understands, not a grantable entry.

COMMIT;
