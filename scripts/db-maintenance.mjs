#!/usr/bin/env node
// Retention sweep for the three tables that only grow.
//
//   npm run db:maintenance
//   npm run db:maintenance -- --dry-run
//   npm run db:maintenance -- --keep-days=180 --sessions=2000
//
// WHY A SEPARATE COMMAND RATHER THAN A REQUEST HOOK
//   The functions it calls existed before this file did — `purgeExpiredSessions()` and
//   `purgeExpiredClaims()` — and nothing ever called them, which is the failure mode of
//   housekeeping that lives inside the application: it is correct, tested, and never runs.
//   Running it from middleware or a timer inside Next.js was considered and rejected twice
//   over. In middleware, cleanup cost lands on whichever customer happens to arrive after
//   the last sweep. In a process timer, it dies on every redeploy and on every unref'd tick
//   of a dev server that is not meant to be a scheduler. A command the operating system runs
//   nightly is observable, has its own exit code, and can be started by hand the morning a
//   disk gets tight.
//
// WHY THE DELETION RULES ARE NOT IN THIS FILE
//   They are `pos_purge_expired_sessions()`, `pos_purge_expired_claims()` and
//   `pos_purge_login_attempts()` — created in db/migrations/0008_maintenance_sweeps.sql and
//   called by the application as well. A retention rule written twice is a retention rule
//   that will eventually mean two different things depending on who cleaned up.
//
// WHY IT CONNECTS AS THE RUNTIME ROLE, NOT THE OWNER
//   `DATABASE_URL` is `posify_app`: LOGIN, NOCREATEDB, CONNECTION LIMIT 40, data rights on
//   the tables it needs. `DATABASE_ADMIN_URL` is the role that can rewrite the schema, and a
//   job that runs unattended every night, written into Windows Task Scheduler, is exactly the
//   credential that should be least-privileged. If a sweep ever needs a right the app role
//   lacks, the fix is a narrower grant, not an admin URL in the task.
//
// WHY PRODUCTION NEEDS A FLAG
//   Not because the deletes are dangerous — they touch rows the schema itself defines as
//   finished — but because this command authenticates only to the database, and therefore
//   cannot tell who typed it. On the shop's own machine that is fine and expected. Against a
//   live till, `--allow-production` has to be typed deliberately once, in the scheduled task,
//   where it is at least a decision someone made in writing.
//
// WHAT THIS COMMAND WILL NEVER DO
//   Touch `pos_audit_events`, `gift_card_entries`, `loyalty_entries`, `stock_movements` or
//   `journal_lines`. The audit table has a trigger that raises on DELETE (0001) and this tool
//   does not argue with it; the ledgers are the accounting record. Financial history gets a
//   retention policy when the owner decides on one, in its own migration, not as a side effect
//   of a cleanup script.
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { Client } from 'pg'

const ROOT = fileURLToPath(new URL('..', import.meta.url))

function die(message) {
  process.stderr.write('db:maintenance: ' + message + String.fromCharCode(10))
  process.exit(1)
}

// ---------------------------------------------------------------------------
// arguments
// ---------------------------------------------------------------------------
const args = process.argv.slice(2)
const options = {
  sessions: 500,
  claims: 1000,
  keepDays: 90,
  attemptsLimit: 10_000,
  dryRun: false,
  json: false,
  allowProduction: false,
}

for (const arg of args) {
  const match = /^--([a-z-]+)(?:=(.*))?$/.exec(arg)
  if (!match) die('unknown argument ' + arg + '. Try --dry-run, --sessions=N, --claims=N, --keep-days=N, --attempts-limit=N, --json, --allow-production.')
  const [, name, value] = match

  const flagKey = { 'dry-run': 'dryRun', json: 'json', 'allow-production': 'allowProduction' }[name]
  if (flagKey) {
    if (value !== undefined) die('--' + name + ' is a flag and takes no value')
    options[flagKey] = true
    continue
  }

  const numericKey = { sessions: 'sessions', claims: 'claims', 'keep-days': 'keepDays', 'attempts-limit': 'attemptsLimit' }[name]
  if (!numericKey) die('unknown argument --' + name)
  const parsed = Number(value)
  if (!Number.isInteger(parsed) || parsed < 1) die('--' + name + ' needs a whole number of 1 or more, got ' + value)
  options[numericKey] = parsed
}

// ---------------------------------------------------------------------------
// environment
// ---------------------------------------------------------------------------
// Resolved from this file's location, not the working directory: a scheduled task starts
// in whatever directory Task Scheduler was given, and a script that silently reads no
// .env.local from there would fail with a connection error that blames the database.
const envFile = ['.env.local', '.env'].map((name) => ROOT + '/' + name).find((path) => existsSync(path))
if (!envFile) die('no .env.local found next to this repository. Run `npm run db:setup` first.')
process.loadEnvFile(envFile)

const connectionString = process.env.DATABASE_URL
if (!connectionString) die('DATABASE_URL is not set in ' + envFile)

