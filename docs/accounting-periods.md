# Accounting periods

`/accounting/periods` — open a period, close it, reopen it. Written before the code, from the schema.

## What the tables actually are

```sql
accounting_periods (id, branch_id → branches ON DELETE CASCADE, starts_on, ends_on,
                    status text CHECK (open|closed|reopened), closed_at, closed_by → staff,
                    reopened_at, reopened_by → staff)
  CHECK starts_on <= ends_on
  EXCLUDE USING gist (COALESCE(branch_id, '0000…') WITH =, daterange(starts_on, ends_on, '[]') WITH &&)
  INDEX (status, starts_on)

fiscal_periods (id, name, starts_on, ends_on, closed_at)   UNIQUE (starts_on, ends_on)
```

Two calendars, deliberately not merged:

- **`accounting_periods`** gates writes. Branch-scoped, or chain-wide when `branch_id IS NULL`. A
  branch's own period wins over a chain-wide one (`ORDER BY branch_id NULLS LAST`).
- **`fiscal_periods`** is what `journal_entries.period_id` points at. A closed fiscal year refuses a
  posting dated into it. It has no branch and no status.

## Rules

1. **No overlap.** The EXCLUDE constraint is the authority; the API translates its violation into a
   sentence naming the period that already covers those days.
2. **A period is opened for a scope and a window.** `branchId` null = every branch.
3. **Close** sets `status='closed'`, `closed_at`, `closed_by`. Only an open period can be closed.
4. **Reopen** sets `status='open'`, `reopened_at`, `reopened_by`.
   *Why not `'reopened'`:* the CHECK allows it, but all five write guards in this backend
   (`sales.ts`, `returns.ts`, `purchase-documents.ts`, `expenses.ts`, `periods.ts`) test
   `status !== 'open'`. Setting `'reopened'` would leave the month blocked and the button lying.
   The history stays in `reopened_at`/`reopened_by`, which exist for this.
5. **Permissions.** Read `accounting.view`; create/close/reopen `accounting.close`. In the seeded
   roles only **Owner** holds `accounting.close` (Administrator has view+post).
6. **No delete.** Nothing in the schema expresses removing a period, and a window that documents
   were posted into cannot be un-created. Deletion is not offered.
7. **Dates are the shop's day**, `YYYY-MM-DD`, never a timestamp.

## Endpoints

| method | path | permission | body |
|---|---|---|---|
| GET | `/api/v1/accounting-periods` | `accounting.view` | — |
| POST | `/api/v1/accounting-periods` | `accounting.close` | `{ branchId?, startsOn, endsOn }` |
| POST | `/api/v1/accounting-periods/:id/close` | `accounting.close` | `{}` |
| POST | `/api/v1/accounting-periods/:id/reopen` | `accounting.close` | `{}` |

Close/reopen are idempotent-keyed: they change the books' writability, not a draft.

## Screen

`MasterList` (whole master, like units and categories): window, scope, status, closed/reopened by and
when. Row actions Close / Reopen with a confirmation naming the effect on trading. Create dialog with
branch picker (`/api/v1/branches`) and two date fields.

## One scope rule that surprises people

A chain-wide period and a branch period may cover the same days (the EXCLUDE constraint keys on
`COALESCE(branch_id, '0000…')`, so different scopes never collide). When both cover a day, the
**branch's own row governs it** (`ORDER BY branch_id NULLS LAST` in every write guard). Closing the
chain-wide period therefore does *not* stop that branch writing — closing its own period does. Proven:
a chain-wide January-2027 period was closed while Main Branch's 2025-11-06→2028-01-15 row stayed open,
and an expense dated inside January 2027 was still accepted.

## Verification (probe output, dev database, 2026-12-11)

| role → request | status | reason |
|---|---|---|
| Owner `GET /accounting-periods` | 200 | window, scope, status, closed/reopened stamps |
| Stock Keeper `GET` | 403 | no `accounting.view` |
| Administrator `POST` | 403 | `accounting.close`, rolesThatCan `["Owner"]` |
| Owner `POST` an overlapping window | 409 | "Another period already covers part of …" |
| Owner `POST` ends-before-starts | 422 | `endsOn: "The period ends before it starts."` |
| Owner `POST` 2028-02 Main Branch | 201 | id returned |
| same window, new idempotency key | 409 | the EXCLUDE constraint's sentence |
| `DELETE /accounting-periods/:id` | 404 | no such resource verb exists (delete is not offered) |
| Owner `POST /:id/close` | 200 | `status=closed`, `closedAt` stamped |
| close again | 409 | "That period is already closed." |
| **expense dated 2028-02-15 while closed** | **409** | `PERIOD_CLOSED … closed on 2028-02-29` |
| Owner `POST /:id/reopen` | 200 | `status=open`, `reopenedAt` stamped |
| the same expense after reopen | 201 | 11.00 accepted |
| reopen again | 409 | "Only a closed period can be reopened; this one is open." |

Row afterwards: `status=open`, `was_closed=true`, `was_reopened=true`, `closed_by=verify-stock-owner`.
Audit: `accounting.period_opened`, `accounting.period_closed`, `accounting.period_reopened`.

`npx tsc --noEmit` clean across `src/`.
