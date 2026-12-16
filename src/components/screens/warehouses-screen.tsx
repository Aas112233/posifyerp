"use client"

// The locations stock sits at. In this database a warehouse is a branch — there is no
// `warehouse_id` anywhere; stock levels, counts and transfers are all keyed by branch.
// docs/inventory-warehouses.md
//
// TWO RULES THIS SCREEN INHERITS (docs/inventory-warehouses.md)
//   1. A stock figure is never read across branches. The list carries stock facts only
//      for the branch the session is signed in on; every other location returns those
//      fields as null, and the cells say so rather than printing a zero, which would
//      read as "this shop's shelves are empty".
//   2. Stock screens carry no money — no cost, no price, no margin column here.
//
// WHAT THIS SCREEN IS BUILT FROM
//   The shared kit only: `MasterList` (whole-table read, search, confirm-guarded row
//   actions), `FormDialog` (one form for create and rename, refusal kept on screen),
//   `FieldGrid`/`TextInput` for the fields, `Badge` for the two row marks, and
//   `initials`/`formatDayLabel` from lib/utils for identity and dates. Nothing here
//   hand-rolls a control that a shared component already owns. The header button is the
//   ONLY add button: the form dialog passes `hideTrigger` so it renders no second one.

import * as React from "react"
import { z } from "zod"

import { Badge } from "@/components/ui/badge"
import { FormDialog, type EditableFormProps } from "@/components/shared/form-dialog"
import { FieldGrid } from "@/components/shared/form-section"
import { TextInput } from "@/components/shared/form-field"
import { MasterList, type MasterAction, type MasterColumn } from "@/components/shared/master-list"
import { createBranch, listStockLocations, renameBranch, type StockLocation } from "@/lib/api/warehouses"
import { useIdempotencyKey } from "@/lib/api/use-idempotency-key"
import { formatDayLabel, initials } from "@/lib/utils"

const schema = z.object({
  name: z.string().trim().min(2, "A location needs a name.").max(80),
  city: z.string().trim().max(80),
})
type FormValues = z.infer<typeof schema>
const DEFAULTS: FormValues = { name: "", city: "" }

function LocationForm({ record, ...props }: EditableFormProps<StockLocation> & { onSaved?: () => void }) {
  const editing = record ?? null
  const key = useIdempotencyKey("branch-create")

  return (
    <FormDialog
      // `trigger` is the shared contract's required label; `hideTrigger` drops its button
      // because the page header (MasterList `createLabel`) owns the one and only add button.
      trigger="Open a location"
      hideTrigger
      title="Open a location"
      description="A new branch starts with no stock. Record what is on its shelves from Inventory → Opening stock before trading on it."
      submitLabel="Open location"
      editTitle="Rename this location"
      editSubmitLabel="Save name"
      {...props}
      schema={schema}
      defaultValues={editing ? { name: editing.name, city: editing.city ?? "" } : DEFAULTS}
      onSubmit={async (values) => {
        const body = { name: values.name.trim(), city: values.city.trim() || undefined }
        if (editing) await renameBranch(editing.id, body)
        else await createBranch(body, key.current)
        key.rotate()
        props.onSaved?.()
      }}
    >
      {({ control }) => (
        <FieldGrid cols={2}>
          <TextInput control={control} name="name" label="Name" required placeholder="Riverside store" />
          <TextInput control={control} name="city" label="City (optional)" placeholder="Jeddah" />
        </FieldGrid>
      )}
    </FormDialog>
  )
}

/** Row identity: a two-letter tile from the name, then the name with its city under it. */
function LocationCell({ row }: { row: StockLocation }) {
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <span
        aria-hidden
        className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-[11px] font-semibold text-muted-foreground"
      >
        {initials(row.name) || "?"}
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="truncate font-medium">{row.name}</span>
        <span className="truncate text-xs text-muted-foreground">{row.city ?? "No city"}</span>
      </span>
    </span>
  )
}

/**
 * The two marks a location can carry, as real badges instead of inline chips: the
 * chain's head office, and the branch this session is signed in on. One row can be both.
 */
function RoleCell({ row }: { row: StockLocation }) {
  return (
    <div className="flex flex-wrap gap-1">
      {row.isDefault ? <Badge variant="secondary">Head office</Badge> : null}
      {row.productsTracked !== null ? <Badge>your branch</Badge> : null}
    </div>
  )
}

