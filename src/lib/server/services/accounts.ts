import 'server-only'

// The chart of accounts: the words the ledger is allowed to speak.
//
// WHY THIS MASTER IS READ WHOLE AND WRITTEN CAREFULLY
//   `accounts` is a master in the sense the other masters are — units, categories, VAT types — but its
//   rows are the join key of the accounting record. A unit name can be fixed with a rename; an
//   account that a thousand journal lines point at is a permanent part of every balance sheet the shop
//   has ever printed. So the read is a whole master (tens of rows, ordered the way a statement prints
//   them, no page cursor) and the writes are the guarded kind: a code or a type cannot move once a
//   line is posted, and a row cannot be deleted while anything references it.
//
// WHY NO BALANCE LIVES HERE
//   There is no balance column, and none is derived on this read. A per-account `SUM` over
//   `journal_lines` on a list endpoint is a full-history aggregate on every keystroke of a picker that
//   only wants a name (`AGENTS.md`, Scale). Balances are read where they are asked for — the ledger and
//   the trial balance — by a request that names the date it is true as of.
//
//   What this file does report is `hasPostings`: an `EXISTS` per account, which the index from 0017
//   answers by walking to the first line and stopping. It is the difference between a screen that can
//   explain why the delete button will fail and one that lets the operator discover it.
//
// WHY A LOCK ON A MASTER ROW IS WORTH TAKING
//   Changing an account's type is refused once it has postings. Checking that and writing it are two
//   statements, so a first posting could land between them. It does not: inserting a `journal_lines`
//   row takes a `FOR KEY SHARE` lock on the parent account row, and `SELECT … FOR UPDATE` conflicts
//   with exactly that. The database serialises the two without this file inventing a flag.

import type { PoolClient } from 'pg'
import { query, withTransaction } from '../db/pool'
import { auditIn } from '../audit'
import { ApiError } from '../http/errors'
import type { Principal } from '../security/session'
import { NORMAL_SIDE, type AccountCreateInput, type AccountPatchInput, type AccountSearchQuery, type AccountType } from '../contracts/accounts'

export type AccountDto = {
  id: string
  code: string
  name: string
  type: AccountType
  parentId: string | null
  parentCode: string | null
  parentName: string | null
  /** Which side a balance on this account is normally shown. Derived from `type`, never stored. */
  normalSide: 'debit' | 'credit'
  /** At least one journal line has been posted here. Guards the code, the type and the delete. */
  hasPostings: boolean
}

type AccountDbRow = {
  id: string
  code: string
  name: string
  type: string
  parentId: string | null
  parentCode: string | null
  parentName: string | null
  hasPostings: boolean
}

/**
 * Ordered the way a statement prints: short codes first, then the code itself.
 *
 * `code` is text, so a plain `ORDER BY code` puts 1000 before 999 — which is wrong for the numeric
 * chart the shop starts with and harmless for a lettered one. `length(code), code` is the numeric
 * order for digit codes and still deterministic for everything else.
 */
const SELECT_ACCOUNTS = `
  SELECT a.id, a.code, a.name, a.type, a.parent_id AS "parentId",
         parent.code AS "parentCode", parent.name AS "parentName",
         EXISTS (SELECT 1 FROM journal_lines l WHERE l.account_id = a.id) AS "hasPostings"
    FROM accounts a
    LEFT JOIN accounts parent ON parent.id = a.parent_id`

const asDto = (row: AccountDbRow): AccountDto => ({
  id: row.id,
  code: row.code,
  name: row.name,
  // `accounts_type_check` restricts this column to the contract's five values, so no parse is needed
  // and an unexpected sixth cannot arrive without the constraint failing first.
  type: row.type as AccountType,
  parentId: row.parentId,
  parentCode: row.parentCode,
  parentName: row.parentName,
  normalSide: NORMAL_SIDE[row.type as AccountType],
  hasPostings: row.hasPostings,
})

/** `GET /api/v1/accounts` — the whole chart, optionally narrowed for a picker. */
export async function listAccounts(params: AccountSearchQuery = {}): Promise<AccountDto[]> {
  const where: string[] = []
  const args: unknown[] = []
  if (params.q) {
    const needle = `%${params.q}%`
    where.push(`(a.code ILIKE $${args.length + 1} OR a.name ILIKE $${args.length + 2})`)
    args.push(needle, needle)
  }
  if (params.type) {
    where.push(`a.type = $${args.length + 1}`)
    args.push(params.type)
  }
  const rows = await query<AccountDbRow>(
    `${SELECT_ACCOUNTS}
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY length(a.code), a.code, a.name`,
    args,
  )
  return rows.rows.map(asDto)
}

/** One account by id, for a screen that holds an id and needs the name beside it. */
export async function getAccount(id: string): Promise<AccountDto> {
  const rows = await query<AccountDbRow>(`${SELECT_ACCOUNTS} WHERE a.id = $1`, [id])
  const row = rows.rows[0]
  if (!row) throw new ApiError('NOT_FOUND', 'There is no account with that id.')
  return asDto(row)
}

