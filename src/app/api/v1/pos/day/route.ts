import { apiRoute } from '@/lib/server/http/route'
import { tillDaySchema, type TillDayQuery } from '@/lib/server/contracts/pos'
import { tillReport } from '@/lib/server/services/till-report'

// GET /api/v1/pos/day?date=YYYY-MM-DD — one branch's trading day.
//
// Sales, discounts, tax, the tender split, what was voided, what was returned (and what came back
// damaged rather than restocked), and every shift that opened that day with its float, cash moves,
// expected figure, counted figure and variance.
//
// `sales.view` rather than a reports grant: this is the counter's own reconciliation, read at the
// end of a shift by the person who ran it, not an analysis surface. It reports the day; it does not
// close it — see the note at the top of the service for why that is a separate decision.
export const GET = apiRoute(
  { search: tillDaySchema, permission: 'sales.view', rate: { scope: 'till-day', limit: 60, windowMs: 60_000 } },
  async ({ search, principal }) => ({ data: await tillReport(principal, (search as TillDayQuery).date) }),
)
