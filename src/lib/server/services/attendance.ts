import 'server-only'

// Attendance: the day-by-day record of who was there.
//
// A ROW IS A FACT ABOUT ONE PERSON ON ONE DAY
//   The database enforces it — `UNIQUE (staff_id, work_date)` — so there is exactly
//   one entry per person per day and no two of them can disagree about it.
//
// WHY A CORRECTION ASKS WHY
//   Attendance is the input a payroll run would read. A row that can be edited
//   without saying why is a row that cannot be defended to an auditor or to the
//   person whose pay it changed, so the correction reason is required and is kept
//   with the audit trail, alongside the values before and after the change.
//
// WHY THERE IS NO "LATE BY" AND NO SHIFT PATTERN
//   Whether somebody was late depends on when their shift starts, and this schema
//   has no shift pattern for anybody — `shifts` exists for planned work, not for a
//   roster of daily start times. So the state is what the recorder decided, and the
//   hours are the hours that were typed. Nothing here decides whether a person was
//   late; it records that somebody said so.
//
// WHY THE INSTANTS ARRIVE FROM THE BROWSER
//   The shop's own machine typed the clock-in, and that machine's clock says when it
//   happened. The server does not second-guess the counter's clock with its own, and
//   it never reads a clock during a request: an instant that a server invents is an
//   instant nobody was there for.

import { z } from 'zod'
import { query, withTransaction } from '../db/pool'
import { auditIn } from '../audit'
import { ApiError } from '../http/errors'
import { decodeCursor, encodeCursor, toCursorPage, type CursorPage } from '../http/envelope'
import type { Principal } from '../security/session'
import type { AttendanceCreateInput, AttendancePatchInput, AttendanceSearchQuery } from '../contracts/hr'
import { assertInBranch, listBranch } from './hr-common'

export type AttendanceDto = {
  id: string
  staffId: string
  staffName: string
  branchId: string
  /** `YYYY-MM-DD`. */
  workDate: string
  clockIn: string | null
  clockOut: string | null
  state: 'on_time' | 'late' | 'absent' | 'on_break' | null
  /**
   * Minutes between clock-in and clock-out, when both are known. Null when the day
   * has no punches — an absent day has no hours, and it says "absent" instead.
   */
  workedMinutes: number | null
  recordedBy: string | null
  recordedByName: string | null
  /**
   * The one instant this row carries. `attendance` has no `created_at`: the day it describes is
   * `workDate`, so a "keyed at" stamp would be a second and weaker claim about the same thing.
   * `updatedAt` is written by the correction itself (`SET updated_at = now()`), not a trigger —
   * there is none on this table.
   */
  updatedAt: string
}

type AttendanceRow = {
  id: string
  staff_id: string
  staff_name: string
  branch_id: string
  work_date: string
  clock_in: Date | null
  clock_out: Date | null
  state: 'on_time' | 'late' | 'absent' | 'on_break' | null
  worked_minutes: number | null
  recorded_by: string | null
  recorded_by_name: string | null
  updated_at: Date
}

const attendanceCursorSchema = z.object({
  /** The day the page turns on. */
  workDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  id: z.string().uuid(),
})

const SELECT_ATTENDANCE = `
  SELECT a.id,
         a.staff_id,
         st.name AS staff_name,
         st.branch_id,
         to_char(a.work_date, 'YYYY-MM-DD') AS work_date,
         a.clock_in,
         a.clock_out,
         a.state,
         CASE WHEN a.clock_in IS NOT NULL AND a.clock_out IS NOT NULL
              THEN floor(extract(epoch FROM (a.clock_out - a.clock_in)) / 60)::int
              ELSE NULL END AS worked_minutes,
         a.recorded_by,
          rec.name AS recorded_by_name,
          a.updated_at
     FROM attendance a
    JOIN staff st ON st.id = a.staff_id
    LEFT JOIN staff rec ON rec.id = a.recorded_by`

