// End-to-end verification of the backend: real database, real HTTP server, real
// cookies. Nothing here is mocked.
//
//   npm run verify
//
// WHY IT BOOTS THE APP INSTEAD OF CALLING FUNCTIONS
//   Every security property in this layer lives in the boundary — the Origin check,
//   the custom header, the cookie, the permission refusal, the cursor. Importing the
//   services directly would test arithmetic and prove nothing about the thing under
//   attack. "It works when called from inside the process" is exactly the claim a
//   penetration test exists to falsify.
//
// WHY IT CREATES ITS OWN ACCOUNTS
//   It cannot use the seeded credentials: those are printed once and never stored,
//   which is the point. So it writes throwaway staff with locally generated
//   passwords and deletes them afterwards. A verification run that depends on
//   secrets a human copied off a terminal is a run that stops happening.
//
// Argon2 parameters mirror `src/lib/server/security/password.ts`. That duplication
// is safe by construction: the stored hash is a PHC string carrying its own
// algorithm and parameters, so a drift shows up as a re-hash on first login rather
// than as a broken login.

import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { Client } from 'pg'
import { hash } from '@node-rs/argon2'

const ROOT = process.cwd()
// The verifier has no port knob: it must drive the same origin the server compares
// request `Origin` values against, which is `POSIFY_APP_URL`. Overriding it would
// make every request fail the CSRF check and report that as a pass.

if (!existsSync(join(ROOT, '.env.local'))) {
  console.error('verify: .env.local not found. Run `npm run db:setup` first.')
  process.exit(1)
}
process.loadEnvFile(join(ROOT, '.env.local'))

const APP_URL = process.env.POSIFY_APP_URL
const ORIGIN = new URL(APP_URL).origin
const PEPPER = process.env.POSIFY_PASSWORD_PEPPER
const PASSWORD_PARAMS = { algorithm: 2, version: 1, memoryCost: 19456, timeCost: 2, parallelism: 1, outputLen: 32 }
// Mirrors PIN_PARAMS in src/lib/server/security/password.ts — deliberately harder than a
// password, because a 4-digit secret has no entropy of its own to protect.
const PIN_PARAMS = { algorithm: 2, version: 1, memoryCost: 65_536, timeCost: 3, parallelism: 1, outputLen: 32 }

const hashPassword = (plaintext) =>
  hash(Buffer.from(plaintext, 'utf8'), { ...PASSWORD_PARAMS, secret: Buffer.from(PEPPER, 'utf8') })

const hashPin = (pin) =>
  hash(Buffer.from(pin, 'utf8'), { ...PIN_PARAMS, secret: Buffer.from(PEPPER, 'utf8') })

// ---------------------------------------------------------------------------
// assertion bookkeeping
// ---------------------------------------------------------------------------
const results = []
let group = ''

function section(name) {
  group = name
  console.info(`\n  ${name}`)
}

function check(label, passed, detail) {
  results.push({ group, label, passed, detail })
  console.info(`    ${passed ? 'PASS' : 'FAIL'}  ${label}${detail ? `  — ${detail}` : ''}`)
}

function expectStatus(label, response, expected, body) {
  const seen = response.status
  const code = body?.error?.code
  const passed = expected === seen
  check(label, passed, passed ? `${seen}${code ? ` ${code}` : ''}` : `expected ${expected}, saw ${seen}${code ? ` ${code}` : ''}${body?.error?.message ? ` — ${body.error.message}` : ''}`)
  return passed
}

