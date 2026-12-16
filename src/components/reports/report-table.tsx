"use client";

// The detail table under a report.
//
// This is deliberately not `DataTablePage`: a report row is not an entity. It has
// no id to edit, no name to delete, and its columns are produced by the report
// engine at run time, so the container that serves the other 58 screens would need
// a totals footer, a print mode, dynamic columns and a caller-supplied row key —
// four new reasons for the most-used component in the app to break.
//
// What it *does* share are the primitives: the same `ui/table` markup, the same
// `Pagination`, the same `Select`. A report should read like every other screen,
// and only differ where a report genuinely differs — totals, a dense numeric scale,
// and a bar behind a column.

import * as React from "react";
import { ArrowDownIcon, ArrowUpIcon } from "lucide-react";
import { Pagination } from "@/components/shared/pagination";
import { Panel, PanelBody, PanelHeader } from "@/components/shared/panel";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCaption, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatValue, valueAsNumber } from "@/components/reports/format-value";
import type { ReportColumn, ReportRow } from "@/lib/reports/types";
import { cn } from "@/lib/utils";

type Sort = { key: string; dir: "asc" | "desc" } | null;

const PAGE_SIZES = [25, 50, 100];

export function ReportTable({
  columns,
  rows,
  totals,
  progressBar,
  note,
}: {
  columns: ReportColumn[];
  rows: ReportRow[];
  totals: Record<string, string>;
  progressBar?: string;
  note?: string;
}) {
  const [sort, setSort] = React.useState<Sort>(null);
  // 1-based, like every other pager in the app, so Pagination can be reused as is.
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(25);

  // Sorting compares figures rather than adding them, which is the one place a report's decimal
  // strings may be parsed. A blank measure — a margin over no sales — sorts last in both
  // directions instead of taking its place among the small numbers, because "we do not know" is
  // not a quantity and the operator would read it as one.
  const sorted = React.useMemo(() => {
    if (!sort) return rows;
    const dir = sort.dir === "asc" ? 1 : -1;
    return [...rows].sort((a, b) => {
      if (sort.key === "__dimension") return a.dimension.localeCompare(b.dimension) * dir;
      const left = valueAsNumber(a.values[sort.key]);
      const right = valueAsNumber(b.values[sort.key]);
      if (left === null) return right === null ? 0 : 1;
      if (right === null) return -1;
      return (left - right) * dir;
    });
  }, [rows, sort]);

  // Page is clamped rather than reset in an effect: a shorter result set can
  // never leave the user staring at an empty page.
  const pageCount = Math.max(1, Math.ceil(sorted.length / pageSize));
  const current = Math.min(page, pageCount);
  const visible = sorted.slice((current - 1) * pageSize, current * pageSize);

  // The bar is geometry, not a figure: it is scaled against the largest value in the column.
  const barMax = React.useMemo(() => {
    if (!progressBar) return 0;
    return sorted.reduce((max, row) => Math.max(max, Math.abs(valueAsNumber(row.values[progressBar]) ?? 0)), 0);
  }, [sorted, progressBar]);

  const toggleSort = (key: string) => {
    setPage(1);
    setSort((previous) => {
      if (!previous || previous.key !== key) return { key, dir: key === "__dimension" ? "asc" : "desc" };
      if (previous.dir === "desc") return { key, dir: "asc" };
      return null;
    });
  };

  return (
    <Panel className="animate-rise">
      <PanelHeader
        title="Detail"
        description={
          rows.length === 0
            ? "Nothing to list for this selection"
            : `${rows.length.toLocaleString("en-US")} row${rows.length === 1 ? "" : "s"} · click a column heading to sort`
        }
        action={
          rows.length > 0 ? (
            <div className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
              <span id="report-rows-label">Rows</span>
              <Select
                items={PAGE_SIZES.map((size) => ({ value: String(size), label: String(size) }))}
                value={String(pageSize)}
                onValueChange={(next) => {
                  if (!next) return;
                  setPage(1);
                  setPageSize(Number(next));
                }}
              >
                <SelectTrigger aria-labelledby="report-rows-label" className="h-7 w-auto min-w-14 gap-1 rounded-md bg-card px-1.5 text-[11.5px] font-normal">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PAGE_SIZES.map((size) => (
                    <SelectItem key={size} value={String(size)}>
                      {size}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : null
        }
      />

      <PanelBody className="pt-3">
        {rows.length === 0 ? (
          <div className="py-14 text-center">
            <p className="text-[13px] font-medium">No rows match this selection</p>
            <p className="mt-1 text-[12px] text-muted-foreground">
              Try a longer period, or switch the branch filter back to “All branches”.
            </p>
          </div>
        ) : (
          <>
            <div className="max-h-[520px] overflow-auto rounded-lg border border-border/70 scroll-thin">
              <Table className="text-[12.5px]">
                <TableCaption className="sr-only">Report detail with one row per group</TableCaption>
                <TableHeader className="z-1 bg-muted/70 backdrop-blur [&_th]:sticky [&_th]:top-0">
                  <TableRow className="border-b-0">
                    {columns.map((column) => {
                      const active = sort?.key === column.key;
                      return (
                        <TableHead
                          key={column.key}
                          scope="col"
                          aria-sort={active ? (sort?.dir === "asc" ? "ascending" : "descending") : "none"}
                          className={cn(
                            "border-b border-border/70 px-3 py-2 text-[10.5px] font-semibold tracking-wide uppercase",
                            column.align === "right" ? "text-right" : "text-left",
                          )}
                        >
                          <button
                            type="button"
                            onClick={() => toggleSort(column.key)}
                            className={cn(
                              "inline-flex items-center gap-1 rounded px-0.5 py-0.5 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none",
                              column.align === "right" && "flex-row-reverse",
                              active ? "text-foreground" : "text-muted-foreground",
                            )}
                          >
                            {column.label}
                            {active ? (
                              sort?.dir === "asc" ? (
                                <ArrowUpIcon className="size-3" aria-hidden />
                              ) : (
                                <ArrowDownIcon className="size-3" aria-hidden />
                              )
                            ) : null}
                          </button>
                        </TableHead>
                      );
                    })}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {visible.map((row) => (
                    <TableRow key={row.id} className="border-b border-border/50 last:border-b-0">
                      {columns.map((column) => {
                        const value = column.isDimension ? row.dimension : (row.values[column.key] ?? "");
                        const numeric = valueAsNumber(value);
                        const showBar = !column.isDimension && progressBar === column.key && barMax > 0 && (numeric ?? 0) > 0;
                        return (
                          <TableCell
                            key={column.key}
                            className={cn(
                              "px-3 py-2 align-top",
                              column.align === "right" ? "text-right tnum tabular-nums" : "text-left",
                              column.isDimension && "font-medium",
                            )}
                          >
                            {column.isDimension ? (
                              <span className="block max-w-[320px] truncate" title={String(value)}>
                                {String(value)}
                              </span>
                            ) : (
                              <div className={cn("flex flex-col items-end", column.align !== "right" && "items-start")}>
                                <span>{formatValue(value, column.format, column.decimals)}</span>
                                {showBar ? (
                                  <span
                                    aria-hidden
                                    className="mt-1 h-1 rounded-full bg-primary/60"
                                    style={{ width: `${Math.max(2, ((numeric ?? 0) / barMax) * 100)}%` }}
                                  />
                                ) : null}
                              </div>
                            )}
                          </TableCell>
                        );
                      })}
                    </TableRow>
                  ))}
                </TableBody>
                <TableFooter>
                  <TableRow className="border-t-2 border-border bg-muted/40">
                    {columns.map((column, index) => (
                      <TableCell
                        key={column.key}
                        className={cn(
                          "px-3 py-2 text-[12px] font-semibold",
                          column.align === "right" ? "text-right tnum tabular-nums" : "text-left",
                        )}
                      >
                        {index === 0
                          ? `Total · ${rows.length.toLocaleString("en-US")} rows`
                          : column.format === "text"
                            ? ""
                            : formatValue(totals[column.key] ?? "", column.format, column.decimals)}
                      </TableCell>
                    ))}
                  </TableRow>
                </TableFooter>
              </Table>
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <p className="text-[11.5px] text-muted-foreground">
                {(current - 1) * pageSize + 1}–{Math.min(sorted.length, current * pageSize)} of{" "}
                {sorted.length.toLocaleString("en-US")}
                {note ? ` · ${note}` : ""}
              </p>
              {pageCount > 1 ? <Pagination page={current} pageCount={pageCount} onPageChange={setPage} /> : null}
            </div>
          </>
        )}
      </PanelBody>
    </Panel>
  );
}
