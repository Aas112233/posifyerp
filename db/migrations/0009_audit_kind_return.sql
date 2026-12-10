-- ===========================================================================
-- 0009 — A return is its own event in the counter log
--
-- `pos_audit_events.kind` was drawn before the customer-return path existed, and its list has
-- `sale`, `void`, `hold`, `resume`, `reprint` — but nothing for goods and money coming back. The
-- alternatives were all wrong rather than merely untidy:
--
--   'void'      A return leaves the original sale intact and restocks specific lines; a void
--               reverses the whole receipt. Logged as the same kind, the two would be
--               indistinguishable in the one place an auditor reads to tell them apart.
--   'sale'      A return moves the opposite way in every column that matters.
--   'operator'  "A person typed something" is not an event type.
--   'config'    It is not a setting.
--
-- So the list grows by one value. The append-only trigger on this table is untouched: this
-- migration widens what may be written, never what may be removed.
-- ===========================================================================

BEGIN;

ALTER TABLE pos_audit_events
    DROP CONSTRAINT pos_audit_events_kind_check;

ALTER TABLE pos_audit_events
    ADD CONSTRAINT pos_audit_events_kind_check CHECK (kind IN (
        'shift-open', 'shift-close', 'cash-in', 'cash-out',
        'sale', 'void', 'return',
        'hold', 'resume',
        'operator', 'config', 'reprint'
    ));

COMMENT ON CONSTRAINT pos_audit_events_kind_check ON pos_audit_events IS
    'The counter event vocabulary. A return is distinct from a void: one restocks lines of a sale that stands, the other reverses the receipt.';

COMMIT;
