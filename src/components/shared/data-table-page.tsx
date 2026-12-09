"use client";

import * as React from "react";
import { PlusIcon, SearchIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { PageHeader } from "@/components/layout/page-header";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { RowActionsMenu, type RowAction } from "@/components/shared/row-actions";
import { Pagination } from "@/components/shared/pagination";
import { findUsages, type Usage } from "@/lib/data/relations";
import type { Collection } from "@/lib/data/store";
import { cn } from "@/lib/utils";

export type Column<T> = {
  key: string;
  header: string;
  className?: string;
  align?: "left" | "right" | "center";
  cell: (row: T) => React.ReactNode;
  sortValue?: (row: T) => string | number;
};

// Domain rows lead with their human name (productName, receiptNo, …), so the
// first string field is a sensible label without every screen naming one.
function defaultRowLabel(row: { id: string }): string {
  for (const value of Object.values(row)) {
    if (typeof value === "string" && value.trim() !== "") return value;
  }
  return "Record";
}

export function DataTablePage<T extends { id: string }>({
  title,
  description,
  searchPlaceholder = "Search…",
  searchKeys,
  columns,
  rows,
  primaryAction,
  action,
  summary,
  emptyMessage = "Nothing here yet.",
  toolbarExtra,
  collection,
  onView,
  onEdit,
  onDelete,
  rowActions,
  rowLabel,
  hideActions = false,
  hideRowNumbers = false,
  editWithForm = false,
  tabs,
  activeTab,
  onTabChange,
  getUsages,
  pageSize = 10,
}: {
  title: string;
  description?: string;
  searchPlaceholder?: string;
  searchKeys?: (row: T) => string;
  columns: Column<T>[];
  rows: T[];
  primaryAction?: { label: string; onClick?: () => void };
  action?: React.ReactNode;
  summary?: React.ReactNode;
  emptyMessage?: string;
  toolbarExtra?: React.ReactNode;
  /** Reactive store backing `rows`; enables the built-in Edit and Delete. */
  collection?: Collection<T>;
  onView?: (row: T) => void;
  onEdit?: (row: T) => void;
  onDelete?: (row: T) => void;
  /** Extra entries for a row's action menu, after View/Edit. */
  rowActions?: (row: T) => RowAction<T>[];
  /** Names the row in the dialog headings; falls back to `defaultRowLabel`. */
  rowLabel?: (row: T) => string;
  /** Read-only report tables can drop the actions column entirely. */
  hideActions?: boolean;
  /** Drops the leading # column on tables where the row order means nothing. */
  hideRowNumbers?: boolean;
  /** Reuse this screen's own `action` form as the row's update dialog, so
   *  creating and editing show the same fields instead of an auto-generated list. */
  editWithForm?: boolean;
  /** Tab strip under the page title. The page owns which rows each tab shows. */
  tabs?: { value: string; label: string; count?: number }[];
  activeTab?: string;
  onTabChange?: (value: string) => void;
  /** Overrides the relations registry that blocks deleting a row still in use. */
  getUsages?: (row: T) => Usage[];
  /** Rows per page; client-side. Pass a huge number to show everything. */
  pageSize?: number;
}) {
  const [query, setQuery] = React.useState("");
  const [sort, setSort] = React.useState<{ key: string; dir: 1 | -1 } | null>(null);
  const [page, setPage] = React.useState(1);
  const [rowsPerPage, setRowsPerPage] = React.useState(pageSize);
  const [editRow, setEditRow] = React.useState<T | null>(null);

  // A screen that opts in gets its own form opened for the row; a screen with a
  // bespoke editor (products, payment types) keeps passing onEdit itself.
  const editHandler = onEdit ?? (editWithForm ? (row: T) => setEditRow(row) : undefined);

  const filtered = React.useMemo(() => {
    let out = rows;
    if (query && searchKeys) {
      const q = query.toLowerCase();
      out = out.filter((r) => searchKeys(r).toLowerCase().includes(q));
    }
    if (sort) {
      const col = columns.find((c) => c.key === sort.key);
      if (col?.sortValue) {
        out = [...out].sort((a, b) => {
          const va = col.sortValue!(a);
          const vb = col.sortValue!(b);
          if (typeof va === "number" && typeof vb === "number") return (va - vb) * sort.dir;
          return String(va).localeCompare(String(vb)) * sort.dir;
        });
      }
    }
    return out;
  }, [rows, query, sort, columns, searchKeys]);

  // Derived clamp: shrinking results (search, delete, tab switch) snaps back
  // into range without an effect.
  const pageCount = Math.max(1, Math.ceil(filtered.length / rowsPerPage));
  const currentPage = Math.min(page, pageCount);
  const pageRows = filtered.slice((currentPage - 1) * rowsPerPage, currentPage * rowsPerPage);
  const rangeStart = (currentPage - 1) * rowsPerPage + 1;
  const rangeEnd = Math.min(currentPage * rowsPerPage, filtered.length);
  const pageSizeOptions = [...new Set([10, 20, 50, pageSize])].sort((a, b) => a - b);

  const actionsName = (row: T) => rowLabel?.(row) ?? defaultRowLabel(row);

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={title}
        description={description}
        actions={action ?? (primaryAction && (
          <Button onClick={primaryAction.onClick}>
            <PlusIcon />
            {primaryAction.label}
          </Button>
        ))}
      />
      {tabs?.length ? (
        <Tabs value={activeTab} onValueChange={(value) => onTabChange?.(String(value))}>
          <TabsList variant="line" className="justify-start gap-1">
            {tabs.map((tab) => (
              <TabsTrigger key={tab.value} value={tab.value}>
                {tab.label}
                {typeof tab.count === "number" && (
                  <span className="rounded-full bg-muted px-1.5 text-xs tabular-nums text-muted-foreground">
                    {tab.count}
                  </span>
                )}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      ) : null}
      {summary}
      <Card className="py-0 gap-0">
        <CardHeader className="flex flex-row items-center justify-between gap-2 border-b py-4">
          <CardTitle className="text-base">{title}</CardTitle>
          <div className="flex items-center gap-2">
            {toolbarExtra}
            {searchKeys && (
              <div className="relative">
                <SearchIcon className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setPage(1);
                  }}
                  placeholder={searchPlaceholder}
                  className="h-8 w-44 pl-8 md:w-56"
                />
              </div>
            )}
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {filtered.length === 0 ? (
            <div className="py-16 text-center text-sm text-muted-foreground">{emptyMessage}</div>
          ) : (
            <>
              <Table>
                <TableHeader>
                <TableRow className="hover:bg-transparent">
                  {!hideRowNumbers && (
                    // Counts down the whole filtered list, so the number matches
                    // the "Showing 21–40 of 132" line rather than restarting per page.
                    <TableHead className="w-10 text-right text-xs text-muted-foreground">#</TableHead>
                  )}
                  {columns.map((col) => (
                    <TableHead
                      key={col.key}
                      className={cn(
                        col.align === "right" && "text-right",
                        col.align === "center" && "text-center",
                        col.sortValue && "cursor-pointer select-none",
                        col.className
                      )}
                      onClick={
                        col.sortValue
                          ? () => {
                              setPage(1);
                              setSort((s) =>
                                s?.key === col.key
                                  ? { key: col.key, dir: s.dir === 1 ? -1 : 1 }
                                  : { key: col.key, dir: 1 }
                              );
                            }
                          : undefined
                      }
                    >
                      {col.header}
                      {sort?.key === col.key && (sort.dir === 1 ? " ↑" : " ↓")}
                    </TableHead>
                  ))}
                  {!hideActions && (
                    <TableHead className="w-12 text-right">Actions</TableHead>
                  )}
                </TableRow>
              </TableHeader>
              <TableBody>
                {pageRows.map((row, i) => (
                  <TableRow key={row.id}>
                    {!hideRowNumbers && (
                      <TableCell className="w-10 text-right align-top text-xs tabular-nums text-muted-foreground">
                        {rangeStart + i}
                      </TableCell>
                    )}
                    {columns.map((col) => (
                      <TableCell
                        key={col.key}
                        className={cn(
                          "max-w-[280px] truncate",
                          col.align === "right" && "text-right",
                          col.align === "center" && "text-center",
                          col.className
                        )}
                      >
                        {col.cell(row)}
                      </TableCell>
                    ))}
                    {!hideActions && (
                      <TableCell className="text-right">
                        <div className="flex items-center justify-end">
                          <RowActionsMenu
                            row={row}
                            columns={columns}
                            name={actionsName(row)}
                            collection={collection}
                            onView={onView}
                            onEdit={editHandler}
                            onDelete={onDelete}
                            extraActions={rowActions?.(row)}
                            // Defaults to the declared relations: every table
                            // passing a collection is protected without its own
                            // wiring, and an empty registry just allows the delete.
                            getUsages={
                              getUsages ??
                              (collection ? (target) => findUsages(collection, target) : undefined)
                            }
                          />
                        </div>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
              </Table>
              <div className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-2.5">
                <p className="text-xs text-muted-foreground tabular-nums">
                  Showing {rangeStart}–{rangeEnd} of {filtered.length}
                </p>
                <div className="flex items-center gap-3 sm:gap-5">
                    <div className="flex items-center gap-2">
                      <span className="hidden text-xs text-muted-foreground sm:block">Rows per page</span>
                      <Select
                        items={pageSizeOptions.map((size) => ({ value: String(size), label: String(size) }))}
                        value={String(rowsPerPage)}
                        onValueChange={(value) => {
                          setRowsPerPage(Number(value));
                          setPage(1);
                        }}
                      >
                        <SelectTrigger size="sm" className="w-14 rounded-lg" aria-label="Rows per page">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {pageSizeOptions.map((size) => (
                            <SelectItem key={size} value={String(size)}>
                              {size}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <Pagination page={currentPage} pageCount={pageCount} onPageChange={setPage} />
                </div>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {editRow && React.isValidElement(action)
        ? // The element the page already uses for creating, opened with this row in
          // it: same fields, same validation, same layout. Keyed by id so moving
          // straight from one row to the next re-seeds the form.
          React.cloneElement(action as React.ReactElement<Record<string, unknown>>, {
            key: editRow.id,
            record: editRow,
            open: true,
            onOpenChange: (next: boolean) => {
              if (!next) setEditRow(null);
            },
          })
        : null}
    </div>
  );
}
