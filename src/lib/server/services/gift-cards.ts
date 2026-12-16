import 'server-only'

// Gift cards: stored value a customer has paid for, and the ledger that says why it is what it is.
// Rules and the missing operation: docs/gift-cards.md
//
// WHY EVERY WRITE IS TWO STATEMENTS
//   `gift_cards.balance` is a materialised sum of `gift_card_entries`, and the entries table has a trigger
//   (`gift_card_entries_no_change`) that rejects UPDATE and DELETE. So the only way to move money is forward:
//   update the balance, then record the movement with the balance the row actually ended on. The second
//   statement reads that figure from the UPDATE's RETURNING rather than recomputing it, which is the only
//   reason `v_gift_card_balance_drift` stays empty.
//
// WHY MONEY IS NEVER TOUCHED IN JAVASCRIPT
//   `balance + $2::numeric` is the whole arithmetic of this file. A correction that cannot take the card below
//   zero is refused by the same statement that would have written it, so there is no read-then-decide window
//   for two operators at one counter.

import { z } from 'zod'

import { query, withTransaction } from '../db/pool'
import type { PoolClient } from 'pg'
import { auditIn } from '../audit'
import { ApiError } from '../http/errors'
import { decodeCursor, encodeCursor, toCursorPage, type CursorPage } from '../http/envelope'
import type { Principal } from '../security/session'
import type {
  GiftCardActiveInput,
  GiftCardAdjustmentInput,
  GiftCardIssueInput,
  GiftCardSearchQuery,
  GiftCardState,
  GiftCardTopUpInput,
} from '../contracts/gift-cards'

export type GiftCardRow = {
  id: string
  code: string
  /** Money, so text end to end. */
  balance: string
  active: boolean
  customerId: string | null
  customerName: string | null
  openedOn: string
  lastActivityAt: string | null
}

export type GiftCardEntry = {
  id: string
  kind: string
  amount: string
  balanceAfter: string
  actorName: string
  reason: string | null
  saleId: string | null
  saleReturnId: string | null
  occurredAt: string
}

type EntrySqlRow = {
  id: string
  kind: string
  amount: string
  balance_after: string
  actor_name: string
  reason: string | null
  sale_id: string | null
  sale_return_id: string | null
  occurred_at: Date
}

export type GiftCardDetail = GiftCardRow & {
  /** Sum of this card's entries. The figure `balance` is a materialisation of. */
  ledgerBalance: string
  /** True when the two disagree, which the database's own drift view would also report. */
  drift: boolean
  entries: GiftCardEntry[]
  entriesTruncated: boolean
}

const CARD_FIELDS = `
  SELECT g.id, g.code, g.balance::text AS balance, g.active, g.customer_id, c.name AS customer_name,
         to_char(g.created_at, 'YYYY-MM-DD') AS opened_on,
         (SELECT max(e.occurred_at) FROM gift_card_entries e WHERE e.card_id = g.id) AS last_activity
    FROM gift_cards g
    LEFT JOIN customers c ON c.id = g.customer_id`

const ENTRY_FIELDS = `
  SELECT e.id::text AS id, e.kind, e.amount::text AS amount, e.balance_after::text AS balance_after,
         e.actor_name, e.reason, e.sale_id, e.sale_return_id, e.occurred_at
    FROM gift_card_entries e`

type CardSqlRow = {
  id: string
  code: string
  balance: string
  active: boolean
  customer_id: string | null
  customer_name: string | null
  opened_on: string
  last_activity: Date | null
}

function asCard(row: CardSqlRow): GiftCardRow {
  return {
    id: row.id,
    code: row.code,
    balance: row.balance,
    active: row.active,
    customerId: row.customer_id,
    customerName: row.customer_name,
    openedOn: row.opened_on,
    lastActivityAt: row.last_activity ? row.last_activity.toISOString() : null,
  }
}

const cardCursorSchema = z.object({ code: z.string().min(1), id: z.uuid() })

/**
 * Every card the shop has issued, by code — there is no branch here, because stored value is not stock: a
 * card bought in one shop is spendable in any of them, which is what `services/sales.ts` already assumes.
 */
