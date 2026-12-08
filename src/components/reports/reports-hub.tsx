"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ChevronRightIcon, HistoryIcon, SearchIcon } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Panel, PanelBody, PanelHeader } from "@/components/shared/panel";
import { reportGroups, reports } from "@/lib/reports/catalog";
import { cn } from "@/lib/utils";

const STORAGE_KEY = "posify.recent-reports";
const DEFAULT_PRESET = "30d";

function readRecent(): string[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

function chip(active: boolean) {
  return cn(
    "rounded-full border px-2.5 py-1 text-[11.5px] font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none",
    active
      ? "border-primary/30 bg-primary/10 text-primary"
      : "border-border text-muted-foreground hover:bg-muted"
  );
}

export function ReportsHub({ dataFrom, dataTo }: { dataFrom: string; dataTo: string }) {
  const searchParams = useSearchParams();
  const router = useRouter();
  const [query, setQuery] = React.useState("");
  const [recent, setRecent] = React.useState<string[]>([]);

  const activeGroup = searchParams?.get("group") ?? "";

  React.useEffect(() => {
    // Read storage one tick later so the server markup and the first client
    // render match — localStorage only exists in the browser.
    const timer = window.setTimeout(() => setRecent(readRecent()), 0);
    return () => window.clearTimeout(timer);
  }, []);

  const filtered = React.useMemo(() => {
    const needle = query.trim().toLowerCase();
    return reports.filter((report) => {
      if (activeGroup && report.group !== activeGroup) return false;
      if (!needle) return true;
      return (
        report.title.toLowerCase().includes(needle) ||
        report.purpose.toLowerCase().includes(needle) ||
        report.dimensions.some((dimension) => dimension.label.toLowerCase().includes(needle))
      );
    });
  }, [query, activeGroup]);

  const setGroup = (group: string) => {
    const search = new URLSearchParams(searchParams?.toString() ?? "");
    if (group) search.set("group", group);
    else search.delete("group");
    router.replace(`/reports${search.size ? `?${search}` : ""}`);
  };

  const sections = reportGroups
    .map((group) => ({ group, items: filtered.filter((report) => report.group === group.key) }))
    .filter((section) => section.items.length > 0);

  const recentReports = recent
    .map((id) => reports.find((report) => report.id === id))
    .filter((report): report is (typeof reports)[number] => Boolean(report));

  const remember = (id: string) => {
    const next = [id, ...readRecent().filter((existing) => existing !== id)].slice(0, 5);
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Storage can be blocked; this list is a convenience, never a dependency.
    }
    setRecent(next);
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-[19px] leading-tight font-semibold tracking-tight">Reports</h1>
          <p className="mt-0.5 text-[12.5px] text-muted-foreground">
            {reports.length} reports · figures cover{" "}
            <span className="tnum">
              {dataFrom} → {dataTo}
            </span>
          </p>
        </div>
        <div className="relative w-full sm:w-72">
          <SearchIcon
            className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search reports"
            aria-label="Search reports"
            className="h-8 bg-muted/50 pl-8 text-[12.5px] ring-1 ring-transparent focus-visible:bg-card"
          />
        </div>
      </div>

      <div role="group" aria-label="Filter reports by area" className="flex flex-wrap items-center gap-1.5">
        <button type="button" aria-pressed={!activeGroup} onClick={() => setGroup("")} className={chip(!activeGroup)}>
          All areas
        </button>
        {reportGroups.map((group) => (
          <button
            key={group.key}
            type="button"
            aria-pressed={activeGroup === group.key}
            onClick={() => setGroup(group.key)}
            className={chip(activeGroup === group.key)}
          >
            {group.label}
          </button>
        ))}
      </div>

      {recentReports.length > 0 ? (
        <Panel className="no-print">
          <PanelBody className="flex flex-wrap items-center gap-2 py-3">
            <span className="flex items-center gap-1.5 text-[10.5px] font-semibold tracking-[0.12em] text-muted-foreground uppercase">
              <HistoryIcon className="size-3.5" aria-hidden />
              Recently opened
            </span>
            {recentReports.map((report) => (
              <Link
                key={report.id}
                href={`/reports/${report.id}?preset=${DEFAULT_PRESET}`}
                className="rounded-full border border-border px-2.5 py-1 text-[11.5px] hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none"
              >
                {report.title}
              </Link>
            ))}
          </PanelBody>
        </Panel>
      ) : null}

      {sections.length === 0 ? (
        <Panel>
          <PanelBody className="py-14 text-center">
            <p className="text-[13px] font-medium">No report matches “{query}”</p>
            <p className="mt-1 text-[12px] text-muted-foreground">
              Try an area word instead, for example “stock”, “VAT”, “supplier” or “cashier”.
            </p>
          </PanelBody>
        </Panel>
      ) : (
        sections.map((section) => (
          <Panel key={section.group.key} className="animate-rise">
            <PanelHeader
              title={section.group.label}
              description={section.group.description}
              badge={
                <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10.5px] text-muted-foreground tnum">
                  {section.items.length}
                </span>
              }
            />
            <PanelBody className="pt-2">
              <ul>
                {section.items.map((report) => (
                  <li key={report.id}>
                    <Link
                      href={`/reports/${report.id}?preset=${DEFAULT_PRESET}`}
                      onClick={() => remember(report.id)}
                      className="group flex items-start gap-3 rounded-lg px-2 py-2.5 transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="text-[13px] font-medium">{report.title}</span>
                          {report.dateField ? null : (
                            <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                              Current position
                            </span>
                          )}
                          {report.chart ? (
                            <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                              Chart
                            </span>
                          ) : null}
                        </span>
                        <span className="mt-0.5 block text-[12px] leading-relaxed text-muted-foreground">
                          {report.purpose}
                        </span>
                        <span className="mt-1 block text-[10.5px] text-muted-foreground">
                          Group by: {report.dimensions.map((dimension) => dimension.label).join(", ")}
                        </span>
                      </span>
                      <ChevronRightIcon
                        className="mt-1 size-4 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100"
                        aria-hidden
                      />
                    </Link>
                  </li>
                ))}
              </ul>
            </PanelBody>
          </Panel>
        ))
      )}
    </div>
  );
}
