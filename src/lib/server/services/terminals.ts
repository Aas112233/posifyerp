import 'server-only'

import { query, withTransaction } from '../db/pool'
import { ApiError } from '../http/errors'
import { posAuditIn } from '../audit'
import { hashPin } from '../security/password'
import type { Principal } from '../security/session'
import type { TerminalCreateInput, TerminalUpdateInput } from '../contracts/terminals'

/**
 * Counter configuration, read and written by the server.
 *
 * ONE LIST, THREE USES. `FIELDS` below generates the SELECT projection, the PATCH's SET clause
 * and the row-to-DTO mapping. The obvious alternative — a hand-written SELECT, a hand-written
 * mapper and a hand-written whitelist — is three places that have to agree about 33 columns, and
 * the failure when they stop agreeing is a settings screen that saves a switch that silently does
 * nothing. `verify` asserts that the endpoint returns one key per entry here, so drift is a red
 * check rather than a quiet lie.
 *
 * The PATCH builds its SET from this map and nothing else: a client can name a field, it can never
 * name a column.
 */
const FIELDS = [
  ['name', 'name', 'text'],
  ['receiptPrefix', 'receipt_prefix', 'text'],
  ['isActive', 'is_active', 'bool'],
  ['paperFormat', 'paper_format', 'text'],
  ['printOnSale', 'print_on_sale', 'bool'],
  ['showLogo', 'show_logo', 'bool'],
  ['showTin', 'show_tin', 'bool'],
  ['showTaxLines', 'show_tax_lines', 'bool'],
  ['showItemCode', 'show_item_code', 'bool'],
  ['showCashier', 'show_cashier', 'bool'],
  ['showBarcode', 'show_barcode', 'bool'],
  ['headerText', 'header_text', 'text'],
  ['footerText', 'footer_text', 'text'],
  ['returnPolicy', 'return_policy', 'text'],
  ['taxRate', 'tax_rate', 'money'],
  ['vatTypeId', 'vat_type_id', 'uuid'],
  ['taxInclusive', 'tax_inclusive', 'bool'],
  ['roundingIncrement', 'rounding_increment', 'money'],
  ['quickAmounts', 'quick_amounts', 'amounts'],
  ['defaultCustomerName', 'default_customer_name', 'text'],
  ['requireShift', 'require_shift', 'bool'],
  ['requireCustomer', 'require_customer', 'bool'],
  ['customerAbove', 'customer_above', 'money'],
  ['allowDiscount', 'allow_discount', 'bool'],
  ['maxDiscountPercent', 'max_discount_percent', 'money'],
  ['allowPriceChange', 'allow_price_change', 'bool'],
  ['allowNegativeStock', 'allow_negative_stock', 'bool'],
  ['enterAddsFirst', 'enter_adds_first', 'bool'],
  ['clearSearchAfterAdd', 'clear_search_after_add', 'bool'],
  ['holdExpiryMinutes', 'hold_expiry_minutes', 'int'],
  ['requireApproval', 'require_approval', 'bool'],
  ['voidWindowMinutes', 'void_window_minutes', 'int'],
  ['cashOutLimit', 'cash_out_limit', 'money'],
] as const

const COLUMN_FOR: Record<string, string> = {}
const CAST_FOR: Record<string, string> = {}
for (const entry of FIELDS) {
  const key = entry[0]
  const column = entry[1]
  const kind = entry[2]
  COLUMN_FOR[key] = column
  CAST_FOR[key] = kind === 'money' ? '::numeric' : kind === 'int' ? '::integer' : kind === 'uuid' ? '::uuid' : kind === 'amounts' ? '::numeric[]' : ''
}

const PROJECTION = FIELDS.map((entry) => {
  const key = entry[0]
  const column = entry[1]
  const money = entry[2] === 'money'
  // Quoted, because an unquoted alias folds to lower case and `taxRate` would come back as
  // `taxrate`. The alias is the DTO key, so the quotes are load-bearing.
  return money ? `${column}::text AS "${key}"` : `${column} AS "${key}"`
}).join(', ')

