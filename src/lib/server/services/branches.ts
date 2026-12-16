import 'server-only'

// The branch list, for the one document that cannot be written without naming another branch.
//
// WHY THIS EXISTS AS ITS OWN READ
//   A stock transfer's destination is required input (`toBranchId`), so every transfer and request
//   form has to offer a pick-list of branches. The only existing read of that table is
//   `GET /api/v1/hr/options`, which is gated on `staff.view` and deliberately shows a non-owner only
//   their own branch (hr-options.ts). Neither half of that fits: a Stock Keeper holds
//   `inventory.adjust` and no staff grant, and a stock keeper with a one-item destination list
//   cannot ship anything.
//
// WHAT IS THEREFORE IN SCOPE, AND WHAT IS NOT
//   The name and the city — the two things the operator needs to tell two shops apart on a manifest.
//   No stock figures, no staff counts, no takings: this is the branch's identity, not its position.
//   The row count is a chain's number of shops, so the whole table is the honest size of the read
//   (`AGENTS.md`, bounded reads) and it is ordered by name so the picker is stable.
//
// WHY THE ORIGIN IS NOT HERE
//   The sending branch is the session's, and the transfer endpoints refuse a body that names it. This
//   list still contains it, because it is the same chain's shop and the destination picker is where
//   an operator notices they are about to send stock to themselves — the service refuses that too,
//   with a sentence rather than a mystery.

import { query, withTransaction } from '../db/pool'
import { auditIn } from '../audit'
import { ApiError } from '../http/errors'
import type { Principal } from '../security/session'
import type { BranchCreateInput, BranchPatchInput } from '../contracts/branches'

export type BranchOption = {
  id: string
  name: string
  city: string | null
  /** The chain's head office, marked so a picker can put it first. */
  isDefault: boolean
}

export async function listBranchOptions(): Promise<BranchOption[]> {
  const rows = await query<{ id: string; name: string; city: string | null; is_default: boolean }>(
    `SELECT id, name, city, is_default FROM branches ORDER BY is_default DESC, name, id`,
  )
  return rows.rows.map((row) => ({
    id: row.id,
    name: row.name,
    city: row.city,
    isDefault: row.is_default,
  }))
}


/**
 * The locations register.
 *
 * Stock facts answer for the session's own branch only. `services/inventory.ts` keeps that rule for the
 * same reason this one does: a `branchId` in a query string is an invitation for one shop to read another's
 * shelves. Every other location therefore returns those three fields as `null`, and the screen prints
 * "not yours to read" rather than a `0`, which an operator would read as "that shop is empty".
 */
export type StockLocation = {
  id: string
  name: string
  city: string | null
  isDefault: boolean
  openedOn: string
  productsTracked: number | null
  productsWithStock: number | null
  lastMovementAt: string | null
}

export async function listStockLocations(principal: Principal): Promise<StockLocation[]> {
  const branches = await query<{
    id: string
    name: string
    city: string | null
    is_default: boolean
    opened_on: string
  }>(
    `SELECT id, name, city, is_default, to_char(created_at, 'YYYY-MM-DD') AS opened_on
       FROM branches
      ORDER BY is_default DESC, name, id`,
  )

  const held = await query<{ tracked: number; in_stock: number; last_movement: Date | null }>(
    `SELECT count(*)::int AS tracked,
            count(*) FILTER (WHERE on_hand > 0)::int AS in_stock,
              (SELECT max(m.occurred_at) FROM stock_movements m WHERE m.branch_id = $1) AS last_movement
       FROM stock_levels
      WHERE branch_id = $1`,
    [principal.branchId],
  )
  const here = held.rows[0]

  return branches.rows.map((row) => {
    const mine = row.id === principal.branchId
    return {
      id: row.id,
      name: row.name,
      city: row.city,
      isDefault: row.is_default,
      openedOn: row.opened_on,
      productsTracked: mine ? here.tracked : null,
      productsWithStock: mine ? here.in_stock : null,
      lastMovementAt: mine && here.last_movement ? here.last_movement.toISOString() : null,
    }
  })
}


export type BranchDto = {
  id: string
  name: string
  city: string | null
  isDefault: boolean
  openedOn: string
}

const RETURN_BRANCH = `RETURNING id, name, city, is_default, to_char(created_at, 'YYYY-MM-DD') AS opened_on`

const asBranch = (row: { id: string; name: string; city: string | null; is_default: boolean; opened_on: string }): BranchDto => ({
  id: row.id,
  name: row.name,
  city: row.city,
  isDefault: row.is_default,
  openedOn: row.opened_on,
})

/**
 * Opening a location. `is_default` is never set here: which branch is the chain's head decides where
 * chain-wide documents and accounting periods sit, so a new shop starts as an ordinary one and the head
 * office stays whatever the migration that created it said.
 */
export async function createBranch(principal: Principal, input: BranchCreateInput): Promise<BranchDto> {
  return withTransaction(async (client) => {
    const inserted = await client.query<{
      id: string
      name: string
      city: string | null
      is_default: boolean
      opened_on: string
    }>(
      `INSERT INTO branches (name, city) VALUES ($1, NULLIF($2, '')) ${RETURN_BRANCH}`,
      [input.name.trim(), input.city?.trim() ?? ''],
    )
    const row = inserted.rows[0]
    await auditIn(client, {
      staffId: principal.staffId,
      action: 'branch.created',
      target: `branch:${row.id}`,
      metadata: { name: row.name, city: row.city },
    })
    return asBranch(row)
  })
}

/** Renaming is allowed forever, deleting is not — see docs/inventory-warehouses.md. */
export async function renameBranch(principal: Principal, id: string, input: BranchPatchInput): Promise<BranchDto> {
  return withTransaction(async (client) => {
    const locked = await client.query<{ id: string }>('SELECT id FROM branches WHERE id = $1 FOR UPDATE', [id])
    if (!locked.rows[0]) throw new ApiError('NOT_FOUND', 'There is no location with that id.')

    const updated = await client.query<{
      id: string
      name: string
      city: string | null
      is_default: boolean
      opened_on: string
    }>(
      `UPDATE branches
          SET name = COALESCE(NULLIF($2, ''), name),
              city = CASE WHEN $3::text IS NULL THEN city ELSE NULLIF($3, '') END
        WHERE id = $1 ${RETURN_BRANCH}`,
      [id, input.name?.trim() ?? '', input.city === undefined ? null : input.city.trim()],
    )
    const row = updated.rows[0]
    await auditIn(client, {
      staffId: principal.staffId,
      action: 'branch.renamed',
      target: `branch:${id}`,
      metadata: { name: row.name, city: row.city },
    })
    return asBranch(row)
  })
}
