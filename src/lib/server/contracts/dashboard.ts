import { z } from 'zod'

// The dashboard contract: one snapshot, one round trip.
//
// WHAT THE DASHBOARD IS NOT ALLOWED TO DO
//   There is no `branchId` here and no `staffId`. The branch is the session's; whose takings
//   appear is the caller's grants (`sales.view` for the branch, `sales.view_own` for their own
//   counter), decided in the service the same way the sales list decides it. A dashboard that
//   accepted a branch parameter would be a way to read the next shop's day.
//
// THE ONE NUMBER THAT STAYS OUT
//   No `profit`. Margin needs cost at the time of sale, the stock ledger's valuation rules,
//   and an answer to "cost at which date" that the schema does not settle. A dashboard that
//   invented one would be a number a manager acts on. Gross, tax and drawer cash are facts.

export const dashboardQuerySchema = z.object({
  /** How far back the trend runs, in days including today. 1 is today only. */
  days: z.coerce.number().int().min(1).max(90).default(14),
})

export type DashboardQuery = z.infer<typeof dashboardQuerySchema>
