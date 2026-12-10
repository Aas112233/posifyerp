import 'server-only'

// The audit trail.
//
// WHY IT IS WRITTEN INSIDE THE BUSINESS TRANSACTION
//   "Anything that can move money needs a name and a time attached to it" is not
//   a reporting requirement, it is a control. An audit row written after COMMIT
//   is an audit row that can be missing while the money still moved — and a
//   balance shift with no actor is indistinguishable from theft. So a service
//   that is already inside `withTransaction` passes its client here, and the
//   audit insert joins the same transaction: no money without its record, no
//   record without its money.
//
// WHY THERE ARE TWO TABLES
//   `activity_log` is the application's general trail (who edited what, in any
//   module). `pos_audit_events` is the counter's own append-only log with an
//   amount and a reference, partitioned and pruned by date, and it is the one an
//   auditor samples when a shift does not balance. They answer different
//   questions and are read by different screens; merging them would make both
//   slower to query and neither cheaper to retain.
//
// BEST EFFORT IS FOR READS ONLY
//   `audit()` without a client swallows its own failure, because a failed log of
//   somebody viewing a report should not break the report. Every write path uses
//   `auditIn()` and lets an audit failure roll the whole thing back.

import type { PoolClient } from 'pg'
import { query } from './db/pool'

export type ActivityInput = {
  staffId?: string | null
  /** Verb in the past tense, namespaced: `sale.voided`, `staff.password_changed`. */
  action: string
  /** What it was done to: `sale:<uuid>`. Free text, but always includes the id. */
  target?: string | null
  metadata?: Record<string, unknown> | null
}

/** Inside an existing transaction. The write path's only option. */
export async function auditIn(client: PoolClient, input: ActivityInput): Promise<void> {
  await client.query(
    `INSERT INTO activity_log (staff_id, action, target, metadata)
     VALUES ($1, $2, $3, $4::jsonb)`,
    [input.staffId ?? null, input.action, input.target ?? null, JSON.stringify(input.metadata ?? {})],
  )
}

/** Outside a transaction, for logging that must not break a read. */
export async function audit(input: ActivityInput): Promise<void> {
  try {
    await query(
      `INSERT INTO activity_log (staff_id, action, target, metadata)
       VALUES ($1, $2, $3, $4::jsonb)`,
      [input.staffId ?? null, input.action, input.target ?? null, JSON.stringify(input.metadata ?? {})],
    )
  } catch (error) {
    // Loud in the log, silent to the operator: the thing they asked for worked.
    console.error(`audit write failed (action=${input.action})`, error)
  }
}

export type PosAuditInput = {
  terminalId?: string | null
  branchId?: string | null
  kind:
    | 'shift-open'
    | 'shift-close'
    | 'cash-in'
    | 'cash-out'
    | 'sale'
    | 'void'
    // A return restocks lines of a sale that still stands; a void reverses the receipt. They are
    // different events and the counter log has to be able to say which. Mirrors
    // `pos_audit_events_kind_check` — 0009 added this value there, and the two must stay in step.
    | 'return'
    | 'hold'
    | 'resume'
    | 'operator'
    | 'config'
    | 'reprint'
  actorId?: string | null
  /** Copied, not joined: the log has to still name the person after they are renamed. */
  actorName: string
  amount?: number | string | null
  reference?: string | null
  detail: string
}

/** The counter's log. Append-only: the trigger refuses any later UPDATE or DELETE. */
export async function posAuditIn(client: PoolClient, input: PosAuditInput): Promise<void> {
  await client.query(
    `INSERT INTO pos_audit_events
         (terminal_id, branch_id, kind, actor_id, actor_name, amount, reference, detail)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      input.terminalId ?? null,
      input.branchId ?? null,
      input.kind,
      input.actorId ?? null,
      input.actorName,
      input.amount ?? null,
      input.reference ?? null,
      input.detail,
    ],
  )
}
