# VAT types — the tax master

`/accounting/vat` is the screen for `vat_types`. **The backend already existed; the screen did not.**
That is the whole reason this page was worth building: the table is read by the product form, the till,
sales, purchase orders, purchase invoices, quotations and the tax report, and until now the only way to
change a rate was to run a seed script.

## The table

```sql
vat_types (id, name text NOT NULL, rate numeric(5,2) NOT NULL,
           kind text CHECK (kind IN ('sale','purchase','both')), note text, created_at)
  CHECK (rate >= 0 AND rate <= 100)
```

`rate` is the **percentage as filed** — `"15"`, not `0.15` — and it is a decimal string all the way to the
form, because the column is numeric. The server's contract
(`contracts/catalog.ts:vatTypeCreateSchema`) is the authority on its shape: up to three digits with two
decimals, and at most 100. The screen mirrors it so an obvious mistake is caught before a request, and
mirrors it *without replacing it* — the database CHECK still refuses 999 and the endpoint still answers
422.

## Why an edit lands in place instead of creating a new row

`createVatType` / `updateVatType` behave this way already, and the screen follows them:

- **A document snapshots the type and the rate at issue time.** Changing "Standard 15%" to 16% changes
  tomorrow's paper and leaves yesterday's receipt saying 15. That is why editing a rate is safe and why no
  "version" row is needed.
- **`kind` cannot be narrowed out from under a product.** Editing `kind` from `both` to `sale` while
  products are filed under it on the purchase side would silently change what those products' costs mean,
  so `updateVatType` counts `products.sale_vat_id` / `products.purchase_vat_id` and refuses with a
  sentence naming the side. The screen shows the server's refusal rather than pre-empting it: the count is
  the server's, and a client-side guess would be a second answer to the same question.
- **Delete is guarded the same way** (`deleteVatType` → products filed under it), so the row a receipt
  points at cannot be removed.

## Endpoints — read on `products.view`, write on `settings.manage`

| | |
| --- | --- |
| `GET /api/v1/vat-types` | the whole master, ordered by kind then name — it is a list of rates, not a ledger |
| `POST /api/v1/vat-types` `{ name, rate, kind, note? }` | 201, idempotency-keyed |
| `PATCH /api/v1/vat-types/:id` | any subset; at least one field |
| `DELETE /api/v1/vat-types/:id` | refused while products are filed under it |

The read is `products.view` rather than an accounting grant because the picker is a product-creation
control: the role that builds the catalogue has to see the rates, and the role that closes the books
does not need to.

## The screen

A `MasterList` of name / rate / applies-to / note, with create, edit and delete. The list carries **no
usage counts**, because the endpoint does not return them — inventing "used by 3 products" client-side
would be a number the server never said. What uses a rate is answered at the moment it matters, by the
guard on edit and delete.

The percentage is rendered as the string the server returned with a `%` appended; nothing multiplies or
divides it by 100 in the browser.