const SELECT_TILL = `
  SELECT t.id AS "id", ${PROJECTION},
         open_r.id AS "openRegisterId"
    FROM pos_terminals t
    LEFT JOIN LATERAL (
      SELECT id FROM registers WHERE terminal_id = t.id AND status = 'open' LIMIT 1
    ) open_r ON TRUE
   WHERE t.id = $1 AND t.branch_id = $2`

const SELECT_TILLS = SELECT_TILL.replace('WHERE t.id = $1 AND t.branch_id = $2', 'WHERE t.branch_id = $1')

export type Terminal = {
  id: string
  name: string
  receiptPrefix: string
  isActive: boolean
  paperFormat: string
  printOnSale: boolean
  showLogo: boolean
  showTin: boolean
  showTaxLines: boolean
  showItemCode: boolean
  showCashier: boolean
  showBarcode: boolean
  headerText: string
  footerText: string
  returnPolicy: string
  taxRate: string
  vatTypeId: string | null
  taxInclusive: boolean
  roundingIncrement: string
  quickAmounts: string[]
  defaultCustomerName: string
  requireShift: boolean
  requireCustomer: boolean
  customerAbove: string
  allowDiscount: boolean
  maxDiscountPercent: string
  allowPriceChange: boolean
  allowNegativeStock: boolean
  enterAddsFirst: boolean
  clearSearchAfterAdd: boolean
  holdExpiryMinutes: number
  requireApproval: boolean
  voidWindowMinutes: number
  cashOutLimit: string
  /** The drawer the till is running right now, if any. Setup must not offer to delete that. */
  openRegisterId: string | null
}

type TillRow = Record<string, unknown>

const asTerminal = (row: TillRow): Terminal =>
  ({
    id: row.id,
    openRegisterId: row.openRegisterId ?? null,
    ...Object.fromEntries(FIELDS.map((entry) => [entry[0], row[entry[0]]])),
  }) as unknown as Terminal

export async function listTerminals(principal: Principal): Promise<Terminal[]> {
  const rows = await query<TillRow>(SELECT_TILLS, [principal.branchId])
  return rows.rows.map(asTerminal)
}

export async function createTerminal(principal: Principal, input: TerminalCreateInput): Promise<Terminal> {
  return withTransaction(async (client) => {
    const inserted = await client
      .query<TillRow>(
        `INSERT INTO pos_terminals (branch_id, name, receipt_prefix, paper_format)
         VALUES ($1, $2, $3, COALESCE($4, 'thermal_80'))
         RETURNING id`,
        [principal.branchId, input.name, input.receiptPrefix, input.paperFormat ?? null],
      )
      .catch((error) => {
        throw refusal(error)
      })

    const created = await client.query<TillRow>(SELECT_TILL, [inserted.rows[0].id, principal.branchId])
    const terminal = asTerminal(created.rows[0])
    // No terminal id on this row. `pos_audit_events.terminal_id` is a RESTRICT foreign key, so
    // pinning a brand-new till's own creation record to it would mean the till could never be
    // removed again — and audit rows cannot be deleted. The name is in the detail instead.
    await posAuditIn(client, {
      terminalId: null,
      branchId: principal.branchId,
      kind: 'config',
      actorId: principal.staffId,
      actorName: principal.name,
      detail: `Terminal ${terminal.name} (${terminal.receiptPrefix}) created.`,
    })
    return terminal
  })
}

/**
 * Apply a partial change.
 *
 * Only columns named in `FIELDS` can be reached, and the SET clause is assembled from that map, so
 * the request supplies values and never structure. A body that changes nothing is refused rather
 * than answered with a successful no-op, because a settings screen that "saved" nothing is the bug
 * this endpoint would otherwise be accused of.
 */
