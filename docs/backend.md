# Posify backend

The server half of the application: `/api/v1`, the data access layer under
`src/lib/server/`, and the database rules it depends on. `db/README.md` covers the schema
side; this file covers requests, contracts and the security decisions.

## What is real, and what is not

Stated first, because `AGENTS.md` claimed for a long time that there was no backend and a
reader needs to know which sentence to trust today.

**Real and verified against the live database** (`npm run verify`, 98 checks over HTTP):

- Password sign-in for web staff, with lockout, rehash-on-login, session issue / rotation /
  revocation, sign-out (this device or every device), a password change that ends every
  session, and `/me`.
- Server-side RBAC from `role_permissions`, resolved per request. The client's permission
  checks are cosmetic; nothing depends on them.
- The money path: `POST /api/v1/sales` and `POST /api/v1/sales/:id/void`, each one
  transaction, each behind an idempotency key that is honoured rather than merely accepted.
- Counter PIN sign-in at a named till (`POST /api/v1/pos/sign-in`): terminal existence, active
  flag and branch match are part of the credential check, the spray bucket is shared with web
  sign-in while the lockout stays scoped to `pos`, and the session is a real stored session —
  the token is never in the body.
- The till itself: `GET /api/v1/pos/context` (terminal, open register, expected drawer, counted
  cash) and `GET /api/v1/pos/catalog` (branch-filtered stock and units — it refuses an
  unfiltered catalogue). `/pos` prices, stocks and records its sales through the same money
  path as the API, with no receipt number invented in a browser.
- The counter's own operations, since the till was wired to them:
  `POST /api/v1/pos/shift/open|close` (float in, counted figure and variance out; one open register
  per terminal is enforced by the schema's own unique index, so the race is lost in the database
  rather than argued in application code), `GET|POST /api/v1/pos/cash-movements` (a payout is
  refused when it exceeds what the drawer holds — the guard is in the `UPDATE`'s `WHERE`, not in a
  read-then-write), the parked-cart group over `pos_holds` with per-terminal hold numbers,
  `GET /api/v1/customers` for the till's customer field, and `POST /api/v1/sales/:id/print`, which
  reads the totals back off the stored sale rather than recomputing them and records the reprint.
- Till configuration: `GET|PATCH /api/v1/pos/terminals[/:id]` and
  `PUT /api/v1/pos/terminals/:id/approval-pin`. The settings list is declared once in
  `services/terminals.ts` and generates the projection, the PATCH whitelist and the DTO together, so
  a setting cannot be readable-but-unwritable or — worse — writable-but-invisible. The PIN is hashed
  and never returned, and the schema's own CHECK refuses an active till that requires approvals
  without one, so "approvals on" can never mean "approved by nothing".
- `GET|POST /api/v1/sales/:id/returns`. The refund is priced in SQL from the stored line
  (`round(line_total * returned / sold, 2)`), allocated across the original tenders in SQL, credited
  back to the gift card with a ledger row that names the return, and paid out of the register that
  took the cash. Restock is per product in base units; a product with no `stock_levels` row at this
  branch stops the transaction rather than refunding into thin air.
- `GET /api/v1/pos/day` — the trading day: takings by tender, voids and returns kept separate (with
  the returns that did not restock called out), and each shift's expected, counted and variance. It
  reports a day; it does not lock one. Locking is a decision with a table of its own, not a flag.
- Session cookie, CSRF defences, rate limiting, security headers, least-privilege DB role.

**Not real yet**:

- Of the 82 routes under `/(app)/`, two read the database — `/sales` (the reference migration)
  and `/pos` — and the remainder still render from the client-side collections in
  `src/lib/data/`. They are not reading the tables this API writes. Moving them is its own
  refactor, one domain per change, gated by `cacheComponents: true` — `cookies()` cannot be read
  in a page outside a `<Suspense>` boundary, and that is a build error, not a warning. The
  recipe is *Migrating a screen off the demo collections* below. The endpoint gaps that section used
  to list are closed; what still holds the till's demo rows back is a list of seven client-side
  readers, which is the last section of this file.