export async function listGiftCards(principal: Principal, params: GiftCardSearchQuery): Promise<CursorPage<GiftCardRow>> {
  const cursor = params.cursor ? cardCursorSchema.parse(decodeCursor(params.cursor, cardCursorSchema)) : null

  const rows = await query<CardSqlRow>(
    `${CARD_FIELDS}
      WHERE ($1::text IS NULL OR g.code ILIKE '%' || $1 || '%' OR c.name ILIKE '%' || $1 || '%'
                              OR c.phone ILIKE '%' || $1 || '%')
        AND ($2::text IS NULL OR g.code = $2::text)
        AND ($3::text IS NULL OR (g.active AND $3::text = 'active') OR (NOT g.active AND $3::text = 'frozen'))
        AND ($4::text IS NULL OR (g.code, g.id) > ($4::text, $5::uuid))
      ORDER BY g.code, g.id
      LIMIT $6`,
    [params.q ?? null, params.code ?? null, params.state ?? null, cursor?.code ?? null, cursor?.id ?? null, params.limit + 1],
  )

  return toCursorPage(rows.rows.map(asCard), params.limit, (row) => encodeCursor({ code: row.code, id: row.id }))
}


/**
 * The one money path: move the balance, then record the movement with the balance the row actually ended on.
 *
 * The card is read under a lock first, so the two refusals a caller can trigger stay distinguishable — a card
 * that does not exist and a correction that would take one below zero — and the sentence can quote the balance
 * the card holds at that moment rather than one read a statement earlier.
 */
async function moveValue(
  client: PoolClient,
  input: { cardId: string; delta: string; kind: string; actorId: string; actorName: string; reason: string | null },
): Promise<{ code: string; balance: string }> {
  const card = await client.query<{ code: string; balance: string; active: boolean }>(
    'SELECT code, balance::text AS balance, active FROM gift_cards WHERE id = $1 FOR UPDATE',
    [input.cardId],
  )
  const held = card.rows[0]
  if (!held) throw new ApiError('NOT_FOUND', 'There is no gift card with that id.')

  const moved = await client.query<{ balance: string }>(
    `UPDATE gift_cards
        SET balance = balance + $2::numeric
      WHERE id = $1 AND balance + $2::numeric >= 0
    RETURNING balance::text AS balance`,
    [input.cardId, input.delta],
  )
  const after = moved.rows[0]
  if (!after) {
    throw new ApiError(
      'CONFLICT',
      `That would take ${held.code} below zero. It holds ${held.balance} right now, so the largest correction downward is ${held.balance}.`,
    )
  }

  await client.query(
    `INSERT INTO gift_card_entries (card_id, kind, amount, balance_after, actor_id, actor_name, reason)
          VALUES ($1, $2, $3::numeric, $4::numeric, $5, $6, NULLIF($7, ''))`,
    [input.cardId, input.kind, input.delta, after.balance, input.actorId, input.actorName, input.reason ?? ''],
  )
  return { code: held.code, balance: after.balance }
}

/** Issuing: the card is created at zero and the opening amount moves through the same money path. */
export async function issueGiftCard(principal: Principal, input: GiftCardIssueInput): Promise<GiftCardRow> {
  const id = await withTransaction(async (client) => {
    if (input.customerId) {
      const customer = await client.query<{ name: string }>('SELECT name FROM customers WHERE id = $1', [input.customerId])
      if (!customer.rows[0]) {
        throw new ApiError('VALIDATION_ERROR', 'That customer is not on the books, so a card cannot be issued in their name.')
      }
    }

    const created = await client
      .query<{ id: string }>(
        'INSERT INTO gift_cards (code, balance, customer_id, active) VALUES ($1, 0, $2, true) RETURNING id',
        [input.code, input.customerId ?? null],
      )
      .catch((error: unknown) => {
        // The shop's own number on a physical card, so the refusal is about the cards, not the form field.
        const pg = error as { code?: string; constraint?: string }
        if (pg.code === '23505' && pg.constraint === 'gift_cards_code_key') {
          throw new ApiError('CONFLICT', `A card with the code ${input.code} is already issued. Two cards on one number cannot be told apart when a customer brings one back.`)
        }
        throw error
      })
    const cardId = created.rows[0].id

    await moveValue(client, {
      cardId,
      delta: input.amount,
      kind: 'issue',
      actorId: principal.staffId,
      actorName: principal.name,
      reason: input.note?.trim() ?? null,
    })

    await auditIn(client, {
      staffId: principal.staffId,
      action: 'gift_card.issued',
      target: `gift_card:${cardId}`,
      metadata: { code: input.code, amount: input.amount, customerId: input.customerId ?? null },
    })
    return cardId
  })

  return getGiftCard(principal, id)
}

