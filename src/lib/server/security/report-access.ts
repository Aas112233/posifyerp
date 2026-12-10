import 'server-only'

import { assertAnyPermission } from './rbac'
import { requirePrincipal } from './session'

// Who may run a report, decided in exactly one place.
//
// WHY A FILE FOR THREE LINES
//   Two endpoints need this answer — `/api/reports` lists the catalogue and
//   `/api/reports/[report]` runs one — and the CSV download is the same handler as the run.
//   Writing the permission list twice is the failure this project keeps refusing: the day
//   someone narrows financial reporting on the roles screen, one endpoint keeps working and
//   the other starts refusing, and the difference looks like a bug in whichever one the shop
//   notices first. One function, both callers, one decision.
//
// WHY "ANY OF THE THREE" RATHER THAN A NEW `reports.view`
//   The catalogue already has `reports.sales`, `reports.inventory` and `reports.finance`, and
//   the roles screen edits exactly those. Adding a fourth permission that means "any of the
//   other three" would put the same decision in two places with no way to keep them together:
//   unchecking `reports.sales` for a role would still let it list sales reports. Listing what
//   exists is not a privilege beyond reading one of them, so it asks for one of them.
//
// WHAT THIS DOES NOT DO
//   It does not check a *specific* report against a *specific* grant. That mapping belongs to
//   the reports engine — it is the thing that knows a report reads payroll — and it becomes
//   worth building the day the engine reads the database instead of the in-memory warehouse.
//   Until then this is an honest floor: an anonymous caller gets nothing, and so does a role
//   the shop has never given any reporting rights at all.
export const REPORT_GRANTS = ['reports.sales', 'reports.inventory', 'reports.finance']

/**
 * @throws ApiError UNAUTHENTICATED with no session, or FORBIDDEN naming every role that holds
 * any report grant, so the refusal a cashier reads names someone who can actually help.
 */
export async function authorizeReports(request: Request): Promise<void> {
  const principal = await requirePrincipal(request)
  await assertAnyPermission(principal, REPORT_GRANTS)
}
