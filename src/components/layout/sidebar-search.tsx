"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { SearchIcon, XIcon } from "lucide-react";
import { flattenNavigation, isActivePath, type NavDestination } from "@/config/navigation";
import {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";

const destinations = flattenNavigation();

/**
 * Filters navigation leaves by title, parent trail and section.
 * Every whitespace-separated token must match, so "inv stock" finds Inventory › Stock.
 * Title matches rank above matches that only hit the section name.
 */
export function searchNavigation(query: string): NavDestination[] {
  const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!tokens.length) return [];

  const hits: { destination: NavDestination; score: number }[] = [];
  for (const destination of destinations) {
    const title = destination.title.toLowerCase();
    const haystack = [title, ...destination.trail.map((t) => t.toLowerCase()), destination.group.toLowerCase()].join(" ");
    if (!tokens.every((token) => haystack.includes(token))) continue;

    let score = 1;
    if (title.startsWith(tokens[0])) score = 3;
    else if (title.includes(tokens[0])) score = 2;
    hits.push({ destination, score });
  }

  return hits
    .sort((a, b) => b.score - a.score || a.destination.title.localeCompare(b.destination.title))
    .map((hit) => hit.destination);
}

export function SidebarSearch({ value, onValueChange }: { value: string; onValueChange: (value: string) => void }) {
  const router = useRouter();
  const inputRef = React.useRef<HTMLInputElement>(null);
  const { state, isMobile, setOpen } = useSidebar();
  const pendingFocus = React.useRef(false);
  const collapsed = !isMobile && state === "collapsed";

  // Collapsed rail: expand the sidebar first, then hand focus to the input.
  React.useEffect(() => {
    if (collapsed || !pendingFocus.current) return;
    pendingFocus.current = false;
    inputRef.current?.focus();
  }, [collapsed]);

  function handleKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      if (value) onValueChange("");
      else event.currentTarget.blur();
      return;
    }
    if (event.key === "Enter") {
      const first = searchNavigation(value)[0];
      if (!first) return;
      event.preventDefault();
      onValueChange("");
      router.push(first.href);
    }
  }

  if (collapsed) {
    return (
      <SidebarMenu>
        <SidebarMenuItem>
          <SidebarMenuButton
            tooltip="Search"
            onClick={() => {
              setOpen(true);
              pendingFocus.current = true;
            }}
          >
            <SearchIcon />
          </SidebarMenuButton>
        </SidebarMenuItem>
      </SidebarMenu>
    );
  }

  return (
    <div role="search">
      <InputGroup className="h-8 rounded-lg border-sidebar-border/80 bg-sidebar-accent/60 shadow-none dark:bg-sidebar-accent/60">
        <InputGroupAddon className="pl-2 text-sidebar-foreground/45">
          <SearchIcon className="size-3.5" />
        </InputGroupAddon>
        <InputGroupInput
          ref={inputRef}
          value={value}
          onChange={(event) => onValueChange(event.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Search menu…"
          aria-label="Search navigation"
          autoComplete="off"
          spellCheck={false}
          className="text-[13px] placeholder:text-sidebar-foreground/45"
        />
        {value && (
          <InputGroupAddon align="inline-end" className="pr-1">
            <InputGroupButton
              size="icon-xs"
              aria-label="Clear search"
              onClick={() => {
                onValueChange("");
                inputRef.current?.focus();
              }}
              className="text-sidebar-foreground/50 hover:text-sidebar-foreground"
            >
              <XIcon className="size-3.5" />
            </InputGroupButton>
          </InputGroupAddon>
        )}
      </InputGroup>
    </div>
  );
}

export function SidebarSearchResults({ query, onNavigate }: { query: string; onNavigate: () => void }) {
  const pathname = usePathname();
  const results = React.useMemo(() => searchNavigation(query), [query]);

  if (!results.length) {
    return (
      <div className="px-3 py-8 text-center" role="status">
        <p className="text-[13px] font-medium text-sidebar-foreground/70">No matches</p>
        <p className="mt-1 text-xs text-sidebar-foreground/45">Nothing found for “{query.trim()}”.</p>
      </div>
    );
  }

  return (
    <SidebarGroup className="py-1">
      <SidebarGroupLabel
        aria-live="polite"
        className="text-[10px] font-semibold tracking-[0.14em] text-sidebar-foreground/45 uppercase"
      >
        {results.length} {results.length === 1 ? "result" : "results"}
      </SidebarGroupLabel>
      <SidebarMenu>
        {results.map((destination) => (
          <SidebarMenuItem key={destination.key}>
            <SidebarMenuButton
              isActive={isActivePath(pathname, destination.href)}
              tooltip={destination.title}
              render={<Link href={destination.href} onClick={onNavigate} />}
              className="h-auto items-start py-1.5"
            >
              <destination.icon className="mt-0.5" />
              <span className="grid min-w-0 flex-1 gap-0.5 leading-tight">
                <span className="truncate text-[13px]">{destination.title}</span>
                <span className="truncate text-[10px] text-sidebar-foreground/50">
                  {[...destination.trail, destination.group].join(" · ")}
                </span>
              </span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        ))}
      </SidebarMenu>
    </SidebarGroup>
  );
}
