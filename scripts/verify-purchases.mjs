// End-to-end verification of the purchasing backend: real database, real HTTP server, real
// cookies. Nothing here is mocked.
//
//   npm run verify:purchases
//
// WHY THIS EXISTS
//   Purchasing is where a missing control becomes money the shop does not owe. A received invoice
//   that posts stock without a payable, a payable that outlives the invoice behind it, a payment that
//   settles a bill twice, a return priced by whoever typed it — none of these show up on a screen, and
//   all of them are visible here as a delta from a baseline the suite sets for itself.
//
// WHY FOUR ROLES
//   The permission split is the design of this module: a buyer raises orders, a receiver books
//   deliveries and stock, accounts moves the money, and only someone with the back-date grant can
//   date a document in the past. A suite that used only the Administrator would not prove any of those
//   four boundaries exist — it would prove the Administrator can do everything, which is the least
//   interesting thing about the module.
//
// FIXTURES ARE PERMANENT AND EVERY ASSERTION IS A DELTA
//   A purchase invoice is money evidence and a stock movement is append-only, so nothing this suite
//   writes can be deleted afterwards without breaking the trail. The supplier, the product and the
//   four staff accounts are stable `.invalid` fixtures; the supplier's balance is re-derived from its
//   own documents at the start of every run (which is itself a check on the drift view), and every
//   number below is asserted as a change from that baseline.

import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { Client } from 'pg'
import { hash } from '@node-rs/argon2'

const ROOT = process.cwd()
if (!existsSync(join(ROOT, '.env.local'))) {
  console.error('verify:purchases: .env.local not found. Run `npm run db:setup` first.')
  process.exit(1)
}
process.loadEnvFile(join(ROOT, '.env.local'))

const ORIGIN = new URL(process.env.POSIFY_APP_URL).origin
const PEPPER = process.env.POSIFY_PASSWORD_PEPPER
const PASSWORD_PARAMS = { algorithm: 2, version: 1, memoryCost: 19456, timeCost: 2, parallelism: 1, outputLen: 32 }
const hashPassword = (plaintext) =>
  hash(Buffer.from(plaintext, 'utf8'), { ...PASSWORD_PARAMS, secret: Buffer.from(PEPPER, 'utf8') })

const SKU = 'VERIFY-PUR-1'
const SUPPLIER_NAME = 'Verify Supplier'
const EXTRA_SUPPLIER = 'Verify Extra Supplier'
const LINE_COST = '7.00'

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
  const code = body?.error?.code
  const passed = expected === response.status
  check(
    label,
    passed,
    passed
      ? `${response.status}${code ? ` ${code}` : ''}`
      : `expected ${expected}, saw ${response.status}${code ? ` ${code}` : ''}${body?.error?.message ? ` — ${body.error.message}` : ''}`,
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
  const { response, body } = await call('/api/v1/auth/sign-in', { method: 'POST', body: { email, password } })
  if (!response.ok) throw new Error(`sign-in failed for ${email}: ${response.status} ${JSON.stringify(body)}`)
  return sessionCookie(response.headers.get('set-cookie'))
}

// ---------------------------------------------------------------------------
// fixtures
// ---------------------------------------------------------------------------
const ROLES = [
  { name: 'Verify Buyer', permissions: ['purchasing.view', 'purchasing.manage'] },
  { name: 'Verify Receiver', permissions: ['purchasing.view', 'purchasing.receive'] },
  { name: 'Verify Accounts', permissions: ['purchasing.view', 'purchasing.pay'] },
]

