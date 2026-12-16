"use client"

// A master list whose endpoint returns the WHOLE table, by contract.
//
// WHY THIS EXISTS BESIDES `ServerTable`
//   `/api/v1/units`, `/api/v1/brands`, `/api/v1/categories` and `/api/v1/price-channels` answer with
//   every row they hold — deliberately, because these are the reference masters a product form picks
//   from in one pass, and a picker that could only see page one of the shop's own units was wrong
//   twice over. `ServerTable` promises something else: a keyset page, a server-side sort, a cursor
//   stack. Wrapping a whole-list endpoint in it would print "Showing 1–20" under a table holding the
//   complete list and offer a Next page that does not exist. So this component says what the read is,
//   in its footer: the whole table, however many rows that turned out to be.
//
// WHAT THAT DOES NOT LICENSE
//   It is not permission to filter a trading table in the browser. The list is whole because the
//   database's contract for these tables is whole — dozens of rows, bounded by what a shop can name.
//   Anything with sales, stock movements or products on it uses `ServerTable`, which is why the
//   product master does.
//
// DESTRUCTION ASKS FIRST, HERE RATHER THAN IN EACH SCREEN
//   Every master row is referenced by something, and deleting a unit a product's pack grid uses is
//   refused by the database. The server's own sentence is what the operator needs in that moment, so
//   a dangerous action is confirmed in one place, runs through one code path, and keeps its dialog
//   open with the refusal in it when the answer is no. No screen gets to write a kinder message than
//   the constraint produced.
//
// WHY THE ACTIONS ARE TWO PLAIN BUTTONS
//   `RowMenu` builds its items from a row and a column list, which suits a table with view, edit,
//   delete and whatever a module adds. A master has edit and delete, and the delete needs a sentence
//   written by the screen. Two buttons say that without a dropdown standing between the operator and
//   the thing they came to do.
//
// WHY THE LOADING STATE IS A BONEYARD SKELETON
//   The old placeholder was four flat bars, which is not the shape of the table that lands, so the
//   panel jumped when the rows did. `<Bones>` holds a captured snapshot of THIS table — header cells,
//   row heights, the footer line — so the columns do not move when the numbers arrive. The bars are
//   still here as `fallback`: until `npm run bones` has captured the screen, that is what shows.

import * as React from "react"

import { PencilIcon, PlusIcon, SearchIcon, TrashIcon } from "lucide-react"

import { PageHeader } from "@/components/layout/page-header"
import { Bones } from "@/components/shared/bones"
import { Panel, PanelBody } from "@/components/shared/panel"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { cn } from "@/lib/utils"

export type MasterColumn<Row> = {
  key: string
  header: string
  align?: "right"
  cell: (row: Row) => React.ReactNode
}

export type MasterAction<Row> = {
  label: string
  /** The sentence asked before the action runs. A dangerous action without one is shown as unsafe. */
  confirm?: string
  danger?: boolean
  run: (row: Row) => Promise<unknown>
}

export type MasterListProps<Row extends { id: string }> = {
  title: string
  description: string
  columns: MasterColumn<Row>[]
  rows: Row[]
  /** Which of the row's own words the search box matches — the same ones the table prints. */
  matches: (row: Row, needle: string) => boolean
  emptyMessage: string
  rowLabel: (row: Row) => string
  loading?: boolean
  /**
   * Which captured skeleton to draw while `loading`. Defaults to a slug of `title`, so eight screens
   * sharing this component get eight bone files instead of the last captured one for all of them.
   * Set it when a rename should not orphan a capture.
   */
  skeletonName?: string
  /** The server's sentence when the read itself failed. Empty means no failure. */
  error?: string
  onRetry?: () => void
  searchLabel?: string
  createLabel?: string
  onCreate?: () => void
  actions?: (row: Row) => MasterAction<Row>[]
  /** One line under the table, in the screen's own words: what the read covers. */
  note?: string
}

