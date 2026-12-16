import { redirect } from 'next/navigation'

import { SalesTable, type SaleRowView, type SaleTablePermissions } from '@/components/screens/sales-table'
import { listAllows, PERMISSION } from '@/lib/permission-match'
import { ApiError } from '@/lib/server/http/errors'
import { currentPrincipal } from '@/lib/server/security/session'
import { listSales } from '@/lib/server/services/sales'

/**
 * The receipts screen, reading the database.
 *
 * WHY THIS FILE EXISTS SEPARATELY FROM `page.tsx`
 *   `next.config.ts` sets `cacheComponents: true`, and in that mode a page that resolves
 *   dynamic data — here, the session cookie inside `currentPrincipal()` — must do so inside a
 *   `<Suspense>` boundary. That is a build error, not a warning. So `page.tsx` is the static
 *   shell and this component is the dynamic part. Every screen that follows will have the same
 *   two files for the same reason, and the split is not ceremony: it is what forces the shell
 *   to stay renderable without the database.
 *
 * AUTH IS RE-CHECKED HERE, NOT INHERITED
 *   `src/proxy.ts` already bounces a cookie-less visitor to `/sign-in`, and it is still not
 *   the answer. A proxy cannot see `app_sessions.revoked_at`, so a session killed five minutes
 *   ago — a staff account disabled, a password changed, a token replayed — would otherwise
 *   read this list. `currentPrincipal()` is the same database round trip the API route makes.
 *
 * THE AUTHORISATION IS THE SERVICE'S, NOT A COPY OF IT
 *   Nothing here asks "does this role have `sales.view`?". `listSales` already decides between
 *   the branch's sales and the caller's own, and raises the refusal with the wording that
 *   names what is missing. Repeating the check would create a second rule that can disagree —
 *   the exact failure that made the mock UI's permission checks meaningless. All that is added
 *   is turning the refusal into a panel instead of a stack trace.
 *
 * WHAT THIS SCREEN NO LONGER HAS, ON PURPOSE
 *   The "New sale" dialog is gone. It wrote to a client-side collection, so on a screen that
 *   reads real rows it would have produced a receipt that vanished on refresh — a button that
 *   does nothing except lie. Sales are rung at the counter (`/pos`), and that screen joins
 *   this one when the POS itself moves onto the API.
 */
export async function SalesScreen() {
  const principal = await currentPrincipal()
  if (!principal) redirect('/sign-in')

  // One page of the newest receipts. Deliberately not "everything": a table that reads
  // 2.5M rows to render 20 of them is the mistake this project's scale rules name
  // explicitly. `hasMore` and the cursor come back with the page, so the "load earlier"
  // affordance is a wiring step rather than a redesign once the table grows one.
  let page
  try {
    page = await listSales(principal, { limit: 200 })
  } catch (error) {
    if (error instanceof ApiError && error.code === 'FORBIDDEN') {
      return (
        <section className="rounded-lg border bg-card p-6">
          <h1 className="text-base font-semibold">Receipts are not part of your role</h1>
          <p className="mt-2 text-sm text-muted-foreground">{error.message}</p>
        </section>
      )
    }
    throw error
  }

  const rows: SaleRowView[] = page.rows.map((sale) => ({
    id: sale.id,
    receiptNo: sale.receiptNo,
    at: sale.createdAt,
    saleOn: sale.saleOn,
    customerName: sale.customerName,
    staffName: sale.staffName,
    branchName: sale.branchName,
    itemCount: sale.itemCount,
    tenderMethods: sale.tenderMethods,
    total: sale.total,
    status: sale.status,
  }))

  // Hiding an action is cosmetic; the server re-checks every rule on the call. Passing the
  // flags down keeps a cashier from being offered Void when their role does not carry it,
  // and keeps the row menu honest about what this role can actually do.
  const permissions: SaleTablePermissions = {
    canEdit: listAllows(principal.permissions, PERMISSION.salesCreate),
    canBackdate: listAllows(principal.permissions, PERMISSION.salesBackdate),
    canVoid:
      listAllows(principal.permissions, PERMISSION.salesVoid) ||
      listAllows(principal.permissions, PERMISSION.salesVoidOwn),
    canReturn: listAllows(principal.permissions, PERMISSION.salesVoid),
  }

  return <SalesTable rows={rows} hasMore={page.hasMore} permissions={permissions} />
}
