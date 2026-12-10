import { Suspense } from 'react'

import { SalesScreen } from '@/components/screens/sales-screen'

/**
 * Receipts — the first screen reading the backend instead of the demo collections.
 *
 * THE SHELL IS STATIC, THE CONTENT IS NOT
 *   `cacheComponents: true` treats a page as a static document unless something inside a
 *   `<Suspense>` boundary resolves dynamic data. The session cookie is exactly that, so the
 *   dynamic read lives in `SalesScreen` below the boundary and this file stays renderable with
 *   no database at all. That is the shape every migrated screen will have; it is two files, not
 *   one, and the second one is the reason the build stops complaining.
 *
 * THE FALLBACK IS A SKELETON, NOT A SPINNER
 *   A table arriving late is normal; a page that jumps when it does is what makes a till look
 *   broken. The row count does not have to match — the widths do, so the columns under the
 *   headers do not move when the numbers land.
 *
 * WHY THERE IS NO "NEW SALE" BUTTON HERE ANYMORE
 *   The dialog used to write into a client-side collection. On a screen backed by `sales`, the
 *   row it created would be gone on the next load, which is a button that lies rather than a
 *   button that does nothing. Sales are rung at the counter; this screen becomes writable again
 *   when the POS posts to `POST /api/v1/sales` and the two share one source of truth.
 */
export default function Page() {
  return (
    <Suspense fallback={<ReceiptsSkeleton />}>
      <SalesScreen />
    </Suspense>
  )
}

function ReceiptsSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true">
      <div className="space-y-2">
        <div className="h-6 w-40 animate-pulse rounded-md bg-muted" />
        <div className="h-4 w-96 max-w-full animate-pulse rounded-md bg-muted" />
      </div>
      <div className="flex items-center gap-2">
        <div className="h-9 w-full max-w-80 animate-pulse rounded-md bg-muted" />
        <div className="h-9 w-24 animate-pulse rounded-md bg-muted" />
      </div>
      <div className="overflow-hidden rounded-lg border">
        <div className="h-10 border-b bg-muted/50" />
        {Array.from({ length: 8 }).map((_, index) => (
          <div key={index} className="grid grid-cols-[minmax(6rem,1fr)_minmax(8rem,1.4fr)_minmax(7rem,1fr)_minmax(6rem,1fr)_5rem_6rem_5rem] items-center gap-4 border-b px-4 py-3 last:border-b-0">
            <div className="h-4 w-20 animate-pulse rounded-md bg-muted" />
            <div className="h-4 w-32 animate-pulse rounded-md bg-muted" />
            <div className="h-4 w-24 animate-pulse rounded-md bg-muted" />
            <div className="h-4 w-20 animate-pulse rounded-md bg-muted" />
            <div className="h-4 w-8 justify-self-end animate-pulse rounded-md bg-muted" />
            <div className="h-4 w-14 justify-self-end animate-pulse rounded-md bg-muted" />
            <div className="h-4 w-12 justify-self-end animate-pulse rounded-md bg-muted" />
          </div>
        ))}
      </div>
    </div>
  )
}
