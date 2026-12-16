"use client";

import { Suspense } from "react";
import { AppSidebar } from "@/components/layout/app-sidebar";
import { SiteHeader } from "@/components/layout/site-header";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
// The shell used to read the demo display master (currency + decimal places) and key the whole
// content tree on it, so changing either in Settings remounted everything below.
//
// That key is gone, and not because the problem went away: every number a screen now shows is
// formatted by the server, which returns money and quantities as exact strings, so there is no
// client-side formatter left to invalidate. The remount was a cache-bust for mock data that
// no longer exists, and keeping it would mean re-fetching every screen's data on a settings change
// for a value the client no longer interprets. When a real appearance setting lands, it arrives as
// a server read and this stays unnecessary.

// Both fallbacks below are the real chrome drawn in bone instead of blank space. The sidebar and
// the header each sit behind their own boundary because they read `usePathname()`, so on every
// dynamic route the browser paints them first. A plain coloured `div` there reads as "the page is
// broken" for the whole hydration window — which is exactly the flash this layout is meant to hide.
function SidebarFallback() {
  return (
    <div
      aria-hidden
      className="flex h-svh w-(--sidebar-width) shrink-0 flex-col border-r border-sidebar-border bg-sidebar"
    >
      <div className="flex items-center gap-2.5 px-3 py-3">
        <Skeleton className="size-8 rounded-xl" />
        <div className="flex-1 space-y-1.5">
          <Skeleton className="h-3 w-16" />
          <Skeleton className="h-2.5 w-24" />
        </div>
        <Skeleton className="size-4 rounded" />
      </div>
      <div className="px-3 pb-2">
        <Skeleton className="h-8 w-full rounded-md" />
      </div>
      <div className="flex-1 space-y-2.5 overflow-hidden px-3 py-1">
        <Skeleton className="h-2.5 w-14" />
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-8 w-full rounded-lg" />
        ))}
        <Skeleton className="h-2.5 w-24" />
        {[0, 1, 2, 3, 4].map((i) => (
          <Skeleton key={i} className="h-8 w-full rounded-lg" />
        ))}
        <Skeleton className="h-2.5 w-20" />
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-8 w-full rounded-lg" />
        ))}
        <Skeleton className="h-2.5 w-16" />
        {[0, 1].map((i) => (
          <Skeleton key={i} className="h-8 w-full rounded-lg" />
        ))}
      </div>
      <div className="border-t border-sidebar-border p-3">
        <div className="flex items-center gap-2.5">
          <Skeleton className="size-8 rounded-full" />
          <div className="flex-1 space-y-1.5">
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-2.5 w-14" />
          </div>
          <Skeleton className="size-4 rounded" />
        </div>
      </div>
    </div>
  );
}

function HeaderFallback() {
  return (
    <div
      aria-hidden
      className="flex h-14 w-full shrink-0 items-center gap-2 border-b border-border/70 bg-background/95 px-4 backdrop-blur supports-[backdrop-filter]:bg-background/80"
    >
      <Skeleton className="-ml-1 size-8 rounded-md" />
      <Skeleton className="mr-1 h-4 w-px" />
      <div className="hidden min-w-0 items-center gap-1.5 md:flex">
        <Skeleton className="h-3.5 w-24" />
        <Skeleton className="h-3.5 w-20" />
      </div>
      <div className="ml-auto flex items-center gap-1.5">
        <Skeleton className="h-8 w-40 rounded-md sm:w-56" />
        <Skeleton className="size-8 rounded-md" />
        <Skeleton className="size-8 rounded-md" />
        <Skeleton className="hidden h-8 w-20 rounded-md sm:block" />
      </div>
    </div>
  );
}

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <SidebarProvider>
      <a
        href="#main-content"
        className="sr-only focus-visible:not-sr-only focus-visible:fixed focus-visible:top-3 focus-visible:left-3 z-50 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground"
      >
        Skip to content
      </a>
      {/*
        Both chrome pieces read usePathname(), which is URL data. On a dynamic
        segment route (for example /reports/[report]) that makes the shell
        unprerenderable and the build fails with blocking-prerender-client-hook,
        so each one sits behind its own boundary and streams in instead.
      */}
      <Suspense fallback={<SidebarFallback />}>
        <AppSidebar />
      </Suspense>
      <SidebarInset className="min-h-svh">
        <Suspense fallback={<HeaderFallback />}>
          <SiteHeader />
        </Suspense>
        <main id="main-content" className="mx-auto w-full max-w-[1680px] flex-1 p-4 md:p-6">
          {children}
        </main>
      </SidebarInset>
    </SidebarProvider>
  );
}
