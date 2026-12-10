import 'server-only'

import { query, withTransaction } from '../db/pool'
import { auditIn } from '../audit'
import type { Principal } from '../security/session'
import type { CustomerCreateInput, CustomerSearchQuery } from '../contracts/customers'

/**
 * The customer register, as a search and a create.
 *
 * `customers` carries no branch column, so it is one register for the chain — that is the
 * baseline's decision, and this reads it rather than quietly inventing a scope the schema cannot
 * express. If tills are ever meant to see only their own customers, the change is a `branch_id`
 * column plus a backfill, not a filter that pretends.
 */

const SEARCH = `
  SELECT id, name, phone, loyalty_points, due::text AS due, credit_limit::text AS credit_limit
    FROM customers
   WHERE name ILIKE '%' || $1 || '%' OR phone ILIKE '%' || $1 || '%'
   ORDER BY name, id
   LIMIT $2`

const INSERT_CUSTOMER = `
  INSERT INTO customers (name, phone, email)
  VALUES ($1, $2, $3)
  RETURNING id, name, phone, loyalty_points, due::text AS due, credit_limit::text AS credit_limit`

export type CustomerSummary = {
  id: string
  name: string
  phone: string | null
  loyaltyPoints: number
  /** Money, so a string: `due` is what the customer owes the shop. */
  due: string
  creditLimit: string
}

type CustomerRow = {
  id: string
  name: string
  phone: string | null
  loyalty_points: number
  due: string
  credit_limit: string
}

const asSummary = (row: CustomerRow): CustomerSummary => ({
  id: row.id,
  name: row.name,
  phone: row.phone,
  loyaltyPoints: row.loyalty_points,
  due: row.due,
  creditLimit: row.credit_limit,
})

export async function searchCustomers(
  principal: Principal,
  params: CustomerSearchQuery,
): Promise<{ rows: CustomerSummary[]; hasMore: boolean }> {
  const fetched = await query<CustomerRow>(SEARCH, [params.q, params.limit + 1])
  return {
    rows: fetched.rows.slice(0, params.limit).map(asSummary),
    hasMore: fetched.rows.length > params.limit,
  }
}

export async function createCustomer(principal: Principal, input: CustomerCreateInput): Promise<CustomerSummary> {
  return withTransaction(async (client) => {
    const inserted = await client.query<CustomerRow>(INSERT_CUSTOMER, [input.name, input.phone ?? null, input.email ?? null])
    const customer = inserted.rows[0]
    await auditIn(client, {
      staffId: principal.staffId,
      action: 'customer.created',
      target: `customer:${customer.id}`,
      metadata: { name: customer.name, phone: customer.phone },
    })
    return asSummary(customer)
  })
}
