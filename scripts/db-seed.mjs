#!/usr/bin/env node
// Dev seed: enough real data to sign in, sell, and be refused.
//
//   npm run db:seed
//
// WHAT THIS IS FOR
//   The backend refuses every request without a `staff` row, and the money path
//   needs a branch, a terminal, a product with stock, and a role that is allowed
//   to ring it. Without that, "it type-checks" is the strongest claim anyone could
//   make about the whole security layer. This script exists so the next script can
//   prove behaviour instead of structure.
//
// RULES IT FOLLOWS
//   * Refuses to run when NODE_ENV=production. A seed that inserts known accounts
//     into a real till is a backdoor with good documentation.
//   * Idempotent: every insert is ON CONFLICT DO NOTHING on a natural key, so a
//     second run reports "already there" rather than duplicating a branch or — far
//     worse — overwriting a password hash somebody has since changed.
//   * One transaction. A half-seeded database is a debugging session nobody wants.
//   * Passwords and PINs are GENERATED and printed once. They are not written to a
//     file and not repeated on the next run, because the point is that a leaked
//     terminal output is not a leaked repository.
//
// THE PASSWORD-PARAMETER NOTE, STATED RATHER THAN DISCOVERED
//   The Argon2 parameters below mirror `src/lib/server/security/password.ts`. They
//   are duplicated here because this script runs in plain Node and that module sits
//   behind `server-only` and Next's module resolution. It is a safe duplication:
//   the stored hash carries its own algorithm, parameters and salt (PHC format), so
//   if the two ever drift the app simply sees `needsRehash()` and upgrades the hash
//   on that member's next successful sign-in. Keeping them equal just avoids the
//   extra write on first login.

import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client } from 'pg'
import { hash, verify } from '@node-rs/argon2'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

// ---------------------------------------------------------------------------
// configuration
// ---------------------------------------------------------------------------
function loadEnv() {
  for (const file of [join(ROOT, '.env.local'), join(ROOT, '.env')]) {
    if (existsSync(file)) {
      process.loadEnvFile(file)
      return
    }
  }
  die('.env.local not found. Run `npm run db:setup` first.')
}

function die(message) {
  // A conditional around the printer was pointless and eslint rightly called it an
  // unused expression: `console.error` always exists, and stderr is where a refusal
  // belongs.
  console.error(`seed: ${message}`)
  process.exit(1)
}

function required(name) {
  const value = process.env[name]
  if (!value) die(`${name} is not set.`)
  return value
}

loadEnv()

if (process.env.NODE_ENV === 'production') {
  die('refusing to seed a production database: this script creates accounts with known, printed credentials.')
}

const PEPPER = required('POSIFY_PASSWORD_PEPPER')

// Mirrors password.ts — see the note above.
const PASSWORD_PARAMS = {
  algorithm: 2, // Algorithm.Argon2id
  version: 1, // Version.V0x13 → writes `v=19`
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
  outputLen: 32,
}
const PIN_PARAMS = { ...PASSWORD_PARAMS, memoryCost: 65_536, timeCost: 3 }

function generatedSecret() {
  return randomBytes(12).toString('base64url')
}
function generatedPin() {
  return String(100000 + (randomBytes(3).readUIntBE(0, 3) % 900000))
}

const hashPassword = (secret) =>
  hash(Buffer.from(secret.normalize('NFKC'), 'utf8'), { ...PASSWORD_PARAMS, secret: Buffer.from(PEPPER, 'utf8') })
const hashPinValue = (pin) =>
  hash(Buffer.from(pin, 'utf8'), { ...PIN_PARAMS, secret: Buffer.from(PEPPER, 'utf8') })

// ---------------------------------------------------------------------------
// the roles, and the honest mapping from the mock UI's vocabulary
//
// `src/lib/data/mock.ts` describes the five roles with a mix of concrete ids and
// namespace wildcards (`sales.*`), and there is no `sales.*` ROW in the permission
// catalogue — 0003 closed the catalogue so a typo cannot grant anything. So each
// role is mapped to the concrete set its wildcards stood for, and the two places
// where the mock set cannot work against the real API are called out below rather
// than quietly fixed.
// ---------------------------------------------------------------------------
const SALES_ALL = [
  'sales.view',
  'sales.view_own',
  'sales.create',
  'sales.discount',
  'sales.void',
  'sales.void_own',
  'sales.backdate',
  'sales.returns.create',
]
const INVENTORY_ALL = ['inventory.view', 'inventory.adjust', 'inventory.approve', 'inventory.backdate']
const PURCHASING_ALL = [
  'purchasing.view',
  'purchasing.manage',
  'purchasing.receive',
  'purchasing.pay',
  'purchasing.backdate',
]
const REPORTS_ALL = [
  'reports.sales',
  'reports.inventory',
  'reports.finance',
  'reports.purchasing',
  'reports.staff',
]