/**
 * What references an account, as counts.
 *
 * Four questions, each answered by one indexed lookup, and only on an explicit delete or a code/type
 * change. This is the read that turns `update_violates_foreign_key` into "14 expenses were paid from
 * this account", which is the difference between an operator retrying and an operator understanding.
 */
async function usages(client: PoolClient, id: string) {
  const rows = await client.query<{ what: string; n: string }>(
    `SELECT 'journal lines' AS what, count(*)::text AS n FROM journal_lines WHERE account_id = $1
     UNION ALL SELECT 'expenses', count(*)::text FROM expenses WHERE paid_from_account_id = $1
     UNION ALL SELECT 'fixed assets', count(*)::text FROM fixed_assets WHERE account_id = $1
     UNION ALL SELECT 'sub-accounts', count(*)::text FROM accounts WHERE parent_id = $1`,
    [id],
  )
  return rows.rows.filter((row) => Number(row.n) > 0)
}

export async function createAccount(principal: Principal, input: AccountCreateInput): Promise<AccountDto> {
  return withTransaction(async (client) => {
    if (input.parentId) await assertParentUsable(client, input.parentId, null, input.type)

    const inserted = await client
      .query<{ id: string }>(
        `INSERT INTO accounts (code, name, type, parent_id) VALUES ($1, $2, $3, $4) RETURNING id`,
        [input.code, input.name, input.type, input.parentId ?? null],
      )
      .catch((error: unknown) => {
        throw accountRefusal(error, input.code)
      })

    await auditIn(client, {
      staffId: principal.staffId,
      action: 'account.created',
      target: `account:${inserted.rows[0].id}`,
      metadata: { code: input.code, name: input.name, type: input.type, parentId: input.parentId ?? null },
    })
    return asDto((await client.query<AccountDbRow>(`${SELECT_ACCOUNTS} WHERE a.id = $1`, [inserted.rows[0].id])).rows[0])
  })
}

/**
 * Rename, re-parent, or — while nothing is posted — re-code and re-type.
 *
 * The row is locked FOR UPDATE before the guards, which is what makes "no postings yet" a fact about
 * the transaction rather than a fact about a moment (see the header).
 */
export async function updateAccount(principal: Principal, id: string, patch: AccountPatchInput): Promise<AccountDto> {
  if (Object.keys(patch).length === 0) {
    throw new ApiError('VALIDATION_ERROR', 'Nothing to change — the request carried no field.')
  }
  return withTransaction(async (client) => {
    // Lock first, with a statement the database will accept: `FOR UPDATE` cannot be applied to the
    // nullable side of an outer join, and `SELECT_ACCOUNTS` left-joins the parent for the name it
    // carries. The lock is the whole point — it is what a concurrent posting's `FOR KEY SHARE` conflicts
    // with — so it goes on the plain single-table read, and the projection is taken right after it.
    const locked = await client.query<{ code: string }>('SELECT code FROM accounts WHERE id = $1 FOR UPDATE', [id])
    if (!locked.rows[0]) throw new ApiError('NOT_FOUND', 'There is no account with that id.')

    const current = await client.query<AccountDbRow>(`${SELECT_ACCOUNTS} WHERE a.id = $1`, [id])
    const row = current.rows[0]
    if (!row) throw new ApiError('NOT_FOUND', 'There is no account with that id.')

    const wantsNewCode = patch.code !== undefined && patch.code !== row.code
    const wantsNewType = patch.type !== undefined && patch.type !== row.type
    if ((wantsNewCode || wantsNewType) && row.hasPostings) {
      const wanted = wantsNewCode && wantsNewType ? 'code and type' : wantsNewCode ? 'code' : 'type'
      const refs = await usages(client, id)
      throw new ApiError(
        'CONFLICT',
        `${row.code} ${row.name} already carries journal lines (${refs.map((u) => `${u.n} ${u.what}`).join(', ') || 'posted'}). ` +
          `Its ${wanted} cannot move: the balances already reported on it were reported under the old one. ` +
          `Retire it with a correcting entry and open the account you actually want.`,
      )
    }

    if (patch.parentId) {
      // `row.type` is a plain string on the DB shape; the CHECK makes it one of the five, and the cast
      // says so here rather than widening the guard's parameter to string (which would let a real
      // mismatch through).
      await assertParentUsable(client, patch.parentId, id, patch.type ?? (row.type as AccountType))
    }

    // `parentId` absent means keep it; explicit null means make it top level. COALESCE cannot tell
    // those apart, hence the boolean sentinel (the same shape `updateCategory` uses).
    const updated = await client
      .query(
        `UPDATE accounts
            SET code = COALESCE($2, code),
                name = COALESCE($3, name),
                type = COALESCE($4, type),
                parent_id = CASE WHEN $5::boolean THEN $6::uuid ELSE parent_id END
          WHERE id = $1`,
        [id, patch.code ?? null, patch.name ?? null, patch.type ?? null, patch.parentId !== undefined, patch.parentId ?? null],
      )
      .catch((error: unknown) => {
        throw accountRefusal(error, patch.code ?? row.code)
      })
    if (!updated.rowCount) throw new ApiError('NOT_FOUND', 'There is no account with that id.')

    await auditIn(client, {
      staffId: principal.staffId,
      action: 'account.updated',
      target: `account:${id}`,
      metadata: { code: row.code, ...patch },
    })
    return asDto((await client.query<AccountDbRow>(`${SELECT_ACCOUNTS} WHERE a.id = $1`, [id])).rows[0])
  })
}

