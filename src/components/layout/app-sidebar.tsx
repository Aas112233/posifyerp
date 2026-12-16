"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronsUpDownIcon, CheckIcon, CircleUserIcon, LogOutIcon } from "lucide-react";
import { isActivePath, navigation, type NavItem } from "@/config/navigation";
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
import { toast } from "sonner";
import { getCurrentPrincipal, signOut, TillError, type CurrentPrincipal } from "@/lib/pos/api";
import { redirectToSignIn } from "@/lib/api/session-redirect";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { ChevronRightIcon } from "lucide-react";

function BranchSwitcher() {
  const [current, setCurrent] = React.useState("all");
  // The branch list comes from the session's grants, and there is no `/api/v1/branches`
  // endpoint yet — the demo's seeded store was deleted with the rest of the mock data. An
  // empty list is the honest rendering: "All my branches" is true, and a fake warehouse
  // named in a switcher is not. Build `GET /api/v1/branches` (branches table exists) and
  // read it here.
  const branches: { id: string; name: string }[] = [];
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

  // Who is signed in cannot be baked into this shell — under cacheComponents the chrome renders without a
  // session to read — so it arrives from GET /api/v1/auth/me, which is also the honest answer to "was my
  // session revoked since I signed in?". Until it answers, no name is printed. The previous version of
  // this footer showed "Demo Owner" and "owner@example.com" to every member of staff, a made-up person
  // sitting in the chrome of a real till.
  const [user, setUser] = React.useState<CurrentPrincipal | null | undefined>(undefined);
  const [signingOut, setSigningOut] = React.useState(false);

  React.useEffect(() => {
    const controller = new AbortController();
    getCurrentPrincipal({ signal: controller.signal })
      .then(setUser)
      .catch((error: unknown) => {
        setUser(null);
        // The shell is the one component on every back-office page that asks the server who this is,
        // so it is also the one that can notice the answer was "nobody" on a page that fetches nothing
        // else — a dashboard of static tiles would otherwise sit there with an anonymous footer and no
        // redirect, because the transport never got called. An aborted request (a fast unmount) is a
        // DOMException rather than a TillError, so it cannot trigger this.
        if (error instanceof TillError && error.isUnauthenticated) redirectToSignIn();
      });
    return () => controller.abort();
  }, []);

  async function handleSignOut() {
    setSigningOut(true);
    try {
      await signOut();
      // A whole navigation, not a route change. The cookie is gone, and every menu, branch label and
      // cached page in this tree was built for the person who just left.
      window.location.replace("/sign-in?reason=signed-out");
    } catch {
      // Say it instead of bouncing: /sign-in redirects a still-signed-in browser straight back here, which
      // is exactly how this button came to look like it did nothing.
      toast.error("Could not sign out. Check the connection and try again.");
      setSigningOut(false);
    }
  }

  // No email is shown, because /auth/me carries a name and a role and nothing else. An address here would
  // be the same kind of invention as the "Demo Owner" this replaces.
  const who = {
    name: user ? user.name : user === null ? "Not signed in" : "…",
    role: user ? user.role.name : "",
    initials: user
      ? user.name
          .split(/\s+/)
          .filter(Boolean)
          .slice(0, 2)
          .map((part) => part.slice(0, 1).toUpperCase())
          .join("")
      : "…",
  };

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
                  <AvatarFallback className="bg-primary/10 text-[11px] font-semibold text-primary">
                    {who.initials}
                  </AvatarFallback>
                </Avatar>
                <div className="grid flex-1 text-left text-sm leading-tight">
                  <span className="truncate font-semibold">{who.name}</span>
                  <span className="truncate text-xs">{who.role}</span>
                </div>
                <ChevronsUpDownIcon className="ml-auto size-4" />
              </DropdownMenuTrigger>
              <DropdownMenuContent side="top" align="start" className="w-56">
                <DropdownMenuLabel className="flex items-center gap-2 p-2">
                  <Avatar className="size-8">
                    <AvatarFallback className="bg-primary/10 text-[11px] font-semibold text-primary">
                      {who.initials}
                    </AvatarFallback>
                  </Avatar>
                  <div className="grid flex-1 text-left text-sm leading-tight">
                    <span className="truncate font-semibold">{who.name}</span>
                    <span className="truncate text-xs text-muted-foreground">{who.role}</span>
                  </div>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem render={<Link href="/profile" />}>
                  <CircleUserIcon />
                  Account
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem disabled={signingOut} onClick={handleSignOut}>
                  <LogOutIcon />
                  {signingOut ? "Signing out…" : "Sign out"}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
    </Sidebar>
  );
}
