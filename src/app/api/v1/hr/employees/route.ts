import { apiRoute } from '@/lib/server/http/route'
import {
  employeeCreateSchema,
  employeeSearchSchema,
  type EmployeeCreateInput,
  type EmployeeSearchQuery,
} from '@/lib/server/contracts/hr'
import { createEmployee, listEmployees } from '@/lib/server/services/employees'

// GET  /api/v1/hr/employees?q=&status=&branchId=&limit=&cursor=
// POST /api/v1/hr/employees   { name, email?, phone?, roleId, branchId?, hiredOn? }
//
// WHY THE READS ARE ON `staff.view` AND THE WRITES ON `staff.manage`
//   `staff.manage` is described in the catalogue as "invite staff and change their
//   role" — so it is the grant that covers changing anybody in this register, and
//   `staff.view` is the one that covers reading it. The permission catalogue is
//   closed, so this module adds no grants of its own: an operator's access to the
//   HR screens is exactly the access the shop already decided it has.
//
// WHY A NEW EMPLOYEE CARRIES NO CREDENTIAL
//   The body has no password, no PIN and no `posUserId`, and the created row is
//   `invited`: on the roster, not able to sign in. This system sends no invitation
//   mail, so a screen that said "invite" would be promising something that does not
//   happen. The row is a roster entry and the screen says so.
//
// WHY `branchId` IS NOT IN THE BODY FOR ANYBODY BUT THE OWNER
//   The branch of a new employee is the caller's own branch, taken from the session.
//   The owner — the only role in the application that holds `*` — may place somebody
//   elsewhere, and the service checks that against the principal rather than trusting
//   the field.
export const GET = apiRoute(
  { search: employeeSearchSchema, permission: 'staff.view' },
  async ({ search, principal }) => {
    const page = await listEmployees(principal, search as EmployeeSearchQuery)
    return { data: page.rows, meta: { hasMore: page.hasMore, nextCursor: page.nextCursor } }
  },
)

export const POST = apiRoute(
  {
    body: employeeCreateSchema,
    permission: 'staff.manage',
    idempotent: true,
    rate: { scope: 'hr-write', limit: 60, windowMs: 60_000 },
  },
  async ({ body, principal }) => ({
    status: 201,
    data: await createEmployee(principal, body as EmployeeCreateInput),
  }),
)
