"use client"

// The list screen every module shares, reading one keyset page at a time.
//
// WHY THIS REPLACED THE CLIENT-SIDE TABLE
//   `DataTablePage` took an array and sorted, searched and paginated it in the browser.
//   That is fine for forty seed rows and wrong for a shop two years into trading: the
//   browser has to hold every row before it can show the first page, and `sortValue` on a
//   column means sorting an array of 650,000 sales on the main thread. So the array is
//   gone: search, order and the page itself are parameters the server answers, and this
//   component only decides what one page looks like.
//
// WHAT IT DOES NOT DO
//   It does not show a total. A `COUNT(*)` over two years of sales to render "of 648,213"
//   is a full index walk nobody asked for; "more available" is the honest statement a
//   keyset page can make, and the Next button is disabled when it is false.
//
// WHY SORTING IS OPT-IN PER COLUMN
//   A column can only be ordered by a key the endpoint's SQL actually orders by. Clicking a
//   header the server cannot sort would either be ignored (a dead control) or order by an
//   unindexed expression (a slow one). `sortKey` is the column's claim that the endpoint
//   accepts it, and a column without one is simply not clickable.

import * as React from "react"
import { AlertCircleIcon, PlusIcon, SearchIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { PageHeader } from "@/components/layout/page-header"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { RowMenu, type RowAction } from "@/components/shared/row-menu"
import { useServerPage, type PageFetcher } from "@/lib/api/use-server-page"
import { cn } from "@/lib/utils"

export type ServerColumn<T> = {
  key: string
  header: string
  className?: string
  align?: "left" | "right" | "center"
  cell: (row: T) => React.ReactNode
  /** The order key the endpoint accepts for this column. Omit to make the header static. */
  sortKey?: string
}

export type ServerTableProps<T extends { id: string }> = {
  title: string
  description?: string
  searchPlaceholder?: string
  /** Hide the search box on a table the endpoint cannot filter. */
  searchable?: boolean
  columns: ServerColumn<T>[]
  /** One page. The screen owns the endpoint, this component owns the parameters. */
  fetcher: PageFetcher<T>
  pageSize?: number
  initialSort?: { key: string; dir: "asc" | "desc" }
  primaryAction?: { label: string; onClick?: () => void }
  /** A create dialog, or any node, rendered in the header. */
  action?: React.ReactNode
  summary?: React.ReactNode
  emptyMessage?: string
  toolbarExtra?: React.ReactNode
  tabs?: { value: string; label: string; count?: number }[]
  activeTab?: string
  onTabChange?: (value: string) => void
  /** Endpoint filters (status, branch, type). Their values are sent verbatim. */
  filters?: Record<string, string>
  onView?: (row: T) => void
  onEdit?: (row: T) => void
  /** Must throw an `ApiClientError`; its message is what the operator reads. */
  onDelete?: (row: T) => Promise<void>
  rowActions?: (row: T) => RowAction<T>[]
  rowLabel?: (row: T) => string
  hideActions?: boolean
  hideRowNumbers?: boolean
  /** False holds the first request back (e.g. until a required filter exists). */
  enabled?: boolean
  /** Bump after a create or edit dialog saves, so the current page refetches. */
  reloadKey?: string | number
}

export function ServerTable<T extends { id: string }>({
  title,
  description,
  searchPlaceholder = "Search…",
  searchable = true,
  columns,
  fetcher,
  pageSize = 20,
  initialSort,
  primaryAction,
  action,
  summary,
  emptyMessage = "Nothing here yet.",
  toolbarExtra,
  tabs,
  activeTab,
  onTabChange,
  filters,
  onView,
  onEdit,
  onDelete,
  rowActions,
  rowLabel,
  hideActions = false,
  hideRowNumbers = false,
  enabled = true,
  reloadKey,
}: ServerTableProps<T>) {
  const [query, setQuery] = React.useState("")
  const [sort, setSort] = React.useState<{ key: string; dir: "asc" | "desc" } | null>(initialSort ?? null)

  const page = useServerPage<T>(fetcher, {
    pageSize,
    search: query,
    sort,
    filters,
    enabled,
    reloadKey,
  })

  const rangeStart = page.rows.length === 0 ? 0 : (page.page - 1) * pageSize + 1
  const rangeEnd = (page.page - 1) * pageSize + page.rows.length

  function toggleSort(col: ServerColumn<T>) {
    if (!col.sortKey) return
    const key = col.sortKey
    setSort((current) => {
      if (current && current.key === key) return { key, dir: current.dir === "asc" ? "desc" : "asc" }
      return { key, dir: "asc" }
    })
  }

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={title}
        description={description}
        actions={
          action ??
          (primaryAction && (
            <Button onClick={primaryAction.onClick}>
              <PlusIcon />
              {primaryAction.label}
            </Button>
          ))
        }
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
            {searchable && (
              <div className="relative">
                <SearchIcon className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={searchPlaceholder}
                  className="h-8 w-44 pl-8 md:w-56"
                />
              </div>
            )}
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {page.error ? (
            <div className="flex items-start gap-3 px-4 py-10">
              <AlertCircleIcon className="mt-0.5 size-4 shrink-0 text-destructive" />
              <div className="grid gap-1">
                {/* The server's own words. A 403 names the missing grant and the roles that
                    hold it; a 422 names the field. Replacing it with a generic message is
                    how an operator learns to press the button again. */}
                <p className="text-sm font-medium">{page.error.message}</p>
                <p className="text-xs text-muted-foreground">
                  {page.error.code}
                  {page.error.requestId ? ` · request ${page.error.requestId}` : ""}
                </p>
                <Button variant="outline" size="sm" className="mt-2 w-fit" onClick={page.reload}>
                  Try again
                </Button>
              </div>
            </div>
          ) : page.rows.length === 0 && !page.loading ? (
            <div className="py-16 text-center text-sm text-muted-foreground">{emptyMessage}</div>
          ) : (
            <>
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    {!hideRowNumbers && (
                      <TableHead className="w-10 text-right text-xs text-muted-foreground">#</TableHead>
                    )}
                    {columns.map((col) => (
                      <TableHead
                        key={col.key}
                        className={cn(
                          col.align === "right" && "text-right",
                          col.align === "center" && "text-center",
                          col.sortKey && "cursor-pointer select-none",
                          col.className,
                        )}
                        onClick={col.sortKey ? () => toggleSort(col) : undefined}
                      >
                        {col.header}
                        {sort && sort.key === col.sortKey ? (sort.dir === "asc" ? " ↑" : " ↓") : null}
                      </TableHead>
                    ))}
                    {!hideActions && <TableHead className="w-12 text-right">Actions</TableHead>}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {page.rows.map((row, index) => (
                    <TableRow key={row.id}>
                      {!hideRowNumbers && (
                        <TableCell className="w-10 text-right align-top text-xs tabular-nums text-muted-foreground">
                          {rangeStart + index}
                        </TableCell>
                      )}
                      {columns.map((col) => (
                        <TableCell
                          key={col.key}
                          className={cn(
                            "max-w-[280px] truncate",
                            col.align === "right" && "text-right",
                            col.align === "center" && "text-center",
                            col.className,
                          )}
                        >
                          {col.cell(row)}
                        </TableCell>
                      ))}
                      {!hideActions && (
                        <TableCell className="text-right">
                          <div className="flex items-center justify-end">
                            <RowMenu
                              row={row}
                              columns={columns}
                              name={rowLabel?.(row)}
                              onView={onView}
                              onEdit={onEdit}
                              onDelete={
                                onDelete
                                  ? async (target) => {
                                      await onDelete(target)
                                      // The page that owned the row is now stale: refetch it
                                      // rather than splicing the array, so the last row of a
                                      // page is replaced by the next one the server has.
                                      page.reload()
                                    }
                                  : undefined
                              }
                              extraActions={rowActions?.(row)}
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
                  {page.loading
                    ? "Reading…"
                    : page.rows.length === 0
                      ? "No rows on this page"
                      : `Showing ${rangeStart}–${rangeEnd}${page.hasNext ? " · more available" : ""}`}
                </p>
                <div className="flex items-center gap-2">
                  {/* No page numbers: a keyset list has no total, so a numbered strip would
                      be a lie about where the end is. */}
                  <Button variant="ghost" size="sm" disabled={!page.hasPrev || page.loading} onClick={page.goPrev}>
                    Previous
                  </Button>
                  <span className="text-xs tabular-nums text-muted-foreground">Page {page.page}</span>
                  <Button variant="ghost" size="sm" disabled={!page.hasNext || page.loading} onClick={page.goNext}>
                    Next
                  </Button>
                </div>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
