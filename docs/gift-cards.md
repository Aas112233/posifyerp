# Gift cards — stored value, and the one table in this app that is append-only by trigger

Gathered 2026-12-12 from `db/schema.sql`, `0004_spendable_ledgers.sql`, `0007_gift_card_tenders.sql` and the
running dev database.

## What is already true

```
gift_cards(id, code UNIQUE, balance numeric(14,2) CHECK (balance >= 0),
           customer_id → customers, active bool, created_at)

gift_card_entries(id bigint, card_id, kind, amount numeric(14,2) CHECK (amount <> 0),
                  balance_after CHECK (balance_after >= 0), sale_id, sale_return_id,
                  actor_id, actor_name, reason, occurred_at)
  kind ∈ issue | top_up | redemption | reversal | sale_reversal | adjustment | void
  trigger gift_card_entries_no_change  → BEFORE UPDATE OR DELETE → reject_mutation()
  index  gift_card_entries_card_idx    → (card_id, id DESC)
  view   v_gift_card_balance_drift     → cards whose stored balance ≠ sum(entries)
```

Table comment, verbatim: *"Append-only stored-value ledger. `gift_cards.balance` is a materialised SUM of
this table, written in the same transaction."*

The dev database holds 3 cards, 28 entries, **139.00 outstanding**, 13 gift-card tenders on real sales, and
**0 drift rows** — the two halves agree today. So this module is not laying a pipe; it is opening a door on a
ledger that already works.

**Kinds already written by code:** `redemption` (a sale tendering a card, `services/sales.ts`), `reversal`
(the sale was voided), `sale_reversal` (a refund back onto the card, `services/returns.ts`).
**Kinds nothing could write:** `issue`, `top_up`, `adjustment`, `void`. The three cards in the database exist
only because a verification fixture inserted `adjustment` rows by hand — there was no way to hand a customer
a gift card through the application. That is the gap, and it is why `sale_payments.gift_card_id` (0007) has
been waiting on a card nobody could create.

## What this module adds

Issue a card (the printed code, an opening amount, optionally a customer), top it up, correct it with a
signed adjustment, freeze and unfreeze it, and read one card's ledger.

| Endpoint | Grant | Writes |
| --- | --- | --- |
| `GET /api/v1/gift-cards?q=&code=&state=&limit=&cursor=` | `customers.view` **or** `pos.access` | — |
| `POST /api/v1/gift-cards { code, amount, customerId?, note? }` | `customers.manage` | card + `issue` entry |
| `GET /api/v1/gift-cards/:id` | `customers.view` or `pos.access` | — |
| `POST /api/v1/gift-cards/:id/top-up { amount, note? }` | `customers.manage` | `top_up` entry |
| `POST /api/v1/gift-cards/:id/adjustment { amount, reason }` | `customers.manage` | `adjustment` entry |
| `POST /api/v1/gift-cards/:id/active { active }` | `customers.manage` | nothing but `active` |

**Why `customers.*` and not `loyalty.manage` or `accounting.*`.** A gift card is money the shop holds against
a person, and the person half of that is the customer book. `loyalty.manage` is points — an amount the shop
invents and can change, not a balance a customer paid for. `accounting.view` would be defensible for the
reading, but the ledger itself cannot yet see this money (task #22), and the cashier who has to answer "what
is left on this card?" at the counter holds `pos.access` and nothing else — the same reasoning that already
opens `/api/v1/customers` to both grants. `customers.manage` writes: creating a card creates a liability.

**The till lookup is the `code` parameter.** `sale_payments` wants a card *id*; a cashier is handed a *code*.
Nothing in the app could resolve one to the other, which is why the POS screen has no gift-card path today.
`?code=` is an exact match for that, on the same read, rather than a second endpoint with a second shape.

## The money rules, and where they are enforced

- Every amount is a **decimal string** end to end. Nothing in this module adds, subtracts or rounds money in
  JavaScript.
- One write is always two statements in one transaction: `UPDATE gift_cards SET balance = balance + x …
  RETURNING balance`, then `INSERT INTO gift_card_entries (…, balance_after) VALUES (…, <the returned
  balance>)`. `balance_after` is therefore the number the row actually holds, not a figure recomputed
  alongside it — which is the only reason `v_gift_card_balance_drift` can stay empty.
- The same UPDATE carries `AND balance + x >= 0`, so a correction cannot take a card below zero; the refusal
  names the balance the card has. The column's CHECK is the backstop, not the sentence.
- An adjustment requires a reason. An issue or top-up does not: the money arriving is its own explanation,
  and `reason` on those rows carries the reference the till writes for the same reason.
- A code is typed, not generated. It is printed on the card in the customer's hand, so the shop's number is
  the one that has to be stored; `gift_cards_code_key` is UNIQUE and the collision is answered with a
  sentence. (Types from the demo era mention a `giftCardPrefix`/`giftCardNext` counter in `settings`; the
  `settings` table is empty and inventing a numbering scheme is a decision about the shop's card stock, not
  about this screen.)

## What it refuses to do, and why that is the honest answer

**No void.** `void` is a legal kind and a real operation, but the money on a card is a liability the shop
owes. Deleting the balance has to say where it went — cash out of a drawer, a write-off to income, or a
credit on the customer's account — and each of those lands on a different table, one of them in a ledger this
app cannot yet post to (task #22). Choosing silently would be inventing an accounting policy inside a
button. **Freeze is what exists instead**: `active = false` stops the card being spent (`services/sales.ts`
refuses a card where `NOT active`) and is reversible, so a mistake costs nothing.

**No edit of an entry, and none is possible.** `gift_card_entries_no_change` rejects UPDATE and DELETE at the
trigger, which is why corrections here are a second, opposite-signed entry rather than a fix to the first.

**No totals on the list.** Outstanding stored value across every card is a `SUM` over a table that grows with
every card the shop ever sells, and `ServerTable` deliberately says "more available" instead of paying for a
count. The detail view *does* compare the card's stored balance with its own ledger sum, because that sum is
bounded by one indexed card.
