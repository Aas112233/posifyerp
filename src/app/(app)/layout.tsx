"use client";

import { Suspense } from "react";
import { AppSidebar } from "@/components/layout/app-sidebar";
import { SiteHeader } from "@/components/layout/site-header";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { appSettingsStore } from "@/lib/data/app-settings";
import { useCollection } from "@/lib/data/store";

function SidebarFallback() {
  return <div aria-hidden className="h-svh w-(--sidebar-width) shrink-0 border-r border-sidebar-border bg-sidebar" />;
}

function HeaderFallback() {
  return <div aria-hidden className="h-14 w-full shrink-0 border-b border-border/70" />;
}

export default function AppLayout({ children }: { children: React.ReactNode }) {
  // The content tree is keyed on the display master (currency + decimal
  // places): changing either in Settings remounts everything below, so every
  // formatter re-reads the new value at once.
  const [settings] = useCollection(appSettingsStore);

  return (
    <SidebarProvider>
      <a
        href="#main-content"
        className="sr-only focus-visible:not-sr-only focus-visible:fixed focus-visible:top-3 focus-visible:left-3 focus-visible:z-50 focus-visible:rounded-lg focus-visible:bg-primary focus-visible:px-3 focus-visible:py-2 focus-visible:text-sm focus-visible:font-medium focus-visible:text-primary-foreground"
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
      <SidebarInset
        key={`${settings.currency}-${settings.moneyDecimals ?? 2}-${settings.quantityDecimals ?? 3}`}
        className="min-h-svh"
      >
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
