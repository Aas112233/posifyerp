-- ===========================================================================
-- 0004 — Spendable balances become ledgers
--
-- WHY THIS IS A MIGRATION AND NOT A REFACTOR LATER
--   The rule in AGENTS.md is that a balance a customer can spend is a ledger,
--   not a field: `gift_cards.balance` and `customers.loyalty_points` existed,
--   and nothing recorded how they got to be that number. A field that can only
--   be described by its current value cannot answer the two questions that
--   matter when a till does not reconcile — "what was it before" and "who
--   changed it". Neither could money that moves through a sale be reversed
--   faithfully, because reversing a promise needs the promise's own history.
--
-- SHAPE
--   * Amount is SIGNED and non-zero. The sign is the direction, so a partial
--     redemption and a partial reversal are the same kind of row and `SUM()` is
--     the whole reconciliation. Two columns for in and out would let one row
--     disagree with itself.
--   * `balance_after` is written on every entry. An audit trail that forces a
--     replay from the beginning of time to answer "what did the card hold then"
--     is a trail nobody audits.
--   * The materialised `balance` / `loyalty_points` columns stay — they are what
--     the till reads 200 times an hour — and are written in the SAME transaction
--     as the entry. `v_*_balance_drift` below is the reconciliation AGENTS.md
--     demands: it must stay empty, and a non-empty result is a defect to stop on.
--   * No ledger row references a card or customer with ON DELETE CASCADE.
--     Deleting a customer must fail while their entries exist; a void is a
--     reversal, never an erasure.
--   * Append-only is enforced by trigger, so a bug in the application cannot
--     rewrite history even if it opens a transaction and tries.
-- ===========================================================================

BEGIN;

CREATE FUNCTION reject_mutation() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP;
END;
$$ LANGUAGE plpgsql;

-- ---------------------------------------------------------------------------
-- Gift cards: money received is a liability, not revenue
--
-- `issue`/`top_up` create the promise (cash in the drawer, obligation on the
-- books). `redemption` is when revenue is actually earned. `reversal` is a void
-- putting the promise back. `sale_reversal` is a void taking the promise away
-- again because the card itself was refunded. `void` writes off a card.
-- `adjustment` is the manager's correction and carries both an actor and a
-- reason, because a shift with no name attached is indistinguishable from theft.
-- ---------------------------------------------------------------------------
CREATE TABLE gift_card_entries (
    id             bigserial PRIMARY KEY,
    card_id        uuid NOT NULL REFERENCES gift_cards (id),
    kind           text NOT NULL CHECK (kind IN
                       ('issue', 'top_up', 'redemption', 'reversal',
                        'sale_reversal', 'adjustment', 'void')),
    amount         numeric(14, 2) NOT NULL CHECK (amount <> 0),
    balance_after  numeric(14, 2) NOT NULL CHECK (balance_after >= 0),
    -- The document this entry belongs to. Exactly one of these is normally set;
    -- an entry attached to nothing is a manual adjustment and `reason` then
    -- carries why it happened.
    sale_id        uuid REFERENCES sales (id),
    sale_return_id uuid REFERENCES sale_returns (id),
    actor_id       uuid REFERENCES staff (id),
    actor_name     text NOT NULL,
    reason         text,
    occurred_at    timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE gift_card_entries IS
    'Append-only stored-value ledger. gift_cards.balance is a materialised SUM of this table, written in the same transaction.';

CREATE INDEX gift_card_entries_card_idx ON gift_card_entries (card_id, id DESC);
CREATE INDEX gift_card_entries_sale_idx ON gift_card_entries (sale_id) WHERE sale_id IS NOT NULL;
CREATE INDEX gift_card_entries_time_idx ON gift_card_entries (occurred_at DESC);

CREATE TRIGGER gift_card_entries_no_change
    BEFORE UPDATE OR DELETE ON gift_card_entries
    FOR EACH ROW EXECUTE FUNCTION reject_mutation();

-- ---------------------------------------------------------------------------
-- Loyalty points: the same class of promise, a different unit
--
-- Points are never money and must never touch the drawer, so they get their own
-- ledger with an integer unit rather than pretending to be money-shaped.
-- ---------------------------------------------------------------------------
CREATE TABLE loyalty_entries (
    id             bigserial PRIMARY KEY,
    customer_id    uuid NOT NULL REFERENCES customers (id),
    kind           text NOT NULL CHECK (kind IN
                       ('earn', 'redeem', 'earn_reversal', 'redeem_reversal',
                        'adjustment', 'expire')),
    points         integer NOT NULL CHECK (points <> 0),
    points_after   integer NOT NULL CHECK (points_after >= 0),
    sale_id        uuid REFERENCES sales (id),
    sale_return_id uuid REFERENCES sale_returns (id),
    actor_id       uuid REFERENCES staff (id),
    actor_name     text NOT NULL,
    reason         text,
    occurred_at    timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE loyalty_entries IS
    'Append-only points ledger. customers.loyalty_points is a materialised SUM of this table, written in the same transaction.';

CREATE INDEX loyalty_entries_customer_idx ON loyalty_entries (customer_id, id DESC);
CREATE INDEX loyalty_entries_sale_idx ON loyalty_entries (sale_id) WHERE sale_id IS NOT NULL;

CREATE TRIGGER loyalty_entries_no_change
    BEFORE UPDATE OR DELETE ON loyalty_entries
    FOR EACH ROW EXECUTE FUNCTION reject_mutation();

-- ---------------------------------------------------------------------------
-- The drift check AGENTS.md asks for
--
-- Both must be EMPTY. They compare the materialised number the till reads
-- against the ledger that decides it, so a transaction that updated one and not
-- the other is detectable the day it happens instead of at the audit.
-- ---------------------------------------------------------------------------
CREATE VIEW v_gift_card_balance_drift AS
SELECT g.id AS card_id,
       g.code,
       g.balance                                  AS stored_balance,
       COALESCE(SUM(e.amount), 0)::numeric(14, 2) AS ledger_balance
FROM gift_cards g
LEFT JOIN gift_card_entries e ON e.card_id = g.id
GROUP BY g.id, g.code, g.balance
HAVING g.balance <> COALESCE(SUM(e.amount), 0)::numeric(14, 2);

CREATE VIEW v_loyalty_points_drift AS
SELECT c.id AS customer_id,
       c.name,
       c.loyalty_points                    AS stored_points,
       COALESCE(SUM(e.points), 0)::integer AS ledger_points
FROM customers c
LEFT JOIN loyalty_entries e ON e.customer_id = c.id
GROUP BY c.id, c.name, c.loyalty_points
HAVING c.loyalty_points <> COALESCE(SUM(e.points), 0)::integer;

COMMIT;
