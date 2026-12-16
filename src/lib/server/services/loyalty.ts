import 'server-only'

// Loyalty: the points a member holds, and the movements that say why.
// Why nothing is awarded automatically, and what the shop still has to choose: docs/loyalty.md
//
// THE SAME TWO-STATEMENT WRITE AS GIFT CARDS, FOR THE SAME REASON
//   `customers.loyalty_points` is a materialised sum of `loyalty_entries`, and that table has a trigger
//   (`loyalty_entries_no_change`) rejecting UPDATE and DELETE outright. So money-equivalent history here can
//   only move forward: change the balance, then record the movement against the figure the row actually ended
//   on, taken from the UPDATE's RETURNING rather than recomputed here. That is what keeps
//   `v_loyalty_points_drift` empty, and it is the only reason a screen like this can claim the ledger and the
//   balance agree.
//
// WHY THE LIST IS ALPHABETICAL AND NOT BY BALANCE
//   Ordering by `loyalty_points DESC` needs a cursor that mixes a descending number with an ascending name,
//   which is not a single tuple comparison and buys nothing a shop asked for: a member list is scanned by
//   name, and the two tabs already split members by whether they hold anything.

import { z } from 'zod'

import { query, withTransaction } from '../db/pool'
import { auditIn } from '../audit'
import type { PoolClient } from 'pg'
import { ApiError } from '../http/errors'
import { decodeCursor, encodeCursor, toCursorPage, type CursorPage } from '../http/envelope'
import type { Principal } from '../security/session'
import type { LoyaltyMovementInput, LoyaltySearchQuery } from '../contracts/loyalty'

export type LoyaltyMember = {
  id: string
  name: string
  phone: string | null
  points: number
  openedOn: string
  lastMovementAt: string | null
}

export type LoyaltyEntry = {
  id: string
  kind: string
  points: number
  pointsAfter: number
  actorName: string
  reason: string | null
  saleId: string | null
  occurredAt: string
}

const MEMBER_FIELDS = `
  SELECT c.id, c.name, c.phone, c.loyalty_points,
         to_char(c.created_at, 'YYYY-MM-DD') AS opened_on,
         (SELECT max(e.occurred_at) FROM loyalty_entries e WHERE e.customer_id = c.id) AS last_movement
    FROM customers c`

const ENTRY_FIELDS = `
  SELECT e.id::text AS id, e.kind, e.points, e.points_after, e.actor_name, e.reason, e.sale_id, e.occurred_at
    FROM loyalty_entries e`

type MemberSqlRow = {
  id: string
  name: string
  phone: string | null
  loyalty_points: number
  opened_on: string
  last_movement: Date | null
}

function asMember(row: MemberSqlRow): LoyaltyMember {
  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    points: row.loyalty_points,
    openedOn: row.opened_on,
    lastMovementAt: row.last_movement ? row.last_movement.toISOString() : null,
  }
}

const memberCursorSchema = z.object({ name: z.string().min(1), id: z.uuid() })

/**
 * Every member is a loyalty member — there is no separate membership row in this schema, so joining the
 * programme is being on the customer book.
 */
export async function listLoyaltyMembers(principal: Principal, params: LoyaltySearchQuery): Promise<CursorPage<LoyaltyMember>> {
  const cursor = params.cursor ? memberCursorSchema.parse(decodeCursor(params.cursor, memberCursorSchema)) : null

  const rows = await query<MemberSqlRow>(
    `${MEMBER_FIELDS}
      WHERE ($1::text IS NULL OR c.name ILIKE '%' || $1 || '%' OR c.phone ILIKE '%' || $1 || '%')
        AND ($2::text IS NULL OR (c.loyalty_points > 0 AND $2::text = 'holding')
                              OR (c.loyalty_points = 0 AND $2::text = 'empty'))
        AND ($3::text IS NULL OR (c.name, c.id) > ($3::text, $4::uuid))
      ORDER BY c.name, c.id
      LIMIT $5`,
    [params.q ?? null, params.state ?? null, cursor?.name ?? null, cursor?.id ?? null, params.limit + 1],
  )

  return toCursorPage(rows.rows.map(asMember), params.limit, (row) => encodeCursor({ name: row.name, id: row.id }))
}


