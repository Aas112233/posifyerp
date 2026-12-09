"use client";

// Row-level actions for the shared data table: View / Edit / Delete, plus any
// extra per-domain actions.
//
// View renders straight from the column definitions and Edit/Delete work
// against the reactive collection, so every list screen gets a working action
// column with no per-screen rewrite. A screen takes over any of the three by
// passing onView / onEdit / onDelete once it has a real form or API call.

import * as React from "react";
import {
  EyeIcon,
  MoreHorizontalIcon,
  PencilIcon,
  Trash2Icon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { DIALOG_HEIGHTS, DIALOG_SIZES } from "@/components/shared/dialog-sizes";
import { toast } from "sonner";
import { describeUsages, type Usage } from "@/lib/data/relations";
import { rowLabel, rowLabelKey } from "@/lib/row-label";
import type { Column } from "@/components/shared/data-table-page";
import type { Collection } from "@/lib/data/store";

/** A single entry in a row's action menu. */
export type RowAction<T> = {
  label: string;
  onClick: (row: T) => void;
  icon?: React.ComponentType<{ className?: string }>;
  destructive?: boolean;
  disabled?: boolean | ((row: T) => boolean);
};

type EditField = {
  key: string;
  label: string;
  kind: "text" | "number" | "boolean";
  value: string;
};

function humanize(key: string) {
  return key
    .replace(/([A-Z])/g, " $1")
    .replace(/[_-]+/g, " ")
    .replace(/^./, (c) => c.toUpperCase())
    .trim();
}

// Only scalars get an editor. Arrays, objects and dates stay read-only in the
// View dialog rather than being guessed at here.
function toEditableFields(row: Record<string, unknown>): EditField[] {
  const fields: EditField[] = [];
  for (const [key, value] of Object.entries(row)) {
    if (key === "id" || value === null || value === undefined) continue;
    if (typeof value === "number") {
      fields.push({ key, label: humanize(key), kind: "number", value: String(value) });
    } else if (typeof value === "boolean") {
      fields.push({ key, label: humanize(key), kind: "boolean", value: value ? "true" : "false" });
    } else if (typeof value === "string") {
      fields.push({ key, label: humanize(key), kind: "text", value });
    }
  }
  return fields;
}

/**
 * The record itself, quoted back before anything destructive. A title alone is not
 * enough to act on: two products can share a name, and an id means nothing to the
 * person holding the invoice. Rendered from the screen's own columns, so it can
 * never disagree with the row the table is showing.
 */
function RecordDetails<T extends { id: string }>({
  row,
  columns,
}: {
  row: T;
  columns: Column<T>[];
}) {
  if (columns.length === 0) return null;
  return (
    <dl className="grid gap-x-3 gap-y-1 rounded-lg border border-border/70 bg-muted/30 px-3 py-2.5 sm:grid-cols-[minmax(0,6.5rem)_1fr]">
      {columns.map((col) => (
        <React.Fragment key={col.key}>
          <dt className="text-[11px] tracking-wide text-muted-foreground uppercase">
            {col.header}
          </dt>
          <dd className="min-w-0 text-sm">{col.cell(row)}</dd>
        </React.Fragment>
      ))}
    </dl>
  );
}

export function RowActionsMenu<T extends { id: string }>({
  row,
  columns,
  name,
  collection,
  onView,
  onEdit,
  onDelete,
  extraActions,
  getUsages,
}: {
  row: T;
  columns: Column<T>[];
  /** Human name for the row, used in the dialog headings and delete prompt. */
  name?: string;
  collection?: Collection<T>;
  onView?: (row: T) => void;
  onEdit?: (row: T) => void;
  onDelete?: (row: T) => void;
  extraActions?: RowAction<T>[];
  /** Records that would be orphaned by deleting this row. */
  getUsages?: (row: T) => Usage[];
}) {
  const [viewOpen, setViewOpen] = React.useState(false);
  const [editOpen, setEditOpen] = React.useState(false);
  const [deleteOpen, setDeleteOpen] = React.useState(false);
  const [blockers, setBlockers] = React.useState<Usage[]>([]);
  const [fields, setFields] = React.useState<EditField[]>([]);
  const [draft, setDraft] = React.useState<Record<string, string>>({});

  const canEdit = Boolean(onEdit) || Boolean(collection);
  const canDelete = Boolean(onDelete) || Boolean(collection);
  // A screen that never named the row still gets a readable one: the fallback
  // picks a real field and refuses surrogate keys, so no dialog says "p-2" again.
  const label = name ?? rowLabel(row as unknown as Record<string, unknown>);
  // The details panel repeats the title's field at worst, so drop that column and
  // keep the four that actually distinguish the row.
  const labelKey = rowLabelKey(row as unknown as Record<string, unknown>);
  const detailColumns = columns.filter((col) => col.key !== labelKey).slice(0, 4);

  function openView() {
    if (onView) {
      onView(row);
      return;
    }
    setViewOpen(true);
  }

  function openEdit() {
    if (onEdit) {
      onEdit(row);
      return;
    }
    const next = toEditableFields(row as unknown as Record<string, unknown>);
    setFields(next);
    setDraft(Object.fromEntries(next.map((f) => [f.key, f.value])));
    setEditOpen(true);
  }

  function commitEdit() {
    if (!collection) return;
    const source = row as unknown as Record<string, unknown>;
    const patch: Record<string, unknown> = {};
    for (const field of fields) {
      const raw = draft[field.key] ?? "";
      const original = source[field.key];
      if (field.kind === "number") {
        const parsed = Number(raw);
        // A blank or non-numeric box leaves the field untouched rather than
        // writing NaN into a money or quantity column.
        if (raw.trim() !== "" && !Number.isNaN(parsed) && parsed !== original) {
          patch[field.key] = parsed;
        }
      } else if (field.kind === "boolean") {
        const parsed = raw === "true";
        if (parsed !== original) patch[field.key] = parsed;
      } else if (raw !== original) {
        patch[field.key] = raw;
      }
    }
    if (Object.keys(patch).length === 0) {
      setEditOpen(false);
      toast("Nothing changed");
      return;
    }
    collection.update(row.id, patch as Partial<T>);
    setEditOpen(false);
    toast.success(`${label} updated`);
  }

  // Usage is resolved on click rather than while rendering: one scan of the
  // related stores per Delete instead of one per visible row.
  function openDelete() {
    setBlockers(getUsages?.(row) ?? []);
    setDeleteOpen(true);
  }

  function confirmDelete() {
    if (onDelete) {
      onDelete(row);
      setDeleteOpen(false);
      return;
    }
    if (!collection) return;
    const removed = row;
    collection.remove(removed.id);
    setDeleteOpen(false);
    // The store is in memory and add() honours a supplied id, so Undo can put
    // the row back. It rejoins the end of the list rather than its old slot.
    toast.success(`${label} deleted`, {
      action: {
        label: "Undo",
        onClick: () => collection.add(removed as unknown as Omit<T, "id"> & { id: string }),
      },
    });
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
          {canEdit && (
            <DropdownMenuItem onClick={openEdit}>
              <PencilIcon />
              Edit
            </DropdownMenuItem>
          )}
          {(extraActions?.length ?? 0) > 0 && <DropdownMenuSeparator />}
          {extraActions?.map((action) => {
            const Icon = action.icon;
            const disabled =
              typeof action.disabled === "function" ? action.disabled(row) : action.disabled;
            return (
              <DropdownMenuItem
                key={action.label}
                variant={action.destructive ? "destructive" : "default"}
                disabled={disabled}
                onClick={() => action.onClick(row)}
              >
                {Icon && <Icon />}
                {action.label}
              </DropdownMenuItem>
            );
          })}
          {canDelete && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onClick={openDelete}>
                <Trash2Icon />
                Delete
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      {/* View — read from the column definitions so it stays in step with the table */}
      <Dialog open={viewOpen} onOpenChange={setViewOpen}>
        <DialogContent
          className={cn("overflow-y-auto", DIALOG_HEIGHTS.default, DIALOG_SIZES.default)}
        >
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
                <dt className="text-xs tracking-wide text-muted-foreground uppercase">
                  {col.header}
                </dt>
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

      {/* Edit — generic scalar editor writing through the collection */}
      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent
          className={cn("overflow-y-auto", DIALOG_HEIGHTS.default, DIALOG_SIZES.default)}
        >
          <DialogHeader>
            <DialogTitle>Edit {label}</DialogTitle>
            <DialogDescription>Changes apply to this session only.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            {fields.map((field) => (
              <label key={field.key} className="grid gap-1.5">
                <span className="text-sm font-medium">{field.label}</span>
                {field.kind === "boolean" ? (
                  <Button
                    type="button"
                    variant="outline"
                    className="justify-start"
                    onClick={() =>
                      setDraft((d) => ({
                        ...d,
                        [field.key]: (d[field.key] ?? field.value) === "true" ? "false" : "true",
                      }))
                    }
                  >
                    {(draft[field.key] ?? field.value) === "true" ? "Yes" : "No"}
                  </Button>
                ) : (
                  <Input
                    type={field.kind === "number" ? "number" : "text"}
                    step={field.kind === "number" ? "any" : undefined}
                    value={draft[field.key] ?? field.value}
                    onChange={(e) => setDraft((d) => ({ ...d, [field.key]: e.target.value }))}
                  />
                )}
              </label>
            ))}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditOpen(false)}>
              Cancel
            </Button>
            <Button onClick={commitEdit}>Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete — always confirmed */}
      <AlertDialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        {/* Scrollable: a confirmation whose Delete button falls off a short screen
            is a confirmation the operator clicks without reading. Width is left to
            the shared alert dialog so every prompt in the app matches. */}
        <AlertDialogContent className="max-h-[85vh] overflow-y-auto">
          {blockers.length > 0 ? (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>{label} is in use</AlertDialogTitle>
                <AlertDialogDescription>
                  Deleting it would leave {describeUsages(blockers)} pointing at a record that no
                  longer exists. Reassign or delete those first.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <RecordDetails row={row} columns={detailColumns} />
              <ul className="grid gap-1">
                {blockers.map((usage) => (
                  <li
                    key={usage.group}
                    className="flex items-center justify-between gap-3 text-sm"
                  >
                    <span className="text-muted-foreground">{usage.group}</span>
                    <span className="font-medium tabular-nums">{usage.count}</span>
                  </li>
                ))}
              </ul>
              <AlertDialogFooter>
                <AlertDialogCancel>Close</AlertDialogCancel>
              </AlertDialogFooter>
            </>
          ) : (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>Delete {label}?</AlertDialogTitle>
                <AlertDialogDescription>
                  This removes the record from the list. It stays removed until the page reloads.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <RecordDetails row={row} columns={detailColumns} />
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                {/* AlertDialogAction is a plain Button here, so it does not close itself. */}
                <AlertDialogAction variant="destructive" onClick={confirmDelete}>
                  Delete
                </AlertDialogAction>
              </AlertDialogFooter>
            </>
          )}
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