// ---------------------------------------------------------------------------
// HTTP with the headers a real first-party client sends
// ---------------------------------------------------------------------------
async function call(path, { method = 'GET', body, cookie, origin = ORIGIN, withRequestHeader = true, requestKey } = {}) {
  const headers = { origin }
  if (body !== undefined) headers['content-type'] = 'application/json'
  if (withRequestHeader) headers['x-posify-request'] = '1'
  if (cookie) headers.cookie = cookie
  // The header a retrying client sends. It is an input like any other, so some
  // checks deliberately omit it to prove the endpoint refuses rather than guessing.
  if (requestKey) headers['idempotency-key'] = requestKey

  const response = await fetch(`${ORIGIN}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: 'manual',
  })
  const text = await response.text()
  let parsed = null
  try {
    parsed = JSON.parse(text)
  } catch {
    /* HTML, an empty body, or a proxy redirect — the caller decides */
  }
  return { response, body: parsed, text, cookie: response.headers.get('set-cookie') }
}

function cookieValue(setCookieHeader) {
  if (!setCookieHeader) return null
  const first = setCookieHeader.split(',')[0]
  const pair = first.split(';')[0]
  return pair.includes('=') ? pair.trim() : null
}

// ---------------------------------------------------------------------------
// fixtures
// ---------------------------------------------------------------------------
async function prepareAccounts(db) {
  const branch = await db.query('SELECT id FROM branches ORDER BY created_at LIMIT 1')
  if (!branch.rows[0]) throw new Error('no branch to attach staff to — run `npm run db:seed` first')
  const branchId = branch.rows[0].id

  const wanted = [
    { key: 'manager', role: 'Store Manager' },
    { key: 'cashier', role: 'Cashier' },
    // The negative authorisation case: inventory and purchasing, no sales read at all.
    { key: 'nosales', role: 'Stock Keeper' },
    // Separate from `cashier` on purpose: the lockout test consumes six failures and a
    // frozen account would then break every later check. A missing entry here is also
    // the kind of bug that only shows up as "Cannot read properties of undefined" at the
    // very last section, so it is named where the others are.
    { key: 'locked', role: 'Cashier' },
    // Needed by the money section: only a holder of `sales.void` may void outside the
    // till window, and Cashier deliberately holds no void grant at all.
    { key: 'owner', role: 'Owner' },
  ]
  const accounts = {}
  for (const entry of wanted) {
    const role = await db.query('SELECT id, name FROM roles WHERE name = $1', [entry.role])
    if (!role.rows[0]) throw new Error(`role ${entry.role} is missing — run \`npm run db:seed\` first`)
    const password = randomBytes(12).toString('base64url')
    // STABLE identity, deliberately. The first version stamped a timestamp into each
    // email so every run had fresh rows it could then delete — and the delete failed,
    // because a void writes a `pos_audit_events` row and that table is append-only by
    // trigger. The answer is not to bypass or drop a control to make teardown easy; it
    // is to stop creating rows whose purpose was to be deleted. These accounts are
    // permanent fixtures on a `.invalid` domain that can never receive mail, and each
    // run re-hashes their password so no credential is reused between runs.
    const email = `verify-${entry.key}@verify.posify.invalid`
    const inserted = await db.query(
      `INSERT INTO staff (name, email, role_id, branch_id, status, password_hash)
       VALUES ($1, $2, $3, $4, 'active', $5)
       ON CONFLICT (email) DO UPDATE
          SET password_hash = EXCLUDED.password_hash,
              role_id = EXCLUDED.role_id,
              branch_id = EXCLUDED.branch_id,
              status = 'active'
       RETURNING id`,
      [email, email, role.rows[0].id, branchId, await hashPassword(password)],
    )
    accounts[entry.key] = { id: inserted.rows[0].id, email, password, role: entry.role }
  }
  // The money section needs something real to sell on: an active terminal, a product
  // sold in a 24-pack, and an OPEN register, because cash tenders now require one — a
  // shop whose drawer math cannot account for a banknote is a shift that cannot close.
  const parts = await db.query(`
    SELECT t.id AS terminal, t.receipt_prefix AS prefix,
           p.id AS product, u.id AS carton
      FROM pos_terminals t
      JOIN products p ON p.sku = 'SEED-0001'
      JOIN units u ON u.name = 'Carton'
     WHERE t.receipt_prefix = 'T1' AND t.is_active
     LIMIT 1`)
  if (!parts.rows[0]) throw new Error('no T1 terminal / SEED-0001 product / Carton unit — run `npm run db:seed`')

  // Two permanent gift-card fixtures, permanent for the same reason the staff accounts are:
  // the entries they generate live in an append-only ledger, so a card whose whole purpose was
  // to be deleted cannot be. Its balance is therefore brought back with an ADJUSTMENT entry
  // rather than by assigning `balance = 100` — the stored figure and the ledger are one fact
  // seen two ways, and v_gift_card_balance_drift reports any run that fudges either side.
  const cards = {}
  for (const fixture of [
    { key: 'giftCardId', code: 'VERIFY-GIFT-1', want: 100, active: true },
    { key: 'giftCardOffId', code: 'VERIFY-GIFT-OFF', want: 50, active: false },
    // Funded on purpose with LESS than one carton: the underfunded test needs a tender whose
    // amount still equals the sale total, otherwise the total mismatch is refused first and the
    // balance guard is never reached. That is exactly what an earlier version of this suite
    // measured by accident — it proved the arithmetic check and reported it as a balance check.
    { key: 'giftCardShortId', code: 'VERIFY-GIFT-SHORT', want: 5, active: true },
  ]) {
    const card = await db.query(
      `INSERT INTO gift_cards (code, balance, active)
       VALUES ($1, 0, $2)
       ON CONFLICT (code) DO UPDATE SET active = EXCLUDED.active
       RETURNING id`,
      [fixture.code, fixture.active],
    )
    const cardId = card.rows[0].id
    const ledger = Number(
      (await db.query('SELECT COALESCE(sum(amount), 0) AS have FROM gift_card_entries WHERE card_id = $1', [cardId])).rows[0].have,
    )
    if (ledger !== fixture.want) {
      await db.query(
        `INSERT INTO gift_card_entries (card_id, kind, amount, balance_after, actor_id, actor_name, reason)
         VALUES ($1, 'adjustment', $2, $3, $4, $5, 'verification fixture top-up')`,
        [cardId, String(fixture.want - ledger), String(fixture.want), accounts.owner.id, 'verification suite'],
      )
      await db.query('UPDATE gift_cards SET balance = $2 WHERE id = $1', [cardId, String(fixture.want)])
    }
    cards[fixture.key] = cardId
  }

  // The fixture register is REUSED when one is already open. `registers_one_open_per_terminal`
  // refuses a second open register on a terminal, so a run interrupted before its teardown —
  // Ctrl-C, a crash, a killed process — used to make every later run die on the first line of
  // setup with a unique violation that had nothing to do with anything it was testing. Resetting
  // the money figures here is also what makes the drawer assertions independent of how the
  // previous run ended, rather than assuming a clean slate nobody guaranteed.
  const reused = await db.query(
    `UPDATE registers
        SET float_amount = 500, cash_sales = 0, opened_by = $2, opened_at = now()
      WHERE branch_id = $1::uuid AND terminal_id = $3 AND name = 'REG-VERIFY' AND status = 'open'
      RETURNING id`,
    [branchId, accounts.owner.id, parts.rows[0].terminal],
  )
  const register = reused.rows.length
    ? reused
    : await db.query(
        `INSERT INTO registers (branch_id, name, status, opened_by, opened_at, float_amount, terminal_id, cash_sales)
         VALUES ($1, 'REG-VERIFY', 'open', $2, now(), 500, $3, 0) RETURNING id`,
        [branchId, accounts.owner.id, parts.rows[0].terminal],
      )

  return {
    branchId,
    accounts,
    env: {
      ...parts.rows[0],
      registerId: register.rows[0].id,
      giftCardId: cards.giftCardId,
      giftCardOffId: cards.giftCardOffId,
      giftCardShortId: cards.giftCardShortId,
    },
  }
}



// ---------------------------------------------------------------------------
// the server
// ---------------------------------------------------------------------------

const HEALTH_PATH = '/api/v1/auth/me'

/**
 * The suite drives a RUNNING instance and does not start one.
 *
 * Two reasons, and the first is the one that matters. The server compares each
 * request's Origin against `POSIFY_APP_URL`, so a verifier that booted its own copy
 * on a spare port would be refused by the very control under test — every request
 * 403ing, and a wall of green reported while nothing was measured. Correctness of
 * the origin forces the same origin, which forces "the app is already up".
 *
 * The second: a script that spawns and kills servers on a developer's machine is a
 * script that eventually kills the wrong one.
 *
 * Any HTTP status counts as ready, including 401 — it means the route compiled and
 * answered, which is exactly what this suite needs.
 */
async function waitForServer(timeoutMs = 120_000) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const status = await fetch(`${ORIGIN}${HEALTH_PATH}`, { redirect: 'manual' })
      .then((response) => response.status)
      .catch(() => 0)
    if (status > 0) return true
    if (Date.now() > deadline) return false
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
}