export async function updateTerminal(
  principal: Principal,
  terminalId: string,
  patch: TerminalUpdateInput,
): Promise<Terminal> {
  const keys = Object.keys(patch).filter((key) => patch[key as keyof TerminalUpdateInput] !== undefined)
  if (keys.length === 0) throw new ApiError('VALIDATION_ERROR', 'Send at least one field to change.')

  return withTransaction(async (client) => {
    const before = await client.query<TillRow>(SELECT_TILL, [terminalId, principal.branchId])
    const existing = before.rows[0]
    if (!existing) throw new ApiError('NOT_FOUND', 'That terminal is not at this branch.')

    const sets: string[] = []
    const values: unknown[] = []
    for (const key of keys) {
      const column = COLUMN_FOR[key]
      if (!column) throw new ApiError('VALIDATION_ERROR', 'That setting cannot be changed here.')
      const value = key === 'quickAmounts'
        ? (patch.quickAmounts ?? [])
        : (patch[key as keyof TerminalUpdateInput] ?? null)
      values.push(value)
      sets.push(`${column} = $${values.length}${CAST_FOR[key]}`)
    }
    sets.push('updated_at = now()')

    values.push(terminalId, principal.branchId)
    const where = `WHERE id = $${values.length - 1} AND branch_id = $${values.length}`

    const updated = await client
      .query(`UPDATE pos_terminals SET ${sets.join(', ')} ${where} RETURNING id`, values)
      .catch((error) => {
        throw refusal(error)
      })
    if (!updated.rowCount) throw new ApiError('NOT_FOUND', 'That terminal is not at this branch.')

    const after = await client.query<TillRow>(SELECT_TILL, [terminalId, principal.branchId])
    const terminal = asTerminal(after.rows[0])
    await posAuditIn(client, {
      terminalId: terminal.id,
      branchId: principal.branchId,
      kind: 'config',
      actorId: principal.staffId,
      actorName: principal.name,
      detail: `Terminal ${terminal.name}: ${keys.join(', ')} changed.`,
    })
    return terminal
  })
}

/**
 * Set the manager PIN a till checks before an override.
 *
 * Argon2id with the counter PIN parameters, exactly like a staff PIN; the PHC string carries its
 * own salt, so `approval_pin_salt` (a leftover of the shape the schema was drawn with) is set to
 * null rather than to a second, unused salt.
 */
export async function setApprovalPin(
  principal: Principal,
  terminalId: string,
  pin: string,
): Promise<{ id: string; approvalPinSet: true }> {
  const stored = await hashPin(pin)
  return withTransaction(async (client) => {
    const updated = await client.query(
      `UPDATE pos_terminals
          SET approval_pin_hash = $3, approval_pin_salt = NULL, updated_at = now()
        WHERE id = $1 AND branch_id = $2
        RETURNING id, name`,
      [terminalId, principal.branchId, stored],
    )
    const row = updated.rows[0]
    if (!row) throw new ApiError('NOT_FOUND', 'That terminal is not at this branch.')

    await posAuditIn(client, {
      terminalId: row.id,
      branchId: principal.branchId,
      kind: 'config',
      actorId: principal.staffId,
      actorName: principal.name,
      detail: `Approval PIN set on terminal ${row.name}.`,
    })
    return { id: row.id, approvalPinSet: true as const }
  })
}

/**
 * Translate the database's own refusals into sentences a settings screen can show.
 *
 * The prefix and name are unique (`pos_terminals_prefix_key`, `pos_terminals_name_key`) because a
 * receipt number has to identify one sale at one till; the approval rule is `pos_terminals_approval_needs_pin`
 * and it means what it says: an active till that requires approvals must already hold a PIN, or
 * every override would be approved by nothing.
 */
function refusal(error: unknown): unknown {
  const pg = error as { code?: string; constraint?: string }
  if (pg.code === '23505') {
    if (pg.constraint === 'pos_terminals_prefix_key') {
      return new ApiError('CONFLICT', 'Another till already uses that receipt prefix. Two tills on one prefix issue the same receipt numbers.')
    }
    if (pg.constraint === 'pos_terminals_name_key') {
      return new ApiError('CONFLICT', 'This branch already has a till with that name.')
    }
    return new ApiError('CONFLICT', 'That value clashes with an existing terminal.')
  }
  if (pg.code === '23514' && pg.constraint === 'pos_terminals_approval_needs_pin') {
    return new ApiError(
      'CONFLICT',
      'Set the approval PIN before requiring approvals on an active till. Without a PIN to check, every override would be approved by nothing.',
    )
  }
  return error
}
