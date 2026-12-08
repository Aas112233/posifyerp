"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import {
  ScanBarcodeIcon,
  MoonIcon,
  SunIcon,
  HouseIcon,
} from "lucide-react";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/components/ui/command";
import { navigation, type NavItem } from "@/config/navigation";

function flatten(items: NavItem[], group: string, out: { title: string; group: string; href: string; icon: NavItem["icon"] }[]) {
  for (const item of items) {
    if (item.items?.length) flatten(item.items, group, out);
    else out.push({ title: item.title, group, href: item.href, icon: item.icon });
  }
}

const allDestinations = navigation.flatMap((g) => {
  const out: { title: string; group: string; href: string; icon: NavItem["icon"] }[] = [];
  flatten(g.items, g.title, out);
  return out;
});

export function CommandMenu({ open, setOpen }: { open: boolean; setOpen: (o: boolean) => void }) {
  const router = useRouter();
  const { resolvedTheme, setTheme } = useTheme();

  React.useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.key === "k" || e.key === "K") && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setOpen(!open);
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, setOpen]);

  function go(href: string) {
    setOpen(false);
    router.push(href);
  }

  return (
    <CommandDialog open={open} onOpenChange={setOpen} title="Search" description="Jump to a page or run a quick action">
      <CommandInput placeholder="Search pages and actions…" />
      <CommandList>
        <CommandEmpty>No results found.</CommandEmpty>
        <CommandGroup heading="Quick actions">
          <CommandItem onSelect={() => go("/pos")}>
            <ScanBarcodeIcon />
            <span>Open the POS</span>
          </CommandItem>
          <CommandItem onSelect={() => go("/dashboard")}>
            <HouseIcon />
            <span>Go to dashboard</span>
          </CommandItem>
          <CommandItem onSelect={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}>
            {resolvedTheme === "dark" ? <SunIcon /> : <MoonIcon />}
            <span>Toggle theme</span>
          </CommandItem>
        </CommandGroup>
        <CommandSeparator />
        <CommandGroup heading="Pages">
          {allDestinations.map((d) => (
            <CommandItem key={d.href + d.title} onSelect={() => go(d.href)}>
              <d.icon />
              <span>{d.title}</span>
              <span className="text-muted-foreground ml-auto text-xs">{d.group}</span>
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}