export async function topUpGiftCard(principal: Principal, id: string, input: GiftCardTopUpInput): Promise<GiftCardRow> {
  await withTransaction(async (client) => {
    await moveValue(client, {
      cardId: id,
      delta: input.amount,
      kind: 'top_up',
      actorId: principal.staffId,
      actorName: principal.name,
      reason: input.note?.trim() ?? null,
    })
    await auditIn(client, {
      staffId: principal.staffId,
      action: 'gift_card.top_up',
      target: `gift_card:${id}`,
      metadata: { amount: input.amount, note: input.note ?? null },
    })
  })
  return getGiftCard(principal, id)
}

/**
 * A correction, signed. The reason is required because this is the only path that moves money with nothing
 * bought: an unexplained balance change on a customer's paid-for value is exactly what an audit looks for.
 */
export async function adjustGiftCard(
  principal: Principal,
  id: string,
  input: GiftCardAdjustmentInput,
): Promise<GiftCardRow> {
  await withTransaction(async (client) => {
    await moveValue(client, {
      cardId: id,
      delta: input.amount,
      kind: 'adjustment',
      actorId: principal.staffId,
      actorName: principal.name,
      reason: input.reason.trim(),
    })
    await auditIn(client, {
      staffId: principal.staffId,
      action: 'gift_card.adjusted',
      target: `gift_card:${id}`,
      metadata: { amount: input.amount, reason: input.reason.trim() },
    })
  })
  return getGiftCard(principal, id)
}

/**
 * Freeze and unfreeze. Deliberately not a void: `active = false` stops the card being spent at any till
 * (`services/sales.ts` refuses a card where NOT active) without deciding where the remaining money goes.
 * Writes stay allowed on a frozen card, because correcting a card is how you get to the point of voiding it.
 */
export async function setGiftCardActive(
  principal: Principal,
  id: string,
  input: GiftCardActiveInput,
): Promise<GiftCardRow> {
  await withTransaction(async (client) => {
    const locked = await client.query<{ id: string; code: string }>('SELECT code FROM gift_cards WHERE id = $1 FOR UPDATE', [id])
    if (!locked.rows[0]) throw new ApiError('NOT_FOUND', 'There is no gift card with that id.')

    await client.query('UPDATE gift_cards SET active = $2 WHERE id = $1', [id, input.active])
    await auditIn(client, {
      staffId: principal.staffId,
      action: input.active ? 'gift_card.reactivated' : 'gift_card.frozen',
      target: `gift_card:${id}`,
      metadata: { code: locked.rows[0].code },
    })
  })
  return getGiftCard(principal, id)
}


/** How many entries one card's dialog reads. A card is spent a few times a week, so this is a page, not a cap. */
const ENTRIES_PER_CARD = 200

/**
 * One card, its ledger, and the two balances side by side.
 *
 * `ledgerBalance` is the sum of the entries and `balance` is the materialised figure the till spends. They are
 * meant to be equal — `v_gift_card_balance_drift` exists to catch the moment they are not — and this is the
 * only place the app computes the sum, because here it is bounded by one indexed card rather than by every
 * card the shop has issued. When they disagree, the ledger is the truth: it cannot be updated or deleted at
 * all, while the balance column can.
 */
export async function getGiftCard(principal: Principal, id: string): Promise<GiftCardDetail> {
  const card = await query<CardSqlRow>(`${CARD_FIELDS} WHERE g.id = $1`, [id])
  const row = card.rows[0]
  if (!row) throw new ApiError('NOT_FOUND', 'There is no gift card with that id.')

  const entries = await query<EntrySqlRow>(
    `${ENTRY_FIELDS} WHERE e.card_id = $1 ORDER BY e.id DESC LIMIT $2`,
    [id, ENTRIES_PER_CARD + 1],
  )
  const summed = await query<{ ledger: string }>(
    'SELECT COALESCE(sum(e.amount), 0)::numeric(14,2)::text AS ledger FROM gift_card_entries e WHERE e.card_id = $1',
    [id],
  )

  const ledgerBalance = summed.rows[0].ledger
  return {
    ...asCard(row),
    ledgerBalance,
    drift: ledgerBalance !== row.balance,
    entriesTruncated: entries.rows.length > ENTRIES_PER_CARD,
    entries: entries.rows.slice(0, ENTRIES_PER_CARD).map((entry) => ({
      id: entry.id,
      kind: entry.kind,
      amount: entry.amount,
      balanceAfter: entry.balance_after,
      actorName: entry.actor_name,
      reason: entry.reason,
      saleId: entry.sale_id,
      saleReturnId: entry.sale_return_id,
      occurredAt: entry.occurred_at.toISOString(),
    })),
  }
}
