#!/usr/bin/env node
// Posify database control: setup, migrate, status, export-schema, reset.
//
// WHY A RUNNER AND NOT "just run the .sql files"
//   db/migrations/*.sql, applied in filename order and recorded in
//   `schema_migrations`, is the single source of truth for the schema. The
//   previous arrangement had db/schema.sql as the design and db/patches/0002 as
//   an unapplied TODO, and the drift was announced in the patch's own header.
//   A tracked chain cannot silently disagree with itself.
//
//   db/schema.sql is kept as a GENERATED snapshot (`export-schema`): forty
//   screens and AGENTS.md point readers at it for column names, so it stays
//   current — but it is output, never input. Do not hand-edit it.
//
// Run through npm so the local `pg` is resolvable:
//   npm run db:setup        create the database and the runtime role
//   npm run db:migrate      apply pending migrations
//   npm run db:status       what is applied, what is not
//   npm run db:export       refresh the db/schema.sql snapshot
//   npm run db:reset --yes  drop everything and rebuild (dev only)

import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { randomBytes, createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { Client } from 'pg'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const MIGRATIONS_DIR = join(ROOT, 'db', 'migrations')
const ENV_FILE = join(ROOT, '.env.local')
const SNAPSHOT = join(ROOT, 'db', 'schema.sql')

// A lock key so two runners cannot interleave. `git push` has no equivalent
// guarantee, and two agents applying migrations at once is how a schema ends up
// half-built.
const ADVISORY_LOCK_KEY = 726501000

// ---------------------------------------------------------------------------
// environment
// ---------------------------------------------------------------------------
function loadEnvFile() {
  for (const file of [ENV_FILE, join(ROOT, '.env')]) {
    if (!existsSync(file)) continue
    process.loadEnvFile(file)
    return file
  }
  return null
}

function required(name) {
  const value = process.env[name]
  if (!value) {
    fail(
      `${name} is not set. Copy .env.example to .env.local (or run \`node scripts/db.mjs setup\` to generate it).`,
    )
  }
  return value
}

/** Split a postgres URL into host/port/user/password/database. */
function parsePgUrl(value) {
  const url = new URL(value)
  return {
    host: url.hostname,
    port: url.port ? Number(url.port) : 5432,
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database: url.pathname.replace(/^\//, ''),
    ssl: url.searchParams.get('sslmode') === 'require' ? { rejectUnauthorized: true } : undefined,
  }
}

function randomSecret(bytes = 32) {
  return randomBytes(bytes).toString('base64')
}

function randomDbPassword() {
  // URL-safe so it never needs escaping inside DATABASE_URL.
  return randomBytes(24).toString('base64url')
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------
function fail(message) {
  console.error(`\n  db: ${message}\n`)
  process.exit(1)
}

function ok(message) {
  console.log(`  db: ${message}`)
}

async function connect(connectionString, label) {
  const client = new Client({ connectionString, application_name: 'posify-db-runner' })
  try {
    await client.connect()
  } catch (error) {
    fail(
      `cannot connect to the ${label} (${error.message}).\n` +
        `         Is PostgreSQL running, and are the credentials in .env.local correct?`,
    )
  }
  return client
}

function migrationFiles() {
  if (!existsSync(MIGRATIONS_DIR)) fail(`no migrations directory at ${MIGRATIONS_DIR}`)
  return readdirSync(MIGRATIONS_DIR)
    .filter((f) => /^\d{4}_.+\.sql$/.test(f))
    .sort()
}

async function ensureMigrationsTable(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name        text PRIMARY KEY,
      checksum    text NOT NULL,
      applied_at  timestamptz NOT NULL DEFAULT now(),
      duration_ms integer NOT NULL
    )`)
}

/**
 * A file that changed after it was applied is a serious finding, not a detail:
 * the database no longer matches the code anyone is reading. Refuse rather than
 * pretend, and let the human decide which side is wrong.
 */
async function assertAppliedFilesUnchanged(client, files) {
  const { rows } = await client.query('SELECT name, checksum FROM schema_migrations')
  const recorded = new Map(rows.map((r) => [r.name, r.checksum]))
  for (const file of files) {
    const seen = recorded.get(file)
    if (!seen) continue
    const now = createHash('sha256').update(readFileSync(join(MIGRATIONS_DIR, file))).digest('hex')
    if (now !== seen) fail(`${file} was edited after it was applied.\n         recorded ${seen.slice(0, 12)}  file ${now.slice(0, 12)}`)
  }
}

// ---------------------------------------------------------------------------
// commands
// ---------------------------------------------------------------------------
/**
 * Migrations and grants are DDL, so they run as the schema owner, never as the
 * runtime role. If only DATABASE_URL is configured the install is running as one
 * user — possible locally, and `status` will tell you nothing is wrong, which is
 * exactly the quiet configuration bug worth refusing here.
 */
function migrationUrl() {
  const admin = process.env.DATABASE_ADMIN_URL
  if (admin) return admin
  const app = process.env.DATABASE_URL
  if (app) {
    const user = parsePgUrl(app).user
    if (user !== 'postgres') {
      fail(
        `DATABASE_ADMIN_URL is not set and DATABASE_URL logs in as "${user}", which has no DDL rights.\n` +
          `         Set DATABASE_ADMIN_URL to the owning role (postgres locally).`,
      )
    }
  }
  return required('DATABASE_URL')
}

async function commandStatus() {
  loadEnvFile()
  const client = await connect(required('DATABASE_URL'), 'application database')
  // Read-only on purpose: `status` connects as the runtime role, which cannot
  // create the bookkeeping table. Ask whether it exists instead of making it.
  const bookkeeping = await client.query("SELECT to_regclass('public.schema_migrations') AS t")
  if (!bookkeeping.rows[0].t) {
    console.log('\n  no migrations applied yet — run `npm run db:migrate`\n')
    await client.end()
    return
  }
  const files = migrationFiles()
  const { rows } = await client.query('SELECT name, applied_at FROM schema_migrations ORDER BY name')
  const applied = new Map(rows.map((r) => [r.name, r.applied_at]))
  console.log(`\n  ${files.length} migration file(s)\n`)
  for (const file of files) {
    const at = applied.get(file)
    console.log(`    ${at ? 'applied' : 'PENDING'}  ${file}${at ? `   (${new Date(at).toISOString()})` : ''}`)
  }
  const pending = files.filter((f) => !applied.has(f))
  console.log(`\n  ${pending.length} pending\n`)
  await client.end()
}

async function commandMigrate() {
  loadEnvFile()
  const client = await connect(migrationUrl(), 'owning database role')
  try {
    await client.query('SELECT pg_advisory_lock($1)', [ADVISORY_LOCK_KEY])
    await ensureMigrationsTable(client)
    const files = migrationFiles()
    await assertAppliedFilesUnchanged(client, files)

    const { rows } = await client.query('SELECT name FROM schema_migrations')
    const applied = new Set(rows.map((r) => r.name))
    const pending = files.filter((f) => !applied.has(f))
    if (pending.length === 0) {
      ok('already up to date')
      return
    }

    for (const file of pending) {
      const sql = readFileSync(join(MIGRATIONS_DIR, file), 'utf8')
      const started = Date.now()
      // The file is sent as one simple query. Without explicit BEGIN it runs as
      // a single implicit transaction; the files that do declare BEGIN/COMMIT
      // own their boundaries (0002 deliberately commits between table groups so
      // a long lock is not held across the whole migration).
      await client.query(sql)
      const duration = Date.now() - started
      await client.query(
        'INSERT INTO schema_migrations (name, checksum, duration_ms) VALUES ($1, $2, $3)',
        [file, createHash('sha256').update(sql).digest('hex'), duration],
      )
      ok(`applied ${file} (${duration} ms)`)
    }
    await applyRuntimeGrants(client)
    ok(`applied ${pending.length} migration(s)`)
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [ADVISORY_LOCK_KEY]).catch(() => {})
    await client.end()
  }
}

/**
 * The runtime role gets data rights and nothing else. It cannot create a table,
 * cannot read another database and cannot become another role: an SQL injection
 * that reaches this role can corrupt data it is allowed to touch, which is bad,
 * but cannot install a function that steals every session token, which is worse.
 */
async function applyRuntimeGrants(client) {
  const appUser = parsePgUrl(required('DATABASE_URL')).user
  await client.query(`
    GRANT USAGE ON SCHEMA public TO ${quoteIdent(appUser)};
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${quoteIdent(appUser)};
    GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO ${quoteIdent(appUser)};
    -- Migrations run as the owner, so anything a later migration creates has to
    -- be granted without anyone remembering to.
    ALTER DEFAULT PRIVILEGES IN SCHEMA public
        GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${quoteIdent(appUser)};
    ALTER DEFAULT PRIVILEGES IN SCHEMA public
        GRANT USAGE ON SEQUENCES TO ${quoteIdent(appUser)};

    -- The retention sweeps (0008) are the only functions the runtime is expected to call,
    -- so they are granted BY NAME. Two alternatives were rejected:
    --   - GRANT EXECUTE ON ALL FUNCTIONS, and ALTER DEFAULT PRIVILEGES ... ON FUNCTIONS,
    --     would hand every future function to the app role automatically, including one a
    --     later migration writes to run as the owner. Rights follow the code that needs them.
    --   - Relying on the install default (Postgres grants EXECUTE to PUBLIC) would work
    --     while remaining invisible, and invisible privileges are how scope creep reads as
    --     intentional later.
    -- Adding EXECUTE here grants nothing the role did not already hold: it has DELETE on all
    -- three tables, so it could always have written the same statement itself.
    GRANT EXECUTE ON FUNCTION pos_purge_expired_sessions(integer) TO ${quoteIdent(appUser)};
    GRANT EXECUTE ON FUNCTION pos_purge_expired_claims(integer) TO ${quoteIdent(appUser)};
    GRANT EXECUTE ON FUNCTION pos_purge_login_attempts(integer, integer) TO ${quoteIdent(appUser)};
  `)
}

function quoteIdent(name) {
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(name)) fail(`refusing to use the role name "${name}"`)
  return `"${name}"`
}

async function commandSetup() {
  if (existsSync(ENV_FILE) && !process.argv.includes('--force-env')) {
    fail(`.env.local already exists. Pass --force-env to overwrite its generated secrets.`)
  }
  const adminPassword = process.env.PG_ADMIN_PASSWORD ?? 'postgres'
  const host = process.env.PG_HOST ?? '127.0.0.1'
  const port = process.env.PG_PORT ?? '5432'
  const dbName = process.env.PG_DATABASE ?? 'posify'
  const appUser = process.env.PG_APP_USER ?? 'posify_app'
  const appPassword = randomDbPassword()
  const adminUrl = `postgresql://postgres:${encodeURIComponent(adminPassword)}@${host}:${port}/postgres`

  const admin = await connect(adminUrl, 'maintenance database (postgres)')
  try {
    const existing = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName])
    if (existing.rowCount === 0) {
      // template0 + UTF8 is what lets Arabic and English sit in the same column.
      // The server default collation on Windows is refused by CREATE DATABASE,
      // so the collation is inherited rather than forced to "C".
      await admin.query(`CREATE DATABASE ${quoteIdent(dbName)} WITH TEMPLATE template0 ENCODING 'UTF8'`)
      ok(`created database ${dbName}`)
    } else {
      ok(`database ${dbName} already exists`)
    }

    const role = await admin.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [appUser])
    if (role.rowCount === 0) {
      // NOCREATE: the runtime role cannot make a table. LOGIN, nothing else.
      await admin.query(
        `CREATE ROLE ${quoteIdent(appUser)} LOGIN PASSWORD '${adminEscape(appPassword)}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS CONNECTION LIMIT 40`,
      )
      ok(`created role ${appUser}`)
    } else {
      await admin.query(`ALTER ROLE ${quoteIdent(appUser)} WITH PASSWORD '${adminEscape(appPassword)}'`)
      ok(`reset password for role ${appUser}`)
    }

    await admin.query(`GRANT CONNECT ON DATABASE ${quoteIdent(dbName)} TO ${quoteIdent(appUser)}`)
    // A database-level GRANT is not enough on its own and `public` is writable
    // by every role on many installs. Take that back before granting specifics.
    await admin.query(`REVOKE CREATE ON SCHEMA public FROM PUBLIC`)
  } finally {
    await admin.end()
  }

  const targetUrl = `postgresql://${appUser}:${encodeURIComponent(appPassword)}@${host}:${port}/${dbName}`
  const env = [
    '# Generated by scripts/db.mjs setup — local development secrets.',
    '# Never commit this file. It is listed in .gitignore.',
    `DATABASE_URL=${targetUrl}`,
    `DATABASE_ADMIN_URL=postgresql://postgres:${encodeURIComponent(adminPassword)}@${host}:${port}/${dbName}`,
    // Post-hash pepper (HMAC-SHA-256) over every password digest. Losing it costs
    // everyone a password reset; leaking it alongside a database dump hands an
    // attacker the offline-cracking starting line. It is a local file here
    // because this install is single-machine; a real deployment keeps it in a
    // vault, which is what OWASP's secrets guidance assumes.
    `POSIFY_PASSWORD_PEPPER=${randomSecret(32)}`,
    // Keeps Server-Action closure encryption stable across restarts of this
    // self-hosted instance (Next.js generates a new key per process otherwise).
    `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY=${randomSecret(32)}`,
    `POSIFY_APP_URL=http://localhost:3000`,
    '',
  ].join('\r\n')
  writeFileSync(ENV_FILE, env, 'utf8')
  ok(`wrote ${'.env.local'}`)

  process.env.DATABASE_URL = targetUrl
  process.env.DATABASE_ADMIN_URL = `postgresql://postgres:${encodeURIComponent(adminPassword)}@${host}:${port}/${dbName}`
  await commandMigrate()
}