- Loyalty earning and redemption: `loyalty_entries` exists and nothing writes it. The earn
  rate and gross-versus-net-of-VAT are the shop's decision.
- Gift-card tenders **work** since `0007`: a tender names its card, the balance moves behind a
  `balance >= amount` guard in the same statement, a `redemption` entry is written, and a void
  returns the value as its own `sale_reversal` row. What is *not* implemented is issuing or
  topping up a card — nothing in `products` says "this line creates a card of face value X", and
  inventing that with a note would put stored value into the world with no record of what paid
  for it. `store_credit` stays refused because there is no store-credit balance in the schema.
- `GET /api/reports` and `/api/reports/[report]` predate this backend and still read the
  in-memory warehouse — that part is unchanged. Access is no longer open: both call
  `authorizeReports()` in `src/lib/server/security/report-access.ts`, which demands a session
  plus any one of `reports.sales · reports.inventory · reports.finance` and refuses in the
  standard envelope. They are outside `apiRoute` because the CSV branch returns a file rather
  than a `data` document, so the guard is a call, not the pipeline — which also means a new
  reports route has to remember to make that call. It does not yet map an individual report to
  the specific grant its data needs; that belongs with the day the engine reads the database.
- Retention is implemented — the rules are three functions in `0008`, called by both the app and
  `npm run db:maintenance` — but **nothing in this repository installs the schedule.** That is
  deliberately the machine's decision: `db/README.md` → *Retention* has the `schtasks` line and
  the log location. `activity_log` is not swept, because no retention decision has been made for
  it and inventing one inside a cleanup script is how a policy gets written by the wrong tool.
- Rollups (`sales_daily`, `stock_daily`, `loyalty_daily`) are declared and nothing writes them,
  so a report over history still aggregates rows rather than reading a daily counter.

## Shape of the code

```
src/
  proxy.ts                     stateless gate + security headers (Next 16's rename of middleware)
  app/api/v1/                  route handlers — thin, and only decisions about *who may ask*
    auth/{sign-in,sign-out,me,password/change}/route.ts
    sales/route.ts             GET list, POST create
    sales/[id]/void/route.ts   POST void
  lib/server/                  the data access layer. `import 'server-only'` in every file
    env.ts                     the only reader of process.env
    db/pool.ts                 one Pool, timeouts, withTransaction
    http/route.ts              apiRoute / publicRoute — the pipeline every endpoint runs
    http/envelope.ts           the one success shape, the one error shape, cursors
    http/errors.ts             the one error taxonomy + Postgres → API translation
    contracts/                 zod schemas: what a caller may send, and nothing else
    services/                  the domain: auth.ts, sales.ts. Money statements live here
    security/                  password, session, rbac, ratelimit, idempotency, tokens
    audit.ts                   activity_log + pos_audit_events
  lib/cookie-names.ts          shared with proxy.ts, imports nothing
  lib/permission-match.ts      the matcher, shared with the client
```

The rules that keep it that way:

