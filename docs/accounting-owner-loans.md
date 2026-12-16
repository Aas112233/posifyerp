# Owner's account (loans, injections, drawings)

`/accounting/owner-loans` reads and writes `owner_loans`. Written before the code, from the schema.

## The table, in full

```sql
CREATE TABLE owner_loans (
  id uuid PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('in','out','loan')),
  amount numeric(14,2) NOT NULL,
  note text,
  on_date date NOT NULL
);
```

That is the whole row. Consequences the screen has to live with, and does:

- **No author column and no `created_at`.** The app cannot show who filed an entry or when it was keyed,
  so it doesn't try. The actor and timestamp do exist in `activity_log` (`owner_loan.created` /
  `.deleted`), which is where the audit question is answered.
- **No branch column.** Owner's money is chain-wide, like the chart of accounts. The guard for whether a
  day is still writable is still the editor's branch period — the same reasoning as an expense
  correction (`services/expenses.ts`).
- **No `amount` CHECK.** Postgres accepts a negative amount. The contract refuses it, because a row whose
  direction is encoded twice — once in `kind`, once in a sign — is one fact with two answers.
- **`'loan'` has no defined direction.** The CHECK lists three kinds and nothing in the schema says whether
  a loan is money in from the owner or money out to them. So this module shows the three figures
  separately — **in**, **out**, **loan** — and refuses to print a "net owner movement" total, which would
  be the screen inventing an accounting rule the database never stated. If the shop wants a net, that is a
  product decision, not a `SUM` with a guessed sign.

## Endpoints — `accounting.view` to read, `accounting.post` to write

| | behaviour |
| --- | --- |
| `GET /api/v1/owner-loans?from=&to=&limit=&cursor=` | keyset page newest-first, plus the window's three totals in the same statement |
| `POST /api/v1/owner-loans` `{ kind, amount, onDate, note? }` | `accounting.post`, idempotency-keyed, period-guarded → 201 |
| `DELETE /api/v1/owner-loans/:id` | `accounting.post`, guarded by the period covering **that row's** date |

Why a delete and no edit: the table has no way to mark a row corrected, and an owner entry is a single
line of money, not a document with lines. Deleting and re-filing leaves both rows in `activity_log` with an
actor and a timestamp, which is more honest than overwriting a row that records who took money out of the
till.

**Deleting from a closed period is refused.** `UPDATE`/`DELETE` don't consult `assertPeriodOpen` on their
own, so the service locks the row and asks the same question the insert asked, using the stored date
rather than today's.

## Screen

A keyset table — date, what it was, note, amount — over a dated window (366 days maximum, the same
convention as expenses and journals), with the three totals above it, labelled as totals **of the
filtered window** so they cannot be read as all-time. Add form: what kind, amount, date, note. Row action:
delete, confirm text naming the amount and date it removes.

## Deliberately not built here

- No balance-of-owner's-account figure. That is equity, and equity belongs to the balance sheet — which
  cannot be honest yet, because nothing except the manual journal posts to the ledger at all
  (`INSERT INTO journal_entries` exists in one file only). See the posting gap note.

## Verification (actual run, 2026-12-11)

```
GET window                            200   rows=4 totals={"in":"200.00","out":"80.00","loan":"0.00"}
Owner POST 40.00 out                   201   amount="40.00" (decimal string), on_date "2026-12-11"
  same body, same idempotency key      200   same id — replay, not a second payment
Owner POST -5.00                       422   "…no sign: choose the kind instead"
Owner POST 0.00                         422   "The amount has to be more than zero"
Owner POST kind 'gift'                  422   'expected one of "in"|"out"|"loan"'
Stock Keeper GET / POST                 403   accounting.view / accounting.post
POST dated inside a closed period      409   PERIOD_CLOSED
DELETE a row dated in a closed period  409   PERIOD_CLOSED          ← the guard the table cannot enforce
DELETE the same row after reopen       200
DELETE twice                           404   NOT_FOUND
activity_log                            owner_loan.created / owner_loan.deleted, with actor and time
render: /accounting/owner-loans (and accounts, journals, ledger, trial-balance, periods) → 200, no error page
```

Two fixes this run forced: the read was returning `{}` because the handler handed the service object
straight back instead of the `{ data, meta }` envelope; and an empty kind's total serialised as `"0"`, not
`"0.00"`, until the `coalesce` fallback was cast to `numeric(14,2)`.

Probe rows were removed afterwards — `owner_loans` is empty again, as it was before this module existed.
The two test periods (Main Branch 2028-02 and 2028-05) were left open and visible, because closing them
would hide what was tested.
- No link from an owner entry to a cash register: `owner_loans` has no register column, and the cash
  effect of a drawing is recorded separately in `cash_movements`. They are two records of two facts, and
  this module does not join them into a third fact nobody stored.
