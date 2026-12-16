# Loyalty — points, and the one number the shop has not chosen

Gathered 2026-12-12 from `db/schema.sql`, `0004_spendable_ledgers.sql` and the running dev database.

## What is already true

```
loyalty_entries( id bigint, customer_id NOT NULL → customers, kind,
                 points integer CHECK (points <> 0),
                 points_after integer CHECK (points_after >= 0),
                 sale_id, sale_return_id, actor_id → staff, actor_name, reason, occurred_at )
  kind ∈ earn | redeem | earn_reversal | redeem_reversal | adjustment | expire
  trigger loyalty_entries_no_change → BEFORE UPDATE OR DELETE → reject_mutation()
  index   loyalty_entries_customer_idx (customer_id, id DESC)
  view    v_loyalty_points_drift → members whose stored points ≠ sum(entries)

customers.loyalty_points integer DEFAULT 0      -- the materialised sum
products.loyalty_mode 'default'|'fixed'|'none'  -- + products.loyalty_points numeric(14,2), CHECK: fixed needs > 0
settings(key text PK, value jsonb)              -- the table is EMPTY
```

Table comment, verbatim: *"Append-only points ledger. `customers.loyalty_points` is a materialised SUM of this
table, written in the same transaction."* Same shape as gift cards, same guarantee: history cannot be edited,
so a correction is a second movement.

Dev database today: **0 entries**, 2 customers, and `v_loyalty_points_drift` empty — nothing has ever awarded
a point, because nothing could. (Verified since: the first movements this table ever held were written by this
module's own verification run, then returned to zero by a reasoned adjustment — the balance is back to what it
was, the six ledger rows stay, because they cannot be removed.)

## The earn side, and why this module does not invent it

Two levers are specified in the schema and only one of them exists:

- **Per item** — `products.loyalty_mode` + `loyalty_points` per unit. Real, editable on `/products` today, and
  `fixed`/`none` are fully computable: a `fixed` line earns `loyalty_points × quantity`, a `none` line earns
  nothing.
- **Per amount** — the shop's default rate for every line whose mode is `default`. This is the missing number.
  `settings` is the right home (key/value jsonb, created for exactly this, empty), and the demo-era
  `LoyaltySettings` type lists the levers a shop would set: `pointsPerAmount`, `amountStep`, `pointValue`,
  `earnRounding`, `expiresAfterMonths`, `minPointsToRedeem`, `maxPercentOfSale`, `requireAuthorisation`.

So awarding points on a sale would mean either picking a rate (the shop's money-equivalent policy, invented by
the software) or treating `default` as zero (silently under-awarding the majority of lines, since `default` is
the form's initial value). Both are worse than not doing it, and the second is invisible when it goes wrong.

**What this module therefore is:** the register the card describes — who holds what, and the movements that
got them there — with the movements typed by a person and each one carrying a reason. The moment the shop
states a rate, the earn engine is a writer into this same ledger (`kind = 'earn'`, `sale_id` set), and nothing
on this page has to change. It is also why `earn` rows here have `sale_id IS NULL`: a report can tell a
purchase-earned point from a human-gifted one without a new column.

## The module

| Endpoint | Grant | Writes |
| --- | --- | --- |
| `GET /api/v1/loyalty?q=&state=&limit=&cursor=` | `customers.view` **or** `pos.access` | — |
| `GET /api/v1/loyalty/:customerId` | `customers.view` or `pos.access` | — |
| `POST /api/v1/loyalty/movements { customerId, kind, points, reason }` | `loyalty.manage` | one entry + the materialised sum |

- **Read is open to the till on purpose.** `pos-till-ops.tsx` already prints a member's points at the counter
  and `/api/v1/customers` answers to `pos.access` for the same reason; a loyalty screen a cashier cannot read
  would leave the number on the till as the only version of it.
- **`kind` fixes the sign, in the service:** `earn` must be positive, `redeem` must be negative (so a
  redemption reads `-200` in the ledger, exactly as a gift-card `redemption` reads `-16.00`), `adjustment` takes
  either. A sign that contradicts its label is a 422 naming the field, because a report that sums `redeem`
  rows would otherwise be wrong forever.
- **Reason is required on every movement.** Points are value the shop invents; an unexplained balance change is
  the one thing a programme cannot survive. There is no automatic event here to explain it instead.
- **The balance cannot go below zero**, enforced by the same statement that would have written it
  (`WHERE loyalty_points + n >= 0`), and the refusal quotes the member's current balance. The column's CHECK on
  `points_after` is the backstop, not the sentence.
- **Points are integers and stay text on the wire** (`/^[+-]?\d{1,9}$/`) so no value passes through a float on
  the way to an `integer` column. This is the same rule as money, applied to something that is not money.

## What is not here

- **No expiry.** `expire` is a legal kind and a real practice, but expiry needs `expiresAfterMonths`, which is
  the shop's policy and is unset. Expiring points on a guessed schedule destroys value silently — worse than
  not offering it.
- **No redemption *pricing*.** Taking 200 points off is offered; saying what they were worth needs
  `pointValue`, so the reason field is where "free coffee" is written down. When a rate exists, the till — not
  this screen — is where points should be spent, because that is where the sale total is.
- **No reversal kinds.** `earn_reversal` and `redeem_reversal` belong to sale voids and returns, which write no
  loyalty rows today; a reversal typed by hand would be an adjustment under a different name.
- **No totals.** Global points outstanding is a sum over every member; the detail view compares one member's
  stored figure against that member's own indexed ledger sum, which is bounded.
