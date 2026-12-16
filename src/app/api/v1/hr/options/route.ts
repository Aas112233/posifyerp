import { apiRoute } from '@/lib/server/http/route'
import { listHrOptions } from '@/lib/server/services/hr-options'

// GET /api/v1/hr/options
//
// The reference data the HR forms open with: the roles a person can hold, the branches
// a person can be at, and the people themselves.
//
// WHY IT IS ON `staff.view`
//   Reading the register is what the grant covers, and a picker of names is the
//   register read in another shape. It carries no salary, no email address and no
//   credential — the least a picker needs and all it can be trusted with.
export const GET = apiRoute({ permission: 'staff.view' }, async ({ principal }) => ({
  data: await listHrOptions(principal),
}))
