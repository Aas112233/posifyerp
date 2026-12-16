import { apiRoute } from '@/lib/server/http/route'
import { dashboardQuerySchema, type DashboardQuery } from '@/lib/server/contracts/dashboard'
import { dashboardSnapshot } from '@/lib/server/services/dashboard'

// GET /api/v1/dashboard?days=14
//
// One snapshot, one round trip: takings, trend, mix, drawer, alerts and the latest receipts
// come back together because the screen needs all of them before it can paint anything.
//
// There is no `permission:` gate on this route and that is deliberate, but it is not an open
// door: the service runs the sales scope — `sales.view` for the branch's day, `sales.view_own`
// for the caller's own counter — and refuses with a 403 that names the roles which hold the
// grant. A cashier sees their own counter's numbers and the drawer they are working; an owner
// sees the branch. Every query is scoped to the session's branch, which never arrives as a
// parameter.
export const GET = apiRoute({ search: dashboardQuerySchema }, async ({ search, principal }) => {
  const snapshot = await dashboardSnapshot(principal, search as DashboardQuery)
  return { data: snapshot, meta: { scope: snapshot.scope, days: (search as DashboardQuery).days } }
})
