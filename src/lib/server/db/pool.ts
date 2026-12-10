import 'server-only'

// The one connection pool. Nothing else in the codebase may import `pg`.
//
// WHY THE LIMITS ARE HERE AND NOT AT EACH CALL SITE
//   A shop runs this on the machine behind the counter, next to the printer
//   driver and the spreadsheet. Two settings make that survivable:
//
//   * `statement_timeout` — a report that turns into a sequential scan over 2.5M
//     sale lines must die in seconds and say so, not sit holding a connection
//     while the queue at the counter grows. The query is the bug; the timeout is
//     the alarm.
//   * `idle_in_transaction_session_timeout` — the failure mode that actually
//     locks a till is a transaction left open by a code path that returned
//     early. It blocks the next sale's `SELECT … FOR UPDATE` on the same drawer
//     row, and the shop cannot sell until someone restarts the server.
//
//   Timeouts are set per pool AND `SET LOCAL` per transaction, because `SET
//   LOCAL` is what makes a long-running migration-style write possible without
//   raising the ceiling for everything else.

import { Pool, type PoolClient, type QueryResult, type QueryResultRow } from 'pg'
import { getEnv } from '../env'

const DEFAULT_STATEMENT_TIMEOUT_MS = 15_000
const DEFAULT_IDLE_TX_TIMEOUT_MS = 30_000

let pool: Pool | null = null

export function getPool(): Pool {
  if (pool) return pool
  const { DATABASE_URL } = getEnv()
  pool = new Pool({
    connectionString: DATABASE_URL,
    // One pool, sized for a shop, not a SaaS. Postgres costs ~10MB per backend
    // on a machine that is also running the printer service and the OS.
    max: 10,
    min: 0,
    // Reap idle connections so a long quiet evening does not hold ten backends
    // against a 40-connection server limit.
    idleTimeoutMillis: 60_000,
    connectionTimeoutMillis: 5_000,
    statement_timeout: DEFAULT_STATEMENT_TIMEOUT_MS,
    idle_in_transaction_session_timeout: DEFAULT_IDLE_TX_TIMEOUT_MS,
    // Named so `pg_stat_activity` says which process is which when the day does
    // not balance and someone has to find the query that is still running.
    application_name: 'posify-app',
    // `?sslmode=require` in the URL is the switch. A local install over loopback
    // has no certificate to trust and should not be told to invent one.
    ssl: /sslmode=require/.test(DATABASE_URL) ? { rejectUnauthorized: true } : undefined,
  })
  return pool
}

/** Escape hatch for the migration/verification scripts run in-process. */
export async function closePool() {
  if (!pool) return
  const ending = pool
  pool = null
  await ending.end()
}

export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params?: readonly unknown[],
): Promise<QueryResult<T>> {
  return getPool().query<T>(text, params as unknown[])
}

/** Single-row convenience. `null` means "not there", never "read failed". */
export async function queryOne<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params?: readonly unknown[],
): Promise<T | null> {
  const result = await query<T>(text, params)
  return result.rows[0] ?? null
}

/**
 * One business event = one transaction.
 *
 * A sale writes the header, the lines, the stock, the movements, the drawer,
 * both spendable ledgers and the audit row. If any of it fails, none of it may
 * remain: the receipt number goes back, the stock stays where it was, and the
 * drawer never saw the money. This is the only sanctioned way to write more than
 * one table.
 *
 * Retries are limited to the two conditions where the same statements are
 * guaranteed to be safe to run again — serialisation failure (40001) and
 * deadlock (40P01). Anything else propagates: retrying a constraint violation
 * just violates it again, and retrying an unknown outcome is how money gets
 * counted twice.
 */
const RETRYABLE_SQLSTATES = new Set(['40001', '40P01'])

export async function withTransaction<T>(
  work: (client: PoolClient) => Promise<T>,
  options: { retries?: number; statementTimeoutMs?: number } = {},
): Promise<T> {
  const retries = options.retries ?? 2
  let attempt = 0

  for (;;) {
    const client = await getPool().connect()
    try {
      await client.query('BEGIN')
      if (options.statementTimeoutMs) {
        // `SET` does not accept a bind parameter, so the value is coerced through
        // Number and re-serialised: anything that is not a finite integer becomes
        // NaN and Postgres rejects it, which is the outcome we want from a
        // malformed option rather than a string interpolated into SQL.
        const ms = Math.trunc(Number(options.statementTimeoutMs))
        if (!Number.isFinite(ms) || ms < 0) throw new Error(`invalid statementTimeoutMs: ${options.statementTimeoutMs}`)
        await client.query(`SET LOCAL statement_timeout = ${ms}`)
      }
      const result = await work(client)
      await client.query('COMMIT')
      return result
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {
        /* the connection is broken; releasing it below is the recovery */
      })
      const state = (error as { code?: string })?.code
      if (state && RETRYABLE_SQLSTATES.has(state) && attempt < retries) {
        attempt += 1
        // Deterministic-ish backoff: the other writer is already in flight, so a
        // fixed short pause is enough to break the tie without stalling the till.
        await new Promise((resolve) => setTimeout(resolve, 5 * attempt))
        continue
      }
      throw error
    } finally {
      client.release()
    }
  }
}