const asAttendance = (row: AttendanceRow): AttendanceDto => ({
  id: row.id,
  staffId: row.staff_id,
  staffName: row.staff_name,
  branchId: row.branch_id,
  workDate: row.work_date,
  clockIn: row.clock_in ? row.clock_in.toISOString() : null,
  clockOut: row.clock_out ? row.clock_out.toISOString() : null,
  state: row.state,
  workedMinutes: row.worked_minutes === null ? null : Number(row.worked_minutes),
  recordedBy: row.recorded_by,
  recordedByName: row.recorded_by_name,
  updatedAt: row.updated_at.toISOString(),
})

/**
 * The attendance register, newest day first.
 *
 * Walked on `(work_date DESC, id DESC)` — the order the screen shows, so a page
 * boundary cannot skip a day. `attendance_work_date_idx` (0014) serves it, and the
 * walk is a walk: `LIMIT n+1` and a cursor, never an `OFFSET` and never a
 * `COUNT(*)` over a table that grows by one row per employee per day.
 */
export async function listAttendance(
  principal: Principal,
  params: AttendanceSearchQuery,
): Promise<CursorPage<AttendanceDto>> {
  const branchId = listBranch(principal, null)
  const cursor = params.cursor
    ? attendanceCursorSchema.parse(decodeCursor(params.cursor, attendanceCursorSchema))
    : null

  const rows = await query<AttendanceRow>(
    `${SELECT_ATTENDANCE}
      WHERE ($1::uuid IS NULL OR st.branch_id = $1::uuid)
        AND ($2::uuid IS NULL OR a.staff_id = $2::uuid)
        AND ($3::attendance_state IS NULL OR a.state = $3::attendance_state)
        AND ($4::date IS NULL OR a.work_date >= $4::date)
        AND ($5::date IS NULL OR a.work_date <= $5::date)
        AND ($6::text IS NULL OR st.name ILIKE '%' || $6 || '%')
        AND ($7::date IS NULL OR (a.work_date, a.id) < ($7::date, $8::uuid))
      ORDER BY a.work_date DESC, a.id DESC
      LIMIT $9`,
    [
      branchId,
      params.staffId ?? null,
      params.state ?? null,
      params.from ?? null,
      params.to ?? null,
      params.q ?? null,
      cursor?.workDate ?? null,
      cursor?.id ?? null,
      params.limit + 1,
    ],
  )

  return toCursorPage(rows.rows.map(asAttendance), params.limit, (row) =>
    encodeCursor({ workDate: row.workDate, id: row.id }),
  )
}

/** One day. */
export async function getAttendance(principal: Principal, id: string): Promise<AttendanceDto> {
  const row = await query<AttendanceRow>(`${SELECT_ATTENDANCE} WHERE a.id = $1`, [id])
  const entry = row.rows[0]
  if (!entry) throw new ApiError('NOT_FOUND', 'That attendance entry does not exist.')
  assertInBranch(principal, entry.branch_id)
  return asAttendance(entry)
}

/**
 * Records a day.
 *
 * The person has to exist and be in the caller's branch. The day is unique — one
 * entry per person per day — so a second entry for the same day is refused and the
 * answer is the one that helps: edit the day that is already there.
 */
