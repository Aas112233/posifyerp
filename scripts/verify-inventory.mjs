// End-to-end verification of the inventory backend: real database, real HTTP server,
// real cookies. Nothing here is mocked.
//
//   npm run verify:inventory
//
// WHY THIS EXISTS
//   Inventory is the module where a bug is not a display bug. A transfer that posts one
//   leg leaves stock that left a shelf and arrived nowhere; an adjustment approved twice
//   corrects the same shelf twice; a retry that is not idempotent writes a second
//   document for one decision. None of those are visible in a screenshot, and all of
//   them are visible here.
//
// WHY IT USES FOUR ROLES
//   The permission split is the design: Stock Keeper raises, Store Manager approves,
//   Administrator does both in one step, and a keeper in another branch proves the
//   session — not the request — decides which shelf is being read or shipped from.
//   A suite that only tested the Administrator would not prove the split exists.
//
// FIXTURES ARE PERMANENT, AND RESET RATHER THAN CREATED
//   A stock movement is append-only, so a product that has moved can never be deleted —
//   the foreign key sees to it, and bypassing that would be bypassing the control that
//   makes the ledger trustworthy. So the product, the second branch and the four staff
//   are stable `.invalid` fixtures whose stock is set to a known baseline at the start of
//   every run, and every assertion is about a DELTA from that baseline.

import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { Client } from 'pg'
import { hash } from '@node-rs/argon2'

const ROOT = process.cwd()
if (!existsSync(join(ROOT, '.env.local'))) {
  console.error('verify:inventory: .env.local not found. Run `npm run db:setup` first.')
  process.exit(1)
}
process.loadEnvFile(join(ROOT, '.env.local'))

const ORIGIN = new URL(process.env.POSIFY_APP_URL).origin
const PEPPER = process.env.POSIFY_PASSWORD_PEPPER
const PASSWORD_PARAMS = { algorithm: 2, version: 1, memoryCost: 19456, timeCost: 2, parallelism: 1, outputLen: 32 }
const hashPassword = (plaintext) =>
  hash(Buffer.from(plaintext, 'utf8'), { ...PASSWORD_PARAMS, secret: Buffer.from(PEPPER, 'utf8') })

const SKU = 'VERIFY-INV-1'
const DEPOT = 'Verify Depot'
const BASELINE_A = 100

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
  check(
    label,
    passed,
    passed
      ? `${seen}${code ? ` ${code}` : ''}`
      : `expected ${expected}, saw ${seen}${code ? ` ${code}` : ''}${body?.error?.message ? ` — ${body.error.message}` : ''}`,
  )
  return passed
}

// ---------------------------------------------------------------------------
// HTTP with the headers a real first-party client sends
// ---------------------------------------------------------------------------
async function call(path, { method = 'GET', body, cookie, requestKey } = {}) {
  const headers = { origin: ORIGIN, 'x-posify-request': '1' }
  if (body !== undefined) headers['content-type'] = 'application/json'
  if (cookie) headers.cookie = cookie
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
    /* HTML or empty */
  }
  return { response, body: parsed, text }
}

const sessionCookie = (setCookie) => (setCookie ?? '').split(';')[0]

async function signIn(email, password) {
  const { response, body } = await call('/api/v1/auth/sign-in', {
    method: 'POST',
    body: { email, password },
  })
  if (!response.ok) throw new Error(`sign-in failed for ${email}: ${response.status} ${JSON.stringify(body)}`)
  return sessionCookie(response.headers.get('set-cookie'))
}

