import 'server-only'

// The supplier master.
//
// WHY A DELETE IS ALMOST NEVER THE RIGHT ANSWER
//   A supplier is named by orders, invoices, bills and credit notes that are still printed on paper
//   in somebody's file. Removing the row would leave those documents pointing at nothing, and the
//   payables report — which has to be reproducible years later — would stop being able to say who was
//   owed. So the endpoint retires the supplier (`active = false`) by default and refuses outright once
//   any document names it. `active` is the soft state; the delete only succeeds on a row that was a
//   typing mistake.
//
// NOTHING HERE SETS A BALANCE
//   `suppliers.balance` is written by the invoice, payment and return paths in the transaction that
//   writes the document behind it. `v_supplier_balance_drift` reports a row if a stored figure ever
//   disagrees with its documents, so a write path that tried to set the balance by hand would be
//   caught by a check rather than by an argument.

import { query, withTransaction } from '../db/pool'
import { auditIn } from '../audit'
import { ApiError } from '../http/errors'
import { decodeCursor, encodeCursor, toCursorPage, type CursorPage } from '../http/envelope'
import type { Principal } from '../security/session'
import type { SupplierCreateInput, SupplierPatchInput, SupplierSearchQuery } from '../contracts/suppliers'
import { z } from 'zod'

const supplierCursorSchema = z.object({
  /** The lowercased name: the unique index the page walks, and the order every screen lists in. */
  name: z.string().min(1),
  id: z.string().uuid(),
})

export type SupplierSummary = {
  id: string
  name: string
  phone: string | null
  email: string | null
  address: string | null
  contactName: string | null
  taxNumber: string | null
  notes: string | null
  termsDays: number
  active: boolean
  /** What the shop owes, as the database holds it. A string: this figure goes on a cheque. */
  balance: string
  /** Derived at read time from the bills' due dates — never a stored "overdue" figure. */
  overdueBalance: string
  createdAt: string
}

export type SupplierDetail = SupplierSummary & {
  openBills: number
  openOrders: number
  suppliedProducts: number
  invoicesCount: number
}

type SupplierRow = {
  id: string
  name: string
  phone: string | null
  email: string | null
  address: string | null
  contact_name: string | null
  tax_number: string | null
  notes: string | null
  terms_days: number
  active: boolean
  balance: string
  overdue_balance: string
  created_at: Date
  open_bills?: string | null
  open_orders?: string | null
  supplied_products?: string | null
  invoices_count?: string | null
}

const asSummary = (row: SupplierRow): SupplierSummary => ({
  id: row.id,
  name: row.name,
  phone: row.phone,
  email: row.email,
  address: row.address,
  contactName: row.contact_name,
  taxNumber: row.tax_number,
  notes: row.notes,
  termsDays: row.terms_days,
  active: row.active,
  balance: row.balance,
  overdueBalance: row.overdue_balance,
  createdAt: row.created_at.toISOString(),
})

/**
 * The payable figures, derived in SQL.
 *
 * `balance` is the materialised column and `overdue_balance` here is an alias for a sum over the
 * supplier's open bills against today's date — deliberately not a stored column, since a bill becomes
 * overdue when the clock passes `due_on` rather than when anyone writes a row. The two are read in
 * the same statement so a page of suppliers cannot show a balance from one moment and an overdue
 * figure from another.
 */
const SELECT_SUPPLIER = `
  SELECT s.id, s.name, s.phone, s.email, s.address, s.contact_name, s.tax_number, s.notes,
         s.terms_days, s.active, s.balance::text, s.created_at,
         COALESCE((SELECT sum(sb.total - sb.paid) FROM supplier_bills sb
                    WHERE sb.supplier_id = s.id AND sb.paid < sb.total
                      AND sb.due_on IS NOT NULL AND sb.due_on < CURRENT_DATE), 0)::text AS overdue_balance`

const SELECT_SUPPLIER_DETAIL = `${SELECT_SUPPLIER},
         (SELECT count(*) FROM supplier_bills sb
           WHERE sb.supplier_id = s.id AND sb.paid < sb.total)::text AS open_bills,
         (SELECT count(*) FROM purchase_orders po
           WHERE po.supplier_id = s.id AND po.cancelled_at IS NULL AND po.closed_at IS NULL
             AND po.status IN ('draft', 'sent', 'partially_received'))::text AS open_orders,
         (SELECT count(*) FROM supplier_products sp WHERE sp.supplier_id = s.id)::text AS supplied_products,
         (SELECT count(*) FROM purchase_invoices pi WHERE pi.supplier_id = s.id)::text AS invoices_count
    FROM suppliers s`

