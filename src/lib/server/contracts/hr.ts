import { z } from 'zod'
import { pageQuerySchema } from '../http/envelope'

// The HR contracts: the employee register, leave requests and attendance.
//
// WHAT IS NOT IN ANY OF THEM, AND WHY
//
//   * `branchId` on a write is NOT accepted for an ordinary caller. The branch comes
//     from the session row, because a body field named `branchId` is an invitation to
//     ring up another shop's takings. The single exception is the owner role, which is
//     the only identity in this application that is allowed to look across branches —
//     and that exception is checked in the service, against the principal, never
//     trusted from the body alone.
//
//   * `days` on a leave request is NOT accepted. It is derived from the dates by the
//     server, so the request and the paper it lands on cannot disagree about how long
//     the absence is. (The number of WORKING days is a policy the shop owns and has not
//     given us; what is counted here is calendar days, inclusive, and it says so.)
//
//   * `workedHours`, `overdue`, `remainingAllowance`, `balance` — every derived figure
//     a screen would love to receive from elsewhere. None of them is in this file. A
//     derived value that a client can send is a derived value that can be wrong.
//
//   * `salary` is not in this file at all, and no endpoint reads it.
//
// DATES AND INSTANTS
//   A work date and a leave range are DATES (`YYYY-MM-DD`) with no zone: the shop's
//   calendar day is the fact. A clock-in is an INSTANT (ISO 8601 with an offset): the
//   shop's own clock says when it happened, and the browser that typed it is the
//   shop's machine. The two are stored in different columns on purpose — a `date`
//   column read back through JavaScript's `Date` is a day that shifts the day before.

/** `YYYY-MM-DD`. A calendar day, with no zone and no time. */
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2027-03-31.')

/** An instant with an offset, e.g. `2027-03-31T08:15:00.000Z`. */
const instant = z.string().refine((value) => !Number.isNaN(Date.parse(value)), 'Use a real date and time.')

const uuid = z.string().uuid()

/**
 * `staff.email` is `citext`, which folds case and nothing else. The format is this
 * boundary's job: a reachable address is enough to identify a person, and a rule
 * stricter than the mail system's own only locks out the people who need one.
 */
const email = z
  .string()
  .trim()
  .max(254)
  .regex(/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]{2,}$/, 'That does not look like an email address.')
  .optional()

// ---------------------------------------------------------------------------
// Employees
// ---------------------------------------------------------------------------

export const employeeSearchSchema = pageQuerySchema.extend({
  /** Name, email or phone, partial. Matched in the database, never in a render path. */
  q: z.string().trim().max(80).optional(),
  /** `invited` is a person on the roster with no sign-in; `active` can sign in. */
  status: z.enum(['active', 'inactive', 'invited']).optional(),
  /**
   * Another branch, for the owner role only. Every other caller is confined to the
   * branch on their session and passing this changes nothing about what they see.
   */
  branchId: uuid.optional(),
})

export const employeeCreateSchema = z
  .object({
    name: z.string().trim().min(2, 'A person needs a name worth printing.').max(160),
    email,
    phone: z.string().trim().max(40).optional(),
    /** The role decides what this person may do; it is a reference, never a name. */
    roleId: uuid,
    /** Only the owner may place somebody in another branch. */
    branchId: uuid.optional(),
    /** The day the employment started. */
    hiredOn: isoDate.optional(),
  })
  .strict()

