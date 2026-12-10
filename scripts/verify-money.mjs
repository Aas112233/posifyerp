#!/usr/bin/env node
// Money-path verification, run against the live database with no HTTP server.
//
//   npm run verify:money
//
// WHAT THIS PROVES THAT THE HTTP SUITE CANNOT
//   `npm run verify` checks the boundary: who may call, what shape is accepted, which
//   cookie means what. This checks the arithmetic. It takes the SQL strings straight out
//   of `src/lib/server/services/sales.ts` and runs sell then void inside one transaction
//   that is rolled back, so a pass means the statement the application sends reconciles to
//   the unit, and a failure cannot be blamed on a restated copy of the query.
//
// WHY THE TEST RINGS A CARTON AND NOT A PIECE
//   Every earlier test sold single pieces, where the sold quantity and the base quantity
//   are the same number. That is exactly where the stock bug lived: deducting the sold
//   quantity removed 1 unit for a 24-pack and nothing anywhere complained. A test suite
//   that only ever exercises fraction 1 cannot see a fraction bug at all, so this file
//   exists in part to refuse that blind spot again.
//
// NOTHING IS PERSISTED. If this script leaves rows behind, that is a bug in the script.

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Client } from 'pg'

const ROOT = process.cwd()

function loadSource() {
  const path = join(ROOT, 'src', 'lib', 'server', 'services', 'sales.ts')
  if (!existsSync(path)) {
    throw new Error('cannot find services/sales.ts from ' + ROOT)
  }
  return readFileSync(path, 'utf8')
}

/**
 * Pull a template-literal constant out of the TypeScript source.
 *
 * The alternative is to paste the SQL into this file, and pasted SQL is a copy that drifts
 * silently: the statement under test stops being the statement in production, which is the
 * one property that makes a money test worth running.
 */
function extract(source, name) {
  const marker = `const ${name} = `
  const start = source.indexOf(marker)
  if (start < 0) throw new Error(`${name} is not in src/lib/server/services/sales.ts`)
  const open = source.indexOf('`', start + marker.length)
  const close = source.indexOf('`', open + 1)
  if (open < 0 || close < 0) throw new Error(`${name} is not a backtick string`)
  return source.slice(open + 1, close)
}

const results = []
function expect(label, ok, detail) {
  results.push({ label, ok })
  const mark = ok ? 'PASS' : 'FAIL'
  process.stdout.write('  ' + mark + '  ' + label + (detail === undefined ? '' : '  (' + detail + ')') + String.fromCharCode(10))
}

