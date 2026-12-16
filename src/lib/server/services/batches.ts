import 'server-only'

// The batch register: which batch of which product is sitting at this location, and until when.
//
// WHY THIS WRITES NO STOCK
//   `stock_movements` has a `production_in` value that nothing has ever written, and posting it here would
//   look like the missing piece falling into place. It is not: with no recipe table there is no
//   raw-material line to take out, so the shelf would rise out of nothing, on `inventory.adjust` alone,
//   while the one document that legitimately moves stock upward — an adjustment — waits for
//   `inventory.approve`. docs/production-batches.md has the full reason. What this file writes is the
//   label's truth: a number, a date, an expiry.
//
// WHY THE EXPIRY BUCKETS ARE SQL
//   The list's tabs and each row's badge are two renderings of one judgement. Written twice they disagree
//   the day somebody moves the seven days in one of them, and the operator sees a batch under "expiring"
//   badged "later". So the CASE is evaluated once, in `scoped`, and both sides read its result.

import { z } from 'zod'

import { query, withTransaction } from '../db/pool'
import { auditIn } from '../audit'
import { ApiError } from '../http/errors'
import { decodeCursor, encodeCursor, toCursorPage, type CursorPage } from '../http/envelope'
import type { Principal } from '../security/session'
import { PERMISSION, listAllows } from '@/lib/permission-match'
import { rolesHolding } from '../security/rbac'
import type { BatchCreateInput, BatchSearchQuery, BatchState } from '../contracts/batches'
import { assertPeriodOpen } from './periods'
import { localDay } from './stock'

/** How far ahead counts as "expiring soon". A display convention, and the only one in this file. */
const SOON_DAYS = 7

export type BatchRow = {
  id: string
  productId: string
  productName: string
  sku: string
  /** The product's base unit, because `quantity` is in base units and there is no unit column to say so. */
  unitName: string | null
  batchNo: string
  /** numeric(14,3) as text. */
  quantity: string
  producedOn: string
  expiresOn: string | null
  /** Negative once the batch is expired, null when it has no expiry date. */
  daysToExpiry: number | null
  state: BatchState
}

/**
 * The rows one location could be shown, before the page's own filters. Dates stay dates here so the keyset
 * comparison below is `date < date` rather than a text accident; `BATCH_PAGE` is where they become the text
 * the client reads. Both reads (the page and the single row after a write) are built from these two halves,
 * so a batch cannot be described one way in the list and another way in the dialog that just filed it.
 */
const BATCH_ROWS = `
  SELECT b.id, b.product_id, p.name AS product_name, p.sku, u.name AS unit_name,
         b.batch_no, b.quantity, b.produced_on, b.expires_on,
         (b.expires_on - CURRENT_DATE)::int AS days_to_expiry,
         CASE WHEN b.expires_on IS NULL                        THEN 'none'
              WHEN b.expires_on <  CURRENT_DATE                THEN 'expired'
              WHEN b.expires_on <= CURRENT_DATE + ${SOON_DAYS}  THEN 'soon'
              ELSE 'later' END::text AS state
    FROM product_batches b
    JOIN products p ON p.id = b.product_id
    LEFT JOIN units u ON u.id = p.unit_id`

const BATCH_FIELDS = `
  id, product_id, product_name, sku, unit_name, batch_no,
  quantity::text AS quantity,
  to_char(produced_on, 'YYYY-MM-DD') AS produced_on,
  to_char(expires_on, 'YYYY-MM-DD') AS expires_on,
  days_to_expiry, state`

type BatchSqlRow = {
  id: string
  product_id: string
  product_name: string
  sku: string
  unit_name: string | null
  batch_no: string
  quantity: string
  produced_on: string
  expires_on: string | null
  days_to_expiry: number | null
  state: BatchState
}

const asBatch = (row: BatchSqlRow): BatchRow => ({
  id: row.id,
  productId: row.product_id,
  productName: row.product_name,
  sku: row.sku,
  unitName: row.unit_name,
  batchNo: row.batch_no,
  quantity: row.quantity,
  producedOn: row.produced_on,
  expiresOn: row.expires_on,
  daysToExpiry: row.days_to_expiry,
  state: row.state,
})

const batchCursorSchema = z.object({ producedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/u), id: z.uuid() })

/** One location's batches, newest first. The location is the session's, never a parameter. */
export async function listBatches(principal: Principal, params: BatchSearchQuery): Promise<CursorPage<BatchRow>> {
  const cursor = params.cursor ? batchCursorSchema.parse(decodeCursor(params.cursor, batchCursorSchema)) : null

  const rows = await query<BatchSqlRow>(
    `WITH scoped AS (${BATCH_ROWS}
       WHERE b.branch_id = $1
         AND ($2::text IS NULL OR b.batch_no ILIKE '%' || $2 || '%'
                            OR p.name ILIKE '%' || $2 || '%'
                            OR p.sku ILIKE '%' || $2 || '%'))
      SELECT ${BATCH_FIELDS} FROM scoped
       WHERE ($3::text IS NULL OR state = $3::text)
         AND ($4::date IS NULL OR (produced_on, id) < ($4::date, $5::uuid))
       ORDER BY produced_on DESC, id DESC
       LIMIT $6`,
    [
      principal.branchId,
      params.q ?? null,
      params.state ?? null,
      cursor?.producedOn ?? null,
      cursor?.id ?? null,
      params.limit + 1,
    ],
  )

  return toCursorPage(rows.rows.map(asBatch), params.limit, (row) => encodeCursor({ producedOn: row.producedOn, id: row.id }))
}

