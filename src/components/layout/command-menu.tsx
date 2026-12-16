"use client";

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
import { flattenNavigation } from "@/config/navigation";

const allDestinations = flattenNavigation();

export function CommandMenu({ open, setOpen }: { open: boolean; setOpen: (o: boolean) => void }) {
  const router = useRouter();
  const { resolvedTheme, setTheme } = useTheme();

  // The ⌘K / Ctrl+K listener lives in `site-header.tsx`, not here: this component is lazy-loaded on
  // demand, and a shortcut registered by a chunk that has not loaded yet simply never fires.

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
            <CommandItem key={d.key} onSelect={() => go(d.href)}>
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