const ROLES = [
  {
    name: 'Owner',
    description: 'Full access to every module and setting.',
    is_owner: true,
    permissions: ['*'],
  },
  {
    name: 'Administrator',
    description: 'Runs the store day to day, manages staff and approvals.',
    permissions: [
      'dashboard.view',
      'pos.access',
      'pos.override',
      ...SALES_ALL,
      'products.view',
      'products.manage',
      ...INVENTORY_ALL,
      ...PURCHASING_ALL,
      'accounting.view',
      'accounting.post',
      'customers.view',
      'customers.manage',
      'loyalty.manage',
      'staff.view',
      'settings.view',
      ...REPORTS_ALL,
    ],
  },
  {
    name: 'Store Manager',
    description: 'Approves drawer counts, adjustments and stock requests.',
    // Mock grants no void. Left as-is: widening a role while seeding is how an
    // "approvals" role quietly becomes an administrator. Grant it on the roles screen.
    permissions: ['dashboard.view', 'pos.access', 'sales.view', 'inventory.approve', 'purchasing.view', 'reports.sales'],
  },
  {
    name: 'Cashier',
    description: 'Sells at the till, sees only their own shift and sales.',
    // DEVIATION, DELIBERATE: mock lists no `sales.create` because the mock UI had
    // no such gate. A cashier who cannot create a sale cannot work, so the sale
    // path would be untestable in this role and unusable in production.
    permissions: ['pos.access', 'dashboard.till', 'sales.view_own', 'sales.create'],
  },
  {
    name: 'Stock Keeper',
    description: 'Receives goods, moves stock, counts shelves.',
    permissions: ['inventory.view', 'inventory.adjust', 'purchasing.view'],
  },
]

const STAFF = [
  { name: 'Owner User', role: 'Owner', email: 'owner@example.com' },
  { name: 'Administrator User', role: 'Administrator', email: 'admin@example.com' },
  { name: 'Store Manager User', role: 'Store Manager', email: 'manager@example.com' },
  { name: 'Cashier User', role: 'Cashier', email: 'cashier@example.com', counter: true },
  { name: 'Stock Keeper User', role: 'Stock Keeper', email: 'stock@example.com' },
]