// ---------------------------------------------------------------------------
// fixtures
// ---------------------------------------------------------------------------
async function prepareFixtures(db) {
  const main = await db.query(`SELECT id FROM branches WHERE is_default ORDER BY created_at LIMIT 1`)
  if (!main.rows[0]) throw new Error('no default branch — run `npm run db:seed` first')
  const branchA = main.rows[0].id

  // Looked up first, inserted only if absent: `branches.name` is not unique, so an
  // `ON CONFLICT DO NOTHING` here would silently add a second depot on every run —
  // which is how the first version of this file left four of them behind.
  const existingDepot = await db.query(`SELECT id FROM branches WHERE name = $1 ORDER BY created_at LIMIT 1`, [
    DEPOT,
  ])
  const branchB =
    existingDepot.rows[0]?.id ??
    (
      await db.query(`INSERT INTO branches (name, city, is_default) VALUES ($1, 'Verify', false) RETURNING id`, [
        DEPOT,
      ])
    ).rows[0]?.id
  if (!branchB) throw new Error('could not create the depot branch')

  const product = await db.query(
    `INSERT INTO products (sku, name, price, reorder_point)
     VALUES ($1, 'Verify Inventory Product', 0, 10)
     ON CONFLICT (sku) DO UPDATE SET name = EXCLUDED.name
     RETURNING id`,
    [SKU],
  )
  const productId = product.rows[0].id

  // The baseline. Every assertion below is a delta from this, so the suite can run
  // repeatedly against the same permanent fixtures without accumulating state.
  await db.query(
    `INSERT INTO stock_levels (product_id, branch_id, on_hand) VALUES ($1, $2, $3)
     ON CONFLICT (product_id, branch_id) DO UPDATE SET on_hand = EXCLUDED.on_hand`,
    [productId, branchA, BASELINE_A],
  )
  await db.query(
    `INSERT INTO stock_levels (product_id, branch_id, on_hand) VALUES ($1, $2, 0)
     ON CONFLICT (product_id, branch_id) DO UPDATE SET on_hand = 0`,
    [productId, branchB],
  )

  const wanted = [
    { key: 'keeper', role: 'Stock Keeper', branch: branchA },
    { key: 'manager', role: 'Store Manager', branch: branchA },
    { key: 'admin', role: 'Administrator', branch: branchA },
    { key: 'other', role: 'Stock Keeper', branch: branchB },
  ]
  const accounts = {}
  for (const entry of wanted) {
    const role = await db.query('SELECT id FROM roles WHERE name = $1', [entry.role])
    if (!role.rows[0]) throw new Error(`role ${entry.role} is missing — run \`npm run db:seed\` first`)
    const password = randomBytes(12).toString('base64url')
    const email = `verify-inv-${entry.key}@verify.posify.invalid`

    // A session is pinned to the staff member's branch by a composite foreign key
    // (0003), so the UPDATE that moves somebody between branches is refused while any
    // session row of theirs still exists — revoked or not, because the key is on the
    // row rather than on its state. These are the suite's own fixture credentials, and
    // ending a session is a supported operation (it is what `db:maintenance` sweeps),
    // so they are removed before the fixture is placed. No audit row is touched: the
    // trail of what these accounts did stays exactly where it was written.
    await db.query(
      `DELETE FROM app_sessions WHERE staff_id = (SELECT id FROM staff WHERE email = $1::citext)`,
      [email],
    )

    await db.query(
      `INSERT INTO staff (name, email, role_id, branch_id, status, password_hash)
       VALUES ($1, $2::citext, $3, $4, 'active', $5)
       ON CONFLICT (email) DO UPDATE
          SET password_hash = EXCLUDED.password_hash,
              role_id = EXCLUDED.role_id,
              branch_id = EXCLUDED.branch_id,
              status = 'active'`,
      [email, email, role.rows[0].id, entry.branch, await hashPassword(password)],
    )

    const placed = await db.query(`SELECT branch_id FROM staff WHERE email = $1::citext`, [email])
    if (placed.rows[0]?.branch_id !== entry.branch) {
      throw new Error(
        `fixture ${email} is attached to branch ${placed.rows[0]?.branch_id}, expected ${entry.branch}. ` +
          'It cannot be moved while its sessions exist — delete those rows or drop the fixture.',
      )
    }

    accounts[entry.key] = { email, password }
  }

  return { branchA, branchB, productId, accounts }
}

