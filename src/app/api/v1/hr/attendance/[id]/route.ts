import { z } from 'zod'
import { apiRoute } from '@/lib/server/http/route'
import { ApiError } from '@/lib/server/http/errors'
import { attendancePatchSchema, type AttendancePatchInput } from '@/lib/server/contracts/hr'
import { getAttendance, updateAttendance } from '@/lib/server/services/attendance'

// GET   /api/v1/hr/attendance/:id
// PATCH /api/v1/hr/attendance/:id   { clockIn?, clockOut?, state?, reason }
//
// WHY THE REASON IS REQUIRED
//   Attendance is what a payroll run would read, and a day of hours that can be
//   changed without saying why is a day nobody can defend to an auditor or to the
//   person whose pay moved. The reason travels with the correction into the audit
//   trail, together with the values BEFORE the change — a correction that records only
//   "after" cannot be undone by anybody reading it at 1am.
function readId(params: Record<string, string>): string {
  const result = z.string().uuid().safeParse(params.id)
  if (!result.success) throw new ApiError('VALIDATION_ERROR', 'That attendance entry id is not valid.')
  return result.data
}

export const GET = apiRoute({ permission: 'staff.view' }, async ({ params, principal }) => ({
  data: await getAttendance(principal, readId(params)),
}))

export const PATCH = apiRoute(
  { body: attendancePatchSchema, permission: 'staff.manage', idempotent: true },
  async ({ params, body, principal }) => ({
    data: await updateAttendance(principal, readId(params), body as AttendancePatchInput),
  }),
)