export const employeePatchSchema = z
  .object({
    name: z.string().trim().min(2, 'A person needs a name worth printing.').max(160).optional(),
    email,
    phone: z.string().trim().max(40).optional(),
    roleId: uuid.optional(),
    branchId: uuid.optional(),
    hiredOn: isoDate.nullable().optional(),
    /**
     * `inactive` blocks the sign-in. `active` is only allowed on an account that has a
     * password — the service checks, because an "active" row with no credential is a
     * person who cannot do the one thing "active" promises.
     */
    status: z.enum(['active', 'inactive']).optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, 'Send at least one field to change.')

export type EmployeeSearchQuery = z.infer<typeof employeeSearchSchema>
export type EmployeeCreateInput = z.infer<typeof employeeCreateSchema>
export type EmployeePatchInput = z.infer<typeof employeePatchSchema>

// ---------------------------------------------------------------------------
// Leave
// ---------------------------------------------------------------------------

/**
 * The kinds of absence the shop recognises. `annual` and `sick` are the ones that
 * would eat an allowance — there is no allowance anywhere in this system yet, so the
 * word means only "the kind of absence", and nothing is deducted by this module.
 */
export const LEAVE_KINDS = ['annual', 'sick', 'unpaid', 'other'] as const

export const leaveSearchSchema = pageQuerySchema.extend({
  /** The employee's name or the reason they gave, partial. */
  q: z.string().trim().max(80).optional(),
  state: z.enum(['pending', 'approved', 'declined']).optional(),
  /** One employee's requests. */
  staffId: uuid.optional(),
  /** Requests that touch this day or later. */
  from: isoDate.optional(),
  /** Requests that start on this day or earlier. */
  to: isoDate.optional(),
})

export const leaveCreateSchema = z
  .object({
    staffId: uuid,
    kind: z.enum(LEAVE_KINDS),
    startsOn: isoDate,
    endsOn: isoDate,
    /** Why they are away. Optional: a request is not a confession. */
    reason: z.string().trim().max(500).optional(),
  })
  .strict()
  .refine((value) => value.endsOn >= value.startsOn, {
    message: 'The last day of the leave cannot be before the first day.',
    path: ['endsOn'],
  })

export const leaveDecisionSchema = z
  .object({
    decision: z.enum(['approved', 'declined']),
    /** What the decider said. It is the answer the employee gets when they ask. */
    note: z.string().trim().max(500).optional(),
  })
  .strict()

export type LeaveSearchQuery = z.infer<typeof leaveSearchSchema>
export type LeaveCreateInput = z.infer<typeof leaveCreateSchema>
export type LeaveDecisionInput = z.infer<typeof leaveDecisionSchema>

// ---------------------------------------------------------------------------
// Attendance
// ---------------------------------------------------------------------------

export const ATTENDANCE_STATES = ['on_time', 'late', 'absent', 'on_break'] as const

export const attendanceSearchSchema = pageQuerySchema.extend({
  /** The employee's name, partial. */
  q: z.string().trim().max(80).optional(),
  state: z.enum(ATTENDANCE_STATES).optional(),
  staffId: uuid.optional(),
  /** On this day or later. */
  from: isoDate.optional(),
  /** On this day or earlier. */
  to: isoDate.optional(),
})

export const attendanceCreateSchema = z
  .object({
    staffId: uuid,
    /** The calendar day the entry belongs to. */
    workDate: isoDate,
    /** When they arrived. */
    clockIn: instant.optional(),
    /** When they left. Absent means they never did. */
    clockOut: instant.optional(),
    /**
     * `on_time` says they arrived on time, `late` says they did not — and WHICH time
     * they were late by is the shop's shift pattern, which no part of this system
     * holds. So the state is what the recorder decided, never something derived here.
     */
    state: z.enum(ATTENDANCE_STATES).optional(),
  })
  .strict()
  .refine(
    (value) => !(value.clockIn && value.clockOut) || value.clockOut >= value.clockIn,
    { message: 'The clock-out cannot be before the clock-in.', path: ['clockOut'] },
  )

/**
 * A correction to a day that was already recorded. The reason is REQUIRED: an
 * attendance row with no explanation for its change is indistinguishable from one
 * that was never true, and the hours on it are what a payroll run would read.
 */
export const attendancePatchSchema = z
  .object({
    clockIn: instant.nullable().optional(),
    clockOut: instant.nullable().optional(),
    state: z.enum(ATTENDANCE_STATES).nullable().optional(),
    reason: z.string().trim().min(3, 'Say why this is being changed — it is kept with the correction.').max(500),
  })
  .strict()

export type AttendanceSearchQuery = z.infer<typeof attendanceSearchSchema>
export type AttendanceCreateInput = z.infer<typeof attendanceCreateSchema>
export type AttendancePatchInput = z.infer<typeof attendancePatchSchema>
