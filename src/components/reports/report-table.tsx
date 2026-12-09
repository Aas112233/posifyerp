"use client";

import * as React from "react";
import { ArrowDownIcon, ArrowUpIcon, ChevronsLeftIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Panel, PanelBody, PanelHeader } from "@/components/shared/panel";
import { formatValue } from "@/components/reports/format-value";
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
  totals: Record<string, number>;
  progressBar?: string;
  note?: string;
}) {
  const [sort, setSort] = React.useState<Sort>(null);
  const [page, setPage] = React.useState(0);
  const [pageSize, setPageSize] = React.useState(25);

  const sorted = React.useMemo(() => {
    if (!sort) return rows;
    const dir = sort.dir === "asc" ? 1 : -1;
    return [...rows].sort((a, b) => {
      if (sort.key === "__dimension") return a.dimension.localeCompare(b.dimension) * dir;
      return ((a.values[sort.key] ?? 0) - (b.values[sort.key] ?? 0)) * dir;
    });
  }, [rows, sort]);

  // Page is clamped rather than reset in an effect: a shorter result set can
  // never leave the user staring at an empty page.
  const pageCount = Math.max(1, Math.ceil(sorted.length / pageSize));
  const current = Math.min(page, pageCount - 1);
  const visible = sorted.slice(current * pageSize, current * pageSize + pageSize);

  const barMax = React.useMemo(() => {
    if (!progressBar) return 0;
    return sorted.reduce((max, row) => Math.max(max, Math.abs(row.values[progressBar] ?? 0)), 0);
  }, [sorted, progressBar]);

  const toggleSort = (key: string) => {
    setPage(0);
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
            <label className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
              Rows
              <select
                value={pageSize}
                onChange={(event) => {
                  setPage(0);
                  setPageSize(Number(event.target.value));
                }}
                className="h-7 rounded-md border border-input bg-card px-1.5 text-[11.5px] focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none"
              >
                {PAGE_SIZES.map((size) => (
                  <option key={size} value={size}>
                    {size}
                  </option>
                ))}
              </select>
            </label>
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
              <table className="w-full border-collapse text-[12.5px]">
                <caption className="sr-only">Report detail with one row per group</caption>
                <thead className="sticky top-0 z-1 bg-muted/70 backdrop-blur">
                  <tr>
                    {columns.map((column) => {
                      const active = sort?.key === column.key;
                      return (
                        <th
                          key={column.key}
                          scope="col"
                          aria-sort={active ? (sort?.dir === "asc" ? "ascending" : "descending") : "none"}
                          className={cn(
                            "border-b border-border/70 px-3 py-2 text-[10.5px] font-semibold tracking-wide uppercase",
                            column.align === "right" ? "text-right" : "text-left"
                          )}
                        >
                          <button
                            type="button"
                            onClick={() => toggleSort(column.key)}
                            className={cn(
                              "inline-flex items-center gap-1 rounded px-0.5 py-0.5 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none",
                              column.align === "right" && "flex-row-reverse",
                              active ? "text-foreground" : "text-muted-foreground"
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
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody>
                  {visible.map((row) => (
                    <tr key={row.id} className="border-b border-border/50 last:border-b-0 hover:bg-muted/40">
                      {columns.map((column) => {
                        const value = column.isDimension ? row.dimension : (row.values[column.key] ?? 0);
                        const showBar =
                          !column.isDimension && progressBar === column.key && barMax > 0 && Number(value) > 0;
                        return (
                          <td
                            key={column.key}
                            className={cn(
                              "px-3 py-2 align-top",
                              column.align === "right" ? "text-right tnum tabular-nums" : "text-left",
                              column.isDimension && "font-medium"
                            )}
                          >
                            {column.isDimension ? (
                              <span className="block max-w-[320px] truncate" title={String(value)}>
                                {String(value)}
                              </span>
                            ) : (
                              <div className={cn("flex flex-col items-end", column.align !== "right" && "items-start")}>
                                <span>{formatValue(Number(value), column.format, column.decimals)}</span>
                                {showBar ? (
                                  <span
                                    aria-hidden
                                    className="mt-1 h-1 rounded-full bg-primary/60"
                                    style={{ width: `${Math.max(2, (Number(value) / barMax) * 100)}%` }}
                                  />
                                ) : null}
                              </div>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-border bg-muted/40">
                    {columns.map((column, index) => (
                      <td
                        key={column.key}
                        className={cn(
                          "px-3 py-2 text-[12px] font-semibold",
                          column.align === "right" ? "text-right tnum tabular-nums" : "text-left"
                        )}
                      >
                        {index === 0
                          ? `Total · ${rows.length.toLocaleString("en-US")} rows`
                          : column.format === "text"
                            ? ""
                            : formatValue(totals[column.key] ?? 0, column.format, column.decimals)}
                      </td>
                    ))}
                  </tr>
                </tfoot>
              </table>
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <p className="text-[11.5px] text-muted-foreground">
                {current * pageSize + 1}–{Math.min(sorted.length, (current + 1) * pageSize)} of{" "}
                {sorted.length.toLocaleString("en-US")}
                {note ? ` · ${note}` : ""}
              </p>
              {pageCount > 1 ? (
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7"
                    disabled={current === 0}
                    onClick={() => setPage(current - 1)}
                  >
                    <ChevronsLeftIcon className="size-3.5" aria-hidden />
                    Previous
                  </Button>
                  <span className="text-[11.5px] text-muted-foreground tnum">
                    {current + 1} / {pageCount}
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7"
                    disabled={current >= pageCount - 1}
                    onClick={() => setPage(current + 1)}
                  >
                    Next
                  </Button>
                </div>
              ) : null}
            </div>
          </>
        )}
      </PanelBody>
    </Panel>
  );
}
