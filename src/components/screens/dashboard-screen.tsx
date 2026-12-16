import { redirect } from 'next/navigation'

import { DashboardView } from '@/components/screens/dashboard-view'
import { ApiError } from '@/lib/server/http/errors'
import { currentPrincipal } from '@/lib/server/security/session'
import { dashboardSnapshot } from '@/lib/server/services/dashboard'

/**
 * The dashboard, reading the database.
 *
 * WHY THIS FILE EXISTS SEPARATELY FROM `page.tsx`
 *   `next.config.ts` sets `cacheComponents: true`, and a page that resolves dynamic data — here the
 *   session cookie inside `currentPrincipal()` — must do so inside a `<Suspense>` boundary. So
 *   `page.tsx` is the static shell with the skeleton fallback and this component is the dynamic part,
 *   the same two-file shape as the receipts screen.
 *
 * WHAT IT REPLACED
 *   A `"use client"` page that started at `loading = true` and fetched `/api/v1/dashboard` from the
 *   browser in an effect. That is why opening the screen showed only placeholder blocks — the first
 *   HTML response contained the skeleton and none of the figures — and the numbers arrived a client
 *   round trip later. Reading `dashboardSnapshot()` here streams the real content in the same
 *   response.
 *
 * AUTH IS RE-CHECKED HERE, NOT INHERITED
 *   `src/proxy.ts` bounces a cookie-less visitor to `/sign-in`, but it cannot see
 *   `app_sessions.revoked_at`. `currentPrincipal()` is the same database round trip the API route
 *   makes, and the service applies the sales scope itself — a cashier holding only `sales.view_own`
 *   sees their own counter; nobody here re-implements that check.
 */
export async function DashboardScreen() {
  const principal = await currentPrincipal()
  if (!principal) redirect('/sign-in')

  // The await stays alone inside `try`; JSX is returned after it. Building elements inside a try
  // block is what `react-hooks/error-boundaries` refuses, and it is right to: a component throws
  // when it renders later, not where it is constructed, so that catch would never see it.
  let snapshot
  try {
    snapshot = await dashboardSnapshot(principal, { days: 14 })
  } catch (error) {
    // The service's own refusal wording names the grant and the roles that hold it.
    if (error instanceof ApiError) {
      return (
        <section className="rounded-lg border bg-card p-6">
          <h1 className="text-base font-semibold">The day could not be read</h1>
          <p className="mt-2 text-sm text-muted-foreground">{error.message}</p>
          <p className="mt-2 text-xs text-muted-foreground">{error.code}</p>
        </section>
      )
    }
    throw error
  }

  return <DashboardView snapshot={snapshot} />
}
