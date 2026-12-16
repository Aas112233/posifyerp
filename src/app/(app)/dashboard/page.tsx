import { Suspense } from 'react'

import { DashboardScreen } from '@/components/screens/dashboard-screen'
import { PageHeader } from '@/components/layout/page-header'
import { Skeleton } from '@/components/ui/skeleton'

/**
 * Dashboard — the day at a glance: takings, the trend behind them, how the money arrived, the
 * drawers that are open right now, what is short on the shelf, and the last few receipts.
 *
 * THE SHELL IS STATIC, THE CONTENT IS NOT
 *   `cacheComponents: true` treats a page as a static document unless something inside a
 *   <Suspense> boundary resolves dynamic data. The session cookie is exactly that, so the dynamic
 *   read lives in `DashboardScreen` below the boundary and this file stays renderable with no
 *   database at all — the same shape every migrated screen has.
 *
 * THE FALLBACK IS THE SAME SKELETON THE OLD CLIENT PAGE DREW
 *   Nothing about the placeholder changes; what changes is who resolves the content. Before, the
 *   response carried only this skeleton and the browser fetched `/api/v1/dashboard` after
 *   hydrating, so the numbers always arrived a round trip late. Now the server resolves the snapshot
 *   inside the same streamed response.
 */
export default function Page() {
  return (
    <Suspense fallback={<DashboardSkeleton />}>
      <DashboardScreen />
    </Suspense>
  )
}

function DashboardSkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true">
      <PageHeader title="Dashboard" description="Today's takings, drawer state and stock alerts." />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[0, 1, 2, 3].map((index) => (
          <Skeleton key={index} className="h-28 rounded-xl" />
        ))}
      </div>
      <Skeleton className="h-64 rounded-xl" />
    </div>
  )
}
