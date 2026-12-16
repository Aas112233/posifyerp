<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

# Posify ERP — how to work here

## What this software is

A multi-branch retail ERP with a point of sale bolted onto it: catalog, stock, purchasing,
production, banking, accounting, HR, marketing, stored value and loyalty. It is the system a
shop closes its day against.

Three consequences every agent must accept before touching code:

1. **The numbers are legal documents.** A receipt total, a drawer count, a VAT figure and a
   customer's balance are what a shop owner signs, what an auditor samples and what the tax
   authority compares against its own records. A wrong total is not a display bug.
2. **The user is standing at a counter with a queue.** A till that is confusing, slow, or that
   loses a sale when the network hiccups, costs that shop money while they watch it happen.
3. **This is not a demo-sized dataset forever.** Assume two years of trading: ~650k sales,
   ~2.5M sale lines, 5–10M stock movements, tens of millions of ledger and audit rows. Any
   code path that is only correct or only fast on 40 rows is wrong.

The bar for "finished" here is: **money is never wrong, never lost, never double-counted; no
operation loads a whole table; and nothing is claimed that was not proven.**

## The part that is not negotiable

- **Read before you write.** Forty screens already share `DataTablePage`, `FormDialog`,
  `shared/form-field`, `StatusBadge`, `relations.ts`, `documents.ts`, `lib/data/store`. Look for
  the existing helper before inventing a second one (CodeGraph answers this in one command — see
  *Finding code* below). Writing a fresh table or a fresh dialog when one exists is the most
  common way an agent makes this codebase worse.
- **One source of truth per fact.** A card balance, a stock level, a customer's spend, a
  receipt number: exactly one place decides it. If you add a second representation, you owe a
  reason and a reconciliation.
- **Comments explain *why*, never *what*.** The house style is a short paragraph naming the
  consequence the code is preventing. Do not add `// sets the balance`. Do add why a void is
  never a delete.
- **Small diffs.** A feature is not a refactor. Do not reformat, rename or re-order code you
  were not asked to touch — the repo is CRLF and unrelated churn makes review impossible.
- **Prove it, or say you have not.** Run the checks in *Verification* and quote the result.
  Never write "tested", "works", "fixed" or "should be fine" without a command output or a
  described manual run. Partial verification is stated as partial.
- **Never invent what you can look up.** Dependencies: `package.json`. Columns and enums:
  `db/migrations/*.sql` is the truth and `db/schema.sql` is a generated readable snapshot of
  it (`npm run db:export`; never hand-edit it) — see `db/README.md`. Next.js 16 behaviour:
  `node_modules/next/dist/docs/`. Component props: the component file. A guessed API is a
  defect with extra steps.
- **Do not add a dependency to save 30 lines.** Every one is yours to maintain forever.

## Finding code — CodeGraph, before you reach for Grep

