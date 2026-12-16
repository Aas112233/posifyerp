# Warehouses — which in this database means branches

`/inventory/warehouses` is described in the nav as "branches that hold stock". Sweeping the schema for the
word found the truth rather than confirming the label:

- **there is no `warehouse_id` column anywhere**, and no `warehouses` table.
- the word survives in exactly one place: `purchase_returns.warehouse_mode` (`single` | `multi`), whose
  comments describe stock leaving "per warehouse" — meaning per branch.
- stock is keyed `(product_id, branch_id)`; counts, transfers, adjustments and movement history are all
  branch-scoped. A POS counter "opens at the warehouse their record points at", and that record is
  `staff.branch_id`.

So a warehouse **is** a branch. The screen therefore manages locations rather than a second, parallel
entity that nothing else in the database could join to. Inventing one would have meant a new table plus
re-pointing every stock row, for a distinction no report asks about.

## The two rules this screen inherits, and obeys

1. **A stock figure is never read across branches.** `services/inventory.ts` states it: *"The branch is
   `principal.branchId`. A query parameter naming it would let one [branch read another's stock]."*
   So the location list carries stock facts **only for the branch the session is signed in on**. Every
   other location returns those fields as `null`, and the screen says so instead of printing a zero, which
   would read as "this shop is empty".
2. **Stock screens carry no money.** Same file: *"NO COST, NO PRICE, NO MARGIN … a cost column here would
   be a figure the operator can see, quote and want."* `stock_levels` has no cost column either, and a
   valuation would have to join `products.cost`, which is the product's base cost and is not the same fact
   as `product_units.cost_price` for a pack. So there is **no "stock value" figure on this page** — not
   because it is hard, but because the number would be a claim about which cost basis is authoritative, and
   that question belongs to the ledger work (task #22), not to a location list.

## What is genuinely missing, and is what this page now does

**Nothing in the application could create a location.** `branches` is written only by seed scripts, so a
shop could not open a second till without a developer. That is the job worth building here:

| | |
| --- | --- |
| `GET /api/v1/inventory/locations` | every location; stock facts only for the session's branch. `inventory.view` |
| `POST /api/v1/branches` `{ name, city? }` | create a location. `settings.manage`, idempotency-keyed |
| `PATCH /api/v1/branches/:id` `{ name?, city? }` | rename it. `settings.manage` |

`GET /api/v1/branches` is left exactly as it was — id, name, city, `isDefault` for the transfer and request
pickers, no figures — because those pickers are already built against it and its whole argument is that it
carries identity and nothing else.

## Deliberately not offered

- **No delete.** `branches` is referenced by `stock_levels`, `sales`, transfers, counts and
  `accounting_periods`; removing one would orphan the trading history of a shop. A location that closes is
  renamed and stops being signed in to — the record stays, because it is what the receipts say.
- **No editing of `is_default`.** Which branch is the chain's head affects where chain-wide documents and
  periods sit; that is a migration somebody signs off, not a checkbox.
- **No uniqueness claim on the name.** The table has no unique index on `branches.name`, so two locations
  may share a name. The screen shows `city` beside every name so they can be told apart; making the name
  unique is a migration and a decision, not a detail.
