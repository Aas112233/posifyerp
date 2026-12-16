import 'server-only'

import { assertAnyPermission } from './rbac'
import type { Principal } from './session'

// Who may reach the reports API at all, decided in exactly one place.
//
// WHY A FILE FOR ONE LIST
//   Three endpoints need this answer — the catalogue, a report run, and the CSV export of the same
//   run. Writing the permission list three times is the failure this project keeps refusing: the
//   day someone narrows financial reporting on the roles screen, one endpoint keeps working and the
//   other starts refusing, and the difference looks like a bug in whichever one the shop notices
//   first. One list, three callers, one decision.
//
// WHAT THIS IS, AND WHAT THE ENGINE DECIDES
//   This is a floor, not the answer. The floor says "this caller holds at least one reporting
//   grant", which is what a catalogue listing needs: it shows every report and marks which ones the
//   caller may run. The per-report decision — that `payables-aging` needs `reports.purchasing` and
//   `daily-till` needs `reports.staff` — lives with the read in `services/report-sql.ts`, because
//   that is the place that knows what each report reads. `runReport` applies it before any SQL runs
//   and refuses with the grant's name and the roles holding it.
//
// WHY NO SINGLE `reports.view`
//   The permission table is what the roles screen edits. A synthetic permission meaning "any of the
//   others" would put the same decision in two places with no way to keep them together: unchecking
//   `reports.sales` for a role would still let it list sales reports.
export const REPORT_GRANTS = [
  'reports.sales',
  'reports.inventory',
  'reports.finance',
  'reports.purchasing',
  'reports.staff',
]

/**
 * @throws ApiError FORBIDDEN naming every role that holds any report grant, so the refusal a
 * cashier reads names someone who can actually help.
 */
export async function assertReportFloor(principal: Principal): Promise<void> {
  await assertAnyPermission(principal, REPORT_GRANTS)
}
