import { z } from 'zod'
import { apiRoute } from '@/lib/server/http/route'
import { ApiError } from '@/lib/server/http/errors'
import { employeePatchSchema, type EmployeePatchInput } from '@/lib/server/contracts/hr'
import { deleteEmployee, getEmployee, updateEmployee } from '@/lib/server/services/employees'

// GET    /api/v1/hr/employees/:id
// PATCH  /api/v1/hr/employees/:id
// DELETE /api/v1/hr/employees/:id
function readId(params: Record<string, string>): string {
  const result = z.string().uuid().safeParse(params.id)
  if (!result.success) throw new ApiError('VALIDATION_ERROR', 'That employee id is not valid.')
  return result.data
}

export const GET = apiRoute({ permission: 'staff.view' }, async ({ params, principal }) => ({
  data: await getEmployee(principal, readId(params)),
}))

// The PATCH is idempotent because a form can be submitted twice, and because setting a
// field to the value it already holds is the same write done once. The idempotency key
// is what makes the second submit replay the first answer instead of logging a second
// audit row for a change that changed nothing.
export const PATCH = apiRoute(
  { body: employeePatchSchema, permission: 'staff.manage', idempotent: true },
  async ({ params, body, principal }) => ({
    data: await updateEmployee(principal, readId(params), body as EmployeePatchInput),
  }),
)

// Deleting a person is only possible when nothing references them. A person with a
// receipt, an attendance day or a leave request behind them keeps their record: the
// answer is "set the record to inactive", and the service's refusal says so with the
// counts that justify it.
export const DELETE = apiRoute(
  { permission: 'staff.manage', idempotent: true },
  async ({ params, principal }) => ({
    data: await deleteEmployee(principal, readId(params)),
  }),
)
