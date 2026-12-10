"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronsUpDownIcon, CheckIcon, CircleUserIcon, LogOutIcon, CreditCardIcon } from "lucide-react";
import { isActivePath, navigation, type NavItem } from "@/config/navigation";
import { branchesStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import { SidebarSearch, SidebarSearchResults } from "@/components/layout/sidebar-search";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
} from "@/components/ui/sidebar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { ChevronRightIcon } from "lucide-react";

function BranchSwitcher() {
  const [current, setCurrent] = React.useState("all");
  // Store-backed so a warehouse created on the Warehouses screen lands here.
  const branches = useCollection(branchesStore);
  const currentLabel = current === "all" ? "All my branches" : branches.find((b) => b.id === current)?.name ?? "All my branches";

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <SidebarMenuButton size="lg" className="data-[state=open]:bg-sidebar-accent" />
        }
      >
        <div
          className="grid size-8 shrink-0 place-items-center rounded-xl text-sm font-bold text-primary-foreground shadow-[0_6px_16px_-8px_var(--primary)] ring-1 ring-white/15"
          style={{
            backgroundImage:
              "linear-gradient(135deg, var(--primary), color-mix(in oklab, var(--chart-2) 76%, var(--primary)))",
          }}
        >
          P
        </div>
        <div className="grid flex-1 text-left text-sm leading-tight">
          <span className="truncate font-semibold">Posify</span>
          <span className="truncate text-xs text-sidebar-foreground/70">{currentLabel}</span>
        </div>
        <ChevronsUpDownIcon className="ml-auto size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56">
        <DropdownMenuLabel className="text-muted-foreground text-xs">Working at</DropdownMenuLabel>
        <DropdownMenuItem onClick={() => setCurrent("all")}>
          <span className="flex-1">All my branches</span>
          {current === "all" && <CheckIcon className="size-4" />}
        </DropdownMenuItem>
        {branches.map((b) => (
          <DropdownMenuItem key={b.id} onClick={() => setCurrent(b.id)}>
            <span className="flex-1">{b.name}</span>
            {current === b.id && <CheckIcon className="size-4" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function SidebarNavItem({ item, depth = 0 }: { item: NavItem; depth?: number }) {
  const pathname = usePathname();
  const active = isActivePath(pathname, item.href);
  const hasChildren = !!item.items?.length;
  const childActive = hasChildren && item.items!.some((c) => isActivePath(pathname, c.href));

  // The group's own open state, held here rather than derived on every render. `defaultOpen` is the
  // initial value of an UNCONTROLLED collapsible: Base UI reads it once and warns when the expression
  // behind it changes afterwards — which it does on every navigation, because it is derived from the
  // pathname. Same rule, but now the sidebar knows what it currently shows.
  //
  // Declared before the leaf-item return below, not after it: a hook placed in only one branch would
  // change the hook order between renders of the same item.
  const containsRoute = active || childActive;
  const [open, setOpen] = React.useState(containsRoute);
  const activeOnLastRender = React.useRef(containsRoute);
  React.useEffect(() => {
    // Open the group a navigation has just landed in, even if it was collapsed — that is what the
    // derived default existed to do. Closing is never automatic: a sidebar that folds itself shut
    // while somebody is working is a worse defect than the warning being fixed here.
    if (containsRoute && !activeOnLastRender.current) setOpen(true);
    activeOnLastRender.current = containsRoute;
  }, [containsRoute]);

  if (!hasChildren) {
    return (
      <SidebarMenuItem>
        <SidebarMenuButton
          isActive={active}
          tooltip={item.title}
          render={<Link href={item.href} />}
          className="relative rounded-lg data-active:before:absolute data-active:before:inset-y-1.5 data-active:before:-left-2 data-active:before:w-[3px] data-active:before:rounded-full data-active:before:bg-sidebar-primary data-active:before:content-[''] group-data-[collapsible=icon]:data-active:before:hidden"
        >
          <item.icon />
          <span>{item.title}</span>
          {item.badge && (
            <span className="ml-auto rounded-full bg-destructive px-1.5 py-0.5 text-[10px] font-semibold text-white">
              {item.badge}
            </span>
          )}
        </SidebarMenuButton>
      </SidebarMenuItem>
    );
  }

  return (
    <SidebarMenuItem>
      <Collapsible open={open} onOpenChange={(next) => setOpen(next)} className="group/collapsible">
        <CollapsibleTrigger
          render={
            <SidebarMenuButton tooltip={item.title} className="data-[state=open]:bg-sidebar-accent" />
          }
        >
          <item.icon />
          <span>{item.title}</span>
          <ChevronRightIcon className="ml-auto size-4 transition-transform group-data-[state=open]/collapsible:rotate-90" />
        </CollapsibleTrigger>
        <CollapsibleContent className="overflow-hidden transition-all data-[ending-style]:h-0 data-[starting-style]:h-0">
          <SidebarMenuSub className="pr-2.5">
            {item.items!.map((sub) => (
              <SidebarMenuSubItem key={sub.key}>
                <SidebarMenuSubButton isActive={isActivePath(pathname, sub.href)} render={<Link href={sub.href} />}>
                  {depth === 0 && <sub.icon className="size-3.5" />}
                  <span>{sub.title}</span>
                </SidebarMenuSubButton>
              </SidebarMenuSubItem>
            ))}
          </SidebarMenuSub>
        </CollapsibleContent>
      </Collapsible>
    </SidebarMenuItem>
  );
}

export function AppSidebar() {
  const pathname = usePathname();
  // Query is tagged with the page it was typed on, so navigating away ends the search.
  const [search, setSearch] = React.useState({ path: pathname, query: "" });
  const query = search.path === pathname ? search.query : "";
  const setQuery = (next: string) => setSearch({ path: pathname, query: next });
  const searching = query.trim().length > 0;

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <BranchSwitcher />
          </SidebarMenuItem>
        </SidebarMenu>
        <SidebarSearch value={query} onValueChange={setQuery} />
      </SidebarHeader>
      <SidebarContent>
        {searching ? (
          <SidebarSearchResults query={query} onNavigate={() => setQuery("")} />
        ) : (
          navigation.map((group) => (
            <SidebarGroup key={group.key} className="py-1">
              <SidebarGroupLabel className="text-[10px] font-semibold tracking-[0.14em] text-sidebar-foreground/45 uppercase">
                {group.title}
              </SidebarGroupLabel>
              <SidebarMenu>
                {group.items.map((item) => (
                  <SidebarNavItem key={item.key} item={item} />
                ))}
              </SidebarMenu>
            </SidebarGroup>
          ))
        )}
      </SidebarContent>
      <SidebarFooter>
        <SidebarMenu>
          <SidebarMenuItem>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <SidebarMenuButton size="lg" className="data-[state=open]:bg-sidebar-accent" />
                }
              >
                <Avatar className="size-8">
                  <AvatarFallback className="bg-primary/10 text-[11px] font-semibold text-primary">DO</AvatarFallback>
                </Avatar>
                <div className="grid flex-1 text-left text-sm leading-tight">
                  <span className="truncate font-semibold">Demo Owner</span>
                  <span className="truncate text-xs">owner@example.com</span>
                </div>
                <ChevronsUpDownIcon className="ml-auto size-4" />
              </DropdownMenuTrigger>
              <DropdownMenuContent side="top" align="start" className="w-56">
                <DropdownMenuLabel className="flex items-center gap-2 p-2">
                  <Avatar className="size-8">
                    <AvatarFallback className="bg-primary/10 text-[11px] font-semibold text-primary">DO</AvatarFallback>
                  </Avatar>
                  <div className="grid flex-1 text-left text-sm leading-tight">
                    <span className="truncate font-semibold">Demo Owner</span>
                    <span className="truncate text-xs text-muted-foreground">owner@example.com</span>
                  </div>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem render={<Link href="/profile" />}>
                  <CircleUserIcon />
                  Account
                </DropdownMenuItem>
                <DropdownMenuItem render={<Link href="/profile" />}>
                  <CreditCardIcon />
                  Billing
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem render={<Link href="/sign-in" />}>
                  <LogOutIcon />
                  Sign out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
    </Sidebar>
  );
}
