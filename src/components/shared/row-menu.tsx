"use client"

// Row-level actions for a server-backed table: View / Edit / Delete, plus whatever the
// screen adds.
//
// WHY THERE IS NO GENERIC EDITOR ANY MORE
//   The old menu guessed an editor from the row's scalar fields and wrote the patch into a
//   client-side store. Against Postgres that patch is a request nobody validated: `price`
//   arrives as a number where the contract demands a decimal string, a `status` typo
//   becomes a 422 the operator cannot read, and the screen has already shown the row as
//   saved. So Edit now means "open the screen's real form" — `onEdit` is required for it to
//   appear at all, and a table without one simply offers no Edit.
//
// WHY DELETE IS A REQUEST AND NOT A CHECK
//   The old menu consulted a hand-written registry of "what uses this row" and refused
//   before trying. A registry drifts: one forgotten relation and the delete silently
//   orphans rows. The database's foreign keys are the only usage map that cannot go stale,
//   so the menu asks and reports the 409 in the server's own words.

import * as React from "react"
import { EyeIcon, MoreHorizontalIcon, PencilIcon, Trash2Icon } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { cn } from "@/lib/utils"
import { DIALOG_HEIGHTS, DIALOG_SIZES } from "@/components/shared/dialog-sizes"
import { ApiClientError } from "@/lib/api/client"
import { rowLabel, rowLabelKey } from "@/lib/row-label"
import type { ServerColumn } from "@/components/shared/server-table"

/** A single entry in a row's action menu. */
export type RowAction<T> = {
  label: string
  onSelect: (row: T) => void | Promise<void>
  icon?: React.ComponentType<{ className?: string }>
  destructive?: boolean
  disabled?: boolean | ((row: T) => boolean)
}

/**
 * The record itself, quoted back before anything destructive.
 *
 * A title alone is not enough to act on: two products can share a name, and an id means
 * nothing to the person holding the invoice. Rendered from the screen's own columns, so it
 * cannot disagree with the row the table is showing.
 */
function RecordDetails<T extends { id: string }>({ row, columns }: { row: T; columns: ServerColumn<T>[] }) {
  if (columns.length === 0) return null
  return (
    <dl className="grid gap-x-3 gap-y-1 rounded-lg border border-border/70 bg-muted/30 px-3 py-2.5 sm:grid-cols-[minmax(0,6.5rem)_1fr]">
      {columns.map((col) => (
        <React.Fragment key={col.key}>
          <dt className="text-[11px] tracking-wide text-muted-foreground uppercase">{col.header}</dt>
          <dd className="min-w-0 text-sm">{col.cell(row)}</dd>
        </React.Fragment>
      ))}
    </dl>
  )
}

export function RowMenu<T extends { id: string }>({
  row,
  columns,
  name,
  onView,
  onEdit,
  onDelete,
  extraActions,
}: {
  row: T
  columns: ServerColumn<T>[]
  /** Human name for the row, used in the dialog headings and delete prompt. */
  name?: string
  onView?: (row: T) => void
  onEdit?: (row: T) => void
  /** The request itself. It must throw an `ApiClientError` for the refusal to be reported. */
  onDelete?: (row: T) => Promise<void>
  extraActions?: RowAction<T>[]
}) {
  const [viewOpen, setViewOpen] = React.useState(false)
  const [deleteOpen, setDeleteOpen] = React.useState(false)
  const [deleting, setDeleting] = React.useState(false)
  const [refusal, setRefusal] = React.useState<string | null>(null)

  // A screen that never named the row still gets a readable one: the fallback picks a real
  // field and refuses surrogate keys, so no dialog says "p-2" again.
  const label = name ?? rowLabel(row as unknown as Record<string, unknown>)
  const labelKey = rowLabelKey(row as unknown as Record<string, unknown>)
  // The details panel repeats the title's field at worst, so drop that column.
  const detailColumns = columns.filter((col) => col.key !== labelKey).slice(0, 4)

  function openView() {
    if (onView) {
      onView(row)
      return
    }
    setViewOpen(true)
  }

  async function confirmDelete() {
    if (!onDelete) return
    setDeleting(true)
    setRefusal(null)
    try {
      await onDelete(row)
      setDeleteOpen(false)
      toast.success(`${label} deleted`)
    } catch (error) {
      // A 409 is not a failure to hide: the server names what still points at this row, and
      // that sentence is the whole value of the refusal. It stays on screen until dismissed.
      const message =
        error instanceof ApiClientError ? error.message : error instanceof Error ? error.message : 'The delete failed.'
      setRefusal(message)
      toast.error(message)
    } finally {
      setDeleting(false)
    }
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={`Actions for ${label}`}
              className="text-muted-foreground data-[popup-open]:bg-muted data-[popup-open]:text-foreground"
            />
          }
        >
          <MoreHorizontalIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-40">
          <DropdownMenuItem onClick={openView}>
            <EyeIcon />
            View
          </DropdownMenuItem>
          {onEdit && (
            <DropdownMenuItem onClick={() => onEdit(row)}>
              <PencilIcon />
              Edit
            </DropdownMenuItem>
          )}
          {(extraActions?.length ?? 0) > 0 && <DropdownMenuSeparator />}
          {extraActions?.map((action) => {
            const Icon = action.icon
            const disabled = typeof action.disabled === "function" ? action.disabled(row) : action.disabled
            return (
              <DropdownMenuItem
                key={action.label}
                variant={action.destructive ? "destructive" : "default"}
                disabled={disabled}
                onClick={() => void action.onSelect(row)}
              >
                {Icon && <Icon />}
                {action.label}
              </DropdownMenuItem>
            )
          })}
          {onDelete && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                variant="destructive"
                onClick={() => {
                  setRefusal(null)
                  setDeleteOpen(true)
                }}
              >
                <Trash2Icon />
                Delete
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      {/* View — read from the column definitions so it stays in step with the table */}
      <Dialog open={viewOpen} onOpenChange={setViewOpen}>
        <DialogContent className={cn("overflow-y-auto", DIALOG_HEIGHTS.default, DIALOG_SIZES.default)}>
          <DialogHeader>
            <DialogTitle>{label}</DialogTitle>
            <DialogDescription>Record details.</DialogDescription>
          </DialogHeader>
          <dl className="grid gap-2.5">
            {columns.map((col) => (
              <div
                key={col.key}
                className="grid grid-cols-[minmax(0,9rem)_1fr] items-baseline gap-3 border-b pb-2 last:border-b-0 last:pb-0"
              >
                <dt className="text-xs tracking-wide text-muted-foreground uppercase">{col.header}</dt>
                <dd className="min-w-0 text-sm">{col.cell(row)}</dd>
              </div>
            ))}
          </dl>
          <DialogFooter>
            <Button variant="outline" onClick={() => setViewOpen(false)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete — always confirmed, and the server has the last word */}
      <AlertDialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <AlertDialogContent className="max-h-[85vh] overflow-y-auto">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {label}?</AlertDialogTitle>
            <AlertDialogDescription>
              This removes the record from the server. If anything still points at it, the delete is
              refused and nothing changes.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <RecordDetails row={row} columns={detailColumns} />
          {refusal && (
            <p className="rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
              {refusal}
            </p>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
            {/* A plain Button, so it does not close itself before the request answers. */}
            <AlertDialogAction variant="destructive" disabled={deleting} onClick={() => void confirmDelete()}>
              {deleting ? "Deleting…" : "Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
