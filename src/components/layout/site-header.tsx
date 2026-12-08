"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BellIcon,
  SearchIcon,
  TriangleAlertIcon,
  PackageIcon,
  SettingsIcon,
  CircleCheckIcon,
  InfoIcon,
} from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { ThemeToggle } from "@/components/layout/theme-toggle";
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
import { notifications } from "@/lib/data/mock";
import { cn } from "@/lib/utils";

const kindIcon = {
  approval: TriangleAlertIcon,
  stock: PackageIcon,
  system: InfoIcon,
  sale: CircleCheckIcon,
} as const;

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
  const unread = notifications.filter((n) => !n.read).length;

  return (
    <header className="sticky top-0 z-20 flex w-full shrink-0 flex-col border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/80">
      {/* Demo-mode banner */}
      <div className="flex items-center justify-center gap-2 bg-primary/5 px-4 py-1.5 text-xs text-muted-foreground">
        <InfoIcon className="size-3 shrink-0 text-primary" />
        <span className="truncate">
          Demo mode: deletes, settings changes and outgoing messages are disabled. Everything else works.
        </span>
      </div>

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
              {notifications.slice(0, 5).map((n) => {
                const Icon = kindIcon[n.kind];
                return (
                  <DropdownMenuItem key={n.id} className="flex flex-col items-start gap-0.5 py-2">
                    <span className="flex w-full items-center gap-2">
                      <Icon className={cn("size-4 shrink-0", n.read ? "text-muted-foreground" : "text-primary")} />
                      <span className={cn("text-sm", n.read ? "text-muted-foreground" : "font-medium")}>{n.title}</span>
                    </span>
                    <span className="line-clamp-1 pl-6 text-xs text-muted-foreground">{n.body}</span>
                  </DropdownMenuItem>
                );
              })}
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

      <CommandMenu open={cmdOpen} setOpen={setCmdOpen} />
    </header>
  );
}