This repository is indexed by [CodeGraph](https://github.com/colbymchenry/codegraph): a local
symbol graph — functions, types, imports and call edges — stored in `.codegraph/` and driven by
the `codegraph` CLI. It answers "where is this", "who calls it", "what breaks if I change it" in
one command instead of twenty file reads, and it is the cheapest way to obey *read before you
write*.

It indexes TypeScript, TSX and JS only. It knows nothing about the database, the SQL inside a
template string, or whether the code is correct.

**The commands worth memorising**

| Question | Command |
|---|---|
| Is the index current? | `codegraph status` |
| Where is this symbol? | `codegraph query postStock -l 10` |
| One symbol, with its caller and callee trail | `codegraph node postStock` |
| Who calls this? | `codegraph callers postStock --file src/lib/server/services/stock.ts` |
| What does it call? | `codegraph callees postStock` |
| What breaks if I change it? | `codegraph impact postStock` |
| A file's symbol map plus its dependents | `codegraph node --file src/lib/server/services/stock.ts` |
| Who implements this interface? | `codegraph implementations <symbol>` |
| Which tests does my change touch? | `codegraph affected` |
| Orientation in an unfamiliar area | `codegraph explore "how a sale posts stock"` |

**Rules that stop it lying to you**

- **`codegraph sync` after you edit, or before you trust a result.** The index is a snapshot. A
  stale index answers confidently about code you have already changed, which is worse than no
  index. `codegraph status` says whether it is stale; `codegraph index` rebuilds from scratch.
- **`--file` whenever a name is ambiguous.** `postStock` exists twice in this repo — the demo
  store at `src/lib/data/stock-posting.ts` and the server at `src/lib/server/services/stock.ts` —
  and without `--file` the CLI reports both. Reading the wrong one is how the demo path gets
  "fixed" while the API stays broken.
- **Treat its source output as a `Read` you already did.** It re-reads from disk on the call and
  prints the file verbatim, line-numbered. Do not open the same file again to "check" — that is
  the duplication this tool exists to remove.
- **`explore` is for orientation, not evidence.** It is broad and drifts on a vague query (ask it
  about transfers and it will happily hand you `gift-cards.ts`). A call path is only proven by
  `callers` / `node`; an "impact" list is a starting point for reading, not a test result.
- **A graph is navigation, not proof.** It tells you where to look; it never tells you the code is
  right. `npm run verify`, `verify:money`, `verify:inventory` and `verify:screens` are what prove
  behaviour. "CodeGraph shows the path exists" is not a verification claim, and this project does
  not accept one.
- **It cannot replace `db/migrations/*.sql`.** Columns, enums and constraints are not in the
  graph. A symbol named `stockPosted` proves a field exists in TypeScript; only the migration
  proves the column exists in the database.
- **The index is per machine and gitignored** (`.codegraph/`), so a fresh clone has none until
  someone runs `codegraph init`. If `codegraph` is not on `PATH` — a shell started before the
  install — call `%LOCALAPPDATA%\codegraph\current\bin\codegraph.cmd` directly, and
  `codegraph upgrade` updates the binary.

## Domain rules — money

These are the rules that make this accounting software rather than a form over a table.

- **Money is `numeric`, never float.** `numeric(14,2)` in the schema; in TypeScript, round at
  the boundary with the local `round2` idiom and never accumulate unrounded values.
- **A balance that a customer can spend is a ledger, not a field.** Append-only entries
  recording amount, reason, actor, time and the balance left behind. `balance` may be a
  materialised column (see `gift_cards.balance`, `CHECK (balance >= 0)`) but it must be written
  by the same transaction that writes the entry — and a derived-vs-stored drift check must exist.
- **Validate everything before the first write.** `assertSaleStock` and `assertTenders` show the
  pattern: a rejected sale must leave no row, no receipt number, no half-moved ledger.
- **One business event = one transaction.** Sale: row, lines, stock, movements, drawer, ledger
  entries, audit. Never split these across a screen's separate calls.
- **Void is not delete.** The row keeps its number and gains who reversed it and why. Stock goes
  back, the drawer moves only while that shift is open, each tender returns to where it came
  from, and loyalty is reversed in both directions.
- **A gift card sale is a liability, not revenue.** Revenue arrives when it is spent. Points are
  the same class of promise. Do not let a convenience query imply otherwise.
- **Only cash-kind tenders touch the drawer.** Stored value was paid for when the card was sold;
  points were never money. Counting either again breaks the shift, silently.
- **Refunds go back the way they came.** Card purchase → refund to the card, not cash out of the till.
- **Rounding is real money.** Cash rounding moves the total; keep the delta so a drawer count
  reconciles against a receipt that deliberately does not add up to the penny.
- **Tax has two shapes.** `taxInclusive` carves the tax back out of the net; exclusive adds it
  on. Prices on the paper must equal prices on the shelf either way.
- **References use ids, and keep the human string for the paper.** `customerId` + `customerName`,
  `terminalId` + `branchName`. Two customers can share a name; loyalty and dues must not be
  attributed by string matching.
- **Anything that can move money needs a name and a time attached to it**, including the manual
  corrections. A balance shift with no actor is indistinguishable from theft.
- **Idempotency before retries.** Any write a client may retry needs a key; a timed-out sale
  that lands twice is two sales, two stock deductions and two drawer entries.
- **The purchase order moves nothing; the purchase invoice is the delivery.** In this shop the
  supplier's invoice and the goods arrive as one document, so `receivePurchaseInvoice` validates
  every line, converts it to base units, posts stock and writes the movement rows *before* it
  stores the invoice. An invoice with no line detail cannot post, and `stockPosted` makes a retry
  a no-op. A purchase order's status is never the record that goods arrived.

## Data layer: honest current state

**What is real.** `/api/v1` and the data access layer in `src/lib/server/` run against the
local PostgreSQL database, and `npm run verify` proves it over HTTP: password sign-in with
lockout and rehash-on-login, stored revocable sessions, RBAC decided per request from
`role_permissions`, Origin + `Sec-Fetch-Site` + custom-header CSRF defences, rate limits, and
the money path — `POST /api/v1/sales` and `POST /api/v1/sales/:id/void`, one transaction each,
behind an idempotency key the database claims with a primary key; and the counter, where
`POST /api/v1/pos/sign-in` verifies a PIN against a named, active, right-branch terminal with the
lockout scoped to the till rather than the account, and `/pos` reads its terminal, drawer and
branch-filtered stock from `GET /api/v1/pos/context` and `/catalog`. 98 checks, all over HTTP.
Read `docs/backend.md` before adding an endpoint and `db/README.md` before touching the schema.

**What is not.** All but two screens (`/sales` and `/pos`) still render from `createCollection()`
arrays seeded from
`src/lib/data/mock.ts`, and `src/lib/data/store.ts` is still their documented swap point. They
are not reading the tables the API writes. That move is gated by `cacheComponents: true` — a
page may not resolve dynamic data outside a `Suspense` boundary, so wiring a screen to the
session means restructuring it, which is its own change and not a side effect of a feature.

`/sales` has made that move and is the reference: a static shell in
`src/app/(app)/sales/page.tsx`, the dynamic read in
`src/components/screens/sales-screen.tsx` (session re-checked, `listSales` doing the
authorising), and the columns in `src/components/screens/sales-table.tsx` — render functions
cannot cross the server → client boundary, which is why it is three files. The recipe, why each
rule exists, and what the next screen needs first (a DAL read and a DTO, not JSX) are in
`docs/backend.md` → *Migrating a screen off the demo collections*. Its create dialog was
deleted rather than left writing into a collection the screen no longer reads — a button that
stores a sale nobody can retrieve is worse than no button.

`/pos` is migrated too, and further than that: shift open/close, cash in/out, held orders, receipt
printing, customer attach, till settings with the approval PIN, returns and the trading-day report all
have endpoints and the till uses them. What is still client-side is the **data** the other POS screens
read — seven modules, including `/pos/setup` (993 lines), `pos-forms.tsx` (1027), `pos-session.ts`,
`relations.ts`, `printing.ts`, `returns.ts` and `printable.tsx` — so the till's demo terminal rows stay
until their last reader goes. Two things in the domain are unfinished rather than merely un-migrated:
the stored terminal rules (`require_approval`, `void_window_minutes`, `cash_out_limit`,
`require_customer`) are configured, persisted and returned but **not enforced** by the sale, void and
cash endpoints; and nothing can lock a trading day — `/api/v1/pos/day` only reports one. The table at
the end of `docs/backend.md` has the detail. Nothing was deleted to make the diff look done.

`src/app/api/reports/**` predates the backend and still answers from the in-memory
warehouse, but it is no longer open: both routes call `authorizeReports()`
(`src/lib/server/security/report-access.ts`), which requires a session plus any one of the three
`reports.*` grants, and they answer failures in the standard envelope. What remains untrue about
them is data, not access. Loyalty earning is unimplemented because the earn rate and
the gross-versus-net-of-VAT choice belong to the shop, not to the code — the ledger, its drift
view and its reversal exist and wait on those two numbers. Gift-card tenders **do** work since
0007 (spend behind a balance guard, reversed as its own ledger row); store credit is still
refused because there is no store-credit balance anywhere in the schema to spend.

So every new client-side list must still be written so it survives the move:

- reads behind a function (`balanceOf(id)`), not `.get().filter(...)` sprinkled in components;
- ids and codes, not display strings, as the join key;
- derived values that could get expensive are documented as such;
- a list's cost must not be "the number of rows in the store".

And when you do move a screen: the server decides the numbers. A contract that accepts a
price, a total, a branch or a staff id from the browser is not a client with a bug — it is a
till that sells anything for a cent and lets one branch ring up another's takings. Derive all
of it from the session and the catalogue.

## Units — base units in the ledger, one conversion at each edge

Stock is stored in **base units** and nothing else. `stock_levels.on_hand`, `stock_movements.
quantity` and every document line's `quantity` are counts of the product's base unit. A line typed
"2 Carton ×24" stores 48 and keeps 2 / Carton / 24 in its own snapshot.

`src/lib/data/uom.ts` owns every conversion. Do not write `qty * fraction` or `base / fraction`
anywhere else.

- **Multiply once, on the way in.** `toBase(quantity, fraction)` is the only multiplication. A form
  that pre-multiplies and a service that multiplies again turns 48 into 1152. Forms send the typed
  quantity and the unit name; the service snapshots the fraction and converts.
- **Never divide.** `25 ÷ 24 = 1.0417` is not a quantity anyone can type back. `fromBase` /
  `formatQty` decompose into whole packs plus a base remainder ("1 Carton + 1 Piece"). A stock list
  that shows a rounded quotient will disagree with the shelf, and someone will trust it.
- **Snapshot the unit on the line, never re-read the product.** `fraction`, `unitName` and
  `baseUnitName` are copied at write time. If a supplier shrinks a carton from 24 to 12, every
  earlier document still divides by 24 because it carries its own copy. The product's fraction is
  only for lines being typed now.
- **Which quantity is stored depends on whether money depends on it.** Where a line's total is
  computed from its quantity (sale, purchase order, goods receipt), `quantity` stays in the unit
  the paper uses and `quantity_base` is a generated column. Where only stock moves (transfer), the
  stored `quantity` is base and the note is decomposed for printing. Do not "unify" these: turning
  a sale line's 2 Carton into 48 makes the receipt total 48 × 0.833333.
- **The base unit is immutable once stock exists.** `on_hand` is a count of it, so re-basing would
  re-label history rather than convert it. The product form locks the row and
  `baseUnitChangeError` refuses the write; a real re-base is a new product or an explicit
  conversion document.
- **Thresholds are unit-bearing.** `reorder_point`, `ProductThreshold` min/max and `incoming` are
  compared with `on_hand`, so they must be in the same unit — base. Convert a per-unit threshold
  with `toBase` before comparing.

Money is the mirror image, and the asymmetry is the whole point:

- **Quantity is additive, money is not.** `2 ctn + 3 pc = 51 pc` exactly, which is why base works
  for stock. A price is a ratio: `20.00 ÷ 24 = 0.833333…` never terminates.
- **The line amount is the money truth.** `unit_price` is per the typed unit and `line_total` is
  what the paper says. A base rate (`baseRate`) is a **derived projection** for valuation and
  margin — it may never reconstruct a document total, because rounding it leaves the receipt short
  and the bias is systematic (every line rounds the same way).
- **A rate is not a stock figure.** When valuation lands, store the inventory VALUE as money and
  derive the average rate from it. Money sums exactly; `qty × rate` accumulates drift no count can
  reconcile.

## Scale rules — read before adding a list, a report or an aggregation

- **No path may load a table.** Every read is bounded by something an index can serve.
- **Bounded reads mean `LIMIT` at the source.** Page with a keyset cursor
  (`WHERE (created_at, id) < (:c) ORDER BY created_at DESC, id DESC LIMIT n+1`), not `OFFSET`,
  which is the server-side twin of `.slice()`.
- **Search, sort and filters belong where the rows are** once the data is server-side. A search
  box that filters only the loaded page is broken, not merely slow.
- **Never `SUM`/`COUNT` over full history in a request path.** Maintain on write; roll up daily
  (`sales_daily`, `stock_daily`, `loyalty_daily`, …) and have reports read the rollups.
- **Reports never read transactional tables.** CSV export is the one legitimate "all rows" case
  and it is an async job with progress, not a JSON endpoint.
- **Check the indexes before proposing a query.** Several hot tables are missing them — e.g.
  `sale_items` has no index at all, so a per-product report over 2.5M lines has nothing to walk.
- **A "page" of data has a contract**: `{ rows, total, page, pageSize }`, or
  `{ rows, nextCursor }` where a `COUNT(*)` is not worth paying for. Small reference tables
  (units, branches, payment types, warehouses) may legitimately paginate in the client;
  transactional tables may not.
- **Cache catalog and aggregate reads. Never cache balances or drawer state.**
- Retention is a partition drop, not a bulk `DELETE`. Append-only volume (stock movements,
  audit, cash movements, activity log) is what will hurt first.

## UI conventions

- Tables: `components/shared/data-table-page.tsx` — tabs, `rowActions`, `summary`, `toolbarExtra`,
  `getUsages`. **Do not pass `collection` for a row that represents money**: that offers Edit and
  Delete, and a delete that erases an owed balance is never acceptable. Freeze/void/adjust instead.
- Forms: `FormDialog` + zod + `shared/form-field` (`TextInput`, `TextAreaInput`, `SelectInput`,
  `SwitchInput`), sizes from `shared/dialog-sizes`. One form serves both create and edit via
  `EditableFormProps`, `collection` and `toRecord`.
- Any new screen needs an entry in `src/config/navigation.ts`, and a look at
  `src/lib/data/relations.ts` so deleting a referenced row is blocked with a real message.
- Outcomes go through `sonner` toasts; a failed operation must say why in the shopper's words.
- Do not read the clock or URL during render of a client page — it breaks prerendering. Use
  `dueDateFrom()` for default dates, and keep `usePathname()`/`useParams()` consumers behind a
  `Suspense` boundary (`app/(app)/layout.tsx` shows the pattern and the reason).
- Printing is a real surface: `/print/[id]` renders one `[data-print-sheet]` sized by
  `--print-width` through a named `@page`, and document content is stored at issue time so a
  later price or policy change cannot rewrite paper that already left the counter.

## Verification

There is a suite now, and it needs no runner: `verify:money` drives the money statements
against the database, `verify` drives real HTTP against a running app. Both are headless — the
owner checks the UI himself, so nothing in this repo starts a browser.

```powershell
npm run lint          # npx eslint <touched paths> is fine; the whole tree may be dirty from others
npx tsc --noEmit --incremental false -p tsconfig.json
npm run build         # the real gate: compiles, prerenders and type-checks
npm run db:migrate    # then npm run db:seed, once, on a fresh database
npm run verify:money  # 51 checks: stock, drawer, ledger figures and the retention sweeps — no server
npm run verify        # 187 checks over HTTP. Needs `npm run dev` or `npm start` already up
npm run verify:screens # classifies every route under /(app)/: renders, error page, or redirected
npm run db:maintenance -- --dry-run    # what the retention sweeps would remove today
```

A claim about the backend should quote one of these commands and its output, not a description
of what the code appears to do.

- `npx tsc --noEmit` **can report success while the tree is broken**: `tsconfig.json` sets
  `incremental: true` and `tsconfig.tsbuildinfo` replays stale diagnostics. Delete that file or
  pass `--incremental false` whenever a clean answer matters.
- `tsconfig.json` also includes `.next-verify/types/**`. `TS6053: File ... not found` from those
  paths means another build is mid-flight, not that your code is broken.
- Expect other work in the tree. Errors in files you never opened are not yours to fix silently:
  say which errors are yours, which are pre-existing, and stop there.
- If you changed a money path, prove it at the database rather than in the UI: `verify:money`
  extracts the shipped statement strings out of `services/sales.ts` and asserts the stock,
  drawer and ledger figures after sell **and** after void — so it cannot pass against a query
  the application does not use. Added a rule it does not cover? Extend it. A check that lives
  only in whoever wrote the code is not a regression test.
- `npm run verify` waits out 61 seconds twice, because it deliberately spends sign-in attempts
  against the real per-address limit; loosening the limiter "for the tests" means the number
  that protects the shop is never the number that is verified. It never starts or stops a
  server: the app compares each request's Origin against `POSIFY_APP_URL`, so a verifier that
  booted its own copy would be refused by the control under test and could report green while
  measuring nothing.
- The suite's staff fixtures are permanent by design and its teardown leaves `pos_audit_events`
  alone. A test that has to bypass a control to clean up after itself has already failed.
- A real test runner is still welcome as its own proposed change. These scripts are a suite, not
  a runner: no coverage, no watch mode, no per-file isolation.

## Environment

Windows with PowerShell — no bash, no `&&`, use `;`, and Windows paths. Source files are CRLF.
`node_modules` is installed; run tools from the repo root.

## Git

- Several agents may be in this repo at once. **Never `git add -A` or `git add .`** — stage the
  exact paths you authored. If a file changed under you, re-read it before editing again.
- Never commit a file you did not write. If you must preserve someone else's in-flight work first,
  put it in its own clearly-labelled snapshot commit and say so.
- `.workbuddy-ai/` is another agent's memory directory: never stage or commit it.
- Conventional commit subjects, and a body that explains *why*. The body is what the next agent
  reads at 1am when the drawer does not balance.
- Do not rebase, force-push or rewrite commits that exist on `origin`. `main` is shared.
- Feature branches off `main`; keep a merge (not a squash) when integrating `origin/main` so the
  other side's history survives.

## Definition of done

- [ ] `npm run build` green, or the remaining failures are named and shown to be not mine
- [ ] eslint clean on every file I touched
- [ ] money touched? both ledgers and the drawer reconcile after sell **and** after void
- [ ] no new code path whose cost is proportional to total rows
- [ ] schema, navigation and relations updated where the change reaches them
- [ ] comments carry the *why*, in house style, for every non-obvious rule
- [ ] the claim about what works is backed by a command output or a described manual run
- [ ] nothing staged that I did not author

If a shortcut is tempting because the data is mock data right now, do the honest version anyway:
this codebase is being built to hold a shop's books, and it will be judged by the day it stops
being small.