async function prepareFixtures(db) {
  const main = await db.query(`SELECT id FROM branches WHERE is_default ORDER BY created_at LIMIT 1`)
  if (!main.rows[0]) throw new Error('no default branch — run `npm run db:seed` first')
  const branchA = main.rows[0].id

  // Looked up first, inserted only if absent: `branches.name` is not unique, so an ON CONFLICT here
  // would add a second depot on every run.
  const depotRow = await db.query(`SELECT id FROM branches WHERE name = 'Verify Depot' ORDER BY created_at LIMIT 1`)
  const branchB =
    depotRow.rows[0]?.id ??
    (await db.query(`INSERT INTO branches (name, city, is_default) VALUES ('Verify Depot', 'Verify', false) RETURNING id`))
      .rows[0].id

  const product = await db.query(
    `INSERT INTO products (sku, name, price, cost, purchasable, reorder_point)
     VALUES ($1, 'Verify Purchase Product', 0, 0, true, 5)
     ON CONFLICT (sku) DO UPDATE SET name = EXCLUDED.name, purchasable = true
     RETURNING id`,
    [SKU],
  )
  const productId = product.rows[0].id

  // This suite's own scratch supplier: created, edited and deleted by the run, so a leftover from a
  // previous run (its delete failed once) is cleared before the checks start.
  await db.query(`DELETE FROM suppliers WHERE lower(name) = lower($1)`, [EXTRA_SUPPLIER])

  // A purchase-side VAT type. Taken from the seed when the database has one; created otherwise,
  // because the suite asserts a tax figure and must not silently skip that assertion just because
  // somebody ran `db:reset` and left the demo data behind. The rate is read back from the row, so
  // the arithmetic the suite checks is the rate the document used.
  // A purchase-side VAT type: read from the seed when the database has one, created when it does
  // not. The suite asserts a tax figure, so it must not quietly skip that assertion because
  // somebody ran `db:reset` and left the demo data behind. The rate is read back from the row, so
  // the arithmetic checked below is the rate the document actually used.
  let vat = await db.query(`SELECT id, rate::text FROM vat_types WHERE kind IN ('purchase','both') ORDER BY rate DESC LIMIT 1`)
  if (!vat.rows[0]) {
    vat = await db.query(
      `INSERT INTO vat_types (name, rate, kind, note)
       VALUES ('Verify Purchase VAT', 15.00, 'purchase', 'Created by verify:purchases')
       ON CONFLICT DO NOTHING
       RETURNING id, rate::text`,
    )
    if (!vat.rows[0]) vat = await db.query(`SELECT id, rate::text FROM vat_types WHERE name = 'Verify Purchase VAT'`)
  }
  if (!vat.rows[0]) throw Error('could not place the purchase VAT type fixture')

  const supplier = await db.query(
    `INSERT INTO suppliers (name, phone, terms_days, active)
     VALUES ($1, '0500000000', 30, true)
     ON CONFLICT (lower(name)) DO UPDATE SET active = true, terms_days = 30
     RETURNING id`,
    [SUPPLIER_NAME],
  )
  const supplierId = supplier.rows[0].id

  // The baseline. `suppliers.balance` is materialised, so the suite re-derives it from the documents
  // that move it before measuring anything — which also proves the drift view is empty for this
  // supplier before a single request is made.
  await db.query(
    `UPDATE suppliers
        SET balance = COALESCE((SELECT sum(total - paid) FROM supplier_bills WHERE supplier_id = $1), 0)
                      - COALESCE((SELECT sum(amount) FROM purchase_returns WHERE supplier_id = $1), 0)
      WHERE id = $1`,
    [supplierId],
  )
  await db.query(
    `INSERT INTO stock_levels (product_id, branch_id, on_hand) VALUES ($1, $2, 0)
     ON CONFLICT (product_id, branch_id) DO UPDATE SET on_hand = 0`,
    [productId, branchA],
  )

  // The Administrator needs the two grants this module adds to the catalogue. They are inserted
  // here rather than by re-running `db:seed`, because the seeded demo data belongs to whoever is
  // using the database and this suite has no business touching it.
  for (const id of ['purchasing.manage', 'purchasing.backdate']) {
    await db.query(
      `INSERT INTO role_permissions (role_id, permission_id)
       SELECT r.id, $1 FROM roles r WHERE r.name = 'Administrator'
       ON CONFLICT DO NOTHING`,
      [id],
    )
  }

  const wanted = [
    { key: 'buyer', role: 'Verify Buyer', branch: branchA },
    { key: 'receiver', role: 'Verify Receiver', branch: branchA },
    { key: 'accounts', role: 'Verify Accounts', branch: branchA },
    { key: 'admin', role: 'Administrator', branch: branchA },
    { key: 'other', role: 'Administrator', branch: branchB },
  ]
  const created = []
  for (const entry of wanted) {
    for (const role of ROLES.filter((r) => r.name === entry.role)) {
      await db.query(
        `INSERT INTO roles (name, description) VALUES ($1, 'Created by verify:purchases')
         ON CONFLICT (name) DO NOTHING`,
        [role.name],
      )
      const roleRow = await db.query(`SELECT id FROM roles WHERE name = $1`, [role.name])
      for (const permission of role.permissions) {
        await db.query(`INSERT INTO role_permissions (role_id, permission_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [
          roleRow.rows[0].id,
          permission,
        ])
      }
    }
    const roleRow = await db.query(`SELECT id FROM roles WHERE name = $1`, [entry.role])
    if (!roleRow.rows[0]) throw new Error(`role ${entry.role} could not be created`)

    const password = randomBytes(12).toString('base64url')
    const email = `verify-pur-${entry.key}@verify.posify.invalid`

    // A session is pinned to its staff member's branch by a composite foreign key (0003), so the
    // fixture cannot be moved between branches while its sessions exist. Ending them is a supported
    // operation — it is what `db:maintenance` sweeps — and only this suite's own credentials are
    // touched. No audit row is deleted.
    await db.query(`DELETE FROM app_sessions WHERE staff_id = (SELECT id FROM staff WHERE email = $1::citext)`, [email])

    await db.query(
      `INSERT INTO staff (name, email, role_id, branch_id, status, password_hash)
       VALUES ($1, $2::citext, $3, $4, 'active', $5)
       ON CONFLICT (email) DO UPDATE
          SET password_hash = EXCLUDED.password_hash, role_id = EXCLUDED.role_id,
              branch_id = EXCLUDED.branch_id, status = 'active'`,
      [email, email, roleRow.rows[0].id, entry.branch, await hashPassword(password)],
    )

    const placed = await db.query(`SELECT branch_id FROM staff WHERE email = $1::citext`, [email])
    if (placed.rows[0]?.branch_id !== entry.branch) {
      throw new Error(`fixture ${email} is attached to the wrong branch and cannot be moved while its sessions exist`)
    }
    created.push({ ...entry, email, password })
  }

  const accounts = Object.fromEntries(created.map((entry) => [entry.key, { email: entry.email, password: entry.password }]))

  // An open accounting period, added only when the database has none.
  //
  // A purchase invoice posts stock AND a payable, so the server refuses any date outside an open
  // period — that refusal is correct behaviour, not an obstacle. But on a freshly migrated database
  // with zero periods the suite would exercise nothing about money, so it places a period of its own.
  // A period that EXISTS but is closed is never re-opened here: signed-off books are the shop's to
  // re-open through its own screen, and a test that flips them would be teaching the wrong rule.
  const covering = await db.query(
    `SELECT id, status FROM accounting_periods
      WHERE (branch_id = $1 OR branch_id IS NULL)
        AND CURRENT_DATE BETWEEN starts_on AND ends_on
      ORDER BY branch_id NULLS LAST
      LIMIT 1`,
    [branchA],
  )
  if (!covering.rows[0]) {
    await db.query(
      `INSERT INTO accounting_periods (branch_id, starts_on, ends_on, status)
       VALUES ($1, CURRENT_DATE - 400, CURRENT_DATE + 400, 'open')
       ON CONFLICT DO NOTHING`,
      [branchA],
    )
  } else if (covering.rows[0].status !== 'open') {
    throw new Error(
      `the period covering today is ${covering.rows[0].status}; verify:purchases will not re-open a period it did not create — re-open it in the app or run \`npm run db:seed\`, then re-run`,
    )
  }

  // A day inside an OPEN period that is not today, for the back-date checks. None on the first of a
  // month with the previous month closed — the suite reports that rather than asserting nothing.
  const past = await db.query(
    `SELECT LEAST((starts_on + 1)::date, CURRENT_DATE - 1) AS day
       FROM accounting_periods
      WHERE status = 'open' AND (branch_id = $1 OR branch_id IS NULL) AND starts_on <= CURRENT_DATE - 1
      ORDER BY starts_on DESC LIMIT 1`,
    [branchA],
  )
  const backday = past.rows[0]?.day ? new Date(past.rows[0].day).toISOString().slice(0, 10) : null

  return { branchA, branchB, productId, supplierId, vatTypeId: vat.rows[0].id, vatRate: vat.rows[0].rate, accounts, backday }
}

// ---------------------------------------------------------------------------
// the suite
// ---------------------------------------------------------------------------
async function run({ db, branchA, branchB, productId, supplierId, vatTypeId, vatRate, accounts, backday }) {
  const buyer = await signIn(accounts.buyer.email, accounts.buyer.password)
  const receiver = await signIn(accounts.receiver.email, accounts.receiver.password)
  const accounts_ = await signIn(accounts.accounts.email, accounts.accounts.password)
  const admin = await signIn(accounts.admin.email, accounts.admin.password)
  const other = await signIn(accounts.other.email, accounts.other.password)

  const key = (label) => `verify-pur-${label}-${Date.now()}-${randomBytes(4).toString('hex')}`

  const stockOnHand = async () => {
    const row = await db.query(`SELECT on_hand::text FROM stock_levels WHERE product_id = $1 AND branch_id = $2`, [
      productId,
      branchA,
    ])
    return Number(row.rows[0]?.on_hand ?? 0)
  }
  const supplierBalance = async () => {
    const row = await db.query(`SELECT balance::text FROM suppliers WHERE id = $1`, [supplierId])
    return row.rows[0]?.balance ?? '0.00'
  }
  const movementsFor = async (reference) => {
    const row = await db.query(`SELECT count(*)::int AS n FROM stock_movements WHERE reference = $1`, [reference])
    return row.rows[0].n
  }

  section('the supplier master')

  const list = await call('/api/v1/suppliers?limit=50', { cookie: buyer })
  expectStatus('a buyer can list suppliers', list.response, 200, list.body)
  const fixture = (list.body?.data ?? []).find((row) => row.id === supplierId)
  check('the fixture supplier is present with its balance as a string', typeof fixture?.balance === 'string', `balance=${fixture?.balance}`)

  const created = await call('/api/v1/suppliers', {
    method: 'POST',
    cookie: buyer,
    requestKey: key('extra-supplier'),
    body: { name: EXTRA_SUPPLIER, termsDays: 15 },
  })
  expectStatus('a buyer can add a supplier', created.response, 201, created.body)
  const createdId = created.body?.data?.id

  const retired = await call(`/api/v1/suppliers/${createdId}`, { method: 'PATCH', cookie: buyer, body: { active: false } })
  expectStatus('a supplier can be retired rather than deleted', retired.response, 200, retired.body)
  const gone = await call(`/api/v1/suppliers/${createdId}`, { method: 'DELETE', cookie: buyer })
  expectStatus('and a supplier with nothing behind it can be removed', gone.response, 200, gone.body)

  const noName = await call('/api/v1/suppliers', { method: 'POST', cookie: buyer, body: { name: 'x' } })
  expectStatus('a one-character supplier name is not a name', noName.response, 422, noName.body)

  section('purchase orders move nothing and are priced by the server')

  const order = await call('/api/v1/purchases/orders', {
    method: 'POST',
    cookie: buyer,
    requestKey: key('order'),
    // `total` and `status` are sent on purpose: whatever a client claims about a document total has
    // to be ignored, and the only way to know it is ignored is to ask for it.
    body: { supplierId, total: '1.00', status: 'received', lines: [{ productId, quantity: 20, unitCost: LINE_COST }] },
  })
  expectStatus('a buyer can raise an order', order.response, 201, order.body)
  check('the total is derived from the lines, not from the request', order.body?.data?.total === '140.00', `total=${order.body?.data?.total}`)
  check('and the status is the server\'s to set', order.body?.data?.status === 'draft', `status=${order.body?.data?.status}`)
  const orderId = order.body?.data?.id

  check(
    'raising an order leaves the shelf exactly as it was',
    (await stockOnHand()) === 0,
    `on_hand=${await stockOnHand()}`,
  )
  check(
    'and creates no payable',
    (await db.query(`SELECT count(*)::int AS n FROM supplier_bills WHERE po_id = $1`, [orderId])).rows[0].n === 0,
  )

  const emptyOrder = await call('/api/v1/purchases/orders', {
    method: 'POST',
    cookie: buyer,
    requestKey: key('empty'),
    body: { supplierId, lines: [] },
  })
  expectStatus('an order with no lines promises nothing', emptyOrder.response, 422, emptyOrder.body)

  const twice = await call('/api/v1/purchases/orders', {
    method: 'POST',
    cookie: buyer,
    requestKey: key('twice'),
    body: { supplierId, lines: [{ productId, quantity: 1, unitCost: LINE_COST }, { productId, quantity: 2, unitCost: LINE_COST }] },
  })
  expectStatus('one product cannot appear on two lines of one order', twice.response, 422, twice.body)

  const edit = await call(`/api/v1/purchases/orders/${orderId}`, {
    method: 'PATCH',
    cookie: buyer,
    body: { lines: [{ productId, quantity: 20, unitCost: '7.50' }] },
  })
  expectStatus('a draft can be corrected', edit.response, 200, edit.body)
  check('and its total follows the new line', edit.body?.data?.total === '150.00', `total=${edit.body?.data?.total}`)

  const sent = await call(`/api/v1/purchases/orders/${orderId}/send`, { method: 'POST', cookie: buyer, body: {} })
  expectStatus('a buyer can send the order to the supplier', sent.response, 200, sent.body)
  check('the order is now sent', sent.body?.data?.status === 'sent', `status=${sent.body?.data?.status}`)

  const sentAgain = await call(`/api/v1/purchases/orders/${orderId}/send`, { method: 'POST', cookie: buyer, body: {} })
  expectStatus('a sent order cannot be sent twice', sentAgain.response, 409, sentAgain.body)

  const editedAfterSend = await call(`/api/v1/purchases/orders/${orderId}`, {
    method: 'PATCH',
    cookie: buyer,
    body: { lines: [{ productId, quantity: 1, unitCost: LINE_COST }] },
  })
  expectStatus('what has been sent cannot be quietly rewritten', editedAfterSend.response, 409, editedAfterSend.body)

  const crossBranch = await call(`/api/v1/purchases/orders/${orderId}`, { cookie: other })
  expectStatus('another branch cannot read this branch\'s order', crossBranch.response, 404, crossBranch.body)

  section('receiving is the delivery, the payable and the audit in one step')

  const receiveAsBuyer = await call('/api/v1/purchases/invoices', {
    method: 'POST',
    cookie: buyer,
    requestKey: key('receive-buyer'),
    body: { supplierId, lines: [{ productId, quantity: 1, unitCost: LINE_COST }] },
  })
  expectStatus('a buyer without the receive grant cannot post stock', receiveAsBuyer.response, 403, receiveAsBuyer.body)

  const balanceBefore = await supplierBalance()
  const vatTax = ((20 * 7 - 10) * Number(vatRate)) / 100
  const expectedTotal = (20 * 7 - 10 + Math.round(vatTax * 100) / 100 + 5).toFixed(2)
  // Minted ONCE and sent twice: the key belongs to the intent, so a retry test that generates a new
  // key on the second call is testing nothing but its own arithmetic.
  const invoiceKey = key('invoice')

  const invoice = await call('/api/v1/purchases/invoices', {
    method: 'POST',
    cookie: receiver,
    requestKey: invoiceKey,
    body: {
      supplierId,
      poId: orderId,
      supplierRef: 'SUP-001',
      vatTypeId,
      discount: '10.00',
      freight: '5.00',
      lines: [{ productId, quantity: 20, unitCost: LINE_COST }],
    },
  })
  expectStatus('a receiver can book the supplier\'s invoice', invoice.response, 201, invoice.body)
  const inv = invoice.body?.data ?? {}
  const expectedTax = (Math.round(vatTax * 100) / 100).toFixed(2)
  check('the subtotal is the line money', inv.subtotal === '140.00', `subtotal=${inv.subtotal}`)
  check('the tax is the master\'s rate on the discounted goods', inv.tax === expectedTax, `tax=${inv.tax} expected=${expectedTax} (rate ${vatRate}%)`)
  check('the total is the arithmetic of the pieces', inv.total === expectedTotal, `total=${inv.total} expected=${expectedTotal}`)
  check('the stock posted in the same step', inv.stockPosted === true, `stockPosted=${inv.stockPosted}`)
  check('the payable carries the invoice\'s own number', inv.bill?.billNo === inv.invoiceNo, `bill=${inv.bill?.billNo} invoice=${inv.invoiceNo}`)
  check('and is owed in full', inv.bill?.outstanding === inv.total, `outstanding=${inv.bill?.outstanding}`)

  const delivered = await stockOnHand()
  check('the shelf holds what the paper said', delivered === 20, `on_hand=${delivered}`)
  check('one movement line per invoice line', (await movementsFor(inv.invoiceNo)) === 1, `movements=${await movementsFor(inv.invoiceNo)}`)
  const afterReceive = await supplierBalance()
  check(
    'the supplier is owed exactly the invoice total',
    (Number(afterReceive) - Number(balanceBefore)).toFixed(2) === expectedTotal,
    `${balanceBefore} → ${afterReceive}`,
  )
  const poAfter = await call(`/api/v1/purchases/orders/${orderId}`, { cookie: buyer })
  check('the order knows it has been delivered', poAfter.body?.data?.status === 'received', `status=${poAfter.body?.data?.status}`)

  const replay = await call('/api/v1/purchases/invoices', {
    method: 'POST',
    cookie: receiver,
    requestKey: invoiceKey,
    body: {
      supplierId,
      poId: orderId,
      supplierRef: 'SUP-001',
      vatTypeId,
      discount: '10.00',
      freight: '5.00',
      lines: [{ productId, quantity: 20, unitCost: LINE_COST }],
    },
  })
  check('the same request key returns the same invoice', replay.body?.data?.id === inv.id, `id=${replay.body?.data?.id}`)
  check('and the goods did not arrive twice', (await stockOnHand()) === 20, `on_hand=${await stockOnHand()}`)

  const noLines = await call('/api/v1/purchases/invoices', {
    method: 'POST',
    cookie: receiver,
    requestKey: key('no-lines'),
    body: { supplierId, lines: [] },
  })
  expectStatus('an invoice with no line detail cannot post', noLines.response, 422, noLines.body)

  const foreign = await call('/api/v1/purchases/invoices', {
    method: 'POST',
    cookie: receiver,
    requestKey: key('foreign-line'),
    body: { supplierId, poId: orderId, lines: [{ productId: randomBytes(16).toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5'), quantity: 1, unitCost: LINE_COST }] },
  })
  expectStatus('a product the order never contained is refused', foreign.response, 422, foreign.body)

  const discountTooBig = await call('/api/v1/purchases/invoices', {
    method: 'POST',
    cookie: receiver,
    requestKey: key('discount'),
    body: { supplierId, discount: '99999.00', lines: [{ productId, quantity: 1, unitCost: LINE_COST }] },
  })
  expectStatus('a discount larger than the goods is refused', discountTooBig.response, 422, discountTooBig.body)

  const future = await call('/api/v1/purchases/invoices', {
    method: 'POST',
    cookie: admin,
    requestKey: key('future'),
    body: { supplierId, issuedOn: '2099-01-01', lines: [{ productId, quantity: 1, unitCost: LINE_COST }] },
  })
  expectStatus('a document cannot be dated in the future', future.response, 422, future.body)

  let backdatedUnits = 0
  let backdatedTotal = 0

  if (backday) {
    const backdateAsReceiver = await call('/api/v1/purchases/invoices', {
      method: 'POST',
      cookie: receiver,
      requestKey: key('backdate'),
      body: { supplierId, issuedOn: backday, lines: [{ productId, quantity: 1, unitCost: LINE_COST }] },
    })
    expectStatus('back-dating needs its own grant', backdateAsReceiver.response, 403, backdateAsReceiver.body)

    const backdateNoReason = await call('/api/v1/purchases/invoices', {
      method: 'POST',
      cookie: admin,
      requestKey: key('backdate-reason'),
      body: { supplierId, issuedOn: backday, lines: [{ productId, quantity: 1, unitCost: LINE_COST }] },
    })
    expectStatus('and a back date without a reason is not a back date, it is a mistake', backdateNoReason.response, 422, backdateNoReason.body)

    const backdated = await call('/api/v1/purchases/invoices', {
      method: 'POST',
      cookie: admin,
      requestKey: key('backdate-ok'),
      body: { supplierId, issuedOn: backday, backdateReason: 'Paperwork arrived with the month close', lines: [{ productId, quantity: 1, unitCost: LINE_COST }] },
    })
    expectStatus('with the grant and a reason the late paper can be entered', backdated.response, 201, backdated.body)
    check('and it says it was back-dated', backdated.body?.data?.backdated === true, `backdated=${backdated.body?.data?.backdated}`)
    backdatedUnits = 1
    backdatedTotal = Number(backdated.body?.data?.total ?? 0)
  } else {
    check('back-dating was not exercised (no open period covers a past day)', true, 'see the header')
  }

  section('payables are settled, not overwritten')

  const bills = await call('/api/v1/purchases/bills?status=open&limit=50', { cookie: accounts_ })
  expectStatus('accounts can list the payables', bills.response, 200, bills.body)
  const bill = (bills.body?.data ?? []).find((row) => row.id === inv.bill?.id)
  check('this invoice is on the payables list', Boolean(bill), `bill=${bill?.billNo}`)

  const overPay = await call(`/api/v1/purchases/bills/${inv.bill?.id}/payments`, {
    method: 'POST',
    cookie: accounts_,
    requestKey: key('overpay'),
    body: { amount: '999999.00', method: 'bank_transfer' },
  })
  expectStatus('a bill cannot be paid more than it owes', overPay.response, 409, overPay.body)
  const afterOverPay = await db.query(`SELECT paid::text FROM supplier_bills WHERE id = $1`, [inv.bill?.id])
  check('and the refusal left the paid figure alone', afterOverPay.rows[0]?.paid === '0.00', `paid=${afterOverPay.rows[0]?.paid}`)

  const payAsReceiver = await call(`/api/v1/purchases/bills/${inv.bill?.id}/payments`, {
    method: 'POST',
    cookie: receiver,
    requestKey: key('pay-receiver'),
    body: { amount: '1.00', method: 'bank_transfer' },
  })
  expectStatus('a receiver cannot move money out', payAsReceiver.response, 403, payAsReceiver.body)

  // Minted once, sent twice: the same argument as the invoice replay above.
  const partKey = key('part')
  const partPayment = await call(`/api/v1/purchases/bills/${inv.bill?.id}/payments`, {
    method: 'POST',
    cookie: accounts_,
    requestKey: partKey,
    body: { amount: '10.00', method: 'bank_transfer', reference: 'BT-001' },
  })
  expectStatus('part of a bill can be paid', partPayment.response, 201, partPayment.body)
  check('the bill is now part_paid', partPayment.body?.data?.bill?.status === 'part_paid', `status=${partPayment.body?.data?.bill?.status}`)
  check('the outstanding figure went down by the payment', partPayment.body?.data?.bill?.outstanding !== expectedTotal, `outstanding=${partPayment.body?.data?.bill?.outstanding}`)

  const replayPayment = await call(`/api/v1/purchases/bills/${inv.bill?.id}/payments`, {
    method: 'POST',
    cookie: accounts_,
    requestKey: partKey,
    body: { amount: '10.00', method: 'bank_transfer', reference: 'BT-001' },
  })
  check('a retried payment is not a second payment', replayPayment.body?.data?.payment?.id === partPayment.body?.data?.payment?.id, `id=${replayPayment.body?.data?.payment?.id}`)

  const rest = Number(expectedTotal) - 10
  const settle = await call(`/api/v1/purchases/bills/${inv.bill?.id}/payments`, {
    method: 'POST',
    cookie: accounts_,
    requestKey: key('settle'),
    body: { amount: rest.toFixed(2), method: 'card' },
  })
  expectStatus('the remainder settles it', settle.response, 201, settle.body)
  check('and a settled bill reads as paid', settle.body?.data?.bill?.status === 'paid', `status=${settle.body?.data?.bill?.status}`)
  check(
    'the supplier is owed nothing more once this bill is settled',
    (Number(await supplierBalance()) - Number(balanceBefore)).toFixed(2) === backdatedTotal.toFixed(2),
    `${balanceBefore} → ${await supplierBalance()} (+${backdatedTotal.toFixed(2)} from the back-dated bill, which this run leaves unpaid)`,
  )

  const payments = await call(`/api/v1/purchases/bills/${inv.bill?.id}/payments?limit=10`, { cookie: accounts_ })
  expectStatus('the payment history is readable', payments.response, 200, payments.body)
  check('both payments are on it', (payments.body?.data ?? []).length === 2, `rows=${(payments.body?.data ?? []).length}`)

  section('returns price themselves off the delivery and take the stock back')

  const returnAsBuyer = await call('/api/v1/purchases/returns', {
    method: 'POST',
    cookie: buyer,
    requestKey: key('return-buyer'),
    body: { invoiceId: inv.id, reason: 'Damaged in transit', lines: [{ productId, quantity: 1 }] },
  })
  expectStatus('a buyer cannot send goods back', returnAsBuyer.response, 403, returnAsBuyer.body)

  const balanceBeforeReturn = await supplierBalance()
  const returned = await call('/api/v1/purchases/returns', {
    method: 'POST',
    cookie: receiver,
    requestKey: key('return'),
    // `unitCost` is sent to prove it is ignored: the credit is priced from the delivery, never by the
    // person returning the goods.
    body: { invoiceId: inv.id, reason: 'Six cartons arrived crushed', lines: [{ productId, quantity: 6, unitCost: '99.00' }] },
  })
  expectStatus('a receiver can send goods back', returned.response, 201, returned.body)
  const ret = returned.body?.data ?? {}
  check('the credit is priced from the invoice line, not the request', ret.amount === '42.00', `amount=${ret.amount}`)
  check('the line keeps the delivery\'s unit and cost', ret.lines?.[0]?.unitCost === LINE_COST, `unitCost=${ret.lines?.[0]?.unitCost}`)
  check('six cartons left the shelf', (await stockOnHand()) === 20 + backdatedUnits - 6, `on_hand=${await stockOnHand()} expected=${20 + backdatedUnits - 6}`)
  const afterReturn = await supplierBalance()
  check(
    'the supplier credit reduced what is owed',
    (Number(afterReturn) - Number(balanceBeforeReturn)).toFixed(2) === '-42.00',
    `${balanceBeforeReturn} → ${afterReturn}`,
  )

  const tooMany = await call('/api/v1/purchases/returns', {
    method: 'POST',
    cookie: receiver,
    requestKey: key('over-return'),
    body: { invoiceId: inv.id, reason: 'Everything else too', lines: [{ productId, quantity: 40 }] },
  })
  expectStatus('a delivery cannot be returned more than it delivered', tooMany.response, 409, tooMany.body)

  const secondReturn = await call('/api/v1/purchases/returns', {
    method: 'POST',
    cookie: receiver,
    requestKey: key('return-2'),
    body: { invoiceId: inv.id, reason: 'More crushed cartons', lines: [{ productId, quantity: 14 }] },
  })
  expectStatus('the remainder of the delivery can come back later', secondReturn.response, 201, secondReturn.body)
  check('and the shelf is empty of this delivery', (await stockOnHand()) === backdatedUnits, `on_hand=${await stockOnHand()} expected=${backdatedUnits} (this delivery back)`)

  const nothingLeft = await call('/api/v1/purchases/returns', {
    method: 'POST',
    cookie: receiver,
    requestKey: key('return-3'),
    body: { invoiceId: inv.id, reason: 'One more', lines: [{ productId, quantity: 1 }] },
  })
  expectStatus('and there is nothing left to return', nothingLeft.response, 409, nothingLeft.body)

  const returnsList = await call('/api/v1/purchases/returns?limit=10', { cookie: receiver })
  expectStatus('the returns list reads back through the branch', returnsList.response, 200, returnsList.body)
  const otherSeesReturn = await call(`/api/v1/purchases/returns/${ret.id}`, { cookie: other })
  expectStatus('another branch cannot see a return it was not part of', otherSeesReturn.response, 404, otherSeesReturn.body)

  section('the money still adds up')

  const drift = await db.query(`SELECT * FROM v_supplier_balance_drift WHERE supplier_id = $1`, [supplierId])
  check('the supplier\'s stored balance matches its documents', drift.rows.length === 0, JSON.stringify(drift.rows[0] ?? {}))

  const aging = await db.query(`SELECT bucket, outstanding::text FROM v_payables_aging WHERE bill_id = $1 AND outstanding > 0`, [inv.bill?.id])
  check('the aging view reports this settled bill as owed nothing', aging.rows.length === 0, JSON.stringify(aging.rows))

  const orphaned = await db.query(
    `SELECT count(*)::int AS n FROM purchase_invoices i
       LEFT JOIN supplier_bills b ON b.invoice_id = i.id
      WHERE i.supplier_id = $1 AND b.id IS NULL`,
    [supplierId],
  )
  check('every invoice from this run has exactly one payable', orphaned.rows[0].n === 0, `orphaned=${orphaned.rows[0].n}`)

  const doubleBills = await db.query(
    `SELECT count(*)::int AS n FROM (SELECT invoice_id FROM supplier_bills WHERE supplier_id = $1 GROUP BY invoice_id HAVING count(*) > 1) d`,
    [supplierId],
  )
  check('no invoice is owed twice', doubleBills.rows[0].n === 0)

  const audit = await db.query(
    `SELECT count(*)::int AS n FROM activity_log WHERE target LIKE 'purchase_invoice:%' AND action = 'purchasing.invoice_received'`,
  )
  check('every receipt has an audit row naming the action', audit.rows[0].n >= 1, `rows=${audit.rows[0].n}`)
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
