import { apiRoute } from '@/lib/server/http/route'
import { staffSearchSchema, type StaffSearchQuery } from '@/lib/server/contracts/staff'
import { listStaffIdentities } from '@/lib/server/services/staff'

// GET /api/v1/staff?q=&status=&roleId=&limit=&cursor=
//
// The register read as identities: for each person, whether a password exists, whether a counter code
// and PIN exist, how many sessions are live, and when the account was last seen. The roster itself —
// names, roles, branches, start days, the create and the delete — is `/api/v1/hr/employees`, and this
// endpoint exists beside it because the two answer different questions about the same rows. Neither
// one is allowed to be the place where the other's fact is maintained.
//
// WHAT IS NOT IN THE RESPONSE
//   `password_hash` and `pos_pin_hash`. They are read as booleans in the database and never leave it.
//   A screen does not need a credential to draw "No sign-in yet", and a projection that carried the
//   hash would be one `console.log` away from a leak.
//
// WHY `data` IS THE ARRAY AND `meta` IS THE CURSOR
//   The house envelope. Returning the service's `{ rows, hasMore, nextCursor }` object as `data`
//   compiles, type-checks and server-renders — and then the table crashes on `rows.map` one frame
//   after hydration. `npm run verify:lists` is what catches a route that gets this wrong.
export const GET = apiRoute(
  { search: staffSearchSchema, permission: 'staff.view' },
  async ({ search, principal }) => {
    const page = await listStaffIdentities(principal, search as StaffSearchQuery)
    return { data: page.rows, meta: { nextCursor: page.nextCursor, hasMore: page.hasMore } }
  },
)
