-- ===========================================================================
-- 0007 — A gift-card tender must name the card it is spent from
--
-- WHY THIS IS A MIGRATION AND NOT A STRING IN `reference`
--   The API already refuses `gift_card` as a tender, and it does so at the contract
--   boundary only: the database would happily accept a payment row saying "gift card,
--   20.00" with nowhere to record WHICH card. Overloading the free-text `reference`
--   column as a foreign key would store a money movement whose destination cannot be
--   joined, cannot be audited and cannot be reversed — and an untraceable gift-card
--   liability is precisely the defect this project refuses to encode. A card payment is
--   a reference to a row, so the schema has to be able to hold a reference.
--
--   A gift card is a liability, not revenue: the money arrived when the card was sold
--   and the shop's obligation is discharged here, at the till. So spending one moves a
--   balance that the ledger in 0004 can already describe — `kind = 'redemption'` going
--   out, `kind = 'sale_reversal'` coming back on a void. Those two values have been in
--   the CHECK list since 0004 was written; nothing could produce them until now.
--
-- WHY THE CHECK IS AN EQUALITY AND NOT AN IMPLICATION
--   "(gift_card method) implies (card present)" alone still allows a card id on a cash
--   payment, and that row means two different things depending on who reads it first.
--   The two facts are one fact: a payment is a gift-card payment exactly when it names
--   a card. Equality states that once, in the database, where it cannot be forgotten.
--
-- WHAT THIS DOES NOT DO
--   `store_credit` stays unimplementable and still refused. There is no store-credit
--   balance anywhere in the schema — `customers` holds `due`, `credit_limit` and
--   `loyalty_points`, and none of those is money the shop owes a customer for a return.
--   Inventing one by overloading another column would make a refund balance invisible
--   to the receivables report. It needs its own column, its own ledger and its own
--   decision about what a credit note is; that is a change of its own.
--
--   Issuing and topping up cards is also not here. A sale that sells a card is a sale of
--   a product that happens to create a liability, and no column in `products` says
--   "this line creates a card of face value X". Refusing to fake it with a note is the
--   honest answer until the product model says so.
-- ===========================================================================

BEGIN;

ALTER TABLE sale_payments ADD COLUMN IF NOT EXISTS gift_card_id uuid;

ALTER TABLE sale_payments DROP CONSTRAINT IF EXISTS sale_payments_gift_card_id_fkey;
ALTER TABLE sale_payments
    ADD CONSTRAINT sale_payments_gift_card_id_fkey
    FOREIGN KEY (gift_card_id) REFERENCES gift_cards(id);

ALTER TABLE sale_payments DROP CONSTRAINT IF EXISTS sale_payments_gift_card_matches_tender;
ALTER TABLE sale_payments
    ADD CONSTRAINT sale_payments_gift_card_matches_tender
    CHECK ((method = 'gift_card') = (gift_card_id IS NOT NULL));

-- Which receipts spent this card: the card statement screen, and the reversal a void
-- has to prove. Partial, because a card tender is the exception on this table rather
-- than the rule, and a full btree would mostly index NULLs.
CREATE INDEX IF NOT EXISTS sale_payments_gift_card_idx
    ON sale_payments (gift_card_id) WHERE gift_card_id IS NOT NULL;

COMMENT ON COLUMN sale_payments.gift_card_id IS
    'Set exactly when method = gift_card, and never otherwise. It names the liability being discharged; the ledger entry in gift_card_entries is the record that it moved.';

COMMIT;