if (process.env.NODE_ENV === 'production' && !options.allowProduction) {
  die('NODE_ENV=production. The sweep is safe to schedule, but it should be scheduled on purpose: re-run with --allow-production.')
}

// ---------------------------------------------------------------------------
// environment
// ---------------------------------------------------------------------------
// the run
// ---------------------------------------------------------------------------
async function main() {
  const db = new Client({ connectionString, application_name: 'posify-db-maintenance' })
  await db.connect()

  try {
    // A missing function means 0008 has not been applied. Saying so is far more useful
    // than the 42883 Postgres raises, which reads like a typo in this file.
    const present = await db.query(
      `SELECT p.proname
         FROM pg_proc p
         JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public'
          AND p.proname IN ('pos_purge_expired_sessions','pos_purge_expired_claims','pos_purge_login_attempts')`,
    )
    if (present.rowCount < 3) {
      die('the sweep functions are missing (' + present.rowCount + ' of 3 found). Run `npm run db:migrate`.')
    }

    const targets = [
      {
        name: 'sessions',
        table: 'app_sessions',
        sql: 'SELECT pos_purge_expired_sessions($1) AS removed',
        params: [options.sessions],
        limit: options.sessions,
        flag: '--sessions',
        // `after` is what is left in the table, so the operator can see whether the nightly
        // batch is keeping up or the limit is simply too small for the backlog.
        note: 'revoked, or past absolute expiry by more than seven days',
      },
      {
        name: 'claims',
        table: 'idempotency_keys',
        sql: 'SELECT pos_purge_expired_claims($1) AS removed',
        params: [options.claims],
        limit: options.claims,
        flag: '--claims',
        note: 'whose replay window has closed',
      },
      {
        name: 'login attempts',
        table: 'pos_login_attempts',
        sql: 'SELECT pos_purge_login_attempts($1, $2) AS removed',
        params: [options.keepDays, options.attemptsLimit],
        limit: options.attemptsLimit,
        flag: '--attempts-limit',
        note: 'older than ' + options.keepDays + ' days',
      },
    ]

    const startedAt = Date.now()
    const report = []
    let failed = 0

    if (options.dryRun) await db.query('BEGIN')

    for (const target of targets) {
      const before = await db.query('SELECT count(*)::int AS n FROM ' + target.table).then((r) => Number(r.rows[0].n))
      let removed = 0
      let error = null
      try {
        const result = await db.query(target.sql, target.params)
        removed = Number(result.rows[0].removed)
      } catch (cause) {
        error = cause.message ?? String(cause)
        failed += 1
      }
      const after = await db.query('SELECT count(*)::int AS n FROM ' + target.table).then((r) => Number(r.rows[0].n))
      report.push({ target, before, removed, after, error })
    }

    // The dry run measured real work and then refused it. Same statements, same plan, so
    // the number printed is the number a real run would remove — unlike a SELECT count,
    // which would drift out of agreement with the DELETE the moment either changed.
    if (options.dryRun) await db.query('ROLLBACK')

    const elapsed = Date.now() - startedAt

    if (options.json) {
      process.stdout.write(
        JSON.stringify({
          at: new Date().toISOString(),
          dryRun: options.dryRun,
          elapsedMs: elapsed,
          sweeps: report.map((entry) => ({
            name: entry.target.name,
            table: entry.target.table,
            before: entry.before,
            removed: entry.removed,
            after: entry.after,
            error: entry.error,
          })),
        }) + String.fromCharCode(10),
      )
    } else {
      // A timestamp in the first column, because the scheduled job appends to one file and
      // "the attempts table has been empty since Tuesday" has to be answerable from it.
      const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ')
      process.stdout.write(
        'db:maintenance  ' + stamp + (options.dryRun ? '  — dry run, nothing was deleted' : '') + String.fromCharCode(10),
      )
      for (const entry of report) {
        const line =
          '  ' + entry.target.name.padEnd(15) +
          (entry.error ? 'FAILED  ' + entry.error : 'removed ' + String(entry.removed).padStart(7)) +
          '   (rows left: ' + entry.after + ' — ' + entry.target.note + ')' + String.fromCharCode(10)
        process.stdout.write(line)
      }
      process.stdout.write('  in ' + elapsed + ' ms' + String.fromCharCode(10))
      // A batch that came back exactly full is the signal that more is due than would fit in
      // one statement — the sweep will keep working through it on the following nights, but
      // the operator should know the backlog is bigger than one run, not that it finished.
      const saturated = report.filter((entry) => !entry.error && entry.removed === entry.target.limit)
      for (const entry of saturated) {
        process.stdout.write(
          '  note: ' + entry.target.name + ' filled its batch (' + entry.removed + '). Rows remain; raise ' +
            entry.target.flag + ' or let the schedule run more often.' + String.fromCharCode(10),
        )
      }
    }

    if (failed) {
      process.stdout.write(String.fromCharCode(10) + 'db:maintenance: ' + failed + ' sweep(s) failed.' + String.fromCharCode(10))
      process.exit(1)
    }
  } finally {
    await db.end()
  }
}

main().catch((error) => {
  die(error.stack ?? String(error))
})
