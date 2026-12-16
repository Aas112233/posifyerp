-- ===========================================================================
-- 0017 — The general ledger gets its first reader: a chart of accounts, and the
--        indexes the accounting reads walk
--
-- WHY THIS MIGRATION EXISTS
--
--   `accounts`, `journal_entries` and `journal_lines` have been in the schema since 0001 and
--   the backend had never read any of them: every accounting screen was a placeholder printing
--   numbers it made up. The moment a real endpoint reads a table, that table's access path
--   becomes somebody's response time, and `db/README.md` had already recorded the deal for
--   exactly these tables — journal_lines "has a primary key and nothing else. That is
--   deliberate — no server path reads them yet… Each gets its index in the change that adds
--   its read." This is that change, so this is where those indexes belong.
--
-- WHY A DEFAULT CHART OF ACCOUNTS
--
--   `accounts` ships empty, and everything in the accounting module is a foreign key to it:
--   `expenses.paid_from_account_id`, `fixed_assets.account_id`, `journal_lines.account_id`,
--   and therefore every balance, ledger and statement. An empty chart is not a shop that has
--   chosen to have no accounts, it is a module that cannot be used — the expenses dialog has
--   no drawer to pick, and a journal entry has nothing to debit. So the chain supplies the
--   starting chart a shop of this kind recognises, exactly as 0003 supplied the permission
--   catalogue and 0001 the enum types: reference data, not the application inventing rows on a
--   read.
--
--   It is guarded by `WHERE NOT EXISTS (SELECT 1 FROM accounts)`. A shop that has already
--   built its own chart gets none of these rows, and no migration edits an account afterwards:
--   codes and names are the shop's, and once a line is posted against an account its code and
--   type are history. The API lets you add to the chart and rename an unused account, and
--   refuses to re-type or delete one that carries postings.
--
--   Codes are four digits and the gaps are deliberate (1010, 1150, 5400 are room to add
--   sub-accounts without renumbering a printed statement). The list is flat: `parent_id` exists
--   and the screens expose it, but a chart nobody has asked to nest should not be nested by a
--   migration.
--
-- WHY THESE SEVEN INDEXES
--
--   Each is the access path of one read that `/api/v1/accounts`, `/api/v1/journal-entries`,
--   `/api/v1/accounts/:id/ledger` or `/api/v1/trial-balance` actually performs. None is
--   speculative, and every one is a write tax on a table that grows with trading — which is
--   why they were not created in 0001.
--
--     * `journal_lines (entry_id)`           — one entry's lines, which is every journal
--                                            detail dialog; it is also the column
--                                            `journal_lines_entry_id_fkey ON DELETE CASCADE`
--                                            has needed since 0001 (the same omission 0006
--                                            fixed for `sale_items`).
--     * `journal_lines (account_id, entry_id) INCLUDE (debit, credit)`
--                                            — the account ledger (one account's lines, oldest
--                                            last, newest first) and the trial balance (one
--                                            aggregate grouped by account). The INCLUDE makes
--                                            both index-only: without the two money columns
--                                            the trial balance would visit the heap for every
--                                            line the shop has ever posted.
--     * `journal_entries (posted_on DESC, id DESC)`
--                                            — the journals list is a keyset page in that
--                                            exact order, and the ledger's as-of balance filters
--                                            on `posted_on <`.
--     * `journal_entries (reversed_entry_id) WHERE …`
--                                            — partial, because the only question asked of it
--                                            is "has this entry already been reversed", once
--                                            per reversal. Reversals are rare rows in a table
--                                            of every posting; a full index would be paid for
--                                            by entries that are not reversals at all.
--     * `expenses (paid_from_account_id) WHERE …`
--     * `fixed_assets (account_id) WHERE …`  — the account-deletion guard asks "is anything
--                                            filed against this account" before it lets the row
--                                            go. Both are unindexed foreign keys; without them
--                                            that guard is a sequential scan per attempt.
--     * `accounts (type, code, name)`        — the picker every money document uses
--                                            (`type = 'asset' ORDER BY code, name`, which is
--                                            `listPaidFromAccounts` in the expenses service).
--                                            `accounts` is small, so this one is convenience,
--                                            and it is listed here rather than hidden because
--                                            an index should say which read it serves.
--
--   `accounts (code)` is already UNIQUE and `journal_entries (entry_no)` is UNIQUE, so nothing
--   here duplicates a constraint.
-- ===========================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- Access paths
-- ---------------------------------------------------------------------------

CREATE INDEX IF NOT EXISTS journal_lines_entry_id_idx
    ON journal_lines (entry_id);

CREATE INDEX IF NOT EXISTS journal_lines_account_entry_idx
    ON journal_lines (account_id, entry_id) INCLUDE (debit, credit);

CREATE INDEX IF NOT EXISTS journal_entries_posted_on_idx
    ON journal_entries (posted_on DESC, id DESC);

CREATE INDEX IF NOT EXISTS journal_entries_reversal_idx
    ON journal_entries (reversed_entry_id) WHERE reversed_entry_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS expenses_paid_from_account_idx
    ON expenses (paid_from_account_id) WHERE paid_from_account_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS fixed_assets_account_idx
    ON fixed_assets (account_id) WHERE account_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS accounts_type_code_idx
    ON accounts (type, code, name);

-- ---------------------------------------------------------------------------
-- The starting chart of accounts, and nothing else
-- ---------------------------------------------------------------------------

INSERT INTO accounts (code, name, type)
SELECT seed.code, seed.name, seed.type
  FROM (VALUES
        -- Assets: what the shop holds, including where money sits
        ('1000', 'Cash on Hand', 'asset'),
        ('1010', 'Bank Account', 'asset'),
        ('1100', 'Inventory', 'asset'),
        ('1150', 'Accounts Receivable', 'asset'),
        ('1200', 'VAT Receivable', 'asset'),
        -- Liabilities: what the shop owes
        ('2000', 'Accounts Payable', 'liability'),
        ('2100', 'VAT Payable', 'liability'),
        -- Equity: the owner's stake and what the owner takes out
        ('3000', 'Owner Capital', 'equity'),
        ('3100', 'Owner Drawings', 'equity'),
        -- Income
        ('4000', 'Sales Revenue', 'income'),
        ('4100', 'Other Income', 'income'),
        -- Expenses: cost of goods first, then the running costs an expense claim lands in
        ('5000', 'Cost of Goods Sold', 'expense'),
        ('5100', 'Rent', 'expense'),
        ('5200', 'Utilities', 'expense'),
        ('5300', 'Wages and Salaries', 'expense'),
        ('5400', 'Supplies', 'expense'),
        ('5900', 'Other Expenses', 'expense')
  ) AS seed (code, name, type)
 WHERE NOT EXISTS (SELECT 1 FROM accounts)
 ON CONFLICT (code) DO NOTHING;

COMMIT;