function adminEscape(value) {
  if (!/^[A-Za-z0-9._~!#$%^*+=?@-]+$/.test(value)) fail('generated password used a character SQL string literals cannot carry')
  return value.replaceAll("'", "''")
}

async function commandExportSchema() {
  loadEnvFile()
  const url = required('DATABASE_ADMIN_URL')
  const target = SNAPSHOT
  const header = [
    '-- ===========================================================================',
    '-- GENERATED FILE — the schema snapshot. Do not edit this file.',
    '--',
    '-- The source of truth is db/migrations/*.sql, applied in filename order by',
    '--   npm run db:migrate',
    '-- This snapshot exists because AGENTS.md and forty screens point at db/schema.sql',
    '-- for column and enum names. Regenerate it after any migration with',
    '--   npm run db:export',
    '-- ===========================================================================',
    '',
  ].join('\r\n')
  try {
    // --schema-only is not a size preference. pg_dump includes row DATA by default, and
    // after `npm run db:seed` that data is Argon2id password hashes, staff emails and the
    // terminal's counters — written into a file this repo's own rules describe as the
    // schema contract people read and commit. The snapshot is the shape of the database,
    // never its contents.
    const dump = execFileSync('pg_dump', ['-d', url, '--schema=public', '--schema-only', '--no-owner', '--no-privileges'], {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    })
    writeFileSync(target, header + dump, 'utf8')
    ok(`wrote db/schema.sql from the live database`)
  } catch (error) {
    fail(`pg_dump failed (${error.message ?? error}). Is PostgreSQL's bin directory on PATH?`)
  }
}

async function commandReset() {
  if (!process.argv.includes('--yes')) {
    fail('reset drops the database and every row in it. Re-run with --yes if that is what you meant.')
  }
  loadEnvFile()
  const dbName = process.env.PG_DATABASE ?? parsePgUrl(required('DATABASE_ADMIN_URL')).database
  const adminUrl = required('DATABASE_ADMIN_URL').replace(/\/[^/]*$/, '/postgres')
  const admin = await connect(adminUrl, 'maintenance database (postgres)')
  try {
    // WITH (FORCE) ends other sessions rather than failing on them: `next dev`
    // holds a pooled connection, and a reset that refuses to run because the dev
    // server is up is a reset nobody runs.
    await admin.query(`DROP DATABASE IF EXISTS ${quoteIdent(dbName)} WITH (FORCE)`)
    await admin.query(`CREATE DATABASE ${quoteIdent(dbName)} WITH TEMPLATE template0 ENCODING 'UTF8'`)
    ok(`dropped and recreated ${dbName}`)
  } finally {
    await admin.end()
  }
  const fresh = await connect(required('DATABASE_ADMIN_URL'), 'recreated database')
  await fresh.end()
  await commandMigrate()
}

/**
 * Re-records a checksum after an INTENTIONAL, content-free change to an applied
 * migration — line-ending normalisation is the only realistic case here.
 *
 * The guard exists to catch content drift, and a guard that can only be answered
 * by hand-editing `schema_migrations` in psql gets answered by hand-editing
 * schema_migrations in psql. This makes the sanctioned path the easy one, keeps
 * the old checksum in the log so the change is attributable, and refuses to run
 * unless exactly one file is named.
 */
async function commandRehash() {
  const file = process.argv[3]
  if (!file || !/^\d{4}_.+\.sql$/.test(file)) fail('usage: node scripts/db.mjs rehash <000N_name.sql>')
  const path = join(MIGRATIONS_DIR, file)
  if (!existsSync(path)) fail(`${file} is not in db/migrations`)
  loadEnvFile()
  const client = await connect(migrationUrl(), 'owning database role')
  try {
    const before = await client.query('SELECT checksum FROM schema_migrations WHERE name = $1', [file])
    if (before.rowCount === 0) fail(`${file} is not recorded as applied — nothing to rehash`)
    const sql = readFileSync(path)
    const now = createHash('sha256').update(sql).digest('hex')
    await client.query('UPDATE schema_migrations SET checksum = $2 WHERE name = $1', [file, now])
    ok(`rehashed ${file}`)
    ok(`  was  ${before.rows[0].checksum}`)
    ok(`  now  ${now}`)
    ok('  valid only for whitespace/line-ending changes; SQL statements must be identical')
  } finally {
    await client.end()
  }
}

// ---------------------------------------------------------------------------
// entry point
// ---------------------------------------------------------------------------
const commands = {
  setup: commandSetup,
  migrate: commandMigrate,
  status: commandStatus,
  export: commandExportSchema,
  reset: commandReset,
  rehash: commandRehash,
}

const name = process.argv[2]
if (!name || !commands[name]) {
  console.log(`usage: node scripts/db.mjs <${Object.keys(commands).join('|')}>`)
  process.exit(1)
}
commands[name]().catch((error) => fail(error.stack ?? String(error)))