/**
 * Suppliers, A→Z.
 *
 * Paged on the lowercased name rather than on the write time: the screen lists them alphabetically
 * and a keyset has to walk the same ordering the page displays, or the cursor means "the row that
 * happened to be inserted twelfth" and a page boundary silently skips a supplier.
 */
export async function listSuppliers(
  principal: Principal,
  params: SupplierSearchQuery,
): Promise<CursorPage<SupplierSummary>> {
  void principal
  const cursor = params.cursor
    ? supplierCursorSchema.parse(decodeCursor(params.cursor, supplierCursorSchema))
    : null

  const rows = await query<SupplierRow>(
    `${SELECT_SUPPLIER}
    FROM suppliers s
      WHERE ($1::text IS NULL OR s.name ILIKE '%' || $1 || '%'
                          OR s.phone ILIKE '%' || $1 || '%'
                          OR s.tax_number ILIKE '%' || $1 || '%')
        AND ($2::boolean IS NULL OR (s.balance <> 0) = $2)
        AND ($3::boolean IS NULL OR s.active = $3)
        AND ($4::text IS NULL OR (lower(s.name), s.id) > ($4::text, $5::uuid))
      ORDER BY lower(s.name), s.id
      LIMIT $6`,
    [
      params.q ?? null,
      params.withBalance ?? null,
      params.active ?? null,
      cursor?.name ?? null,
      cursor?.id ?? null,
      params.limit + 1,
    ],
  )

  return toCursorPage(rows.rows.map(asSummary), params.limit, (row) =>
    encodeCursor({ name: row.name.toLowerCase(), id: row.id }),
  )
}

/** One supplier with the counts that decide whether it can still be edited or removed. */
export async function getSupplier(principal: Principal, id: string): Promise<SupplierDetail> {
  void principal
  const row = await query<SupplierRow>(`${SELECT_SUPPLIER_DETAIL} WHERE s.id = $1`, [id])
  const supplier = row.rows[0]
  if (!supplier) throw new ApiError('NOT_FOUND', 'That supplier does not exist.')

  return {
    ...asSummary(supplier),
    openBills: Number(supplier.open_bills ?? 0),
    openOrders: Number(supplier.open_orders ?? 0),
    suppliedProducts: Number(supplier.supplied_products ?? 0),
    invoicesCount: Number(supplier.invoices_count ?? 0),
  }
}

/**
 * Adds a supplier.
 *
 * The name is unique once case is folded (`suppliers_name_key`), and the refusal says so rather than
 * pretending the database hiccuped: two suppliers called "Al Barid" and "AL BARID" are one supplier
 * recorded twice, and their payable would be split across two rows nobody can reconcile.
 */
