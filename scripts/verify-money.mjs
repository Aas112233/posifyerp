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
           (SELECT id FROM products WHERE sku = 'SEED-0001') AS product,
           (SELECT id FROM units WHERE name = 'Carton') AS carton`)
  const { branch, terminal, staff, product, carton } = ids.rows[0]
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

  await db.query('BEGIN')
  try {
    const register = await db.query(
      `INSERT INTO registers (branch_id, name, status, opened_by, opened_at, float_amount, terminal_id, cash_sales)
       VALUES ($1, 'REG-MONEY-CHECK', 'open', $2, now(), 500, $3, 0) RETURNING id`,
      [branch, staff, terminal],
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
      terminal,
      null,
      new Date().toISOString().slice(0, 10),
      'money-check-key',
      'money check',
      JSON.stringify([{ method: 'cash', amount: '36', reference: null }]),
    ])
    const s = sold.rows[0]

    expect('carton priced from price × fraction', s.total === '36.00', s.total)
    expect('inclusive VAT is taken out of the shelf price', s.tax === '4.70' && s.subtotal === '31.30', `${s.subtotal} + ${s.tax}`)
    expect('subtotal plus tax equals the total', Number(s.subtotal) + Number(s.tax) === Number(s.total), `${s.subtotal}+${s.tax}`)
    expect('stock fell by 24 base units, not by 1 sold unit', Number(await stockOf('SEED-0001')) === before - 24, `${before} → ${await stockOf('SEED-0001')}`)

    const after = await drawerOf(registerId)
    expect('the drawer counts the cash exactly once', after.expected === 536 && after.cashSales === 36, `expected ${after.expected}`)

    // --- void it --------------------------------------------------------
    const voided = await db.query(VOID, [s.id, staff, 'wrong item rung', branch, s.receipt_no, registerId])
    const v = voided.rows[0]
    expect('void returned the same base units', Number(v.units_restored) === 24, v.units_restored)
    expect('void wrote one return movement', Number(v.movement_count) === 1, v.movement_count)
    expect('void reversed the cash tender', Number(v.cash_reversed) === 36, v.cash_reversed)
    expect('void touched exactly one register', Number(v.drawer_touched) === 1, v.drawer_touched)
    expect('stock is exactly back where it started', Number(await stockOf('SEED-0001')) === before, `${await stockOf('SEED-0001')}`)
    expect('drawer is exactly back to the float', (await drawerOf(registerId)).expected === 500, (await drawerOf(registerId)).expected)

    const kinds = await db.query(
      `SELECT type, quantity FROM stock_movements WHERE reference = 'T1-MONEY-1' ORDER BY id`,
    )
    expect(
      'shelf history reads out-then-back rather than nothing',
      kinds.rowCount === 2 && kinds.rows[0].type === 'sale' && kinds.rows[1].type === 'return',
      kinds.rows.map((r) => `${r.type}:${r.quantity}`).join(' '),
    )

    const surviving = await db.query('SELECT status, void_reason FROM sales WHERE id = $1', [s.id])
    expect(
      'the sale row survives as a voided document with a reason',
      surviving.rows[0].status === 'voided' && Boolean(surviving.rows[0].void_reason),
      surviving.rows[0].status,
    )

    const again = await db.query(VOID, [s.id, staff, 'trying twice', branch, s.receipt_no, registerId])
    expect('a second void applies nothing', again.rows.length === 0, `rows ${again.rows.length}`)
    void v
  } finally {
    await db.query('ROLLBACK')
    const residue = await db.query(
      `SELECT (SELECT count(*) FROM sales) AS sales,
              (SELECT count(*) FROM stock_movements) AS movements,
              (SELECT count(*) FROM registers) AS registers,
              (SELECT count(*) FROM sale_items) AS items`,
    )
    const r = residue.rows[0]
    expect('nothing persisted', Number(r.sales) + Number(r.movements) + Number(r.registers) + Number(r.items) === 0, JSON.stringify(r))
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