- **Only the DAL touches `process.env`, and only `env.ts` touches it.** The Next.js
  [data-security guide](https://nextjs.org/docs/app/guides/data-security) makes this a rule
  rather than a style, and the reason is concrete: an unasserted `process.env.X!` is a crash
  at 08:00 on the first till of the day, and a default you forgot you wrote is a security
  setting nobody chose.
- **Every entry point re-checks authentication.** A gate on a page says nothing about the
  endpoint beside it. `apiRoute` authenticates on every call; nothing inherits a decision.
- **Handlers return data, never rows and never a `Response`.** DTOs are written field by
  field, so a new column on `staff` cannot reach a browser by accident. A handler that built
  its own `Response` would leave the replay cache holding a status code and no body.
- **`server-only` on every module under `lib/server/`.** An accidental import from a client
  component fails the build instead of shipping `pg` to a browser.

## Why an API boundary rather than Server Actions

Both are legitimate in Next 16. Three things decided it here:

1. `next.config.ts` sets `cacheComponents: true`. In that mode a server component may not
   read `cookies()` outside a `Suspense` boundary, so wiring forty existing screens to the
   session means restructuring forty screens. `/api/v1` costs nothing to add and works for
   every consumer.
2. The POS terminal and any future integration are not React components. A money API that
   only exists as a form action cannot be called by the till.
3. One boundary means one place that reports refusals. `middleware`-era documentation and the
   [Next.js security cheat sheet](https://cheatsheetseries.owasp.org/cheatsheets/Nextjs_Security_Cheat_Sheet.html)
   both point the same way: keep the decision in a layer you can enumerate. See also the
   official [authentication with Cache Components](https://nextjs.org/docs/app/guides/authentication-with-cache-components)
   guide for the constraint in (1).

`src/proxy.ts` therefore does almost nothing on purpose. Next 16 renamed `middleware` to
`proxy` and states that it runs outside the render path, should be cheap, and may run at the
edge — so it cannot ask the database whether `app_sessions.revoked_at` is set. A gate that
cannot do that is not an authorisation check; it is a redirect. It decides one fact a proxy
can know — the absence of a cookie — and puts security headers on the way out.

## The request pipeline

`apiRoute` runs these steps in this order, and the order is the design:

| # | Step | Why here |
| --- | --- | --- |
| 1 | request id | every later failure must be traceable to one log line; returned as `x-request-id` |
| 2 | Origin / `Sec-Fetch-Site` / `x-posify-request` on unsafe methods | refuse cross-site intent before touching anything |
| 3 | body size → JSON parse → zod | an unbounded body is a memory DoS; validating before authorising would let an anonymous caller spend CPU on someone else's schema |
| 4 | authentication | who is this |
| 5 | authorisation | may they do this at all |
| 6 | rate limit | counted against the authenticated identity, not a spoofable header |
| 7 | idempotency claim | **before** the first write. After the handler it is a receipt, not a lock |
| 8 | handler | the only step that knows the domain |
| 9 | mapping | any thrown value becomes the one error envelope |

`publicRoute` is a separate function, not an option, so "this endpoint is anonymous" is a
visible decision in the route file. The default requires a principal. It shares steps 1–3
and 9, and takes no idempotency key: the claim is keyed by staff id and an anonymous caller
has none — sign-in has no side effect beyond an audit row and a session a second call would
replace.

A 4xx releases the idempotency claim, because it is provably before the first write. A 5xx
leaves it held: the outcome is unknown, and releasing a claim on an unknown outcome is how a
duplicate sale gets through.

## The contract

Success — every endpoint, always:

```json
{ "data": … , "meta": { … } }
```

Failure — every endpoint, always:

```json
{ "error": {
    "code": "INSUFFICIENT_STOCK",
    "message": "There is not enough stock for one of the lines.",
    "retryable": false,
    "details": { … },
    "requestId": "01J…"
} }
```

`retryable` is explicit rather than inferred from a status range: 4xx means "sending this
again will fail again", 5xx means "we do not know whether it happened", and at a counter that
difference decides whether the cashier presses retry or asks for the receipt.

| Code | Status | Means |
| --- | --- | --- |
| `MALFORMED_REQUEST` | 400 | unreadable body, wrong content type, too large |
| `UNAUTHENTICATED` | 401 | no session, or a revoked/expired one → go to sign-in |
| `FORBIDDEN` | 403 | known caller, missing grant. The message names the permission and which roles hold it |
| `NOT_FOUND` | 404 | also answers "it exists in another branch", so receipt ids cannot be enumerated |
| `METHOD_NOT_ALLOWED` | 405 | reserved: Next answers 405 itself for a method a route file does not export |
| `CONFLICT` | 409 | unique/FK/check violation translated; `REQUEST_IN_PROGRESS` is the concurrent duplicate |
| `ALREADY_VOIDED` / `PERIOD_CLOSED` / `INSUFFICIENT_STOCK` / `INSUFFICIENT_BALANCE` | 409 | the state forbids it, in the words a cashier can repeat |
| `VALIDATION_ERROR` | 422 | shape or semantics, including a missing `Idempotency-Key` |
| `IDEMPOTENCY_KEY_REUSED` | 422 | same key, different payload — a client bug, and it fails loudly |
| `RATE_LIMITED` / `LOCKED_OUT` | 429 | `Retry-After` is authoritative; the lockout countdown is computed from the attempt rows, not hard-coded |
| `TIMEOUT` | 500 | `statement_timeout` fired: narrow the dates |
| `DB_UNAVAILABLE` | 503 | capacity or connectivity; safe to retry a read, unknown for a write |
| `INTERNAL` | 500 | never a leak — the driver's message can contain a fragment of the query |

List reads are keyset pages: `?limit=&cursor=` where the cursor is an opaque `(created_at,id)`
position, validated like any other input, and `meta` carries `{ hasMore, nextCursor, pageSize }`.
There is no `total`, because a `COUNT(*)` over two years of sales is not a price worth paying
on every page press. Default 50, maximum 200.

Response headers: `x-request-id`, `cache-control: private, no-store` on every API answer, and
`x-idempotency-original-status` on a replay so a client can tell "your 201, replayed" from
"this was always a 200". A replay never answers 201.

## Endpoints

| Endpoint | Auth | Permission | Idempotent | Rate |
| --- | --- | --- | --- | --- |
| `POST /api/v1/auth/sign-in` | anonymous | — | no (safe to retry) | 10 / min per address, 5 / 15 min per account |
| `POST /api/v1/auth/sign-out` | session | — | no | — |
| `GET /api/v1/auth/me` | session | — | no | — |
| `POST /api/v1/auth/password/change` | session | — | no | — |
| `GET /api/v1/sales` | session | `sales.view` **or** `sales.view_own` | no | — |
| `POST /api/v1/sales` | session | `sales.create` | **required** | 120 / min |
| `POST /api/v1/sales/:id/void` | session | `sales.void`, or `sales.void_own` in the till window | **required** | 60 / min |

Two of these deliberately carry no `permission:` option: `GET /api/v1/sales` (a coarse gate
would lock out `sales.view_own` holders who are entitled to it) and the void route (own-void
inside the window is allowed and a single-permission check would refuse it). Where a rule is
finer than one flag, the service enforces it and refuses with the right wording.

**`POST /api/v1/sales`** — `{ terminalId, registerId?, customerId?, saleOn?, lines[], payments[] }`.
No price, no total, no tax, no receipt number, no branch, no staff id: all derived by the
server from its own tables and from the session. A client that could send `unitPrice: 0.01`
would not have a bug, it would have a till that sells everything for a cent.

`payments[]` entries are `{ method, amount, reference?, giftCardId? }` with method in
`cash · card · mobile_money · bank_transfer · gift_card`. `giftCardId` is required for a gift
card and forbidden for anything else — the boundary says so in words, and
`sale_payments_gift_card_matches_tender` says so in the database, so neither can be forgotten by
a future caller. The tenders must sum to the server's total exactly; a mismatch is a 422 and
nothing is written, including the stock that already left the shelf inside the statement.

Inside one transaction, in this order: the trading day must sit in an **open** accounting
period; a backdated day needs `sales.backdate`; the terminal must belong to the caller's
branch and be active; a register is required when the till sets `require_shift`, and must be
open; a discount above the till's ceiling needs `sales.discount`; the receipt number comes
from `next_receipt_number()`, an `UPDATE … RETURNING` that serialises concurrent sales on that
terminal; then one statement writes the header, the lines, the stock reserve
(`WHERE on_hand >= quantity_base` — the reserve *is* the guard, so two counters cannot both
sell the last unit), the movements, the payments and the drawer. Everything after it is a
refusal that unwinds the allocated number along with the rest: unpriceable line, insufficient
stock, unknown tender, tendered amount ≠ total, or cash taken with no register to put it in.

**`POST /api/v1/sales/:id/void`** — `{ reason }`, 3–500 characters, required and not defaulted:
a default would satisfy the column and defeat the control. Stock returns by `quantity_base`, a
`return` movement is written per line, only the cash tender touches the drawer, and the
`WHERE status = 'completed'` guard inside the update means two simultaneous voids cannot both
reverse the money — the loser reports `ALREADY_VOIDED`.

## Security decisions and what each one cost

| Decision | Why, and the source |
| --- | --- |
| Argon2id, `m=19456 KiB, t=2, p=1`, 32-byte tag | [OWASP Password Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html) parameters. PINs are harder — `m=65536, t=3` — because a 4–6 digit secret has no entropy to protect and the hash must be the expensive part |
| PHC string format | Algorithm, parameters and salt travel with the hash, so the work factor can rise on next login (`needsRehash`) without a second column and without invalidating anyone's password |
| Pepper as Argon2's `secret` | A database dump alone must not be enough to start cracking. The key lives in `.env.local`, not in the tables |
| NFKC normalisation, 12-character minimum, 256 maximum, **no composition rules** | NIST SP 800-63B and OWASP ASVS 5.1.1. Complexity rules produce predictable passwords and lockable-out staff; length is what is measured |
| Opaque 256-bit session token, SHA-256 at rest | [Session Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html) wants ≥128 bits of CSPRNG entropy. A fast hash is right here because the value is already random — a password hash would be the wrong tool |
| Stored sessions, not JWT | A cashier at 09:00 can be a former cashier by 17:00. "Their token works until Thursday" is not an answer in a shop. Only the database can end a credential |
| Idle **and** absolute expiry, both checked every request | Same source. Idle alone keeps an untouched laptop authenticated forever; absolute alone logs a cashier out mid-sale |
| Rotation with lineage, and revocation of *all* sessions on a replayed rotated token | `revoked_reason='rotated'` exists so a token that comes back after being rotated away is treated as theft. Anything less lets an attacker who is actively using a cookie keep using it |
| RBAC from `role_permissions` per request, `*` as a real row | Two representations of one fact is the pattern `AGENTS.md` forbids: if `roles.is_owner` also implied access, unchecking a permission on the roles screen would silently do nothing |
| CSRF by Origin equality + `Sec-Fetch-Site` + a custom header, with `SameSite=Lax` | [CSRF Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html). Three independent checks because each fails open in a different situation: a browser that strips one still trips the next |
| `HttpOnly`, `Path=/`, `Secure` in production, never in a body or a URL | An XSS bug can still *use* a session; it cannot exfiltrate it for offline use. That is why CSP still matters and is shipped (report-only, see below) |
| Rate limit in memory, lockout in the database | A lockout that resets when the process restarts is not a lockout: anyone who can bounce the app gets unlimited guesses. The per-IP limiter is not optional either — "no such account" has no row to count against and would otherwise be an unlimited guessing channel |
| Equal work for an unknown address | Argon2id takes tens of milliseconds and an index miss takes under one. Without a dummy verify, response time alone enumerates the staff register |
| Timing of the refusal is identical, and the wording is too | `INVALID_CREDENTIALS` for both branches. A different message is an account-discovery oracle wearing a UX decision |
| CSP written but shipped `-report-only` until `POSIFY_CSP=enforce` | A POS front end has inline styles from Tailwind, an inline theme script, a print stylesheet. Enforcing in one step is how a shop's tills go blank on a Tuesday morning, and a blank till is not a theoretical cost |
| Least-privilege runtime role, `CONNECTION LIMIT 40`, `statement_timeout 15 s`, `idle_in_transaction_session_timeout 30 s` | Injection reaching the app role can corrupt rows it may touch but cannot install a function. The timeouts are what stop one bad report from holding a lock the counter needs |
| Transactions retry only `40001` and `40P01` | Those two are provably safe to re-run. Retrying a constraint violation is how a double-charge looks like a success |
| `x-forwarded-for` used only as a bucket label, truncated | It is whatever the sender claimed unless a proxy we control rewrote it. Behind a reverse proxy this must read the proxy's value, or every per-IP bucket becomes unlimited buckets |

## Configuration

See `.env.example`. `npm run db:setup` writes a working `.env.local` with fresh secrets; the
validated variables are `DATABASE_URL`, `DATABASE_ADMIN_URL` (owner rights, migration runner
only), `POSIFY_PASSWORD_PEPPER` (≥32 chars), `POSIFY_APP_URL` (the one origin this deployment
answers to, must be https in production), and the two session lifetimes.
`NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` is Next's own variable and keeps encrypted action
closures valid across a restart of a self-hosted instance. `POSIFY_CSP` and `POSIFY_HSTS` are
read in `proxy.ts` directly, because that file must not import the env module and pull `pg`
into a bundle that has to stay small.

Validation is lazy and memoised: `next build` imports every route module, so a throw at
module scope would turn "no database configured" into a build failure that is
indistinguishable from "your code is broken". A missing secret now fails the request that
needs it and leaves the build alone.

## Verification

```powershell
npm run db:migrate; npm run db:seed      # once
npm run dev                              # verify needs a running app
npm run verify                           # 98 checks over real HTTP
npm run verify:money                     # 51 checks, SQL only, no server needed
npm run verify:screens                   # every route under /(app)/, fetched and classified
npm run db:maintenance                   # retention sweeps; add --dry-run to measure only
```

- **`verify` never starts or kills a server.** The app compares each request's Origin against
  `POSIFY_APP_URL`, so a verifier that booted its own copy on a spare port would be refused by
  the control under test: every request 403, a wall of green, nothing measured. It also should
  not be a script that kills processes on someone's machine.
- It spends sign-in attempts on purpose (five to establish identity, six more to prove a
  lockout) against a 10-per-minute-per-address budget, so it waits out 61 seconds twice.
  Sleeping is the honest fix; loosening the limiter "for the tests" means the number that
  protects the shop is never the number that is verified.
- Fixtures are permanent (`verify-*.verify.posify.invalid`, re-hashed each run) and teardown
  leaves `pos_audit_events` alone. See `db/README.md` → *Verification fixtures*.
- Money is asserted at the database, not at the API: `verify:money` extracts the shipped
  statement strings out of `services/sales.ts` and runs them, so the test cannot pass against
  a query that the application does not use.

Both suites run headless. `npm run build` and `npx tsc --noEmit --incremental false` remain
the compile gates; `tsconfig.tsbuildinfo` can replay stale diagnostics, so a clean answer
needs the flag.

## Migrating a screen off the demo collections

`/sales` and `/pos` are migrated; the other ~80 routes are not. The pattern is three files, and
the split is not ceremony — `cacheComponents: true` refuses to build when a page resolves
dynamic data
outside a `<Suspense>` boundary:

| File | Kind | Job |
| --- | --- | --- |
| `src/app/(app)/<screen>/page.tsx` | server, static shell | `<Suspense fallback={<Skeleton/>}><XScreen /></Suspense>`. No cookies, no database, no props that need them |
| `src/components/screens/<x>-screen.tsx` | server, dynamic | `currentPrincipal()` → `redirect('/sign-in')` when absent → call the DAL → map the DTO to the row shape → render the client table |
| `src/components/screens/<x>-table.tsx` | `"use client"` | the columns, the search string, the formatting. Receives plain serialisable rows |

Why each rule is there:

- **The columns stay in the client file.** `Column<T>` carries render functions and
  `sortValue`, and functions do not cross the server → client boundary. This is why the screen
  is two files rather than one big one.
- **Auth is re-checked in the dynamic component.** `src/proxy.ts` cannot see
  `app_sessions.revoked_at`, so a session killed since the page was opened must still fail
  here. The DAL call is the authorisation — `listSales` already separates the branch's rows
  from the caller's own — so nothing here repeats a permission name; the screen only turns the
  service's refusal into a panel instead of a stack trace.
- **Money is formatted from the decimal string.** `formatCurrency(amount: number)` is right for
  values already held as numbers; a `numeric(14,2)` total is not one. `sales-table.tsx` takes
  the currency symbol from `Intl` and groups the digits out of the string, so IEEE-754 never
  stands between the database and a receipt total. Sorting by `Number(row.total)` is fine —
  ordering is not arithmetic on the amount.
- **A create action is removed rather than left lying.** The old receipts screen had a dialog
  that wrote into a client-side collection; on a screen backed by `sales` the row would vanish
  on the next load. Creating a sale belongs on the till, and the till now posts there — which is
  the order this was done in on purpose: the write path existed and was verified before the
  screen that offers to make one was allowed to advertise the button.
- **One page, not everything.** 200 newest rows, keyset cursor and `hasMore` already in the
  DTO, so the "load earlier" affordance is wiring rather than a redesign.
- **Proof is headless.** `npm run verify` fetches the migrated page over HTTP with a real
  session and asserts that a sale rung seconds earlier appears in the markup *and* that the
  demo receipt prefix `SAL-0002…` does not. A green build whose screen still renders mock rows
  is the failure mode this check exists to catch.

What the next screen needs before it can follow: a DAL read (most resources have none yet) and
a DTO. That is the real cost of the remaining eighty — the read model, not the JSX.

### Why the till still loads demo terminals

`/pos` prices, stocks and records through the server, and every operation the counter needs has an
endpoint behind it now — twenty-one route modules under `/api/v1`, plus the two legacy reports
routes. The domain's demo rows were still **not** deleted, and that is deliberate: deleting them is
not a cleanup task, it is breaking seven modules that have nothing else to read. What is missing here
is a screen migration, not an API.

| Reader | Size | What it still does in the browser | Endpoint that already exists |
| --- | --- | --- | --- |
| `src/app/(app)/pos/setup/page.tsx` | 993 | `useCollection(posTerminalsStore)` renders and edits the tills | `GET`/`PATCH`/`POST /api/v1/pos/terminals` |
| `src/components/forms/pos-forms.tsx` | 1027 | imports `createTerminal`, `updateTerminal`, `setApprovalPin` from `lib/data/pos` — it writes a hashed-looking PIN into a client collection | `POST`/`PATCH …/terminals/:id`, `PUT …/terminals/:id/approval-pin` |
| `src/lib/data/pos-session.ts` | 465 | resolves the till, its register and the PIN locally | `pos/sign-in`, `pos/context`, `pos/shift/*` |
| `src/lib/data/relations.ts` | 319 | draws the "POS tills" section from the store | a DAL read over `pos_terminals`, which exists |
| `src/lib/data/printing.ts` | — | `terminalById()` for header text and print flags | `POST /api/v1/sales/:id/print` |
| `src/lib/data/returns.ts` | — | `terminalById()` on a client-side refund path that the server now owns | `GET`/`POST /api/v1/sales/:id/returns` |
| `src/components/print/printable.tsx` | — | `defaultTerminal()` for the printed header | the print DTO |

`lib/data/pos.ts` itself is 1171 lines: the store, the demo rows, and the client-side twins of
endpoints that now exist. It is the last thing standing between this domain and its deletion.

Four of those seven are modules other screens import, not the till itself, so a row deleted "because
`/pos` does not need it any more" would empty the setup screen and the POS section of the relations
browser while the till carried on looking correct. The rule this domain is being finished under:
**delete the rows in the same change that removes their last reader**, one reader group per change.

Genuinely unfinished here, as opposed to merely un-migrated:

- The stored terminal rules `require_approval`, `void_window_minutes`, `cash_out_limit`,
  `require_customer` and `customer_above` are configured, persisted, validated and returned — and
  **not enforced** by the sale, void or cash endpoints. A till can currently be set to forbid an
  unapproved override and then take one. That gap is stated rather than hidden, because the settings
  screen makes it look finished.
- A day close that **locks** a date. `/api/v1/pos/day` reports one; nothing marks a day immutable,
  and that is an owner decision with a table of its own.
- Loyalty and gift-card issuance, both blocked on decisions the shop has to make — see *Not real yet*.

## Adding an endpoint

1. Contract first: `contracts/<thing>.ts`. Anything the server can derive must not be a
   parameter — that is the whole contract.
2. Service in `lib/server/services/`, inside `withTransaction`, writing DTOs rather than rows.
   One business event = one transaction, audit row included.
3. Route: `apiRoute({ body, permission, idempotent, rate }, …)`. If the rule is finer than one
   permission, leave `permission` out and say why in a comment, as the two sales reads do.
4. Anything a client may retry gets `idempotent: true`, and the client derives the key from
   the intent (`charge:v1:${orderId}`), never from the attempt.
5. Money touched? Add the reconciliation to `verify:money` and the HTTP behaviour to `verify`,
   then run both.
6. New grant: add it to the catalogue in a migration, map it in `db-seed.mjs`, and put the
   name in `lib/permissions.ts` so the roles screen and the server cannot drift.