// ---------------------------------------------------------------------------
// the suite
// ---------------------------------------------------------------------------
async function run({ db, branchA, branchB, productId, accounts }) {
  const keeper = await signIn(accounts.keeper.email, accounts.keeper.password)
  const manager = await signIn(accounts.manager.email, accounts.manager.password)
  const admin = await signIn(accounts.admin.email, accounts.admin.password)
  const other = await signIn(accounts.other.email, accounts.other.password)

  const stockAt = async (branchId) => {
    const row = await db.query(
      `SELECT on_hand::text FROM stock_levels WHERE product_id = $1 AND branch_id = $2`,
      [productId, branchId],
    )
    return Number(row.rows[0]?.on_hand ?? 0)
  }
  const movementsFor = async (reference) => {
    const row = await db.query(`SELECT count(*)::int AS n FROM stock_movements WHERE reference = $1`, [reference])
    return row.rows[0].n
  }
  const adjustmentsIn = async (branchId) => {
    const row = await db.query(`SELECT count(*)::int AS n FROM stock_adjustments WHERE branch_id = $1`, [branchId])
    return row.rows[0].n
  }
  const key = (label) => `verify-inv-${label}-${Date.now()}-${randomBytes(4).toString('hex')}`

  // ---- reads -------------------------------------------------------------
  section('reads are branch-scoped and bounded')

  const stockList = await call('/api/v1/inventory/stock?limit=50', { cookie: keeper })
  expectStatus('a keeper can list their own branch stock', stockList.response, 200, stockList.body)
  const mine = (stockList.body?.data ?? []).find((row) => row.productId === productId)
  check(
    'the fixture product appears with its on-hand as a string',
    mine?.onHand === `${BASELINE_A}.000`,
    `onHand=${mine?.onHand}`,
  )
  check(
    'status is derived by the database from the same numbers it returns',
    mine?.status === 'ok',
    `status=${mine?.status} (reorder point 10, on hand ${BASELINE_A})`,
  )

  // Every row for the product, not the first one that matches: if scoping were broken
  // the list would hold both branches' rows for it and `find` could return either.
  const otherStock = await call('/api/v1/inventory/stock?limit=50', { cookie: other })
  const foreignRows = (otherStock.body?.data ?? []).filter((row) => row.productId === productId)
  check(
    'another branch sees only its own row for this product',
    otherStock.response.status === 200 &&
      foreignRows.length === 1 &&
      foreignRows.every((row) => row.branchId === branchB),
    `${foreignRows.length} row(s) from ${[...new Set(foreignRows.map((row) => row.branchId))].length} branch(es)`,
  )

  // A keyset page must not repeat or skip the row on the boundary. Two rows and a page
  // size of one is the smallest case that can get it wrong.
  const firstPage = await call('/api/v1/inventory/stock?limit=1', { cookie: keeper })
  const secondPage = firstPage.body?.meta?.nextCursor
    ? await call(`/api/v1/inventory/stock?limit=1&cursor=${encodeURIComponent(firstPage.body.meta.nextCursor)}`, {
        cookie: keeper,
      })
    : null
  const firstIds = (firstPage.body?.data ?? []).map((row) => row.productId)
  const secondIds = (secondPage?.body?.data ?? []).map((row) => row.productId)
  check(
    'a keyset page hands over a cursor that continues without repeating a row',
    firstPage.body?.meta?.hasMore === true &&
      Boolean(firstPage.body?.meta?.nextCursor) &&
      secondIds.length > 0 &&
      secondIds.every((id) => !firstIds.includes(id)),
    `page1=${firstIds.length} page2=${secondIds.length} overlap=${secondIds.filter((id) => firstIds.includes(id)).length}`,
  )

  const lowOnly = await call('/api/v1/inventory/stock?lowOnly=true&limit=50', { cookie: keeper })
  check(
    'lowOnly excludes a product above its reorder point',
    !(lowOnly.body?.data ?? []).some((row) => row.productId === productId),
    `${lowOnly.body?.data?.length ?? 0} low rows`,
  )

  const badCursor = await call('/api/v1/inventory/stock?cursor=not-a-cursor', { cookie: keeper })
  expectStatus('a hand-edited cursor is refused, not passed to SQL', badCursor.response, 422, badCursor.body)

  // ---- adjustments: the approval split -----------------------------------
  section('an adjustment moves nothing until it is approved')

  const before = await stockAt(branchA)
  const raised = await call('/api/v1/inventory/adjustments', {
    method: 'POST',
    cookie: keeper,
    requestKey: key('raise'),
    body: { reason: 'Cycle count found a broken carton', lines: [{ productId, quantityChange: -10 }] },
  })
  expectStatus('a keeper may raise an adjustment', raised.response, 201, raised.body)
  const raisedRef = raised.body?.data?.reference
  check(
    'it is stored pending, because a keeper holds no approval grant',
    raised.body?.data?.state === 'pending',
    `state=${raised.body?.data?.state} reference=${raisedRef}`,
  )
  check('raising it moved no stock', (await stockAt(branchA)) === before, `on hand ${await stockAt(branchA)}`)
  check('raising it wrote no movement', (await movementsFor(raisedRef)) === 0, `movements for ${raisedRef}`)

  const keeperApprove = await call(`/api/v1/inventory/adjustments/${raised.body?.data?.id}/approve`, {
    method: 'POST',
    cookie: keeper,
    requestKey: key('keeper-approve'),
    body: {},
  })
  expectStatus('a keeper may not approve their own correction', keeperApprove.response, 403, keeperApprove.body)

  const approveKey = key('approve')
  const approved = await call(`/api/v1/inventory/adjustments/${raised.body?.data?.id}/approve`, {
    method: 'POST',
    cookie: manager,
    requestKey: approveKey,
    body: { reason: 'Confirmed with the shelf' },
  })
  expectStatus('a manager may approve it', approved.response, 200, approved.body)
  check('approving it changed the state', approved.body?.data?.state === 'approved', `state=${approved.body?.data?.state}`)
  check(
    'approving it moved exactly the stored quantity',
    (await stockAt(branchA)) === before - 10,
    `${before} → ${await stockAt(branchA)}`,
  )
  check('approving it wrote exactly one movement', (await movementsFor(raisedRef)) === 1, `movements for ${raisedRef}`)

  const replay = await call(`/api/v1/inventory/adjustments/${raised.body?.data?.id}/approve`, {
    method: 'POST',
    cookie: manager,
    requestKey: approveKey,
    body: { reason: 'Confirmed with the shelf' },
  })
  check(
    'replaying the same Idempotency-Key does not post twice',
    replay.response.status === 200 &&
      replay.body?.meta?.replayed === true &&
      (await stockAt(branchA)) === before - 10 &&
      (await movementsFor(raisedRef)) === 1,
    `status=${replay.response.status} replayed=${replay.body?.meta?.replayed} stock=${await stockAt(branchA)} movements=${await movementsFor(raisedRef)}`,
  )

  const secondApprove = await call(`/api/v1/inventory/adjustments/${raised.body?.data?.id}/approve`, {
    method: 'POST',
    cookie: manager,
    requestKey: key('approve-again'),
    body: {},
  })
  expectStatus('a second, genuinely new approval is refused as already approved', secondApprove.response, 409, secondApprove.body)

  // ---- adjustments: administrator posts in one step ----------------------
  section('a role holding both grants posts in one step')

  const oneStep = await call('/api/v1/inventory/adjustments', {
    method: 'POST',
    cookie: admin,
    requestKey: key('one-step'),
    body: { reason: 'Found five on the returns shelf', lines: [{ productId, quantityChange: 5 }] },
  })
  expectStatus('an administrator may raise an adjustment', oneStep.response, 201, oneStep.body)
  check(
    'it is approved immediately, and the stock moved with it',
    oneStep.body?.data?.state === 'approved' && (await stockAt(branchA)) === before - 5,
    `state=${oneStep.body?.data?.state} stock=${await stockAt(branchA)}`,
  )

  // ---- refusals write nothing -------------------------------------------
  section('a refused adjustment writes no document at all')

  const headerCount = await adjustmentsIn(branchA)
  const stockBeforeRefusal = await stockAt(branchA)

  const tooMuch = await call('/api/v1/inventory/adjustments', {
    method: 'POST',
    cookie: keeper,
    requestKey: key('too-much'),
    body: { reason: 'Removing more than exists', lines: [{ productId, quantityChange: -100000 }] },
  })
  expectStatus('removing more than the shelf holds is refused', tooMuch.response, 409, tooMuch.body)
  check('the refusal wrote no header', (await adjustmentsIn(branchA)) === headerCount, `${headerCount} → ${await adjustmentsIn(branchA)}`)
  check('the refusal moved no stock', (await stockAt(branchA)) === stockBeforeRefusal, `stock ${await stockAt(branchA)}`)

  const noKey = await call('/api/v1/inventory/adjustments', {
    method: 'POST',
    cookie: keeper,
    body: { reason: 'No key on this one', lines: [{ productId, quantityChange: 1 }] },
  })
  expectStatus('a write without an Idempotency-Key is refused before it runs', noKey.response, 422, noKey.body)

  const zero = await call('/api/v1/inventory/adjustments', {
    method: 'POST',
    cookie: keeper,
    requestKey: key('zero'),
    body: { reason: 'Nothing at all', lines: [{ productId, quantityChange: 0 }] },
  })
  expectStatus('a zero change is refused at the boundary', zero.response, 422, zero.body)

  const duplicate = await call('/api/v1/inventory/adjustments', {
    method: 'POST',
    cookie: keeper,
    requestKey: key('duplicate'),
    body: {
      reason: 'Two lines, one product',
      lines: [
        { productId, quantityChange: -1 },
        { productId, quantityChange: -2 },
      ],
    },
  })
  expectStatus('one line per product, or the stock check sees half the request', duplicate.response, 422, duplicate.body)

  const backdate = await call('/api/v1/inventory/adjustments', {
    method: 'POST',
    cookie: keeper,
    requestKey: key('backdate'),
    body: {
      adjustedOn: '2026-01-15',
      reason: 'Late paperwork',
      backdateReason: 'Found on the floor last month',
      lines: [{ productId, quantityChange: 1 }],
    },
  })
  expectStatus('backdating needs inventory.backdate, which a keeper does not hold', backdate.response, 403, backdate.body)

  const future = await call('/api/v1/inventory/adjustments', {
    method: 'POST',
    cookie: admin,
    requestKey: key('future'),
    body: { adjustedOn: '2099-01-01', reason: 'Tomorrow never comes', lines: [{ productId, quantityChange: 1 }] },
  })
  expectStatus('an adjustment cannot be dated in the future', future.response, 422, future.body)

  const backdated = await call('/api/v1/inventory/adjustments', {
    method: 'POST',
    cookie: admin,
    requestKey: key('backdated-ok'),
    body: {
      adjustedOn: '2026-01-15',
      reason: 'Late paperwork',
      backdateReason: 'Found on the floor last month',
      lines: [{ productId, quantityChange: 1 }],
    },
  })
  check(
    'an administrator with the backdate grant may date it earlier, and it is recorded',
    backdated.response.status === 201 && backdated.body?.data?.adjustedOn === '2026-01-15' && backdated.body?.data?.backdated === true,
    `status=${backdated.response.status} adjustedOn=${backdated.body?.data?.adjustedOn} backdated=${backdated.body?.data?.backdated}`,
  )

  // ---- transfers: both legs or neither ----------------------------------
  section('a transfer moves both warehouses in one transaction')

  const aBefore = await stockAt(branchA)
  const bBefore = await stockAt(branchB)

  const moved = await call('/api/v1/inventory/transfers', {
    method: 'POST',
    cookie: admin,
    requestKey: key('transfer'),
    body: { toBranchId: branchB, notes: 'Van 2, morning run', lines: [{ productId, quantity: 5 }] },
  })
  expectStatus('a transfer is created', moved.response, 201, moved.body)
  const movedRef = moved.body?.data?.reference
  check(
    'the origin is the caller\'s branch, and the document is stored received',
    moved.body?.data?.fromBranchId === branchA &&
      moved.body?.data?.toBranchId === branchB &&
      moved.body?.data?.state === 'received',
    `from=${moved.body?.data?.fromBranchId === branchA ? 'own branch' : 'OTHER'} state=${moved.body?.data?.state}`,
  )
  check(
    'the origin went down and the destination went up by the same amount',
    (await stockAt(branchA)) === aBefore - 5 && (await stockAt(branchB)) === bBefore + 5,
    `A ${aBefore}→${await stockAt(branchA)}, B ${bBefore}→${await stockAt(branchB)}`,
  )
  check('it wrote exactly two movements under one reference', (await movementsFor(movedRef)) === 2, `movements for ${movedRef}`)

  const overShip = await call('/api/v1/inventory/transfers', {
    method: 'POST',
    cookie: admin,
    requestKey: key('over-ship'),
    body: { toBranchId: branchB, lines: [{ productId, quantity: 100000 }] },
  })
  expectStatus('shipping more than the origin holds is refused', overShip.response, 409, overShip.body)
  check(
    'the refused transfer left both branches exactly where they were',
    (await stockAt(branchA)) === aBefore - 5 && (await stockAt(branchB)) === bBefore + 5,
    `A=${await stockAt(branchA)} B=${await stockAt(branchB)}`,
  )

  const sameBranch = await call('/api/v1/inventory/transfers', {
    method: 'POST',
    cookie: admin,
    requestKey: key('same-branch'),
    body: { toBranchId: branchA, lines: [{ productId, quantity: 1 }] },
  })
  expectStatus('a transfer to the same branch is refused', sameBranch.response, 422, sameBranch.body)

  // The other branch's keeper transfers INTO branch A. If the origin could be named by
  // the body, this request could have emptied branch A instead.
  const reverse = await call('/api/v1/inventory/transfers', {
    method: 'POST',
    cookie: other,
    requestKey: key('reverse'),
    body: { toBranchId: branchA, lines: [{ productId, quantity: 2 }] },
  })
  check(
    'the origin comes from the session, never from the request body',
    reverse.response.status === 201 && reverse.body?.data?.fromBranchId === branchB,
    `status=${reverse.response.status} from=${reverse.body?.data?.fromBranchId === branchB ? 'depot (own)' : 'not own branch'}`,
  )

  // ---- cross-branch reads ------------------------------------------------
  section('documents are not readable across branches')

  const foreignId = raised.body?.data?.id
  const peek = await call(`/api/v1/inventory/adjustments/${foreignId}`, { cookie: other })
  expectStatus('an adjustment id from another branch answers like a missing one', peek.response, 404, peek.body)

  // ---- the ledger --------------------------------------------------------
  section('the ledger agrees with the documents')

  const ledger = await call(`/api/v1/inventory/movements?productId=${productId}&limit=200`, { cookie: keeper })
  expectStatus('the movement ledger reads for this branch', ledger.response, 200, ledger.body)
  const rows = ledger.body?.data ?? []
  check('it contains the adjustment movement', rows.some((row) => row.reference === raisedRef), `refs include ${raisedRef}`)
  check(
    'every row carries a signed quantity and a reference',
    rows.length > 0 && rows.every((row) => typeof row.quantity === 'string' && row.quantity !== '0' && row.reference),
    `${rows.length} rows`,
  )

  const byType = await call('/api/v1/inventory/movements?type=transfer_out&limit=200', { cookie: keeper })
  check(
    'filtering by type returns only that type',
    (byType.body?.data ?? []).every((row) => row.type === 'transfer_out'),
    `${byType.body?.data?.length ?? 0} rows`,
  )

  const fromList = await call('/api/v1/inventory/transfers?limit=10', { cookie: other })
  check(
    'a branch sees the transfers it sent or received, and the reverse one is there',
    (fromList.body?.data ?? []).some((row) => row.id === reverse.body?.data?.id),
    `${fromList.body?.data?.length ?? 0} rows`,
  )

  // ---- stock counts -------------------------------------------------------
  section('a count sheet freezes the book, and only approval moves the shelf')

  const emptyScope = await call('/api/v1/inventory/counts', {
    method: 'POST',
    cookie: keeper,
    requestKey: key('empty-scope'),
    body: { categoryIds: ['00000000-0000-0000-0000-000000000000'] },
  })
  expectStatus('a sheet scoped to nothing is refused rather than filed', emptyScope.response, 422, emptyScope.body)

  const opened = await call('/api/v1/inventory/counts', {
    method: 'POST',
    cookie: keeper,
    requestKey: key('count-open'),
    body: { notes: 'End-of-month beverage room' },
  })
  expectStatus('starting a count snapshots the branch shelf', opened.response, 201, opened.body)
  const countId = opened.body?.data?.id
  const countRef = opened.body?.data?.reference
  check(
    'the sheet is in progress, numbered CNT-, and carries the fixture product',
    opened.body?.data?.state === 'in_progress' &&
      String(countRef).startsWith('CNT-') &&
      (opened.body?.data?.lines ?? []).some((line) => line.productId === productId),
    `state=${opened.body?.data?.state} ref=${countRef} lines=${opened.body?.data?.lineCount}`,
  )

  const fixtureLine = (opened.body?.data?.lines ?? []).find((line) => line.productId === productId)
  const expectedNow = Number(fixtureLine?.expected ?? 0)

  const tooEarly = await call(`/api/v1/inventory/counts/${countId}/approve`, {
    method: 'POST',
    cookie: admin,
    requestKey: key('approve-early'),
  })
  expectStatus('an in-progress sheet cannot be approved — it was never handed in', tooEarly.response, 409, tooEarly.body)
  check('and the refusal moved nothing', (await stockAt(branchA)) === expectedNow, `still ${await stockAt(branchA)}`)

  const badCount = await call(`/api/v1/inventory/counts/${countId}/lines`, {
    method: 'POST',
    cookie: keeper,
    body: { productId, counted: -2 },
  })
  expectStatus('a negative count is refused', badCount.response, 422, badCount.body)

  const ghost = await call(`/api/v1/inventory/counts/${countId}/lines`, {
    method: 'POST',
    cookie: keeper,
    body: { productId: '00000000-0000-0000-0000-000000000000', counted: 5 },
  })
  expectStatus('a product that does not exist is refused before the sheet is touched', ghost.response, 422, ghost.body)

  // A REAL product that is not on the sheet: only possible on a category-scoped sheet,
  // since an unscoped one snapshots every active product. That also proves the scope
  // filter works in both directions — outside it, the sheet answers 404; inside it, 201.
  const someCategory = (
    await db.query(
      `SELECT p.category_id AS id FROM products p WHERE p.category_id IS NOT NULL AND p.id <> $1 LIMIT 1`,
      [productId],
    )
  ).rows[0]
  let offSheet = { response: { status: 201 }, body: null }
  if (someCategory) {
    const scoped = await call('/api/v1/inventory/counts', {
      method: 'POST',
      cookie: keeper,
      requestKey: key('count-scoped'),
      body: { categoryIds: [someCategory.id] },
    })
    check(
      'a category-scoped sheet snapshots only that category',
      scoped.response.status === 201 &&
        (scoped.body?.data?.lines ?? []).length > 0 &&
        !(scoped.body?.data?.lines ?? []).some((line) => line.productId === productId),
      `lines=${scoped.body?.data?.lineCount}`,
    )
    offSheet = await call(`/api/v1/inventory/counts/${scoped.body?.data?.id}/lines`, {
      method: 'POST',
      cookie: keeper,
      body: { productId, counted: 5 },
    })
    expectStatus('a product that is not ON the sheet is refused with 404', offSheet.response, 404, offSheet.body)
    await db.query('DELETE FROM stock_count_lines WHERE count_id = $1', [scoped.body?.data?.id])
    await db.query('DELETE FROM stock_counts WHERE id = $1', [scoped.body?.data?.id])
  }

  const countedDown = expectedNow - 3
  const line1 = await call(`/api/v1/inventory/counts/${countId}/lines`, {
    method: 'POST',
    cookie: keeper,
    body: { productId, counted: countedDown },
  })
  expectStatus('a count is recorded against the sheet', line1.response, 201, line1.body)
  check(
    'the variance is the difference, computed by the server',
    Number(line1.body?.data?.variance) === -3 && line1.body?.data?.counted === `${countedDown}.000`,
    `variance=${line1.body?.data?.variance}`,
  )
  check('and recording it moved nothing yet', (await stockAt(branchA)) === expectedNow, `still ${await stockAt(branchA)}`)

  const approveBeforeSubmit = await call(`/api/v1/inventory/counts/${countId}/approve`, {
    method: 'POST',
    cookie: admin,
    requestKey: key('approve-unsubmitted'),
  })
  expectStatus('approval waits for the sheet to be handed in', approveBeforeSubmit.response, 409, approveBeforeSubmit.body)

  const submitted = await call(`/api/v1/inventory/counts/${countId}/submit`, { method: 'POST', cookie: keeper })
  expectStatus('the counter hands the sheet in', submitted.response, 200, submitted.body)
  check('it reads pending_approval with the counted line visible', submitted.body?.data?.state === 'pending_approval' && submitted.body?.data?.countedCount === 1, JSON.stringify({ state: submitted.body?.data?.state, counted: submitted.body?.data?.countedCount }))

  const keeperApproves = await call(`/api/v1/inventory/counts/${countId}/approve`, {
    method: 'POST',
    cookie: keeper,
    requestKey: key('keeper-approve'),
  })
  expectStatus('the person who counted cannot also sign — inventory.approve is a separate grant', keeperApproves.response, 403, keeperApproves.body)

  const approvedSheet = await call(`/api/v1/inventory/counts/${countId}/approve`, {
    method: 'POST',
    cookie: manager,
    requestKey: key('manager-approve'),
  })
  expectStatus('the manager approves the sheet', approvedSheet.response, 200, approvedSheet.body)
  check(
    'the shelf lands exactly on the counted figure',
    (await stockAt(branchA)) === countedDown,
    `expected ${countedDown}, found ${await stockAt(branchA)}`,
  )
  check(
    'the variance posted as ONE count movement under the sheet reference',
    (await movementsFor(countRef)) === 1 &&
      (await db.query(`SELECT count(*)::int AS n FROM stock_movements WHERE reference = $1 AND type = 'count' AND quantity = '-3.000'`, [countRef])).rows[0].n === 1,
    `movements=${await movementsFor(countRef)}`,
  )

  const approveAgain = await call(`/api/v1/inventory/counts/${countId}/approve`, {
    method: 'POST',
    cookie: manager,
    requestKey: key('approve-twice'),
  })
  expectStatus('a signed sheet cannot be approved a second time', approveAgain.response, 409, approveAgain.body)
  check('and the refusal did not move stock again', (await stockAt(branchA)) === countedDown, `${await stockAt(branchA)}`)

  const lineAfterSign = await call(`/api/v1/inventory/counts/${countId}/lines`, {
    method: 'POST',
    cookie: keeper,
    body: { productId, counted: 1 },
  })
  expectStatus('a signed sheet cannot be edited either', lineAfterSign.response, 409, lineAfterSign.body)

  const countList = await call('/api/v1/inventory/counts?state=approved&limit=50', { cookie: keeper })
  check(
    'the approved sheet reads back in the list with its signature',
    countList.response.status === 200 && (countList.body?.data ?? []).some((row) => row.id === countId && row.approvedByName),
    `status=${countList.response.status}`,
  )

  // The movements endpoint must be able to answer "what did counts cost us this month".
  const countMovements = await call('/api/v1/inventory/movements?type=count&limit=50', { cookie: keeper })
  check(
    'the ledger filter knows the count movement type',
    countMovements.response.status === 200 && (countMovements.body?.data ?? []).some((row) => row.reference === countRef),
    `status=${countMovements.response.status}`,
  )

  // Tidying the sheet itself: movements keep their reference forever (append-only), and
  // nothing references `stock_counts` rows, so the paper this run printed is this run's
  // to remove — unlike the money documents the other sections leave behind on purpose.
  await db.query('DELETE FROM stock_count_lines WHERE count_id = $1', [countId])
  await db.query('DELETE FROM stock_counts WHERE id = $1', [countId])

  // ---- opening stock -------------------------------------------------------
  section('opening stock is a ledger event, not a silent shelf gain')

  // A product this branch has NEVER held: the opening path needs a clean stock_levels
  // row, and the permanent fixture product already traded, so this run uses its own
  // scratch product and clears its own row first (deleting a level is routine; deleting
  // ledger history is not — nothing here deletes a movement).
  const openProduct = (
    await db.query(
      `INSERT INTO products (sku, name, price) VALUES ('VERIFY-INV-OPEN', 'Verify Opening Product', 0)
       ON CONFLICT (sku) DO UPDATE SET name = EXCLUDED.name RETURNING id`,
    )
  ).rows[0].id
  await db.query('DELETE FROM stock_levels WHERE product_id = $1 AND branch_id = $2', [openProduct, branchA])

  const stockOf = async (prodId, branchId) => {
    const row = await db.query(`SELECT on_hand::text FROM stock_levels WHERE product_id = $1 AND branch_id = $2`, [prodId, branchId])
    return Number(row.rows[0]?.on_hand ?? 0)
  }
  const openedStock = await call('/api/v1/inventory/opening', {
    method: 'POST',
    cookie: keeper,
    requestKey: key('opening'),
    body: { productId: openProduct, quantity: 250 },
  })
  expectStatus('the first stock for a product×branch files as an opening', openedStock.response, 201, openedStock.body)
  const openRef = openedStock.body?.data?.reference
  check(
    'the shelf now holds exactly the opening quantity, and the ledger says so once',
    openedStock.body?.data?.onHand === '250.000' &&
      (await stockOf(openProduct, branchA)) === 250 &&
      (await movementsFor(openRef)) === 1 &&
      (await db.query(`SELECT count(*)::int AS n FROM stock_movements WHERE reference = $1 AND type = 'opening'`, [openRef])).rows[0].n === 1,
    `onHand=${openedStock.body?.data?.onHand} movements=${openRef ? await movementsFor(openRef) : 'none'}`,
  )

  const openTwice = await call('/api/v1/inventory/opening', {
    method: 'POST',
    cookie: keeper,
    requestKey: key('opening-twice'),
    body: { productId: openProduct, quantity: 10 },
  })
  expectStatus('a second opening where stock already exists is refused — that is an adjustment', openTwice.response, 409, openTwice.body)

  const openExisting = await call('/api/v1/inventory/opening', {
    method: 'POST',
    cookie: keeper,
    requestKey: key('opening-existing'),
    body: { productId, quantity: 5 },
  })
  expectStatus('the fixture product (already trading) cannot be "opened" either', openExisting.response, 409, openExisting.body)

  const openZero = await call('/api/v1/inventory/opening', {
    method: 'POST',
    cookie: keeper,
    requestKey: key('opening-zero'),
    body: { productId: openProduct, quantity: 0 },
  })
  expectStatus('an opening of zero is a mistake, not a document', openZero.response, 422, openZero.body)

  // ---- transfer requests ----------------------------------------------------
  section('a request moves nothing until the origin approves it')

  const reqA = await stockAt(branchA)
  const reqB = await stockAt(branchB)

  const requested = await call('/api/v1/inventory/transfers/requests', {
    method: 'POST',
    cookie: keeper,
    requestKey: key('request'),
    body: { toBranchId: branchB, notes: 'Truck runs Tuesday', lines: [{ productId, quantity: 10 }] },
  })
  expectStatus('a request can be raised', requested.response, 201, requested.body)
  check(
    'it says requested, and neither shelf moved',
    requested.body?.data?.state === 'requested' && (await stockAt(branchA)) === reqA && (await stockAt(branchB)) === reqB,
    `state=${requested.body?.data?.state} A=${await stockAt(branchA)} B=${await stockAt(branchB)}`,
  )

  const shipAsKeeper = await call(`/api/v1/inventory/transfers/${requested.body?.data?.id}/approve`, {
    method: 'POST',
    cookie: keeper,
    requestKey: key('ship-keeper'),
  })
  expectStatus('shipping a request needs inventory.approve, which the keeper does not hold', shipAsKeeper.response, 403, shipAsKeeper.body)

  const shipped = await call(`/api/v1/inventory/transfers/${requested.body?.data?.id}/approve`, {
    method: 'POST',
    cookie: manager,
    requestKey: key('ship'),
  })
  expectStatus('the origin approves, and both legs post under the request reference', shipped.response, 200, shipped.body)
  const requestRef = shipped.body?.data?.reference
  check(
    'the two shelves moved by exactly the line',
    (await stockAt(branchA)) === reqA - 10 && (await stockAt(branchB)) === reqB + 10,
    `A ${reqA}→${await stockAt(branchA)}, B ${reqB}→${await stockAt(branchB)}`,
  )
  check('the ledger carries both legs, one reference', (await movementsFor(requestRef)) === 2, `movements=${await movementsFor(requestRef)}`)
  check('the document is now received, dated the day it shipped', shipped.body?.data?.state === 'received', `state=${shipped.body?.data?.state}`)

  const shipTwice = await call(`/api/v1/inventory/transfers/${requested.body?.data?.id}/approve`, {
    method: 'POST',
    cookie: manager,
    requestKey: key('ship-twice'),
  })
  expectStatus('a shipped request cannot ship again', shipTwice.response, 409, shipTwice.body)
  check('and the refusal moved nothing', (await stockAt(branchA)) === reqA - 10, `${await stockAt(branchA)}`)

  // Over-ship guard on the APPROVAL path: the request passed when the shelf could not
  // cover it (that is allowed — it is a wish), and it is the approval that refuses.
  const bigWish = await call('/api/v1/inventory/transfers/requests', {
    method: 'POST',
    cookie: keeper,
    requestKey: key('big-wish'),
    body: { toBranchId: branchB, lines: [{ productId, quantity: 999999 }] },
  })
  expectStatus('a request bigger than the shelf is still accepted', bigWish.response, 201, bigWish.body)
  const bigShip = await call(`/api/v1/inventory/transfers/${bigWish.body?.data?.id}/approve`, {
    method: 'POST',
    cookie: manager,
    requestKey: key('big-ship'),
  })
  expectStatus('its approval is refused, and the refusal posts nothing', bigShip.response, 409, bigShip.body)
  check(
    'the request stays pending after the failed ship',
    (await call(`/api/v1/inventory/transfers/${bigWish.body?.data?.id}`, { cookie: keeper })).body?.data?.state === 'requested',
  )

  const refused = await call(`/api/v1/inventory/transfers/${bigWish.body?.data?.id}/decline`, {
    method: 'POST',
    cookie: manager,
    body: { reason: 'No truck space this week' },
  })
  expectStatus('a pending request can be refused with a reason', refused.response, 200, refused.body)
  check(
    'the refusal names itself on the paper',
    refused.body?.data?.state === 'declined' && String(refused.body?.data?.notes).includes('No truck space'),
    `state=${refused.body?.data?.state} notes=${refused.body?.data?.notes}`,
  )

  const declineTwice = await call(`/api/v1/inventory/transfers/${bigWish.body?.data?.id}/decline`, {
    method: 'POST',
    cookie: manager,
    body: { reason: 'again?' },
  })
  expectStatus('a dead request cannot be refused again', declineTwice.response, 409, declineTwice.body)

  const noReason = await call(`/api/v1/inventory/transfers/${requested.body?.data?.id}/decline`, {
    method: 'POST',
    cookie: manager,
    body: {},
  })
  expectStatus('a refusal without a reason is not a refusal, it is silence', noReason.response, 422, noReason.body)

  // The depot-side request, approved by the WRONG side: stock sits at B, so A must not
  // be able to ship it even though A holds the document (it is the destination).
  const fromDepot = await call('/api/v1/inventory/transfers/requests', {
    method: 'POST',
    cookie: other,
    requestKey: key('depot-request'),
    body: { toBranchId: branchA, lines: [{ productId, quantity: 1 }] },
  })
  expectStatus('the depot can raise its own request', fromDepot.response, 201, fromDepot.body)
  const wrongSide = await call(`/api/v1/inventory/transfers/${fromDepot.body?.data?.id}/approve`, {
    method: 'POST',
    cookie: admin,
    requestKey: key('wrong-side'),
  })
  expectStatus('the destination cannot ship the origin\'s stock', wrongSide.response, 403, wrongSide.body)
  const depotShip = await call(`/api/v1/inventory/transfers/${fromDepot.body?.data?.id}/approve`, {
    method: 'POST',
    cookie: keeper,
    requestKey: key('depot-ship-wrong-role'),
  })
  check(
    'and a keeper at the depot cannot approve either (no inventory.approve grant)',
    depotShip.response.status === 403,
    `status=${depotShip.response.status}`,
  )
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------
const db = new Client({ connectionString: process.env.DATABASE_ADMIN_URL ?? process.env.DATABASE_URL })
await db.connect()
try {
  const fixtures = await prepareFixtures(db)
  await run({ db, ...fixtures })
} finally {
  await db.end()
}

const failed = results.filter((r) => !r.passed)
console.info(`\n  ${results.length - failed.length}/${results.length} checks passed`)
if (failed.length) {
  console.info('\n  failures:')
  for (const row of failed) console.info(`    - [${row.group}] ${row.label}${row.detail ? ` — ${row.detail}` : ''}`)
  process.exit(1)
}
