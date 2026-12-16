import { apiRoute } from '@/lib/server/http/route'
import {
  attendanceCreateSchema,
  attendanceSearchSchema,
  type AttendanceCreateInput,
  type AttendanceSearchQuery,
} from '@/lib/server/contracts/hr'
import { createAttendance, listAttendance } from '@/lib/server/services/attendance'

// GET  /api/v1/hr/attendance?q=&state=&staffId=&from=&to=&limit=&cursor=
// POST /api/v1/hr/attendance   { staffId, workDate, clockIn?, clockOut?, state? }
//
// THE REGISTER IS WALKED NEWEST DAY FIRST
//   The page turns on `(work_date DESC, id DESC)` and takes one row more than it shows,
//   so it knows whether there is another page without a `COUNT(*)` over a table that
//   grows by one row per employee per day.
//
// WHY THE STATE IS NOT DERIVED
//   "Late" means later than the shift starts, and this schema holds no shift pattern
//   for anybody. So `state` is what the recorder decided, and the hours are the hours
//   that were typed. Nothing in this module decides whether somebody was late; it
//   records that somebody said so.
//
// WHY A SECOND ENTRY FOR THE SAME DAY IS REFUSED
//   The database is the authority here — `UNIQUE (staff_id, work_date)` — and two rows
//   for one person on one day would be two answers to the same question. The refusal
//   says what to do instead: edit the day that is already there.
export const GET = apiRoute(
  { search: attendanceSearchSchema, permission: 'staff.view' },
  async ({ search, principal }) => {
    const page = await listAttendance(principal, search as AttendanceSearchQuery)
    return { data: page.rows, meta: { hasMore: page.hasMore, nextCursor: page.nextCursor } }
  },
)

export const POST = apiRoute(
  {
    body: attendanceCreateSchema,
    permission: 'staff.manage',
    idempotent: true,
    rate: { scope: 'hr-write', limit: 60, windowMs: 60_000 },
  },
  async ({ body, principal }) => ({
    status: 201,
    data: await createAttendance(principal, body as AttendanceCreateInput),
  }),
)