export async function createSupplier(
  principal: Principal,
  input: SupplierCreateInput,
): Promise<SupplierDetail> {
  const id = await withTransaction(async (client) => {
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO suppliers (name, phone, email, address, contact_name, tax_number, notes, terms_days, active)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING id`,
      [
        input.name,
        input.phone ?? null,
        input.email ?? null,
        input.address ?? null,
        input.contactName ?? null,
        input.taxNumber ?? null,
        input.notes?.trim() || null,
        input.termsDays,
        input.active,
      ],
    )
    const supplierId = inserted.rows[0]!.id

    await auditIn(client, {
      staffId: principal.staffId,
      action: 'purchasing.supplier_created',
      target: `supplier:${supplierId}`,
      metadata: { name: input.name, termsDays: input.termsDays, active: input.active },
    })

    return supplierId
  })

  return getSupplier(principal, id)
}

/**
 * Edits a supplier. Money and the balance are not in the patchable set, and no code path here can
 * reach them: see the header.
 */
export async function updateSupplier(
  principal: Principal,
  id: string,
  patch: SupplierPatchInput,
): Promise<SupplierDetail> {
  await withTransaction(async (client) => {
    const changed = await client.query(
      `UPDATE suppliers
          SET name         = COALESCE($2, name),
              phone        = CASE WHEN $3::boolean THEN $4 ELSE phone END,
              email        = CASE WHEN $5::boolean THEN $6 ELSE email END,
              address      = CASE WHEN $7::boolean THEN $8 ELSE address END,
              contact_name = CASE WHEN $9::boolean THEN $10 ELSE contact_name END,
              tax_number   = CASE WHEN $11::boolean THEN $12 ELSE tax_number END,
              notes        = CASE WHEN $13::boolean THEN $14 ELSE notes END,
              terms_days   = COALESCE($15, terms_days),
              active       = COALESCE($16, active)
        WHERE id = $1`,
      [
        id,
        patch.name ?? null,
        patch.phone !== undefined, patch.phone ?? null,
        patch.email !== undefined, patch.email ?? null,
        patch.address !== undefined, patch.address ?? null,
        patch.contactName !== undefined, patch.contactName ?? null,
        patch.taxNumber !== undefined, patch.taxNumber ?? null,
        patch.notes !== undefined, patch.notes?.trim() || null,
        patch.termsDays ?? null,
        patch.active ?? null,
      ],
    )
    if (!changed.rowCount) throw new ApiError('NOT_FOUND', 'That supplier does not exist.')

    await auditIn(client, {
      staffId: principal.staffId,
      action: 'purchasing.supplier_updated',
      target: `supplier:${id}`,
      metadata: { fields: Object.keys(patch) },
    })
  })

  return getSupplier(principal, id)
}

/**
 * Removes a supplier only if nothing has ever been bought from it.
 *
 * The counts are asked for in one statement rather than one query per table, so the answer is a
 * snapshot of a single instant: checking the orders, then the invoices, then the bills leaves windows
 * in which a document created between two of the reads is missed, and the delete then takes the
 * supplier out from under a payable.
 */
export async function deleteSupplier(principal: Principal, id: string): Promise<{ id: string }> {
  await withTransaction(async (client) => {
    const refs = await client.query<{
      name: string
      balance: string
      orders: string
      invoices: string
      bills: string
      returns: string
    }>(
      `SELECT s.name, s.balance::text,
              (SELECT count(*) FROM purchase_orders po WHERE po.supplier_id = s.id)::text AS orders,
              (SELECT count(*) FROM purchase_invoices pi WHERE pi.supplier_id = s.id)::text AS invoices,
              (SELECT count(*) FROM supplier_bills sb WHERE sb.supplier_id = s.id)::text AS bills,
              (SELECT count(*) FROM purchase_returns pr WHERE pr.supplier_id = s.id)::text AS returns
         FROM suppliers s WHERE s.id = $1 FOR UPDATE`,
      [id],
    )
    const supplier = refs.rows[0]
    if (!supplier) throw new ApiError('NOT_FOUND', 'That supplier does not exist.')

    const blockers = [
      { count: Number(supplier.orders), label: 'purchase order' },
      { count: Number(supplier.invoices), label: 'invoice' },
      { count: Number(supplier.bills), label: 'bill' },
      { count: Number(supplier.returns), label: 'return' },
    ].filter((entry) => entry.count > 0)

    if (blockers.length) {
      throw new ApiError(
        'CONFLICT',
        `${supplier.name} has ${blockers.map((entry) => `${entry.count} ${entry.label}${entry.count === 1 ? '' : 's'}`).join(', ')}. ` +
          `Retire the supplier instead — the documents still have to be able to say who they were bought from.`,
        { details: { orders: supplier.orders, invoices: supplier.invoices, bills: supplier.bills, returns: supplier.returns } },
      )
    }

    if (Number(supplier.balance) !== 0) {
      throw new ApiError(
        'CONFLICT',
        `${supplier.name} still has a balance of ${supplier.balance}. Settle it before removing the supplier.`,
      )
    }

    await client.query(`DELETE FROM supplier_products WHERE supplier_id = $1`, [id])
    await client.query(`DELETE FROM suppliers WHERE id = $1`, [id])

    await auditIn(client, {
      staffId: principal.staffId,
      action: 'purchasing.supplier_deleted',
      target: `supplier:${id}`,
      metadata: { name: supplier.name },
    })
  })

  return { id }
}
