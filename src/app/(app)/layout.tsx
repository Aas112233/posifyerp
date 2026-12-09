"use client";

import { AppSidebar } from "@/components/layout/app-sidebar";
import { SiteHeader } from "@/components/layout/site-header";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { appSettingsStore } from "@/lib/data/app-settings";
import { useCollection } from "@/lib/data/store";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  // The content tree is keyed on the currency: changing it in Settings remounts
  // everything below, so every formatter re-reads the new value at once.
  const [settings] = useCollection(appSettingsStore);

  return (
    <SidebarProvider>
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-lg focus:bg-primary focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-primary-foreground focus:shadow-lg focus:outline-none"
      >
        Skip to content
      </a>
      <AppSidebar />
      <SidebarInset key={settings.currency} className="min-h-svh">
        <SiteHeader />
        <main id="main-content" className="mx-auto w-full max-w-[1680px] flex-1 p-4 md:p-6">
          {children}
        </main>
      </SidebarInset>
    </SidebarProvider>
  );
}