// ---------------------------------------------------------------------------
// seeding
// ---------------------------------------------------------------------------
async function main() {
  const client = new Client({ connectionString: process.env.DATABASE_ADMIN_URL ?? process.env.DATABASE_URL })
  await client.connect()

  const created = []
  const existing = []

  try {
    await client.query('BEGIN')

    // The permission catalogue, read once. It is a closed set by design (0003):
    // anything not in it cannot be granted, so a role entry that is missing here is
    // a typo in this file rather than a permission to invent.
    const catalogue = new Set(
      (await client.query('SELECT id FROM permissions')).rows.map((row) => row.id),
    )
    if (catalogue.size === 0) die('the permissions catalogue is empty — has `npm run db:migrate` been run?')

    // --- branch -----------------------------------------------------------
    const branch = await client.query(
      `INSERT INTO branches (name, city, is_default)
       SELECT 'Main Branch', 'Riyadh', true
       WHERE NOT EXISTS (SELECT 1 FROM branches)
       RETURNING id, name`,
    )
    const branchId = branch.rows[0]?.id ?? (await client.query('SELECT id FROM branches ORDER BY created_at LIMIT 1')).rows[0].id
    if (branch.rowCount === 0) existing.push('branch: Main Branch')
    else created.push(`branch: ${branch.rows[0].name}`)

    // --- roles + grants ---------------------------------------------------
    const roleIds = new Map()
    for (const role of ROLES) {
      const row = await client.query(
        `INSERT INTO roles (name, description, is_owner)
         VALUES ($1, $2, $3)
         ON CONFLICT (name) DO NOTHING
         RETURNING id, name`,
        [role.name, role.description, role.is_owner ?? false],
      )
      const resolved =
        row.rows[0] ?? (await client.query('SELECT id, name FROM roles WHERE name = $1', [role.name])).rows[0]
      if (!resolved) die(`role ${role.name} could not be created or found`)
      roleIds.set(role.name, resolved.id)
      if (row.rowCount === 0) existing.push(`role: ${role.name}`)
      else created.push(`role: ${role.name}`)

      // Only ids that exist in the catalogue are granted: a name that is not a row
      // there must be skipped loudly, never inserted and never silently accepted.
      //
      // The check is written against the CATALOGUE, not against this INSERT's
      // RETURNING: ON CONFLICT DO NOTHING returns nothing for a grant that already
      // existed, so judging by the returned rows turns every second run into a
      // wall of "not granted" warnings about permissions that are granted. A check
      // that cries on re-run is a check that gets ignored.
      await client.query(
        `INSERT INTO role_permissions (role_id, permission_id)
         SELECT $1, p.id FROM permissions p WHERE p.id = ANY($2::text[])
         ON CONFLICT DO NOTHING`,
        [resolved.id, role.permissions],
      )
      const missing = role.permissions.filter((p) => !catalogue.has(p))
      if (missing.length) {
        console.log(`seed: WARNING  ${role.name}: no such permission row → ${missing.join(', ')}`)
      }
    }

    // --- staff ------------------------------------------------------------
    const credentials = []
    for (const person of STAFF) {
      const roleId = roleIds.get(person.role)
      if (!roleId) die(`unknown role ${person.role} for ${person.email}`)

      const password = generatedSecret()
      const pin = person.counter ? generatedPin() : null
      const posUserId = person.counter ? String(1000 + (randomBytes(2).readUInt16BE(0) % 9000)) : null

      const inserted = await client.query(
        `INSERT INTO staff (name, email, role_id, branch_id, status, password_hash, pos_pin_hash, pos_user_id)
         VALUES ($1, $2, $3, $4, 'active', $5, $6, $7)
         ON CONFLICT (email) DO NOTHING
         RETURNING id, name`,
        [person.name, person.email, roleId, branchId, await hashPassword(password), pin ? await hashPinValue(pin) : null, posUserId],
      )

      if (inserted.rowCount === 0) {
        existing.push(`staff: ${person.email}`)
        continue
      }
      created.push(`staff: ${person.email}`)
      credentials.push({
        email: person.email,
        role: person.role,
        password,
        posUserId,
        pin,
      })
    }

    // --- VAT, units, catalog, stock: enough to ring a sale ----------------
    const vat = await client.query(
      `INSERT INTO vat_types (name, rate, kind, note)
       SELECT 'Standard', 15, 'both', 'Saudi VAT, tax-inclusive.'
       WHERE NOT EXISTS (SELECT 1 FROM vat_types)
       RETURNING id`,
    )
    const vatId = vat.rows[0]?.id ?? (await client.query('SELECT id FROM vat_types ORDER BY created_at LIMIT 1')).rows[0].id

    // The shelf price channel. Migration 0009 inserts it, but a truncate-and-reseed wipes
    // business tables wholesale — and every product form needs a default channel to put its
    // price in, so the row is re-ensured here exactly as the migration seeds it.
    await client.query(
      `INSERT INTO price_channels (code, name, is_default, status)
       SELECT 'RETAIL', 'Retail shelf', true, 'active'
       WHERE NOT EXISTS (SELECT 1 FROM price_channels WHERE code = 'RETAIL')`,
    )

    const units = {}
    for (const [name, abbreviation, isBase, fraction] of [
      ['Piece', 'pc', true, 1],
      ['Carton', 'ctn', false, 24],
    ]) {
      const row = await client.query(
        `INSERT INTO units (name, abbreviation, is_base, default_fraction)
         VALUES ($1, $2, $3, $4)
          ON CONFLICT (name) DO NOTHING
         RETURNING id`,
        [name, abbreviation, isBase, fraction],
      )
      units[name] =
        row.rows[0]?.id ?? (await client.query('SELECT id FROM units WHERE name = $1', [name])).rows[0]?.id
    }

    const category = await client.query(
      `INSERT INTO categories (name)
       SELECT 'Groceries' WHERE NOT EXISTS (SELECT 1 FROM categories WHERE name = 'Groceries')
       RETURNING id`,
    )
    const categoryId = category.rows[0]?.id ?? (await client.query("SELECT id FROM categories WHERE name = 'Groceries'")).rows[0].id

    const products = []
    let newProductCount = 0
    for (const [sku, name, price, cost] of [
      ['SEED-0001', 'Mineral Water 600ml', 1.5, 1.0],
      ['SEED-0002', 'Basmati Rice 5kg', 29.75, 22.0],
    ]) {
      const row = await client.query(
        `INSERT INTO products (sku, name, category_id, unit_id, price, cost, sale_vat_id, purchase_vat_id, status)
         SELECT $1, $2, $3, $4, $5, $6, $7, $7, 'active'
         WHERE NOT EXISTS (SELECT 1 FROM products WHERE sku = $1)
         RETURNING id, name, price`,
        [sku, name, categoryId, units.Piece, price, cost, vatId],
      )
      const product =
        row.rows[0] ?? (await client.query('SELECT id, name, price FROM products WHERE sku = $1', [sku])).rows[0]
      products.push(product)
      if (row.rowCount) newProductCount += row.rowCount

      await client.query(
        // product_units carries only the pack ratio for this product in this unit;
        // the unit's own name and abbreviation live on `units`, so there is no
        // second copy of "Carton" to drift.
        `INSERT INTO product_units (product_id, unit_id, fraction)
         VALUES ($1, $2, 24)
         ON CONFLICT (product_id, unit_id) DO NOTHING`,
        [product.id, units.Carton],
      )
      await client.query(
        `INSERT INTO stock_levels (product_id, branch_id, on_hand)
         VALUES ($1, $2, 100)
         ON CONFLICT (product_id, branch_id) DO NOTHING`,
        [product.id, branchId],
      )
    }
    // Counted from the INSERTs that actually returned a row, not from the length of
    // the list: a second run found the products and would otherwise report them as
    // created, which makes an idempotent script look like it wrote something.
    if (newProductCount > 0) created.push(`catalog: ${newProductCount} product(s) with 100 base units each`)
    else existing.push(`catalog: ${products.length} product(s) already present`)

    // --- customer + terminal ---------------------------------------------
    await client.query(
      `INSERT INTO customers (name, loyalty_points)
       SELECT 'Seed Customer', 0 WHERE NOT EXISTS (SELECT 1 FROM customers WHERE name = 'Seed Customer')`,
    )

    const terminal = await client.query(
      `INSERT INTO pos_terminals (branch_id, name, receipt_prefix, tax_rate, vat_type_id, tax_inclusive,
                                  require_shift, allow_discount, max_discount_percent, void_window_minutes)
       SELECT $1, 'TILL-01', 'T1', 15, $2, true, false, true, 100, 240
       WHERE NOT EXISTS (SELECT 1 FROM pos_terminals WHERE receipt_prefix = 'T1')
       RETURNING id, name`,
      [branchId, vatId],
    )
    const terminalId =
      terminal.rows[0]?.id ?? (await client.query("SELECT id FROM pos_terminals WHERE receipt_prefix = 'T1'")).rows[0].id
    if (terminal.rowCount === 0) existing.push('terminal: TILL-01')
    else {
      created.push('terminal: TILL-01')
      await client.query(
        `INSERT INTO receipt_sequences (terminal_id, next_number)
         VALUES ($1, 50000)
         ON CONFLICT (terminal_id) DO NOTHING`,
        [terminalId],
      )
    }

    await client.query('COMMIT')

    // ------------------------------------------------------------------
    // Self-check: the hashes this seed wrote must actually verify. A seed
    // that inserts an unusable credential is worse than no seed, because the
    // failure shows up as "wrong password" and gets blamed on the login code.
    // ------------------------------------------------------------------
    for (const credential of credentials) {
      const stored = await client.query('SELECT password_hash FROM staff WHERE email = $1', [credential.email])
      const candidate = stored.rows[0]?.password_hash
      if (!candidate) die(`${credential.email}: no hash was written`)
      try {
        await verify(candidate, Buffer.from(credential.password.normalize('NFKC'), 'utf8'), {
          secret: Buffer.from(PEPPER, 'utf8'),
        })
      } catch {
        die(`${credential.email}: the written hash does not verify`)
      }
    }

    report({ created, existing, credentials })
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    die(`seed failed and was rolled back: ${error.message}`)
  } finally {
    await client.end()
  }
}

function report({ created, existing, credentials }) {
  console.log(`\n  seed complete — ${created.length} created, ${existing.length} already present\n`)
  for (const line of created) console.log(`    + ${line}`)
  for (const line of existing) console.log(`    = ${line}`)

  if (credentials.length === 0) {
    console.log(`\n  no new accounts, so no credentials to print. Existing hashes were not touched.\n`)
    return
  }
  console.log(`\n  CREDENTIALS — shown ONCE, not stored anywhere. Save them now.\n`)
  console.log(`    ${'email'.padEnd(24)}${'role'.padEnd(16)}password`)
  for (const c of credentials) {
    console.log(`    ${c.email.padEnd(24)}${c.role.padEnd(16)}${c.password}`)
    if (c.pin) console.log(`    ${' '.repeat(24)}${' '.repeat(16)}counter id ${c.posUserId} · PIN ${c.pin}`)
  }
  console.log('')
}

main().catch((error) => die(error.stack ?? String(error)))