export async function createAttendance(
  principal: Principal,
  input: AttendanceCreateInput,
): Promise<AttendanceDto> {
  const id = await withTransaction(async (client) => {
    const person = await client.query<{ id: string; branch_id: string; name: string }>(
      'SELECT id, branch_id, name FROM staff WHERE id = $1',
      [input.staffId],
    )
    const employee = person.rows[0]
    if (!employee) throw new ApiError('NOT_FOUND', 'That employee does not exist.')
    assertInBranch(principal, employee.branch_id)

    const inserted = await client
      .query<{ id: string }>(
        `INSERT INTO attendance (staff_id, work_date, clock_in, clock_out, state, recorded_by)
         VALUES ($1, $2::date, $3, $4, $5::attendance_state, $6)
         RETURNING id`,
        [
          input.staffId,
          input.workDate,
          input.clockIn ?? null,
          input.clockOut ?? null,
          input.state ?? null,
          principal.staffId,
        ],
      )
      .catch((error) => {
        if ((error as { code?: string }).code === '23505') {
          throw new ApiError(
            'CONFLICT',
            'There is already an entry for that person on that day. Edit it instead of adding a second one.',
          )
        }
        throw error
      })

    const entryId = inserted.rows[0]!.id

    await auditIn(client, {
      staffId: principal.staffId,
      action: 'attendance.recorded',
      target: `attendance:${entryId}`,
      metadata: {
        staffId: input.staffId,
        workDate: input.workDate,
        clockIn: input.clockIn ?? null,
        clockOut: input.clockOut ?? null,
        state: input.state ?? null,
      },
    })

    return entryId
  })

  return getAttendance(principal, id)
}

/**
 * Corrects a day.
 *
 * The reason is required by the contract, because it is the part of the correction
 * that is not on the row. The values before the change are written to the audit trail
 * with the values after it: a correction with only "after" cannot be undone by
 * anybody reading it at 1am.
 */
export async function updateAttendance(
  principal: Principal,
  id: string,
  patch: AttendancePatchInput,
): Promise<AttendanceDto> {
  await withTransaction(async (client) => {
    const current = await client.query<{
      staff_id: string
      branch_id: string
      staff_name: string
      work_date: string
      clock_in: Date | null
      clock_out: Date | null
      state: string | null
    }>(
      `SELECT a.staff_id, st.branch_id, st.name AS staff_name,
              to_char(a.work_date, 'YYYY-MM-DD') AS work_date,
              a.clock_in, a.clock_out, a.state
         FROM attendance a JOIN staff st ON st.id = a.staff_id
        WHERE a.id = $1 FOR UPDATE OF a`,
      [id],
    )
    const entry = current.rows[0]
    if (!entry) throw new ApiError('NOT_FOUND', 'That attendance entry does not exist.')
    assertInBranch(principal, entry.branch_id)

    // The value after the change, as an ISO instant. The column holds an instant and
    // the request holds an instant; comparing them as instants is the only way the
    // "clock-out cannot be before clock-in" rule means the same thing in both.
    const clockIn = patch.clockIn !== undefined ? patch.clockIn : entry.clock_in ? entry.clock_in.toISOString() : null
    const clockOut =
      patch.clockOut !== undefined ? patch.clockOut : entry.clock_out ? entry.clock_out.toISOString() : null
    if (clockIn && clockOut && Date.parse(clockOut) < Date.parse(clockIn)) {
      throw new ApiError('VALIDATION_ERROR', 'The clock-out cannot be before the clock-in.')
    }

    await client.query(
      `UPDATE attendance
          SET clock_in = CASE WHEN $2::boolean THEN $3::timestamptz ELSE clock_in END,
              clock_out = CASE WHEN $4::boolean THEN $5::timestamptz ELSE clock_out END,
              state = CASE WHEN $6::boolean THEN $7::attendance_state ELSE state END,
              updated_at = now()
        WHERE id = $1`,
      [
        id,
        patch.clockIn !== undefined,
        patch.clockIn ?? null,
        patch.clockOut !== undefined,
        patch.clockOut ?? null,
        patch.state !== undefined,
        patch.state ?? null,
      ],
    )

    await auditIn(client, {
      staffId: principal.staffId,
      action: 'attendance.corrected',
      target: `attendance:${id}`,
      metadata: {
        staffId: entry.staff_id,
        workDate: entry.work_date,
        reason: patch.reason,
        before: {
          clockIn: entry.clock_in ? entry.clock_in.toISOString() : null,
          clockOut: entry.clock_out ? entry.clock_out.toISOString() : null,
          state: entry.state,
        },
        after: {
          clockIn: clockIn,
          clockOut: clockOut,
          state: patch.state === undefined ? entry.state : patch.state,
        },
      },
    })
  })

  return getAttendance(principal, id)
}
