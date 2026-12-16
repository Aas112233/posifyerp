# Production orders — a finished good, the materials it eats, and the waste in between

The module the operator described: *choose the product I want to make, say how many, list the raw materials
that go into it with their quantities and the wastage on each, and let somebody approve the run.*

## The schema this needs, and why none of it existed

`product_batches` records a label. It cannot hold an order: one order has one output and many inputs, and
there was no table with a header and lines. `0019` adds them, following `stock_adjustments` /
`stock_adjustment_lines` line for line, because that pair is the working precedent for "a stock document with
lines that post on approval":

```
production_orders( id, branch_id, reference UNIQUE, product_id,        -- the finished good
                   quantity, produced_on, note, state production_state,-- pending | approved | declined
                   staff_id, approved_by, created_at,
                   backdated_by, backdate_reason )

production_order_lines( id, order_id → CASCADE, product_id,            -- one raw material
                        quantity,                                      -- net, base units
                        wastage_percent,
                        gross_quantity GENERATED ALWAYS AS
                            round(quantity * (1 + wastage_percent / 100), 3) STORED,
                        UNIQUE (order_id, product_id) )
```

## Wastage, and why the arithmetic is the database's

`wastage_percent` is **per material**, not per order: oil wastes 30% in the pan and packaging wastes 2%, so
one number on the header would be a lie about every line under it.

The gross figure — what actually leaves the shelf — is a **generated column**. That is the whole design
decision of this module, and it is made in the database rather than in the form for three reasons:

1. **Nobody can write a disagreeing value.** `INSERT INTO … (gross_quantity) VALUES (…)` is an error in
   Postgres, so a client that computes the wastage differently cannot get its answer into the ledger.
2. **The movement and the paper are the same cell.** Approval posts `gross_quantity` read back from the row,
   never a number recomputed in JavaScript. `quantity`, `wastage_percent` and `gross_quantity` sit in one
   row and the `stock_movements` line quotes the third.
3. **Three decimals is the column's rounding, not a preference** — the same argument `toBaseQuantity` makes
   for `numeric(14,3)`.

Wastage is a percentage of the **net** material: `4 kg` at `10%` consumes `4.400 kg`. It does not touch the
finished good's quantity. The operator says how many they made; the materials side carries the loss. A
"yield" figure across both would divide kilograms by pieces, so it is not shown anywhere.

## What approval does, and the objection this answers

`docs/production-batches.md` refused to post `production_in` from the batch register, because with nothing
consumed the shelf rises out of thin air. This document is the thing that consumes:

1. lock the header (`FOR UPDATE`), refuse anything that is not `pending`;
2. re-check the accounting period around `produced_on`;
3. for every line, `postStock(production_out, −gross_quantity)` — which is the one place the app decides the
   shelf can pay for the run. A shortage raises `INSUFFICIENT_STOCK` naming the product and what is really
   there, and the transaction dies: no partial run, no finished goods without their ingredients;
4. `postStock(production_in, +quantity)` for the finished good;
5. mark it `approved` with the approver, inside the same transaction — an order is approved if and only if
   both sides moved.

So the finished goods that appear on the shelf are paid for in raw materials at the moment they appear, in
one statement of intent. That is what makes the two `production_*` enum values — sitting unused in
`movement_type` since 0001 — finally mean something.

## Permissions, dates, and what cannot be changed

| | |
| --- | --- |
| Read | `inventory.view` |
| Raise an order | `inventory.adjust` |
| Approve / decline (post or reject) | `inventory.approve` |
| Produced today or earlier | later is refused: it has not been made |
| Earlier than today | `inventory.backdate`; a reason is stored on the row |
| Period containing `produced_on` | must be open, on create **and** on approve |
| The branch | `principal.branchId`, never a body or query field |
| Edit after raising | none. Approve it, decline it, or raise another — see below |

**No PATCH, and no DELETE once approved.** A pending order moved nothing, so declining it is the honest end
(it stays in the queue as a decision with a reason rather than vanishing); an approved one *is* the stock
history, and the reversal for a run that should not have happened is a correction on `/inventory/adjustments`
— the document with its own approval trail — not an edit that rewrites why the shelf is what it is.

**No recipe master.** `/production/recipes` stays a placeholder on purpose. The materials live on the order,
typed by the operator, which means the first run of a product asks the question every time. Turning those
lines into a reusable recipe is the next step and it is a product decision (what happens to old orders when a
recipe changes?), not a gap to paper over by inventing a `recipes` table nobody has specified.

## Endpoints

```
GET  /api/v1/production/orders?state=&q=&limit=&cursor=           keyset page, newest first
POST /api/v1/production/orders                                    { productId, quantity, producedOn, note?, lines[] } → 201
GET  /api/v1/production/orders/:id                                header + lines + this branch's on-hand per line
POST /api/v1/production/orders/:id/approve                        inventory.approve — the moment stock moves
POST /api/v1/production/orders/:id/decline   { reason }           inventory.approve
```

All four writes are idempotency-keyed. `GET /api/v1/production/batches` and its two writes belong to the
sibling register, now at `/production/batches`.
