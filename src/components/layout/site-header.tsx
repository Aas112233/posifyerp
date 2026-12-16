"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BellIcon,
  SearchIcon,
  SettingsIcon,
} from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { ThemeToggle } from "@/components/layout/theme-toggle";
// The palette is the heaviest thing in the header: `cmdk` plus every navigation destination, none of
// it needed until the search button or ⌘K is used. It is therefore mounted only while open, so the
// initial render and hydration of the header skip the whole dialog tree.
//
// NOT `next/dynamic`: tried, and it broke. Code-splitting this component puts a second copy of `cmdk`
// in the lazy chunk, so `Command`'s store context and the `CommandInput` that reads it end up in
// different module instances and the first ⌘K throws `Cannot read properties of undefined
// (reading 'subscribe')` — which unmounts the entire client tree, i.e. the blank screen.
import { CommandMenu } from "@/components/layout/command-menu";
import { navigation } from "@/config/navigation";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

const flatItems: { title: string; group: string; href: string }[] = [];
for (const group of navigation) {
  for (const item of group.items) {
    if (item.items?.length) {
      for (const sub of item.items) flatItems.push({ title: `${item.title} · ${sub.title}`, group: group.title, href: sub.href });
    } else {
      flatItems.push({ title: item.title, group: group.title, href: item.href });
    }
  }
}

function usePageCrumb(pathname: string) {
  const match = [...flatItems]
    .sort((a, b) => b.href.length - a.href.length)
    .find((i) => pathname === i.href || pathname.startsWith(i.href + "/"));
  if (match) return { group: match.group, title: match.title };
  const segment = pathname.split("/").filter(Boolean)[0];
  const title = segment ? segment.charAt(0).toUpperCase() + segment.slice(1) : "Dashboard";
  return { group: null, title };
}

export function SiteHeader() {
  const pathname = usePathname();
  const [cmdOpen, setCmdOpen] = React.useState(false);
  const crumb = usePageCrumb(pathname);

  // ⌘K / Ctrl+K used to be owned by CommandMenu, which is now lazy — a shortcut that lives in a
  // chunk that has not loaded yet is a shortcut that does not work.
  React.useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.key === "k" || e.key === "K") && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setCmdOpen((open) => !open);
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  // The notifications table exists but no endpoint serves it yet; the demo seeded this bell
  // with invented alerts. An empty tray is the honest rendering until `GET /api/v1/notifications`
  // lands — a badge that counts nothing is how alerts stop being believed.
  const unread = 0;

  return (
    <header className="sticky top-0 z-20 flex w-full shrink-0 flex-col border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/80">
      <div className="flex h-14 w-full items-center gap-2 px-4">
        <SidebarTrigger className="-ml-1" />
        <Separator orientation="vertical" className="mr-1 h-4" />

        {/* Breadcrumb */}
        <nav aria-label="Breadcrumb" className="hidden min-w-0 items-center gap-1.5 text-sm md:flex">
          {crumb.group && <span className="text-muted-foreground">{crumb.group}</span>}
          {crumb.group && <span className="text-muted-foreground/60">/</span>}
          <span className="truncate font-medium">{crumb.title}</span>
        </nav>

        {/* Single search trigger — opens the command palette (⌘K) */}
        <Button
          variant="outline"
          className="text-muted-foreground ml-auto h-8 w-40 justify-start gap-2 rounded-md px-3 font-normal sm:w-56"
          onClick={() => setCmdOpen(true)}
        >
          <SearchIcon className="size-3.5" />
          <span className="flex-1 text-left">Search…</span>
          <kbd className="bg-muted pointer-events-none inline-flex h-5 items-center gap-1 rounded border px-1.5 font-mono text-[10px] font-medium select-none">
            ⌘K
          </kbd>
        </Button>

        <div className="flex items-center gap-1.5">
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button variant="ghost" size="icon" className="relative size-8" aria-label="Notifications" />
              }
            >
              <BellIcon className="size-4" />
              {unread > 0 && <span className="absolute top-1 right-1 size-2 rounded-full bg-destructive" />}
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-80">
              <DropdownMenuLabel className="flex items-center justify-between">
                Notifications
                {unread > 0 && (
                  <span className="rounded-full bg-primary px-1.5 py-0.5 text-[10px] font-semibold text-primary-foreground">
                    {unread} new
                  </span>
                )}
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <p className="px-3 py-6 text-center text-sm text-muted-foreground">No notifications yet.</p>
              <DropdownMenuSeparator />
              <DropdownMenuItem render={<Link href="/notifications" />}>
                <SettingsIcon />
                Notification settings
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          <ThemeToggle />

          <Link href="/pos" className={cn(buttonVariants({ size: "sm" }), "hidden sm:inline-flex")}>
            New sale
          </Link>
        </div>
      </div>

      {cmdOpen && <CommandMenu open={cmdOpen} setOpen={setCmdOpen} />}
    </header>
  );
}