export function MasterList<Row extends { id: string }>({
  title,
  description,
  columns,
  rows,
  matches,
  emptyMessage,
  rowLabel,
  loading = false,
  skeletonName,
  error = "",
  onRetry,
  searchLabel = "Search this list",
  createLabel = "New",
  onCreate,
  actions,
  note,
}: MasterListProps<Row>) {
  const [query, setQuery] = React.useState("")
  const [pending, setPending] = React.useState<{ row: Row; action: MasterAction<Row> } | null>(null)
  const [busy, setBusy] = React.useState(false)
  const [actionError, setActionError] = React.useState("")

  const needle = query.trim().toLowerCase()
  const visible = needle ? rows.filter((row) => matches(row, needle)) : rows

  const runPending = async () => {
    if (!pending) return
    setBusy(true)
    setActionError("")
    try {
      await pending.action.run(pending.row)
      setPending(null)
    } catch (cause: unknown) {
      // Kept open on purpose: the refusal is about a real row another record points at, and the
      // operator has to be able to read it instead of watching a success animation over it.
      setActionError(cause instanceof Error ? cause.message : "The server refused this change.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <PageHeader
        title={title}
        description={description}
        actions={
          onCreate ? (
            <Button size="sm" onClick={onCreate}>
              <PlusIcon className="size-4" aria-hidden />
              {createLabel}
            </Button>
          ) : undefined
        }
      />

      <Panel>
        <PanelBody className="flex flex-col gap-3">
          <div className="relative w-full max-w-sm">
            <SearchIcon
              className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              type="search"
              aria-label={searchLabel}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Filter the list the server sent…"
              className="h-8 pl-8 text-[12.5px]"
            />
          </div>

          {error ? (
            <div className="flex flex-col items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-4">
              <p className="text-[12.5px] font-medium">{error}</p>
              {onRetry ? (
                <Button size="sm" variant="outline" onClick={onRetry}>
                  Try again
                </Button>
              ) : null}
            </div>
          ) : (
            <Bones
              name={skeletonName ?? bonesSlug(title)}
              loading={loading}
              fallback={<MasterListSkeletonRows />}
              // `boneyard.config.json` asks for viewport selection, but the generated registry only
              // forwards colours and timing to `configureBoneyard()` — `select` is dropped. Props win
              // over config, so it is stated here as well; without it a capture keyed to a 1440px
              // window is measured against the ~1100px panel the shell leaves over.
              select="viewport"
            >
              {visible.length === 0 ? (
                <p className="py-10 text-center text-[13px] text-muted-foreground">
                  {needle && rows.length > 0 ? `No match for “${query}”.` : emptyMessage}
                </p>
              ) : (
                <>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        {columns.map((column) => (
                          <TableHead
                            key={column.key}
                            className={cn("text-[11px]", column.align === "right" && "text-right")}
                          >
                            {column.header}
                          </TableHead>
                        ))}
                        {actions ? <TableHead className="w-0" /> : null}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {visible.map((row) => (
                        <TableRow key={row.id}>
                          {columns.map((column) => (
                            <TableCell
                              key={column.key}
                              className={cn("text-[12.5px]", column.align === "right" && "text-right")}
                            >
                              {column.cell(row)}
                            </TableCell>
                          ))}
                          {actions ? (
                            <TableCell className="w-0 pr-0">
                              <div className="flex items-center justify-end gap-1">
                                {actions(row).map((action) => (
                                  <Button
                                    key={action.label}
                                    size="icon"
                                    variant="ghost"
                                    title={action.confirm ? `${action.label} — asks first` : action.label}
                                    onClick={() => {
                                      setActionError("")
                                      setPending({ row, action })
                                    }}
                                  >
                                    {action.danger ? (
                                      <TrashIcon className="size-4 text-destructive" aria-hidden />
                                    ) : (
                                      <PencilIcon className="size-4" aria-hidden />
                                    )}
                                    <span className="sr-only">{action.label}</span>
                                  </Button>
                                ))}
                              </div>
                            </TableCell>
                          ) : null}
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>

                  <p className="border-t border-border px-1 pt-2 text-[11.5px] text-muted-foreground">
                    All {rows.length} row{rows.length === 1 ? "" : "s"} the server sent
                    {needle ? `, ${visible.length} matching “${query}”` : ""}
                    {note ? ` · ${note}` : ""}
                  </p>
                </>
              )}
            </Bones>
          )}
        </PanelBody>
      </Panel>

      <Dialog open={pending !== null} onOpenChange={(open: boolean) => !open && setPending(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              {pending?.action.label}: {pending ? rowLabel(pending.row) : ""}?
            </DialogTitle>
            <DialogDescription>
              {pending?.action.confirm ?? "This changes a record the rest of the shop may already point at."}
            </DialogDescription>
          </DialogHeader>
          {actionError ? (
            <p className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-[12px] text-destructive">
              {actionError}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" size="sm" onClick={() => setPending(null)}>
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              variant={pending?.action.danger ? "destructive" : "default"}
              disabled={busy}
              onClick={runPending}
            >
              {busy ? "Working…" : "Confirm"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

/**
 * What the panel draws while a load is in flight and `npm run bones` has not captured this screen yet.
 * Four bars in the shape of nothing much — it is the placeholder, not the promise.
 */
function MasterListSkeletonRows() {
  return (
    <div className="space-y-2 py-2">
      {[0, 1, 2, 3].map((index) => (
        <div key={index} className="h-9 animate-pulse rounded-md bg-muted/70" />
      ))}
    </div>
  )
}

/** `Price channels` → `price-channels`: a name that survives being written to disk as a bone file. */
function bonesSlug(title: string) {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
}