/**
 * Cross-branch honesty: a null here is the schema refusing to guess another branch's
 * numbers, so the cell says what the null means instead of printing a zero.
 */
function TrackedCell({ count }: { count: number | null }) {
  if (count === null) return <span className="text-muted-foreground">not yours to read</span>
  return (
    <span className="tabular-nums">
      {count} product{count === 1 ? "" : "s"}
    </span>
  )
}

function StockCell({ count }: { count: number | null }) {
  if (count === null) return <span className="text-muted-foreground">—</span>
  return (
    <span className="tabular-nums">
      {count} product{count === 1 ? "" : "s"}
    </span>
  )
}

function MovementCell({ at }: { at: string | null }) {
  if (!at) return <span className="text-muted-foreground">never</span>
  return (
    <span title={at} className="tabular-nums">
      {formatDayLabel(at.slice(0, 10))}
    </span>
  )
}

function OpenedCell({ date }: { date: string }) {
  return (
    <span title={date} className="tabular-nums text-muted-foreground">
      {formatDayLabel(date.slice(0, 10))}
    </span>
  )
}

export function WarehousesScreen() {
  const [rows, setRows] = React.useState<StockLocation[]>([])
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState("")
  const [nonce, setNonce] = React.useState(0)
  const [editing, setEditing] = React.useState<StockLocation | null>(null)
  const [open, setOpen] = React.useState(false)

  React.useEffect(() => {
    const controller = new AbortController()
    listStockLocations()
      .then((found) => {
        if (!controller.signal.aborted) setRows(found)
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return
        setError(cause instanceof Error ? cause.message : "The locations could not be read.")
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [nonce])

  const reload = () => setNonce((n) => n + 1)

  // Stock facts answer only for the session's branch; the API marks it by sending its
  // numbers and nulling everyone else's.
  const here = rows.find((row) => row.productsTracked !== null)

  const columns: MasterColumn<StockLocation>[] = [
    { key: "name", header: "Location", cell: (row) => <LocationCell row={row} /> },
    { key: "role", header: "Role", cell: (row) => <RoleCell row={row} /> },
    { key: "tracked", header: "Products tracked", align: "right", cell: (row) => <TrackedCell count={row.productsTracked} /> },
    { key: "instock", header: "Holding stock", align: "right", cell: (row) => <StockCell count={row.productsWithStock} /> },
    { key: "movement", header: "Last movement", cell: (row) => <MovementCell at={row.lastMovementAt} /> },
    { key: "openedOn", header: "Opened", cell: (row) => <OpenedCell date={row.openedOn} /> },
  ]

  const actions = (row: StockLocation): MasterAction<StockLocation>[] => [
    {
      label: "Rename",
      run: async () => {
        setEditing(row)
        setOpen(true)
      },
    },
  ]

  return (
    <>
      <MasterList
        title="Warehouses"
        description="Every branch is a place stock can sit: stock levels, counts and transfers are all keyed by branch, and there is no separate warehouse in this database."
        columns={columns}
        rows={rows}
        loading={loading}
        error={error}
        onRetry={reload}
        matches={(row, needle) => `${row.name} ${row.city ?? ""}`.toLowerCase().includes(needle.toLowerCase())}
        searchLabel="Find a location"
        createLabel="Open a location"
        onCreate={() => {
          setEditing(null)
          setOpen(true)
        }}
        emptyMessage="No locations defined yet, so no branch can hold stock."
        actions={actions}
        rowLabel={(row) => `${row.name} (${row.city ?? "no city"})`}
        note={
          here
            ? `Stock figures answer for ${here.name} only — the branch your session is signed in on. Another shop's shelves are not readable from here, and a 0 would be a lie about them.`
            : "Stock figures answer for the branch your session is signed in on. Other locations show their name only."
        }
      />
      <LocationForm
        record={editing ?? undefined}
        open={open}
        onOpenChange={(next) => {
          setOpen(next)
          if (!next) setEditing(null)
        }}
        onSaved={() => {
          setOpen(false)
          setEditing(null)
          reload()
        }}
      />
    </>
  )
}