async function getBatch(id: string, branchId: string): Promise<BatchRow> {
  const found = await query<BatchSqlRow>(
    `WITH scoped AS (${BATCH_ROWS} WHERE b.id = $1 AND b.branch_id = $2) SELECT ${BATCH_FIELDS} FROM scoped`,
    [id, branchId],
  )
  const row = found.rows[0]
  if (!row) throw new ApiError('NOT_FOUND', 'That batch is not on this location’s register.')
  return asBatch(row)
}

/** Refuses a date this caller may not book, before anything is written. */
async function assertProductionDay(principal: Principal, producedOn: string): Promise<void> {
  const today = localDay()
  if (producedOn > today) {
    throw new ApiError('VALIDATION_ERROR', 'A batch cannot be dated in the future — it has not been made yet.')
  }
  // Past-dating needs the same grant a back-dated transfer needs, and for the same reason: it puts a
  // document inside a week whose counts and takings have already been closed off by somebody else.
  // No reason is collected because the table has no column for one; the audit row carries the actor.
  if (producedOn < today && !listAllows(principal.permissions, PERMISSION.inventoryBackdate)) {
    throw ApiError.forbidden(PERMISSION.inventoryBackdate, await rolesHolding(PERMISSION.inventoryBackdate))
  }
}

export async function createBatch(principal: Principal, input: BatchCreateInput): Promise<BatchRow> {
  await assertProductionDay(principal, input.producedOn)

  const id = await withTransaction(async (client) => {
    await assertPeriodOpen(client, principal.branchId, input.producedOn)

    const product = await client.query<{ name: string }>('SELECT name FROM products WHERE id = $1', [input.productId])
    if (!product.rows[0]) {
      throw new ApiError('VALIDATION_ERROR', 'That product is not in the catalog, so it cannot have a batch.')
    }

    const inserted = await client
      .query<{ id: string }>(
        `INSERT INTO product_batches (product_id, branch_id, batch_no, quantity, produced_on, expires_on)
              VALUES ($1, $2, $3, $4::numeric, $5::date, NULLIF($6, '')::date)
         RETURNING id`,
        [
          input.productId,
          principal.branchId,
          input.batchNo,
          input.quantity,
          input.producedOn,
          input.expiresOn ?? '',
        ],
      )
      .catch((error: unknown) => {
        const pg = error as { code?: string; constraint?: string }
        if (pg.code === '23505') {
          throw new ApiError(
            'CONFLICT',
            `${product.rows[0].name} already has a batch “${input.batchNo}” at this location. Two batches on one number cannot be told apart on a recall.`,
          )
        }
        throw error
      })

    await auditIn(client, {
      staffId: principal.staffId,
      action: 'batch.created',
      target: `product_batch:${inserted.rows[0].id}`,
      metadata: { productId: input.productId, batchNo: input.batchNo, quantity: input.quantity, producedOn: input.producedOn },
    })
    return inserted.rows[0].id
  })

  return getBatch(id, principal.branchId)
}

/**
 * Removing a batch from the register. Allowed because the row is a leaf — no foreign key points at it, so
 * nothing downstream can be left pointing at a batch that has gone — but still period-guarded: the point of
 * closing a month is that its paperwork stops changing.
 */
export async function deleteBatch(principal: Principal, id: string): Promise<{ id: string }> {
  await withTransaction(async (client) => {
    const locked = await client.query<{ produced_on: string; batch_no: string; product_name: string }>(
      `SELECT to_char(b.produced_on, 'YYYY-MM-DD') AS produced_on, b.batch_no, p.name AS product_name
         FROM product_batches b
         JOIN products p ON p.id = b.product_id
        WHERE b.id = $1 AND b.branch_id = $2
          FOR UPDATE OF b`,
      [id, principal.branchId],
    )
    const row = locked.rows[0]
    if (!row) throw new ApiError('NOT_FOUND', 'That batch is not on this location’s register.')

    await assertPeriodOpen(client, principal.branchId, row.produced_on)
    await client.query('DELETE FROM product_batches WHERE id = $1', [id])
    await auditIn(client, {
      staffId: principal.staffId,
      action: 'batch.deleted',
      target: `product_batch:${id}`,
      metadata: { product: row.product_name, batchNo: row.batch_no, producedOn: row.produced_on },
    })
  })
  return { id }
}
