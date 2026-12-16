"use client";

// The report catalogue, listed from the server.
//
// WHAT CHANGED
//   This component used to import `reports` from `lib/reports/catalog` and list it, which was fine
//   while the page's numbers came from a demo array. It now asks `GET /api/v1/reports`, and that is
//   a different question: not "what reports exist" but "what reports exist for THIS person". The
//   catalogue is the same seventeen lines for everybody; the entitlement on each line is not.
//
// WHY A LOCKED REPORT IS SHOWN RATHER THAN HIDDEN
//   Hiding them teaches the operator that the shop has eight reports. Listing them with the grant
//   that opens one and the roles holding it — read out of the database by the service, never copied
//   into this file — turns the same screen into the answer to "who do I ask". A title is no
//   privilege beyond knowing the feature exists; the figures are the privilege, and none are here.
//
// NO DATE CLAIM WITHOUT A TRADING RECORD
//   The header used to say "figures cover <from> → <to>" from dates the demo was seeded with. That
//   sentence now comes from `dataRange`, which is the shop's own earliest and latest sale day — and
//   it is replaced by the truth when nothing has ever been rung up.

import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ChevronRightIcon, HistoryIcon, LockIcon, SearchIcon } from "lucide-react";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/layout/page-header";
import { Panel, PanelBody, PanelHeader } from "@/components/shared/panel";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { getReportCatalogue } from "@/lib/api/reports";
import type { ReportCatalogue, ReportCatalogueEntry } from "@/lib/reports/types";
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
      : "border-border text-muted-foreground hover:bg-muted",
  );
}

/** One catalogue line: a link when it may be run, a refusal that names who to ask when it may not. */
function CatalogueRow({ report, onOpen }: { report: ReportCatalogueEntry; onOpen: (id: string) => void }) {
  const meta = (
    <span className="min-w-0 flex-1">
      <span className="flex flex-wrap items-center gap-2">
        <span className="text-[13px] font-medium">{report.title}</span>
        {report.periodFilterable ? null : (
          <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">Current position</span>
        )}
        {report.hasChart ? (
          <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">Chart</span>
        ) : null}
      </span>
      <span className="mt-0.5 block text-[12px] leading-relaxed text-muted-foreground">{report.purpose}</span>
      <span className="mt-1 block text-[10.5px] text-muted-foreground">
        Group by: {report.dimensions.map((dimension) => dimension.label).join(", ")}
      </span>
    </span>
  );

  if (!report.allowed) {
    return (
      <div className="flex items-start gap-3 rounded-lg px-2 py-2.5">
        <span className="mt-1 flex size-4 shrink-0 items-center justify-center text-muted-foreground">
          <LockIcon className="size-3.5" aria-hidden />
        </span>
        {meta}
        <span className="mt-1 max-w-56 shrink-0 text-right text-[10.5px] leading-relaxed text-muted-foreground">
          Needs “{report.requiredGrant}”
          <span className="block">
            {report.rolesThatCanRun.length
              ? `Held by ${report.rolesThatCanRun.join(", ")}`
              : "No role holds it yet — grant it on the roles screen"}
          </span>
        </span>
      </div>
    );
  }

  return (
    <Link
      href={`/reports/${report.id}?preset=${DEFAULT_PRESET}`}
      onClick={() => onOpen(report.id)}
      className="group flex items-start gap-3 rounded-lg px-2 py-2.5 transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none"
    >
      {meta}
      <ChevronRightIcon
        className="mt-1 size-4 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100"
        aria-hidden
      />
    </Link>
  );
}

export function ReportsHub() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const [query, setQuery] = React.useState("");
  const [recent, setRecent] = React.useState<string[]>([]);
  const [catalogue, setCatalogue] = React.useState<ReportCatalogue | null>(null);
  const [failure, setFailure] = React.useState<string>("");
  const [nonce, setNonce] = React.useState(0);

  const activeGroup = searchParams?.get("group") ?? "";

  React.useEffect(() => {
    const controller = new AbortController();
    getReportCatalogue({ signal: controller.signal })
      .then((next) => setCatalogue(next))
      .catch((cause: unknown) => {
        if (cause instanceof DOMException && cause.name === "AbortError") return;
        // The API's own words: a 403 here names the reporting grants and the roles that hold them.
        setFailure(cause instanceof Error ? cause.message : "The catalogue could not be read.");
      });
    return () => controller.abort();
  }, [nonce]);

  React.useEffect(() => {
    // Read storage one tick later so the server markup and the first client render match —
    // localStorage only exists in the browser.
    const timer = window.setTimeout(() => setRecent(readRecent()), 0);
    return () => window.clearTimeout(timer);
  }, []);

  const setGroup = (group: string) => {
    const search = new URLSearchParams(searchParams?.toString() ?? "");
    if (group) search.set("group", group);
    else search.delete("group");
    router.replace(`/reports${search.size ? `?${search}` : ""}`);
  };

  const remember = (id: string) => {
    const next = [id, ...readRecent().filter((existing) => existing !== id)].slice(0, 5);
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Storage can be blocked; this list is a convenience, never a dependency.
    }
    setRecent(next);
  };

  if (failure) {
    return (
      <div className="flex flex-col gap-3">
        <PageHeader title="Reports" description="The report catalogue." />
        <Panel>
          <PanelBody className="grid gap-2 py-8 text-center">
            <p className="text-[13px] font-medium">{failure}</p>
            <Button variant="outline" size="sm" className="mx-auto mt-2" onClick={() => setNonce((value) => value + 1)}>
              Try again
            </Button>
          </PanelBody>
        </Panel>
      </div>
    );
  }

  if (!catalogue) {
    return (
      <div className="flex flex-col gap-3">
        <PageHeader title="Reports" description="The report catalogue." />
        <Skeleton className="h-8 w-72 rounded-full" />
        {[0, 1, 2].map((index) => (
          <Skeleton key={index} className="h-40 w-full rounded-xl" />
        ))}
      </div>
    );
  }

  const needle = query.trim().toLowerCase();
  const filtered = catalogue.reports.filter((report) => {
    if (activeGroup && report.group !== activeGroup) return false;
    if (!needle) return true;
    return (
      report.title.toLowerCase().includes(needle) ||
      report.purpose.toLowerCase().includes(needle) ||
      report.dimensions.some((dimension) => dimension.label.toLowerCase().includes(needle))
    );
  });

  const sections = catalogue.groups
    .map((group) => ({ group, items: filtered.filter((report) => report.group === group.key) }))
    .filter((section) => section.items.length > 0);

  const byId = new Map(catalogue.reports.map((report) => [report.id, report]));
  const recentReports = recent
    .map((id) => byId.get(id))
    .filter((report): report is ReportCatalogueEntry => Boolean(report && report.allowed));

  const range = catalogue.dataRange
    ? `figures cover ${catalogue.dataRange.from} → ${catalogue.dataRange.to}`
    : "nothing has been sold yet, so every report answers with an empty period";

  return (
    <div className="flex flex-col gap-3">
      <PageHeader
        title="Reports"
        description={`${catalogue.reports.length} reports · ${range}`}
        actions={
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
        }
      />

      <div role="group" aria-label="Filter reports by area" className="flex flex-wrap items-center gap-1.5">
        <button type="button" aria-pressed={!activeGroup} onClick={() => setGroup("")} className={chip(!activeGroup)}>
          All areas
        </button>
        {catalogue.groups.map((group) => (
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
                    <CatalogueRow report={report} onOpen={remember} />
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