async function main() {
  if (!existsSync(join(ROOT, '.env.local'))) {
    process.stderr.write('verify:money: .env.local not found. Run `npm run db:setup` first.\n')
    process.exit(1)
  }
  process.loadEnvFile(join(ROOT, '.env.local'))

  const source = loadSource()
  const SELL = extract(source, 'SALE_STATEMENT')
  const VOID = extract(source, 'VOID_STATEMENT')

  const db = new Client({ connectionString: process.env.DATABASE_ADMIN_URL ?? process.env.DATABASE_URL })
  await db.connect()

  const ids = await db.query(`
    SELECT (SELECT id FROM branches ORDER BY created_at LIMIT 1) AS branch,
           (SELECT id FROM pos_terminals WHERE receipt_prefix = 'T1') AS terminal,
           (SELECT id FROM staff WHERE email = 'owner@example.com') AS staff,
           (SELECT name FROM staff WHERE email = 'owner@example.com') AS staff_name,
           (SELECT id FROM products WHERE sku = 'SEED-0001') AS product,
           (SELECT id FROM units WHERE name = 'Carton') AS carton`)
  // pg hands back the column alias, and the alias is snake_case: renaming it here rather
  // than in the SQL keeps the query readable and the variable in the style of the file.
  const { branch, terminal, staff, staff_name: staffName, product, carton } = ids.rows[0]
  if (!branch || !terminal || !staff || !product || !carton) {
    process.stderr.write('verify:money: seed data missing. Run `npm run db:seed` first.\n')
    await db.end()
    process.exit(1)
  }

  const stockOf = async (sku) =>
    (await db.query(
      'SELECT sl.on_hand FROM stock_levels sl JOIN products p ON p.id = sl.product_id WHERE p.sku = $1',
      [sku],
    )).rows[0].on_hand

  const drawerOf = async (registerId) => {
    const view = (await db.query('SELECT expected_cash FROM v_pos_drawer WHERE register_id = $1', [registerId])).rows[0]
    const row = (await db.query('SELECT cash_sales FROM registers WHERE id = $1', [registerId])).rows[0]
    return { expected: Number(view.expected_cash), cashSales: Number(row.cash_sales) }
  }

  // Counts are compared against themselves, never against zero: this database legitimately
  // holds permanent fixtures from other suites, and an assertion written as "the table is
  // empty" turns somebody else's kept row into this run's failure. It did exactly that.
  const tableCounts = async () => (await db.query(`
    SELECT (SELECT count(*) FROM sales) AS sales,
           (SELECT count(*) FROM stock_movements) AS movements,
           (SELECT count(*) FROM registers) AS registers,
           (SELECT count(*) FROM sale_items) AS items,
           (SELECT count(*) FROM gift_cards) AS cards,
           (SELECT count(*) FROM gift_card_entries) AS gift_entries`)).rows[0]

  const baseline = await tableCounts()

  await db.query('BEGIN')
  try {
    // Its own terminal, created inside the transaction that is rolled back at the end. This
    // suite used to borrow the seeded T1, which made it collide with the HTTP suite: exactly
    // one open register per terminal is enforced, and the HTTP fixture register is now a
    // permanent row because kept sales reference it. Two suites that cannot run in the same
    // hour is a suite nobody runs twice, so the isolation belongs here rather than in a rule
    // about ordering.
    const ownTerminalRow = await db.query(
      `INSERT INTO pos_terminals (branch_id, name, receipt_prefix, is_active)
       VALUES ($1, 'MONEY-CHECK-TILL', 'MP', true)
       RETURNING id`,
      [branch],
    )
    const till = ownTerminalRow.rows[0].id

    const register = await db.query(
      `INSERT INTO registers (branch_id, name, status, opened_by, opened_at, float_amount, terminal_id, cash_sales)
       VALUES ($1, 'REG-MONEY-CHECK', 'open', $2, now(), 500, $3, 0) RETURNING id`,
      [branch, staff, till],
    )
    const registerId = register.rows[0].id
    const before = Number(await stockOf('SEED-0001'))

    // --- sell one carton of 24 ------------------------------------------
    const sold = await db.query(SELL, [
      branch,
      JSON.stringify([{ productId: product, quantity: '1', unitId: carton, discount: '0' }]),
      'T1-MONEY-1',
      registerId,
      '15',
      true,
      null,
      staff,
      till,
      null,
      new Date().toISOString().slice(0, 10),
      'money-check-key',
      'money check',
      JSON.stringify([{ method: 'cash', amount: '36', reference: null, giftCardId: null }]),
      // $15: the name written into any ledger entry the sale creates. The statement is
      // parameterised, so the harness has to send it exactly like the service does — and
      // if it forgets, Postgres says "there is no parameter $15". That is the point.
      staffName,
    ])
    const s = sold.rows[0]

    expect('carton priced from price × fraction', s.total === '36.00', s.total)
    expect('inclusive VAT is taken out of the shelf price', s.tax === '4.70' && s.subtotal === '31.30', `${s.subtotal} + ${s.tax}`)
    expect('subtotal plus tax equals the total', Number(s.subtotal) + Number(s.tax) === Number(s.total), `${s.subtotal}+${s.tax}`)
    expect('stock fell by 24 base units, not by 1 sold unit', Number(await stockOf('SEED-0001')) === before - 24, `${before} → ${await stockOf('SEED-0001')}`)

    const after = await drawerOf(registerId)
    expect('the drawer counts the cash exactly once', after.expected === 536 && after.cashSales === 36, `expected ${after.expected}`)

    // --- void it --------------------------------------------------------
    const voided = await db.query(VOID, [s.id, staff, 'wrong item rung', branch, s.receipt_no, registerId, staffName])
    const v = voided.rows[0]
    expect('void returned the same base units', Number(v.units_restored) === 24, v.units_restored)
    expect('void wrote one return movement', Number(v.movement_count) === 1, v.movement_count)
    expect('void reversed the cash tender', Number(v.cash_reversed) === 36, v.cash_reversed)
    expect('void touched exactly one register', Number(v.drawer_touched) === 1, v.drawer_touched)
    expect('stock is exactly back where it started', Number(await stockOf('SEED-0001')) === before, `${await stockOf('SEED-0001')}`)
    expect('drawer is exactly back to the float', (await drawerOf(registerId)).expected === 500, (await drawerOf(registerId)).expected)

    const kinds = await db.query(
      `SELECT type, quantity FROM stock_movements WHERE reference = 'T1-MONEY-1'`,
    )
    // Deliberately not "the first row is the sale": the movement id is a random uuid, so
    // ordering by it is ordering by luck, and an earlier version of this check passed only
    // because the generator happened to agree. What has to be true is that both figures
    // exist — the shelf went out and came back — in any order.
    const byKind = Object.fromEntries(kinds.rows.map((row) => [row.type, row.quantity]))
    expect(
      'shelf history reads out-then-back rather than nothing',
      kinds.rowCount === 2 && byKind.sale === '-24.000' && byKind.return === '24.000',
      `${kinds.rowCount} rows ${JSON.stringify(byKind)}`,
    )

    const surviving = await db.query('SELECT status, void_reason FROM sales WHERE id = $1', [s.id])
    expect(
      'the sale row survives as a voided document with a reason',
      surviving.rows[0].status === 'voided' && Boolean(surviving.rows[0].void_reason),
      surviving.rows[0].status,
    )

    const again = await db.query(VOID, [s.id, staff, 'trying twice', branch, s.receipt_no, registerId, staffName])
    expect('a second void applies nothing', again.rows.length === 0, `rows ${again.rows.length}`)
    // The regression this file exists to keep caught here, and it was NOT caught before:
    // a refused second void applied nothing to the sale row and still debited the register
    // by the cash amount. Every count said "nothing happened" while the till was 36.00
    // short. "Nothing happened" has to mean the money too.
    const afterDoubleVoid = await drawerOf(registerId)
    expect(
      'a refused second void does not touch the drawer either',
      afterDoubleVoid.expected === 500 && afterDoubleVoid.cashSales === 0,
      `expected ${afterDoubleVoid.expected}, cash_sales ${afterDoubleVoid.cashSales}`,
    )
    void v
    void again

    // --- stored value: the drawer is not the only money a till moves -------
    // Two fixture cards, both invented inside this transaction and therefore erased by the
    // rollback at the end. One is funded and live, one is funded and switched off, and a
    // third is live and short — the three ways a card tender can be wrong, because "the
    // balance moved but the ledger did not" is only visible if each is tried separately.
    const CARD_OK = '00000000-0000-4000-8000-00000000c0d1'
    const CARD_OFF = '00000000-0000-4000-8000-00000000c0d2'
    await db.query(`
      INSERT INTO gift_cards (id, code, balance, active)
      VALUES ($1, 'CARD-MONEY-1', 100, true),
             ($2, 'CARD-MONEY-2', 100, false)
      ON CONFLICT (id) DO UPDATE SET balance = EXCLUDED.balance, active = EXCLUDED.active`,
    [CARD_OK, CARD_OFF])
    // A card cannot simply be *given* a balance: 0004 made the ledger the account, so the
    // fixture has to open one the way the shop would — an issue entry naming the balance it
    // created. Skipping that line does not make the test simpler, it makes
    // v_gift_card_balance_drift report the fixture as a defect.
    await db.query(`
      INSERT INTO gift_card_entries (card_id, kind, amount, balance_after, actor_id, actor_name, reason, occurred_at)
      SELECT id, 'issue', 100, 100, $1, $2, 'money-check fixture', now()
        FROM unnest($3::uuid[]) AS id
      ON CONFLICT DO NOTHING`, [staff, staffName, [CARD_OK, CARD_OFF]])
    const driftAtStart = await db.query('SELECT card_id FROM v_gift_card_balance_drift WHERE card_id = ANY($1::uuid[])', [[CARD_OK, CARD_OFF]])
    expect('the fixture opens the way the shop would: an issue entry, no drift', driftAtStart.rowCount === 0, `drift rows ${driftAtStart.rowCount}`)

    const sellOn = (payments, key, receipt) => db.query(SELL, [
      branch,
      JSON.stringify([{ productId: product, quantity: '1', unitId: carton, discount: '0' }]),
      receipt,
      registerId,
      '15',
      true,
      null,
      staff,
      till,
      null,
      new Date().toISOString().slice(0, 10),
      key,
      'gift money check',
      payments,
      staffName,
    ])

    const giftSale = await sellOn(
      JSON.stringify([
        { method: 'gift_card', amount: '16', reference: null, giftCardId: CARD_OK },
        { method: 'cash', amount: '20', reference: null, giftCardId: null },
      ]),
      'money-check-gift',
      'T1-MONEY-2',
    )
    const g = giftSale.rows[0]
    expect('the card spend and the payment row both landed', Number(g.gift_spent) === 1 && Number(g.gift_payments) === 1, `spent ${g.gift_spent}, payments ${g.gift_payments}`)
    expect('the liability moved once, with an entry attached', Number(g.gift_entries) === 1, `entries ${g.gift_entries}`)

    const cardRow = (await db.query('SELECT balance FROM gift_cards WHERE id = $1', [CARD_OK])).rows[0]
    expect('the card holds exactly what is left of it', Number(cardRow.balance) === 84, cardRow.balance)

    const entry = (await db.query(
      `SELECT kind, amount, balance_after FROM gift_card_entries WHERE card_id = $1 AND kind = 'redemption'`,
      [CARD_OK],
    )).rows[0]
    expect(
      'the redemption is a signed ledger row naming the balance it left',
      entry.kind === 'redemption' && Number(entry.amount) === -16 && Number(entry.balance_after) === 84,
      `${entry.kind} ${entry.amount} → ${entry.balance_after}`,
    )
    const driftAfterSell = await db.query('SELECT card_id FROM v_gift_card_balance_drift WHERE card_id = ANY($1::uuid[])', [[CARD_OK, CARD_OFF]])
    expect('stored balance and ledger agree after the spend', driftAfterSell.rowCount === 0, `drift rows ${driftAfterSell.rowCount}`)

    const drawerGift = await drawerOf(registerId)
    expect('only the cash part of the tender reached the drawer', drawerGift.expected === 520 && drawerGift.cashSales === 20, `expected ${drawerGift.expected}`)

    const giftVoid = await db.query(VOID, [g.id, staff, 'card was charged twice', branch, g.receipt_no, registerId, staffName])
    const gv = giftVoid.rows[0]
    expect('void reports the card money going back', Number(gv.gift_reversed) === 16 && Number(gv.gift_cards_touched) === 1, `${gv.gift_reversed}`)
    expect('void wrote its own reversal entry', Number(gv.gift_entries) === 1, `entries ${gv.gift_entries}`)
    expect('void did not double-count the card as cash', Number(gv.cash_reversed) === 20, gv.cash_reversed)

    const cardBack = (await db.query('SELECT balance FROM gift_cards WHERE id = $1', [CARD_OK])).rows[0]
    expect('the card holds exactly what it held before the sale', Number(cardBack.balance) === 100, cardBack.balance)
    // `id` here is a sequence, so this ordering is insertion order and means something —
    // unlike the uuid-keyed stock movements above, where it would have been luck.
    const kinds2 = await db.query('SELECT kind FROM gift_card_entries WHERE card_id = $1 ORDER BY id', [CARD_OK])
    const history = kinds2.rows.map((row) => row.kind).join(' then ')
    expect(
      'the card history reads issued, spent, restored — nothing erased',
      history === 'issue then redemption then sale_reversal',
      history,
    )
    const driftAfterVoid = await db.query('SELECT card_id FROM v_gift_card_balance_drift WHERE card_id = ANY($1::uuid[])', [[CARD_OK, CARD_OFF]])
    expect('stored balance and ledger still agree after the void', driftAfterVoid.rowCount === 0, `drift rows ${driftAfterVoid.rowCount}`)
    expect('the drawer is back to its float after reversing both tenders', (await drawerOf(registerId)).expected === 500, (await drawerOf(registerId)).expected)

    const twiceGift = await db.query(VOID, [g.id, staff, 'trying twice on a card', branch, g.receipt_no, registerId, staffName])
    expect('a second void returns the card money once only', twiceGift.rows.length === 0, `rows ${twiceGift.rows.length}`)

    // --- the three ways a card tender is wrong -----------------------------
    const short = await sellOn(
      JSON.stringify([{ method: 'gift_card', amount: '500', reference: null, giftCardId: CARD_OK }]),
      'money-check-short',
      'T1-MONEY-3',
    )
    const shortRow = short.rows[0]
    expect('a card with too little on it spends nothing', Number(shortRow.gift_spent) === 0 && Number(shortRow.gift_entries) === 0, `spent ${shortRow.gift_spent}`)
    expect('the untouched card still holds its money', Number((await db.query('SELECT balance FROM gift_cards WHERE id = $1', [CARD_OK])).rows[0].balance) === 100)

    const off = await sellOn(
      JSON.stringify([{ method: 'gift_card', amount: '10', reference: null, giftCardId: CARD_OFF }]),
      'money-check-off',
      'T1-MONEY-4',
    )
    expect('a retired card spends nothing even when funded', Number(off.rows[0].gift_spent) === 0, `spent ${off.rows[0].gift_spent}`)
    // The counters are what the service reads to raise INSUFFICIENT_BALANCE; the statement
    // itself cannot roll back, so what is proven here is that it reports the shortfall
    // instead of silently writing a payment for a card that was never charged.
    expect('a short spend is reported, not swallowed', Number(shortRow.gift_payments) === 1 && Number(shortRow.gift_spent) === 0, 'payment row asked, no card charged')

    // --- the retention sweeps (0008) --------------------------------------
    //
    // These delete rows, so the safety property is the one this file already exists for:
    // everything below is inside the transaction that ROLLBACKs at the end. Nothing here can
    // reach the developer's own signed-in session, and what the sweep removes is checked by id
    // rather than by table count, because the table legitimately holds other suites' fixtures.
    process.stdout.write(String.fromCharCode(10) + '  retention sweeps' + String.fromCharCode(10))

    const sessions = await db.query(
      `INSERT INTO app_sessions
         (staff_id, branch_id, token_hash, expires_at, absolute_expires_at, revoked_at, revoked_reason)
       VALUES
         ($1, $2, 'verify-revoked-'  || md5(random()::text), now() + interval '30 minutes', now() + interval '10 hours', now(), 'signed_out'),
         ($1, $2, 'verify-dead-'     || md5(random()::text), now() - interval '20 days',    now() - interval '8 days',   NULL,  NULL),
         ($1, $2, 'verify-idle-'     || md5(random()::text), now() - interval '2 hours',    now() + interval '9 hours',  NULL,  NULL),
         ($1, $2, 'verify-live-'     || md5(random()::text), now() + interval '20 minutes', now() + interval '10 hours', NULL,  NULL)
       RETURNING id, token_hash`,
      [staff, branch],
    )
    const sessionIds = {}
    for (const row of sessions.rows) {
      sessionIds[row.token_hash.split('-')[1]] = row.id
    }

    const claims = await db.query(
      `INSERT INTO idempotency_keys (staff_id, key, route, request_hash, state, http_status, completed_at, expires_at)
       VALUES
         ($1, 'verify-claim-closed', 'POST /api/v1/sales', repeat('0', 64), 'succeeded', 200, now(), now() - interval '1 day'),
         ($1, 'verify-claim-open',   'POST /api/v1/sales', repeat('1', 64), 'succeeded', 200, now(), now() + interval '1 day')
       RETURNING key`,
      [staff],
    )
    expect('the fixtures are in place', Object.keys(sessionIds).length === 4 && claims.rowCount === 2, JSON.stringify(sessionIds))

    const purged = Number((await db.query('SELECT pos_purge_expired_sessions(10000) AS removed')).rows[0].removed)
    const stillThere = async (id) =>
      Number((await db.query('SELECT count(*)::int AS n FROM app_sessions WHERE id = $1', [id])).rows[0].n) === 1

    expect('a revoked session is removed', !(await stillThere(sessionIds.revoked)))
    expect('a session eight days past its absolute deadline is removed', !(await stillThere(sessionIds.dead)))
    expect('a live session survives the sweep', await stillThere(sessionIds.live), 'the row the operator is using right now')
    // This is the assertion that pins the documented rule rather than the obvious one: idle
    // expiry means "sign in again", it does not mean "this credential was ever finished", and
    // deleting the row would erase the record of when that person's access ended.
    expect('an idle-expired session inside its absolute deadline is kept', await stillThere(sessionIds.idle), 'idle expiry is not deletion criteria')
    expect('the sweep reports at least the rows this test made', purged >= 2, `${purged} removed`)
    expect('running it twice removes nothing the first pass missed',
      Number((await db.query('SELECT pos_purge_expired_sessions(10000) AS removed')).rows[0].removed) === 0)

    const purgedClaims = Number((await db.query('SELECT pos_purge_expired_claims(10000) AS removed')).rows[0].removed)
    const claimPresent = async (key) =>
      (await db.query('SELECT 1 FROM idempotency_keys WHERE staff_id = $1 AND key = $2', [staff, key])).rowCount === 1
    expect('a claim whose replay window has closed is removed', !(await claimPresent('verify-claim-closed')))
    // The point of the expiry column: while the window is open the row is what stops a
    // double-tapped submit button from selling a second carton.
    expect('a claim that can still stop a duplicate is kept', await claimPresent('verify-claim-open'))
    expect('the claim sweep counts what it deleted', purgedClaims >= 1, `${purgedClaims} removed`)

    const attempts = await db.query(
      `INSERT INTO pos_login_attempts (scope, ok, staff_id, attempted_identifier, at)
       VALUES
         ('web', false, $1, 'verify-old-attempt@example.invalid',  now() - interval '200 days'),
         ('web', false, $1, 'verify-recent-attempt@example.invalid', now() - interval '1 day')
       RETURNING id, attempted_identifier`,
      [staff],
    )
    // Keyed by the identifier the row was inserted with, not by row position: `RETURNING` from
    // a multi-row VALUES makes no promise about order, and an assertion that passes because two
    // rows happened to come back in the order they were written is a bug waiting for a planner.
    const byIdentifier = (wanted) => attempts.rows.find((row) => row.attempted_identifier === wanted).id
    const oldAttemptId = byIdentifier('verify-old-attempt@example.invalid')
    const recentAttemptId = byIdentifier('verify-recent-attempt@example.invalid')
    const attemptPresent = async (id) =>
      Number((await db.query('SELECT count(*)::int AS n FROM pos_login_attempts WHERE id = $1', [id])).rows[0].n) === 1

    const purgedAttempts = Number((await db.query('SELECT pos_purge_login_attempts(90, 10000) AS removed')).rows[0].removed)
    expect('an attempt outside the retention window is removed', !(await attemptPresent(oldAttemptId)))
    // The lockout the operator is serving right now is computed from these rows. A sweep that
    // trimmed inside its own window would silently unlock an account under attack.
    expect('an attempt inside the window is kept — that row IS the lockout', await attemptPresent(recentAttemptId))
    expect('the attempt sweep counts what it deleted', purgedAttempts >= 1, `${purgedAttempts} removed`)

    // A guard that cannot be triggered is not a guard, and a guard that trips is a failed
    // statement inside this transaction: the savepoint is what lets the probe report the
    // refusal and carry on to the rest of the suite.
    await db.query('SAVEPOINT sweep_guard')
    let guardMessage = null
    try {
      await db.query('SELECT pos_purge_login_attempts(0, 10000)')
    } catch (cause) {
      guardMessage = cause.message ?? String(cause)
    }
    await db.query('ROLLBACK TO SAVEPOINT sweep_guard')
    expect('a retention window below one day is refused outright', /below one day/.test(guardMessage ?? ''), guardMessage ?? 'no error raised')

    // The app role is the one `npm run db:maintenance` connects as. If a sweep became
    // SECURITY DEFINER it would run with the owner's rights, and the least-privilege argument
    // in scripts/db.mjs — the role cannot escalate through the database — would be quietly
    // false. `prosecdef` is what that argument rests on.
    const definers = await db.query(
      `SELECT count(*)::int AS n
         FROM pg_proc p
         JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.proname LIKE 'pos_purge%' AND p.prosecdef`,
    )
    expect('no sweep runs elevated — none is SECURITY DEFINER', Number(definers.rows[0].n) === 0, `${definers.rows[0].n} definer(s)`)

    // The mirror of that: the sweep stops at the boundary the schema drew. A BEFORE DELETE
    // trigger raises per row, so the probe has to name an id that exists or it would delete
    // nothing and report the control as working.
    // It writes its own row rather than borrowing one from history. On a freshly migrated database
    // the log is legitimately empty, and a control that can only be demonstrated after some other
    // suite has produced traffic is not verified on the day the schema is built — which is exactly
    // the day it matters. The insert sits inside the same savepoint, so the probe leaves no trace
    // either way, and a row the trigger will not let be removed cannot be removed later by hand.
    await db.query('SAVEPOINT audit_probe')
    let auditMessage = null
    let auditId = null
    try {
      const written = await db.query(
        `INSERT INTO pos_audit_events (kind, actor_name, detail)
         VALUES ('config', 'verification suite', 'append-only probe') RETURNING id`,
      )
      auditId = written.rows[0].id
      await db.query('DELETE FROM pos_audit_events WHERE id = $1', [auditId])
    } catch (cause) {
      auditMessage = cause.message ?? String(cause)
    }
    await db.query('ROLLBACK TO SAVEPOINT audit_probe')
    expect(
      'the audit trail cannot be swept — its trigger still refuses a DELETE',
      auditId !== null && /append-only/.test(auditMessage ?? ''),
      auditId === null ? `the probe could not write its own row: ${auditMessage}` : (auditMessage ?? 'the DELETE was allowed'),
    )
  } finally {
    await db.query('ROLLBACK')
    // Delta, not zero. The row counts this suite leaves behind must return to whatever they
    // were when it started — this database legitimately holds permanent fixtures from the HTTP
    // suite (kept ledger-referenced sales, the open fixture register, the funded cards), and an
    // assertion written as "the table is empty" reports another run's bookkeeping as this run's
    // defect, which is precisely what it did once.
    const after = await tableCounts()
    const drift = Object.keys(after).filter((key) => String(after[key]) !== String(baseline[key]))
    expect(
      'nothing persisted: every table is back to the count it had before BEGIN',
      drift.length === 0,
      `${drift.length} drifting ${drift.length ? drift.map((key) => `${key} ${baseline[key]}->${after[key]}`).join(' ') : ''}`,
    )
    await db.end()
  }

  const failed = results.filter((entry) => !entry.ok)
  process.stdout.write(`\nverify:money — ${results.length - failed.length}/${results.length} checks passed\n\n`)
  // Each check already printed the moment it ran, so only the failures are repeated
  // here: a wall of PASS lines at the end pushes the summary off the screen.
  for (const entry of failed) {
    process.stdout.write(`  ${entry.ok ? 'PASS' : 'FAIL'}  ${entry.label}${entry.detail === undefined ? '' : `  (${entry.detail})`}\n`)
  }
  process.stdout.write('\n')
  process.exit(failed.length ? 1 : 0)
}

main().catch((error) => {
  process.stderr.write(`${error.stack ?? error}\n`)
  process.exit(1)
})