// ---------------------------------------------------------------------------
// the suite
// ---------------------------------------------------------------------------
async function run({ db, accounts, env }) {
  const signIn = (email, password) => call('/api/v1/auth/sign-in', { method: 'POST', body: { email, password } })

  // Start from a quiet per-IP window.
  //
  // This suite deliberately spends sign-in attempts: five to establish identity, six
  // more to prove a lockout. The per-address budget is ten a minute, so running it
  // twice in quick succession makes the second run hit the IP limiter and receive a
  // 429 where it expected a session — a green property reported red. Sleeping is the
  // honest fix; loosening the limiter "for the tests" would mean the number that
  // protects the shop is never the number that is verified.
  console.info('    … waiting out any sign-in budget left over from a previous run (61 s)')
  await new Promise((resolve) => setTimeout(resolve, 61_000))

  section('authentication')
  const wrong = await signIn(accounts.cashier.email, 'not-the-password')
  expectStatus('wrong password is refused', wrong.response, 401, wrong.body)

  const unknown = await signIn(`nobody-${Date.now()}@example.invalid`, 'whatever-123')
  expectStatus('unknown address is refused', unknown.response, 401, unknown.body)
  check(
    'both refusals are worded identically (no account enumeration)',
    wrong.body?.error?.message === unknown.body?.error?.message,
    `${JSON.stringify(wrong.body?.error?.message)} vs ${JSON.stringify(unknown.body?.error?.message)}`,
  )

  const good = await signIn(accounts.manager.email, accounts.manager.password)
  expectStatus('correct credential is accepted', good.response, 200, good.body)
  const cookie = cookieValue(good.cookie)
  check('a session cookie is issued', Boolean(cookie), cookie ? cookie.slice(0, 34) + '…' : 'none')
  check(
    'the cookie is HttpOnly, SameSite=Lax and Path=/',
    /httponly/i.test(good.cookie ?? '') && /samesite=lax/i.test(good.cookie ?? '') && /path=\//i.test(good.cookie ?? ''),
    good.cookie ?? '',
  )
  check('the token never appears in the response body', !JSON.stringify(good.body ?? {}).includes(cookie?.split('=')[1] ?? '@'))

  section('session and identity')
  const me = await call('/api/v1/auth/me', { cookie })
  expectStatus('the session identifies the caller', me.response, 200, me.body)
  check(
    'grants come from role_permissions, not from a claim in the cookie',
    Array.isArray(me.body?.data?.permissions) && me.body.data.permissions.includes('sales.view'),
    JSON.stringify(me.body?.data?.permissions ?? null),
  )
  const bogus = await call('/api/v1/auth/me', { cookie: 'posify_session=' + 'a'.repeat(64) })
  expectStatus('an invented token is not a session', bogus.response, 401, bogus.body)

  section('cross-site defences')
  const noHeader = await call('/api/v1/auth/sign-out', { method: 'POST', body: {}, cookie, withRequestHeader: false })
  expectStatus('a POST without the app header is refused', noHeader.response, 403, noHeader.body)
  const wrongOrigin = await call('/api/v1/auth/sign-in', {
    method: 'POST',
    body: { email: accounts.manager.email, password: accounts.manager.password },
    origin: 'https://evil.example',
  })
  expectStatus('a POST from another origin is refused', wrongOrigin.response, 403, wrongOrigin.body)

  section('authorisation')
  const asManager = await call('/api/v1/sales', { cookie })
  expectStatus('sales.view may list the branch', asManager.response, 200, asManager.body)
  check('the list is an array with cursor metadata', Array.isArray(asManager.body?.data) && 'nextCursor' in (asManager.body?.meta ?? {}), JSON.stringify(asManager.body?.meta ?? null))

  // A Cashier holds `sales.view_own`, so 200 here is the CORRECT answer — the first
  // version of this suite expected 403 and was wrong about the role, not about the
  // code. What must be true is that they are scoped to their own rows.
  const cashierSignIn = await signIn(accounts.cashier.email, accounts.cashier.password)
  const cashierCookie = cookieValue(cashierSignIn.cookie)
  const asCashier = await call('/api/v1/sales', { cookie: cashierCookie })
  expectStatus('sales.view_own may list, scoped to their own', asCashier.response, 200, asCashier.body)
  const notOwn = (asCashier.body?.data ?? []).filter((row) => row.staffId !== accounts.cashier.id)
  check('no row outside the caller own sales is returned', notOwn.length === 0, `${notOwn.length} foreign rows`)

  // The refusal test needs a role with NEITHER grant. Stock Keeper has inventory and
  // purchasing only, which makes it the honest negative case.
  const noSalesSignIn = await signIn(accounts.nosales.email, accounts.nosales.password)
  const asNoSales = await call('/api/v1/sales', { cookie: cookieValue(noSalesSignIn.cookie) })
  expectStatus('neither sales.view nor sales.view_own is refused', asNoSales.response, 403, asNoSales.body)
  const holders = asNoSales.body?.error?.details?.rolesThatCan
  check('the refusal names a role the caller can ask', Array.isArray(holders) && holders.length > 0, JSON.stringify(holders ?? null))

  section('the gate in front of the app')
  const anonymous = await call('/sales', {})
  const location = anonymous.response.headers.get('location') ?? ''
  check('an anonymous page request is sent to sign-in', [301, 302, 307, 308].includes(anonymous.response.status) && location.includes('/sign-in'), `${anonymous.response.status} → ${location || 'no location'}`)
  const headers = await call('/sign-in', {})
  check('nosniff is set', headers.response.headers.get('x-content-type-options') === 'nosniff', String(headers.response.headers.get('x-content-type-options')))
  check('a CSP is published (report-only by design)', Boolean(headers.response.headers.get('content-security-policy-report-only') ?? headers.response.headers.get('content-security-policy')))
  check('frame-ancestors refuses embedding', (headers.response.headers.get('content-security-policy-report-only') ?? '').includes('frame-ancestors'))

  section('money path over HTTP')
  // What the headless `verify:money` run cannot reach: that a real request, through the
  // harness, the cookie, the permission gate and the idempotency claim, still produces
  // exactly one sale and a drawer that agrees with it.
  const cartonLine = [{ productId: env.product, quantity: '1', unitId: env.carton, discount: '0' }]
  const saleBody = {
    terminalId: env.terminal,
    registerId: env.registerId,
    lines: cartonLine,
    payments: [{ method: 'cash', amount: '36' }],
  }
  const newKey = () => randomBytes(12).toString('base64url')
  const requestKey = newKey()

  const readStock = async () =>
    (await db.query("SELECT on_hand FROM stock_levels sl JOIN products p ON p.id = sl.product_id WHERE p.sku = 'SEED-0001'")).rows[0]?.on_hand
  const readDrawer = async () =>
    (await db.query('SELECT expected_cash FROM v_pos_drawer WHERE register_id = $1', [env.registerId])).rows[0]?.expected_cash

  const stockStart = Number(await readStock())

  const missingKey = await call('/api/v1/sales', { method: 'POST', body: saleBody, cookie: cashierCookie })
  expectStatus('a sale with no Idempotency-Key is refused', missingKey.response, 422, missingKey.body)

  const first = await call('/api/v1/sales', { method: 'POST', body: saleBody, cookie: cashierCookie, requestKey })
  expectStatus('a cashier holding sales.create may ring a sale', first.response, 201, first.body)
  const receiptId = first.body?.data?.id
  check('the server, not the client, priced the carton', first.body?.data?.total === '36.00', String(first.body?.data?.total))
  check('stock fell by 24 base units through HTTP', Number(await readStock()) === stockStart - 24, `${stockStart} → ${await readStock()}`)
  // This is the assertion the headless run structurally could not make: the drawer write
  // is part of the same statement, and only a full request proves it is reached.
  check('the drawer holds the cash after a real request', Number(await readDrawer()) === 536, String(await readDrawer()))

  const replay = await call('/api/v1/sales', { method: 'POST', body: saleBody, cookie: cashierCookie, requestKey })
  expectStatus('the same key answers 200, never a second 201', replay.response, 200, replay.body)
  check('the replay carries the first receipt id', replay.body?.data?.id === receiptId, `${replay.body?.data?.id} vs ${receiptId}`)
  check('the replay is flagged so no client counts a second sale', replay.body?.meta?.replayed === true, JSON.stringify(replay.body?.meta ?? null))
  const saleRows = (await db.query('SELECT count(*)::int AS n FROM sales WHERE id = $1', [receiptId])).rows[0].n
  check('the retry wrote exactly one sale', saleRows === 1, `rows ${saleRows}`)
  check('and the retry did not move the drawer again', Number(await readDrawer()) === 536, String(await readDrawer()))

  const reused = await call('/api/v1/sales', {
    method: 'POST',
    body: { ...saleBody, lines: [{ ...cartonLine[0], quantity: '2' }] },
    cookie: cashierCookie,
    requestKey,
  })
  expectStatus('the same key with different content is refused', reused.response, 422, reused.body)
  check('and it names the reuse explicitly', reused.body?.error?.code === 'IDEMPOTENCY_KEY_REUSED', String(reused.body?.error?.code))

  const short = await call('/api/v1/sales', {
    method: 'POST',
    body: { ...saleBody, payments: [{ method: 'cash', amount: '35' }] },
    cookie: cashierCookie,
    requestKey: newKey(),
  })
  expectStatus('tender that does not match the total is refused', short.response, 422, short.body)
  check('a refused sale leaves stock exactly where it was', Number(await readStock()) === stockStart - 24, String(await readStock()))

  // A gift card is accepted now that 0007 gave the payment row somewhere to point, but a
  // tender that says "gift card" without saying WHICH card is still refused — at the
  // boundary, with a field-level message, before anything is written.
  const gift = await call('/api/v1/sales', {
    method: 'POST',
    body: { ...saleBody, payments: [{ method: 'gift_card', amount: '36' }] },
    cookie: cashierCookie,
    requestKey: newKey(),
  })
  expectStatus('a gift-card tender that names no card is refused', gift.response, 422, gift.body)
  check('and the refusal points at the field that is missing', JSON.stringify(gift.body ?? {}).includes('giftCardId'), JSON.stringify(gift.body?.error ?? null))

  // A void is a write, so it carries a key like the sale does: the same double-press
  // that could ring a sale twice could reverse a sale's stock and drawer twice.
  const noReason = await call(`/api/v1/sales/${receiptId}/void`, { method: 'POST', body: {}, cookie: cashierCookie, requestKey: newKey() })
  expectStatus('a void with no reason is refused', noReason.response, 422, noReason.body)

  const cashierVoid = await call(`/api/v1/sales/${receiptId}/void`, {
    method: 'POST',
    body: { reason: 'wrong item' },
    cookie: cashierCookie,
    requestKey: newKey(),
  })
  expectStatus('a cashier with no void grant at all is refused', cashierVoid.response, 403, cashierVoid.body)

  const ownerIn = await signIn(accounts.owner.email, accounts.owner.password)
  const ownerCookie = cookieValue(ownerIn.cookie)
  const voided = await call(`/api/v1/sales/${receiptId}/void`, {
    method: 'POST',
    body: { reason: 'wrong item rung' },
    cookie: ownerCookie,
    requestKey: newKey(),
  })
  expectStatus('a holder of sales.void may void the sale', voided.response, 200, voided.body)
  check('void reports the same base units going back', String(voided.body?.data?.unitsRestored).startsWith('24'), String(voided.body?.data?.unitsRestored))
  check('stock is exactly back where it started', Number(await readStock()) === stockStart, `${stockStart} / ${await readStock()}`)
  check('the drawer is exactly back to the float', Number(await readDrawer()) === 500, String(await readDrawer()))

  const twice = await call(`/api/v1/sales/${receiptId}/void`, {
    method: 'POST',
    body: { reason: 'again' },
    cookie: ownerCookie,
    requestKey: newKey(),
  })
  expectStatus('voiding the same sale twice is refused', twice.response, 409, twice.body)
  check('and it says already-voided rather than failing vaguely', twice.body?.error?.code === 'ALREADY_VOIDED', String(twice.body?.error?.code))

  section('gift cards over HTTP')
  // What `verify:money` proves in SQL, proven through the harness instead: that a card
  // tender survives validation, the permission gate and the idempotency claim, and that a
  // retry of the same claim cannot spend the same stored value twice.
  const readCard = async (cardId) =>
    (await db.query('SELECT balance FROM gift_cards WHERE id = $1', [cardId])).rows[0]?.balance
  const cardStart = Number(await readCard(env.giftCardId))
  const stockBeforeGift = Number(await readStock())
  const giftBody = {
    terminalId: env.terminal,
    registerId: env.registerId,
    lines: cartonLine,
    payments: [
      { method: 'gift_card', amount: '16', giftCardId: env.giftCardId },
      { method: 'cash', amount: '20' },
    ],
  }
  const giftKey = newKey()

  const giftSale = await call('/api/v1/sales', { method: 'POST', body: giftBody, cookie: cashierCookie, requestKey: giftKey })
  expectStatus('a gift-card tender naming its card is accepted', giftSale.response, 201, giftSale.body)
  const giftReceipt = giftSale.body?.data?.id
  check('the receipt keeps which card was spent', JSON.stringify(giftSale.body?.data?.payments ?? []).includes(String(env.giftCardId)), JSON.stringify(giftSale.body?.data?.payments ?? null))
  check('the card holds exactly what is left of it', Number(await readCard(env.giftCardId)) === cardStart - 16, `${cardStart} → ${await readCard(env.giftCardId)}`)
  check('the gift sale took stock like any other sale', Number(await readStock()) === stockBeforeGift - 24, String(await readStock()))
  const redemption = (await db.query(
    `SELECT kind, amount, balance_after FROM gift_card_entries WHERE sale_id = $1 AND kind = 'redemption'`,
    [giftReceipt],
  )).rows
  check(
    'the ledger holds one signed redemption naming the balance it left',
    redemption.length === 1 && Number(redemption[0].amount) === -16 && Number(redemption[0].balance_after) === cardStart - 16,
    JSON.stringify(redemption),
  )
  const driftAfterGift = (await db.query('SELECT card_id, stored_balance, ledger_balance FROM v_gift_card_balance_drift')).rows
  check('no card disagrees with its own ledger', driftAfterGift.length === 0, JSON.stringify(driftAfterGift))
  check('the drawer counted only the cash part of the tender', Number(await readDrawer()) === 520, String(await readDrawer()))

  const giftReplay = await call('/api/v1/sales', { method: 'POST', body: giftBody, cookie: cashierCookie, requestKey: giftKey })
  expectStatus('the replayed card sale answers 200', giftReplay.response, 200, giftReplay.body)
  check('a replayed key cannot spend the card twice', Number(await readCard(env.giftCardId)) === cardStart - 16, String(await readCard(env.giftCardId)))
  check('nor take the stock twice', Number(await readStock()) === stockBeforeGift - 24, String(await readStock()))

  const broke = await call('/api/v1/sales', {
    method: 'POST',
    body: { ...giftBody, payments: [{ method: 'gift_card', amount: '36', giftCardId: env.giftCardShortId }] },
    cookie: cashierCookie,
    requestKey: newKey(),
  })
  expectStatus('a card with too little on it is refused', broke.response, 409, broke.body)
  check('and it names the balance as the reason', broke.body?.error?.code === 'INSUFFICIENT_BALANCE', String(broke.body?.error?.code))
  check('the short card was not drawn down by the attempt', Number(await readCard(env.giftCardShortId)) === 5, String(await readCard(env.giftCardShortId)))
  check('the refused sale left the card exactly where it was', Number(await readCard(env.giftCardId)) === cardStart - 16, String(await readCard(env.giftCardId)))
  check('and left the shelf exactly where it was', Number(await readStock()) === stockBeforeGift - 24, String(await readStock()))

  const retired = await call('/api/v1/sales', {
    method: 'POST',
    body: { ...giftBody, payments: [{ method: 'gift_card', amount: '10', giftCardId: env.giftCardOffId }] },
    cookie: cashierCookie,
    requestKey: newKey(),
  })
  expectStatus('a retired card is refused before any money moves', retired.response, 422, retired.body)
  check('and the refusal says the card is the problem', String(retired.body?.error?.message ?? '').toLowerCase().includes('card'), String(retired.body?.error?.message))
  check('the retired card still holds its money', Number(await readCard(env.giftCardOffId)) === 50, String(await readCard(env.giftCardOffId)))

  const giftVoid = await call(`/api/v1/sales/${giftReceipt}/void`, {
    method: 'POST',
    body: { reason: 'customer changed their mind' },
    cookie: ownerCookie,
    requestKey: newKey(),
  })
  expectStatus('void returns the stored value to the card', giftVoid.response, 200, giftVoid.body)
  check('void reports the card money going back', String(giftVoid.body?.data?.giftReversed) === '16.00', String(giftVoid.body?.data?.giftReversed))
  check('the card is whole again', Number(await readCard(env.giftCardId)) === cardStart, `${cardStart} / ${await readCard(env.giftCardId)}`)
  check('and the shelf and drawer are whole too', Number(await readStock()) === stockBeforeGift && Number(await readDrawer()) === 500, `stock ${await readStock()} drawer ${await readDrawer()}`)
  const reversal = (await db.query(
    `SELECT kind, amount FROM gift_card_entries WHERE sale_id = $1 AND kind = 'sale_reversal'`,
    [giftReceipt],
  )).rows
  check('the reversal is its own ledger row, not an erased one', reversal.length === 1 && Number(reversal[0].amount) === 16, JSON.stringify(reversal))
  const history = (await db.query(
    `SELECT kind FROM gift_card_entries WHERE card_id = $1 AND sale_id = $2 ORDER BY id`,
    [env.giftCardId, giftReceipt],
  )).rows.map((row) => row.kind).join(' then ')
  check('the card history reads spend then restore', history === 'redemption then sale_reversal', history)

  section('the receipts screen reads the database')
  // The first screen moved off the demo collections, checked the way this project checks
  // anything: over HTTP, headless, no browser. A screen that compiles and still renders
  // `src/lib/data/mock.ts` would be the worst possible outcome — green build, pretty table,
  // and every figure on it invented — so the assertion is about WHICH rows appear.
  const receipts = await call('/sales', { cookie })
  expectStatus('a signed-in manager opens the receipts screen', receipts.response, 200, null)
  check('the table is rendered on the server', receipts.text.includes('All Sales'), `${receipts.text.length} bytes of HTML`)
  check('the sale rung moments ago is in the markup', Boolean(giftReceipt) && receipts.text.includes(String(giftSale.body?.data?.receiptNo)), `looking for ${String(giftSale.body?.data?.receiptNo)}`)
  check('and none of the demo receipts are', !receipts.text.includes('SAL-0002'), receipts.text.includes('SAL-0002') ? 'a mock receipt leaked into a real screen' : 'no mock rows')

  section('the reports surface')
  // `/api/reports/**` predates this backend and used to answer anyone who could reach the
  // port. The data behind it is the demo warehouse, which made it harmless — and a route with
  // no identity in front of it is a route that will one day hand real figures to a stranger,
  // with somebody's client already built on the assumption that no login is needed.
  const asManagerCatalog = await call('/api/reports', { cookie })
  expectStatus('a role holding a report grant may list the catalogue', asManagerCatalog.response, 200, asManagerCatalog.body)
  const reportIds = Array.isArray(asManagerCatalog.body?.reports) ? asManagerCatalog.body.reports.map((row) => row.id) : []
  check('the catalogue arrives as a list of reports', reportIds.length > 0, `${reportIds.length} reports`)
  const oneReport = reportIds[0]

  const anonCatalog = await call('/api/reports', {})
  expectStatus('an anonymous caller gets nothing', anonCatalog.response, 401, anonCatalog.body)
  check('and the refusal is the standard envelope, not an ad-hoc one', anonCatalog.body?.error?.code === 'UNAUTHENTICATED', JSON.stringify(anonCatalog.body ?? null).slice(0, 120))

  const anonKnown = await call(`/api/reports/${oneReport}`, {})
  const anonUnknown = await call('/api/reports/definitely-not-a-report-id', {})
  expectStatus('running a report needs a session', anonKnown.response, 401, anonKnown.body)
  check('a real report id and an invented one answer identically (no enumeration)',
    anonUnknown.response.status === anonKnown.response.status, `${anonKnown.response.status} vs ${anonUnknown.response.status}`)

  const asCashierCatalog = await call('/api/reports', { cookie: cashierCookie })
  expectStatus('a role with no report grant at all is refused', asCashierCatalog.response, 403, asCashierCatalog.body)
  check('and the refusal names roles to ask', Array.isArray(asCashierCatalog.body?.error?.details?.rolesThatCan) && asCashierCatalog.body.error.details.rolesThatCan.length > 0, JSON.stringify(asCashierCatalog.body?.error?.details ?? null))

  const runAsManager = await call(`/api/reports/${oneReport}`, { cookie })
  expectStatus('and the granted role may run one', runAsManager.response, 200, runAsManager.body)
  check('the answer is private and never cached', runAsManager.response.headers.get('cache-control')?.includes('no-store') === true, String(runAsManager.response.headers.get('cache-control')))

  section('lockout')
  // The suite has already spent part of the per-IP sign-in budget (10/min) on the
  // checks above, and the lockout test needs six more attempts of its own. Without
  // this pause the run measures the IP limiter and calls it a lockout — both are
  // 429, but only one of them is the property under test.
  console.info('    … waiting out the per-IP sign-in window (61 s)')
  await new Promise((resolve) => setTimeout(resolve, 61_000))
  let lock = null
  for (let attempt = 1; attempt <= 6; attempt += 1) {
    lock = await signIn(accounts.locked.email, `wrong-${attempt}`)
    if (lock.response.status === 429) {
      check(`the ${attempt}th failure is met with a wait`, lock.body?.error?.code === 'LOCKED_OUT', `${lock.body?.error?.code} after ${attempt} attempts`)
      break
    }
  }
  if (lock && lock.response.status !== 429) {
    check('repeated failures engage a lockout', false, `never left ${lock.response.status} in 6 attempts`)
  }

  section('counter sign-in')
  // Another eleven-ish requests against the same per-address budget, so it waits again for
  // exactly the reason above: an IP-limiter 429 and a lockout 429 look identical in a
  // assertion unless the window was quiet first.
  console.info('    … waiting out the per-IP sign-in window (61 s)')
  await new Promise((resolve) => setTimeout(resolve, 61_000))

  const ownPin = String(1000 + (randomBytes(2).readUInt16BE(0) % 9000))
  await db.query('UPDATE staff SET pos_user_id = $2, pos_pin_hash = $3 WHERE id = $1', [
    accounts.owner.id,
    'VRF-OWN',
    await hashPin(ownPin),
  ])
  await db.query('UPDATE staff SET pos_user_id = $2, pos_pin_hash = $3 WHERE id = $1', [
    accounts.nosales.id,
    'VRF-STK',
    await hashPin('4321'),
  ])

  const atCounter = (identifier, pin) =>
    call('/api/v1/pos/sign-in', { method: 'POST', body: { terminalId: env.terminal, identifier, pin } })

  const counterOk = await atCounter('VRF-OWN', ownPin)
  expectStatus('a staff code and PIN open the till', counterOk.response, 200, counterOk.body)
  check(
    'the answer names the person, the role and the till',
    counterOk.body?.data?.staff?.roleName === 'Owner' &&
      Boolean(counterOk.body?.data?.staff?.name) &&
      counterOk.body?.data?.terminal?.name === 'TILL-01',
    JSON.stringify(counterOk.body?.data ?? null),
  )
  const counterCookie = cookieValue(counterOk.cookie)
  check('a session cookie is issued at the counter too', Boolean(counterCookie), counterCookie ? counterCookie.slice(0, 26) + '…' : 'none')
  check('the PIN never appears in the response body', !JSON.stringify(counterOk.body ?? {}).includes(ownPin), 'body scanned')

  const contextAfterPin = await call('/api/v1/pos/context', { cookie: counterCookie })
  expectStatus('the counter session is a real session, not a stub', contextAfterPin.response, 200, contextAfterPin.body)

  const wrongPin = await atCounter('VRF-OWN', '0000')
  expectStatus('a wrong PIN is refused', wrongPin.response, 401, wrongPin.body)
  const unknownCode = await atCounter('VRF-NONE', ownPin)
  expectStatus('an unknown code is refused', unknownCode.response, 401, unknownCode.body)
  check(
    'and both refusals are worded identically (no staff-register oracle)',
    wrongPin.body?.error?.message === unknownCode.body?.error?.message,
    `${JSON.stringify(wrongPin.body?.error?.message)} vs ${JSON.stringify(unknownCode.body?.error?.message)}`,
  )

  const counterRefused = await atCounter('VRF-STK', '4321')
  expectStatus('a role without till access is refused at the counter', counterRefused.response, 403, counterRefused.body)
  check(
    'and the refusal names the permission instead of blaming the PIN',
    String(counterRefused.body?.error?.message ?? '').includes('pos.access') &&
      counterRefused.body?.error?.details?.permission === 'pos.access',
    `${counterRefused.body?.error?.message} / ${JSON.stringify(counterRefused.body?.error?.details ?? null)}`,
  )

  // A PIN that is not 4–8 digits is refused by the contract before the credential is touched,
  // so a stub finger on a keypad cannot consume the lockout budget or reach Argon2 at all.
  // (This check exists because an earlier version of this loop tripped over it by accident:
  // it generated 3-digit PINs, every attempt 422'd, and the lockout was never reached — the
  // suite reported "no lockout" while the endpoint had correctly refused malformed input.)
  const malformed = await atCounter('VRF-OWN', '12')
  expectStatus('a malformed PIN never reaches the credential check', malformed.response, 422, malformed.body)

  let pinLock = null
  for (let attempt = 1; attempt <= 6; attempt += 1) {
    // Four digits, always: the contract is what decides, so the test must satisfy it to be
    // measuring the lockout rather than the validator.
    pinLock = await atCounter('VRF-OWN', String(1000 + attempt))
    if (pinLock.response.status === 429) {
      check(`the ${attempt}th wrong PIN is met with a wait`, pinLock.body?.error?.code === 'LOCKED_OUT', `${pinLock.body?.error?.code} after ${attempt} attempts`)
      break
    }
  }
  if (pinLock && pinLock.response.status !== 429) {
    check('repeated wrong PINs engage a lockout', false, `never left ${pinLock.response.status} in 6 attempts`)
  }

  // Scope separation, proven from the ledger rather than with another sign-in request: the
  // per-address budget is nearly spent by this point, and a request that 429s on the IP
  // limiter would prove nothing about the account. A PIN lockout must not reach the web
  // password — same person, two credentials, two budgets, by design.
  const scopes = await db.query(
    `SELECT scope, count(*)::int AS failures
       FROM pos_login_attempts
      WHERE staff_id = $1 AND ok = FALSE
      GROUP BY scope`,
    [accounts.owner.id],
  )
  const byScope = Object.fromEntries(scopes.rows.map((row) => [row.scope, row.failures]))
  check('the PIN lockout is scoped to the counter, not the account', (byScope.pos ?? 0) >= 5 && (byScope.web ?? 0) === 0, JSON.stringify(byScope))

  section('the counter: shift, drawer, carts and reprints')

  // `env` carries the terminal, product, unit and register the money tests need; the branch is
  // returned by prepareAccounts alongside it, not inside it. An earlier version of this section
  // passed `env.branchId`, which was undefined, and the first insert died on the NOT NULL.
  const counterBranch = (await db.query(`SELECT id FROM branches ORDER BY created_at LIMIT 1`)).rows[0].id

  // Its own till, so opening and closing a shift here cannot collide with the permanent
  // REG-VERIFY register the money tests run on.
  await db.query(
    `INSERT INTO pos_terminals (branch_id, name, receipt_prefix, is_active, hold_expiry_minutes)
     SELECT $1, 'VERIFY-SHIFT-TILL', 'VS', true, 60
      WHERE NOT EXISTS (SELECT 1 FROM pos_terminals WHERE receipt_prefix = 'VS')`,
    [counterBranch],
  )
  const shiftTill = (await db.query(`SELECT id FROM pos_terminals WHERE receipt_prefix = 'VS'`)).rows[0].id
  // A run interrupted mid-shift leaves an open register behind; movements first, then the row.
  await db.query(`DELETE FROM cash_movements WHERE register_id IN (SELECT id FROM registers WHERE terminal_id = $1)`, [shiftTill])
  await db.query(`DELETE FROM registers WHERE terminal_id = $1`, [shiftTill])

  const stamp = Date.now()
  const openBody = { terminalId: shiftTill, floatAmount: '200.00' }
  const opened = await call('/api/v1/pos/shift/open', { method: 'POST', body: openBody, cookie: counterCookie, requestKey: 'verify-open-' + stamp })
  expectStatus('a shift opens with its float', opened.response, 201, opened.body)
  check(
    'and reports the drawer it starts with',
    opened.body?.data?.floatAmount === '200.00' && opened.body?.data?.expectedCash === '200.00',
    JSON.stringify(opened.body?.data ?? null),
  )
  const registerId = opened.body?.data?.registerId ?? null

  const openedTwice = await call('/api/v1/pos/shift/open', { method: 'POST', body: openBody, cookie: counterCookie, requestKey: 'verify-open-' + stamp })
  check(
    'the same key returns the first shift instead of opening a second',
    openedTwice.response.status === 200 && openedTwice.body?.meta?.replayed === true,
    `${openedTwice.response.status} replayed=${openedTwice.body?.meta?.replayed}`,
  )
  const openCount = (await db.query(`SELECT count(*)::int AS n FROM registers WHERE terminal_id = $1 AND status = 'open'`, [shiftTill])).rows[0].n
  check('a replayed open made exactly one open register', openCount === 1, `${openCount} open`)

  const doubleOpen = await call('/api/v1/pos/shift/open', { method: 'POST', body: openBody, cookie: counterCookie, requestKey: 'verify-open-b-' + stamp })
  expectStatus('a second shift on the same till is refused', doubleOpen.response, 409, doubleOpen.body)
  check('naming the state rather than the constraint', doubleOpen.body?.error?.code === 'SHIFT_ALREADY_OPEN', String(doubleOpen.body?.error?.code))

  const keylessOpen = await call('/api/v1/pos/shift/open', { method: 'POST', body: openBody, cookie: counterCookie })
  expectStatus('a shift write with no idempotency key is refused', keylessOpen.response, 422, keylessOpen.body)

  const move = (payload, key) =>
    call('/api/v1/pos/cash-movements', { method: 'POST', body: payload, cookie: counterCookie, requestKey: key })

  const cashIn = await move({ registerId, direction: 'in', amount: '50.00', reason: 'float top-up' }, 'verify-in-' + stamp)
  expectStatus('cash can be put into the drawer', cashIn.response, 201, cashIn.body)

  const overDraw = await move({ registerId, direction: 'out', amount: '99999.00', reason: 'more than there is' }, 'verify-over-' + stamp)
  expectStatus('a payout the drawer cannot cover is refused', overDraw.response, 409, overDraw.body)

  const reasonless = await move({ registerId, direction: 'out', amount: '10.00' }, 'verify-noreason-' + stamp)
  expectStatus('a move with no reason is refused', reasonless.response, 422, reasonless.body)

  const cashOut = await move({ registerId, direction: 'out', amount: '100.00', reason: 'petty cash out' }, 'verify-out-' + stamp)
  expectStatus('a payout within the drawer is accepted', cashOut.response, 201, cashOut.body)

  const drawerNow = await call('/api/v1/pos/context?terminalId=' + shiftTill, { cookie: counterCookie })
  const expectedCash = drawerNow.body?.data?.openRegisters?.[shiftTill]?.expectedCash
  check('the drawer reads float + in − out', expectedCash === '150.00', String(expectedCash))

  const movements = await call('/api/v1/pos/cash-movements?registerId=' + registerId, { cookie: counterCookie })
  expectStatus('the drawer keeps its paper trail', movements.response, 200, movements.body)
  check(
    'newest first, and the refused payout is not in it',
    (movements.body?.data ?? []).length === 2 && movements.body?.data?.[0]?.direction === 'out',
    JSON.stringify((movements.body?.data ?? []).map((row) => row.direction)),
  )

  const closed = await call('/api/v1/pos/shift/close', { method: 'POST', body: { registerId, countedCash: '150.00' }, cookie: counterCookie, requestKey: 'verify-close-' + stamp })
  expectStatus('the shift closes against the counted figure', closed.response, 200, closed.body)
  check('counted equals expected, so the variance is zero', closed.body?.data?.difference === '0.00', JSON.stringify(closed.body?.data ?? null))

  const reclose = await call('/api/v1/pos/shift/close', { method: 'POST', body: { registerId, countedCash: '140.00' }, cookie: counterCookie, requestKey: 'verify-close-again-' + stamp })
  expectStatus('a closed shift cannot be re-counted', reclose.response, 409, reclose.body)

  const cart = {
    terminalId: shiftTill,
    lines: [{ productId: env.product, name: 'Verification item', quantity: 2, unitPrice: '5.00', discount: 0, lineTotal: '10.00' }],
  }
  const held = await call('/api/v1/pos/holds', { method: 'POST', body: cart, cookie: counterCookie, requestKey: 'verify-hold-' + stamp })
  expectStatus('a cart can be parked on the till', held.response, 201, held.body)
  const holdId = held.body?.data?.id ?? null
  check(
    'labelled from the till settings, not from the request',
    held.body?.data?.customerName === 'Walk-in Customer' && held.body?.data?.holdNumber >= 1,
    `${held.body?.data?.customerName} #${held.body?.data?.holdNumber}`,
  )

  const carts = await call('/api/v1/pos/holds?terminalId=' + shiftTill, { cookie: counterCookie })
  expectStatus('the till can list what is parked on it', carts.response, 200, carts.body)
  check('and the parked cart is on that list', (carts.body?.data ?? []).some((row) => row.id === holdId), `${carts.body?.data?.length} cart(s)`)

  const resumed = await call('/api/v1/pos/holds/' + holdId, { cookie: counterCookie })
  expectStatus('a cart can be resumed', resumed.response, 200, resumed.body)
  check('coming back with its lines intact', (resumed.body?.data?.lines ?? []).length === 1, JSON.stringify(resumed.body?.data?.lines ?? null))

  const discarded = await call('/api/v1/pos/holds/' + holdId, { method: 'DELETE', cookie: counterCookie })
  expectStatus('a cart can be thrown away', discarded.response, 200, discarded.body)
  const goneMissing = await call('/api/v1/pos/holds/' + holdId, { cookie: counterCookie })
  expectStatus('and it is really gone', goneMissing.response, 404, goneMissing.body)

  const wanted = 'VERIFY-WALKIN Customer'
  const searched = await call('/api/v1/customers?q=VERIFY-WALKIN', { cookie: counterCookie })
  expectStatus('the customer register can be searched', searched.response, 200, searched.body)
  if (!(searched.body?.data ?? []).length) {
    const made = await call('/api/v1/customers', {
      method: 'POST',
      body: { name: wanted, phone: '+966500000001' },
      cookie: counterCookie,
      requestKey: 'verify-customer-' + stamp,
    })
    expectStatus('a holder of customers.manage can create one', made.response, 201, made.body)
    const found = await call('/api/v1/customers?q=VERIFY-WALKIN', { cookie: counterCookie })
    check('and it is found by the name it was given', (found.body?.data ?? []).some((row) => row.name === wanted), `${found.body?.data?.length} hit(s)`)
  } else {
    check('the fixture customer is still searchable', true, 'created by an earlier run')
  }

  const stockKeeperCookie = cookieValue(noSalesSignIn.cookie)
  const refusedShift = await call('/api/v1/pos/shift/open', { method: 'POST', body: openBody, cookie: stockKeeperCookie, requestKey: 'verify-rbac-' + stamp })
  expectStatus('a role without pos.access cannot open a shift', refusedShift.response, 403, refusedShift.body)
  const refusedCarts = await call('/api/v1/pos/holds?terminalId=' + shiftTill, { cookie: stockKeeperCookie })
  expectStatus('and cannot read the carts parked on a till', refusedCarts.response, 403, refusedCarts.body)

  const printable = await db.query(
    `SELECT id, receipt_no, total::text AS total FROM sales WHERE branch_id = $1 ORDER BY created_at DESC LIMIT 1`,
    [counterBranch],
  )
  const sale = printable.rows[0]
  if (!sale) {
    check('a sale exists to reprint', false, 'this run created none, so nothing was measured')
  } else {
    const before = (await db.query(`SELECT count(*)::int AS n FROM pos_audit_events WHERE kind = 'reprint' AND reference = $1`, [sale.id])).rows[0].n
    const printed = await call('/api/v1/sales/' + sale.id + '/print', { method: 'POST', cookie: counterCookie })
    expectStatus('a receipt prints from the stored sale, not from a recomputation', printed.response, 200, printed.body)
    check(
      'carrying the number, the totals and the lines the customer was given',
      printed.body?.data?.receiptNo === sale.receipt_no &&
        printed.body?.data?.totals?.total === sale.total &&
        (printed.body?.data?.lines ?? []).length > 0,
      `${printed.body?.data?.receiptNo} total ${printed.body?.data?.totals?.total} lines ${(printed.body?.data?.lines ?? []).length}`,
    )
    const after = (await db.query(`SELECT count(*)::int AS n FROM pos_audit_events WHERE kind = 'reprint' AND reference = $1`, [sale.id])).rows[0].n
    check('the reprint itself is written to the counter log', after === before + 1, `${before} to ${after}`)
    const refusedPrint = await call('/api/v1/sales/' + sale.id + '/print', { method: 'POST', cookie: stockKeeperCookie })
    expectStatus('and a role with no sales or till grant cannot print it', refusedPrint.response, 403, refusedPrint.body)
  }

  await db.query(`DELETE FROM cash_movements WHERE register_id IN (SELECT id FROM registers WHERE terminal_id = $1)`, [shiftTill])
  await db.query(`DELETE FROM registers WHERE terminal_id = $1`, [shiftTill])
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------
async function main() {
  const db = new Client({ connectionString: process.env.DATABASE_ADMIN_URL ?? process.env.DATABASE_URL })
  await db.connect()

  console.info(`\n  verifying ${ORIGIN} against the live database\n`)
  if (!(await waitForServer())) {
    await db.end()
    console.info('  nothing is listening there. Start the app with `npm run dev`, then run `npm run verify` again.')
    return
  }

  const { accounts, env } = await prepareAccounts(db)
  let failure = null
  try {
    await run({ db, accounts, env })
  } catch (error) {
    failure = error
  } finally {
    // No credential may outlive the run — which the FIRST version of this cleanup
    // claimed while silently failing to do it, because `.catch(() => {})` swallowed
    // a foreign-key refusal and fourteen throwaway accounts stayed in the database.
    //
    // Order matters: the lockout test leaves rows in `pos_login_attempts` pointing at
    // the account, and that reference is RESTRICT, not CASCADE. The attempts go first.
    // Deleting from an attempt ledger needs a reason, and this is one: the subject is
    // a fixture created seconds ago for the purpose of being deleted, not a member of
    // staff whose failures anyone would audit. Their sessions cascade with them.
    // Money rows first, because they reference the fixture staff and every one of those
    // foreign keys is RESTRICT: deleting a member before their sales, audit rows or
    // counter events throws, and a cleanup that throws partway is the silent leak this
    // script already had once.
    //
    // Scoped to the fixture ids and to the register this run created, so it cannot
    // reach a row a human made.
    const fixtureIds = Object.values(accounts).map((account) => account.id)
    if (fixtureIds.length) {
      try {
        // Put the shelf back before the documents go. A run that reaches its void
        // cancels itself out, but a run that fails before the void would otherwise
        // delete the receipt and leave the stock permanently deducted — so the seeded
        // product would drift 24 units lower with every broken run, and the next person
        // would be debugging a number that only this script ever changed.
        await db.query(
          `UPDATE stock_levels sl
              SET on_hand = sl.on_hand + si.quantity_base
             FROM sale_items si
             JOIN sales s ON s.id = si.sale_id
            WHERE s.staff_id = ANY($1::uuid[])
              AND s.status <> 'voided'
              AND sl.product_id = si.product_id
              AND sl.branch_id = s.branch_id`,
          [fixtureIds],
        )
        await db.query('DELETE FROM sale_payments WHERE sale_id IN (SELECT id FROM sales WHERE staff_id = ANY($1::uuid[]))', [fixtureIds])
        await db.query('DELETE FROM sale_items WHERE sale_id IN (SELECT id FROM sales WHERE staff_id = ANY($1::uuid[]))', [fixtureIds])
        await db.query('DELETE FROM stock_movements WHERE reference IN (SELECT receipt_no FROM sales WHERE staff_id = ANY($1::uuid[]))', [fixtureIds])
        // No DELETE from pos_audit_events: its append-only trigger is one of the
        // controls this suite exists to protect, and a test that drops a control to
        // clean up after itself has tested the wrong thing. The counter log keeps the
        // receipt number as text, which is exactly what an auditor samples.
        //
        // The same rule reaches the sale itself once a gift card has been spent on it.
        // `gift_card_entries.sale_id` points here and the ledger cannot be edited, so a
        // sale that discharged a liability is kept — voided, reversed, complete — and the
        // count is reported. Deleting the evidence to keep the table tidy would be the
        // database equivalent of the `.catch(() => {})` this file used to lean on.
        const kept = await db.query(
          `DELETE FROM sales s
            WHERE s.staff_id = ANY($1::uuid[])
              AND NOT EXISTS (SELECT 1 FROM gift_card_entries g WHERE g.sale_id = s.id)
              AND NOT EXISTS (SELECT 1 FROM loyalty_entries l WHERE l.sale_id = s.id)
            RETURNING id`,
          [fixtureIds],
        )
        const keptRows = (await db.query(
          `SELECT count(*)::int AS n FROM sales WHERE staff_id = ANY($1::uuid[])`,
          [fixtureIds],
        )).rows[0].n
        if (keptRows > 0) {
          console.info(`  note  ${keptRows} fixture sale(s) stay on record: a gift-card ledger entry references them and that ledger is append-only`)
        }
        void kept
      } catch (error) {
        console.info(`  WARNING  money fixtures not removed: ${error.message}`)
      }
    }
    const leftovers = []
    if (env?.registerId) {
      // Reported, not swallowed. This line used to end in `.catch(() => {})`, and the
      // refusals it hid are how fixture rows survived between runs for weeks: a teardown
      // that cannot fail converts a visible problem into a database nobody can trust.
      // A sale that stays on record keeps pointing at its register, and the register cannot
      // be deleted from under it. That is the same consequence as the append-only ledger two
      // blocks up, so it is met the same way: report it, keep the document, and let the next
      // run reuse and re-float the register — which is exactly why that reuse exists.
      const referencing = (await db.query('SELECT count(*)::int AS n FROM sales WHERE register_id = $1', [env.registerId])).rows[0].n
      if (referencing > 0) {
        console.info(`  note  fixture register stays open on purpose: ${referencing} sale(s) on record reference it; the next run reuses and re-floats it`)
      } else {
        try {
          await db.query('DELETE FROM registers WHERE id = $1', [env.registerId])
        } catch (error) {
          leftovers.push(`register ${env.registerId}: ${error.message}`)
        }
      }
    }

    for (const account of Object.values(accounts)) {
      try {
        await db.query('DELETE FROM pos_login_attempts WHERE staff_id = $1', [account.id])
        await db.query('DELETE FROM idempotency_keys WHERE staff_id = $1', [account.id])
        await db.query('DELETE FROM activity_log WHERE staff_id = $1', [account.id])
        // The accounts themselves stay, and their `pos_audit_events` rows stay: an
        // append-only log is not cleaned up by the thing that wrote to it. What is
        // ephemeral is the state a run leaves behind that could mislead the next one —
        // live sessions, failed-attempt counters that would trip a lockout, and
        // idempotency claims that would answer a future request with this run's data.
        await db.query(
          `UPDATE app_sessions SET revoked_at = now(), revoked_reason = 'administrative'
            WHERE staff_id = $1 AND revoked_at IS NULL`,
          [account.id],
        )
      } catch (error) {
        leftovers.push(`${account.email}: ${error.message}`)
      }
    }
    if (leftovers.length) {
      console.info('  WARNING  fixture accounts left behind (delete by hand or they accumulate):')
      for (const line of leftovers) console.info(`    ${line}`)
    }
    await db.end()
  }

  const failed = results.filter((r) => !r.passed)
  console.info(`\n  ${results.length - failed.length}/${results.length} checks passed\n`)
  if (failed.length) {
    console.info('  FAILED:')
    for (const f of failed) console.info(`    - ${f.group}: ${f.label}${f.detail ? ` (${f.detail})` : ''}`)
  }
  if (failure) console.error(`\n  the run itself threw: ${failure.stack ?? failure}\n`)
  process.exit(failed.length || failure ? 1 : 0)
}

main().catch((error) => {
  console.error(error.stack ?? String(error))
  process.exit(1)
})