/**
 * Removal, for an account nothing has ever been filed against.
 *
 * There is no archive flag on this table, so "retire it" is not something the schema can express — a
 * shop stops using an account by not posting to it, and the chart keeps showing what it traded under.
 * Deleting is therefore only for the accounts that turned out to be mis-typed or duplicated before
 * anything touched them, which is exactly the set this guard lets through.
 */
export async function deleteAccount(principal: Principal, id: string): Promise<{ id: string }> {
  return withTransaction(async (client) => {
    const existing = await client.query<{ code: string; name: string }>('SELECT code, name FROM accounts WHERE id = $1 FOR UPDATE', [id])
    const account = existing.rows[0]
    if (!account) throw new ApiError('NOT_FOUND', 'There is no account with that id.')

    const refs = await usages(client, id)
    if (refs.length) {
      throw new ApiError(
        'CONFLICT',
        `Cannot remove ${account.code} ${account.name}: ${refs.map((u) => `${u.n} ${u.what}`).join(', ')} reference it. ` +
          `An account in the accounting record stays where the record can point at it.`,
      )
    }

    await client.query('DELETE FROM accounts WHERE id = $1', [id])
    await auditIn(client, {
      staffId: principal.staffId,
      action: 'account.deleted',
      target: `account:${id}`,
      metadata: { code: account.code, name: account.name },
    })
    return { id }
  })
}

// ---------------------------------------------------------------------------
// Guards
// ---------------------------------------------------------------------------

/**
 * A parent must exist, must not be the account itself or one of its own descendants, and must be the
 * same type.
 *
 * The cycle is the reason a category tree is walked the same way: a chart with a loop in it has no
 * depth, and a statement that walks it never finishes. The type rule is narrower and specific to
 * accounting: an asset filed under a liability would be added to the wrong side of the balance sheet by
 * every rollup that groups by type, and nothing downstream could tell the operator which of the two
 * rows was wrong.
 */
async function assertParentUsable(client: PoolClient, parentId: string, selfId: string | null, type: AccountType): Promise<void> {
  const parent = await client.query<{ id: string; type: string; code: string; name: string }>(
    'SELECT id, type, code, name FROM accounts WHERE id = $1',
    [parentId],
  )
  const row = parent.rows[0]
  if (!row) throw new ApiError('VALIDATION_ERROR', 'That parent account does not exist. Pick one from the chart or leave it top level.')
  if (row.type !== type) {
    throw new ApiError(
      'VALIDATION_ERROR',
      `${row.code} ${row.name} is a ${row.type} account, so an account filed under it has to be a ${row.type} too. A statement groups by type, and a ${type} under a ${row.type} would be added to the wrong side of it.`,
    )
  }
  if (selfId) {
    const cycle = await client.query<{ found: string | null }>(
      `WITH RECURSIVE up AS (
         SELECT id, parent_id, 1 AS depth FROM accounts WHERE id = $2
         UNION ALL
         SELECT a.id, a.parent_id, u.depth + 1 FROM accounts a JOIN up u ON a.id = u.parent_id WHERE u.depth < 50
       )
       SELECT (SELECT id FROM up WHERE id = $1)::text AS found`,
      [selfId, parentId],
    )
    if (cycle.rows[0].found) {
      throw new ApiError('VALIDATION_ERROR', 'That would put an account inside itself. Pick a parent that is not one of its own sub-accounts.')
    }
  }
}

/** Unique violations are about the code, because the code is the only unique thing on this table. */
function accountRefusal(error: unknown, code: string): unknown {
  const pg = error as { code?: string }
  if (pg.code === '23505') {
    return new ApiError('CONFLICT', `Another account already uses the code ${code}. Codes are how a statement names a line, so two of them cannot be the same.`)
  }
  if (pg.code === '23514') {
    return new ApiError('VALIDATION_ERROR', 'That account type is not one the chart accepts: asset, liability, equity, income or expense.')
  }
  if (pg.code === '23503') {
    return new ApiError('VALIDATION_ERROR', 'That parent account does not exist. Pick one from the chart or leave it top level.')
  }
  return error
}