/** How many movements one member's dialog reads. Bounded by the member's own indexed range. */
const ENTRIES_PER_MEMBER = 200

export type LoyaltyMemberDetail = LoyaltyMember & {
  /** Sum of this member's entries — the figure `points` is a materialisation of. */
  ledgerPoints: number
  drift: boolean
  entries: LoyaltyEntry[]
  entriesTruncated: boolean
}

/**
 * One member, their ledger, and both point figures side by side.
 *
 * When they disagree, the ledger is the truth — its rows cannot be updated or deleted at all, while the balance
 * column can — so the disagreement is printed instead of quietly reconciled. It should never appear.
 */
export async function getLoyaltyMember(principal: Principal, customerId: string): Promise<LoyaltyMemberDetail> {
  const member = await query<MemberSqlRow>(`${MEMBER_FIELDS} WHERE c.id = $1`, [customerId])
  const row = member.rows[0]
  if (!row) throw new ApiError('NOT_FOUND', 'That member is not on the customer book.')

  const entries = await query<{
    id: string
    kind: string
    points: number
    points_after: number
    actor_name: string
    reason: string | null
    sale_id: string | null
    occurred_at: Date
  }>(`${ENTRY_FIELDS} WHERE e.customer_id = $1 ORDER BY e.id DESC LIMIT $2`, [customerId, ENTRIES_PER_MEMBER + 1])

  const summed = await query<{ ledger: number }>(
    'SELECT COALESCE(sum(e.points), 0)::int AS ledger FROM loyalty_entries e WHERE e.customer_id = $1',
    [customerId],
  )

  return {
    ...asMember(row),
    ledgerPoints: summed.rows[0].ledger,
    drift: summed.rows[0].ledger !== row.loyalty_points,
    entriesTruncated: entries.rows.length > ENTRIES_PER_MEMBER,
    entries: entries.rows.slice(0, ENTRIES_PER_MEMBER).map((entry) => ({
      id: entry.id,
      kind: entry.kind,
      points: entry.points,
      pointsAfter: entry.points_after,
      actorName: entry.actor_name,
      reason: entry.reason,
      saleId: entry.sale_id,
      occurredAt: entry.occurred_at.toISOString(),
    })),
  }
}

/**
 * Awarding, redeeming or correcting — the only way points move in this app today, because the earn rate that
 * would make it automatic is a number the shop has not set (docs/loyalty.md).
 *
 * The member row is locked first so two operators at two counters cannot both read "40 points" and each
 * redeem 40, and so the refusal can quote the balance the member holds at that instant.
 */
export async function recordLoyaltyMovement(
  principal: Principal,
  input: LoyaltyMovementInput,
): Promise<LoyaltyMemberDetail> {
  const points = Number(input.points)
  const reason = input.reason.trim()

  const customerId = await withTransaction(async (client: PoolClient) => {
    const member = await client.query<{ name: string; points: number }>(
      'SELECT name, loyalty_points AS points FROM customers WHERE id = $1 FOR UPDATE',
      [input.customerId],
    )
    const held = member.rows[0]
    if (!held) {
      throw new ApiError('VALIDATION_ERROR', 'That member is not on the customer book, so points cannot be recorded against them.')
    }

    const moved = await client.query<{ points: number }>(
      `UPDATE customers
          SET loyalty_points = loyalty_points + $2::int
        WHERE id = $1 AND loyalty_points + $2::int >= 0
      RETURNING loyalty_points AS points`,
      [input.customerId, points],
    )
    const after = moved.rows[0]
    if (!after) {
      throw new ApiError(
        'CONFLICT',
        `${held.name} holds ${held.points} points, so ${points} cannot be taken away. The largest movement downward right now is -${held.points}.`,
      )
    }

    await client.query(
      `INSERT INTO loyalty_entries (customer_id, kind, points, points_after, actor_id, actor_name, reason)
            VALUES ($1, $2, $3::int, $4::int, $5, $6, $7)`,
      [input.customerId, input.kind, points, after.points, principal.staffId, principal.name, reason],
    )

    await auditIn(client, {
      staffId: principal.staffId,
      action: `loyalty.${input.kind}`,
      target: `customer:${input.customerId}`,
      metadata: { points, pointsAfter: after.points, reason },
    })
    return input.customerId
  })

  return getLoyaltyMember(principal, customerId)
}
