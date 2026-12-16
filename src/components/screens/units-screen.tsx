"use client"

// The unit-of-measure master, reading and writing `/api/v1/units`.
//
// WHY THE PACK SIZE BOX IS SHAPED THE WAY IT IS
//   `product_units.fraction` is what turns "2 Carton" into 24 bottles on the shelf, so the number
//   typed here decides how much stock every future sale moves. The form therefore never sends a
//   parsed number: it sends the operator's own decimal string and lets Postgres store it as
//   `numeric`. A base unit is pinned to "1" by the server, so the box is disabled rather than
//   trusted — a base unit of "2" would double every count in the shop.
//
// WHY DELETION IS OFFERED AND MAY STILL FAIL
//   A unit a product uses cannot be removed, and that refusal comes from the database, not from a
//   rule this screen guesses at. `productCount` is shown beside each row so the operator can see
//   before clicking why the server is going to say no.

import * as React from "react"
import { z } from "zod"

import { FormDialog, type EditableFormProps } from "@/components/shared/form-dialog"
import { MasterList, type MasterAction, type MasterColumn } from "@/components/shared/master-list"
import { SwitchInput, TextInput } from "@/components/shared/form-field"
import {
  createUnit,
  deleteUnit,
  listUnits,
  updateUnit,
  type UnitCreateBody,
  type UnitOption,
} from "@/lib/api/catalog"
import { formatQuantityString } from "@/lib/utils"
import { useIdempotencyKey } from "@/lib/api/use-idempotency-key"

const unitSchema = z.object({
  name: z.string().trim().min(2, "A unit needs a name worth printing.").max(60),
  abbreviation: z
    .string()
    .trim()
    .min(1, "Documents print the short form.")
    .max(8, "Eight characters is the longest abbreviation the paper has room for."),
  isBase: z.boolean(),
  defaultFraction: z
    .string()
    .trim()
    .regex(/^\d{1,9}(\.\d{1,3})?$/, "A pack size is a plain number, up to three decimals — 24 or 0.5.")
    .optional()
    .or(z.literal("")),
})

type UnitFormValues = z.infer<typeof unitSchema>

const BLANK: UnitFormValues = { name: "", abbreviation: "", isBase: false, defaultFraction: "" }

function UnitForm({ onSaved, ...props }: EditableFormProps<UnitOption> & { onSaved?: () => void } = {}) {
  const idempotencyKey = useIdempotencyKey("unit-create")

  return (
    <FormDialog
      trigger="New unit"
      hideTrigger
      title="New unit"
      description="How a thing is counted: Piece, Carton, Kilogram…"
      submitLabel="Create unit"
      editTitle="Edit unit"
      editSubmitLabel="Save unit"
      {...props}
      schema={unitSchema}
      defaultValues={props.record ? { ...BLANK, ...props.record, defaultFraction: props.record.defaultFraction ?? "" } : BLANK}
      onSubmit={async (values: UnitFormValues) => {
        const body: UnitCreateBody = {
          name: values.name.trim(),
          abbreviation: values.abbreviation.trim(),
          isBase: values.isBase,
          // A base unit's pack size is the server's "1"; a pack unit with an empty box varies per
          // product, which is a null and not a zero.
          defaultFraction: values.isBase ? "1" : values.defaultFraction?.trim() || undefined,
        }
        if (props.record) {
          await updateUnit(props.record.id, body)
        } else {
          await createUnit(body, idempotencyKey.current)
          idempotencyKey.rotate()
        }
        onSaved?.()
      }}
    >
      {({ control }) => (
        <>
          <div className="grid grid-cols-2 gap-4">
            <TextInput control={control} name="name" label="Unit name" required placeholder="Carton" />
            <TextInput control={control} name="abbreviation" label="Abbreviation" required placeholder="CT" />
          </div>
          <SwitchInput
            control={control}
            name="isBase"
            label="This is the base unit"
            description="Stock is counted in base units. Everything else is a pack of them."
          />
          <TextInput
            control={control}
            name="defaultFraction"
            label="Base units in one of these"
            type="number"
            step="0.001"
            description="Leave empty when the pack size differs by product — a Carton of water is not a Carton of rice."
          />
        </>
      )}
    </FormDialog>
  )
}

const columns: MasterColumn<UnitOption>[] = [
  {
    key: "name",
    header: "Unit",
    cell: (row: UnitOption) => (
      <span className="flex min-w-0 flex-col">
        <span className="truncate font-medium">{row.name}</span>
        <span className="font-mono text-xs text-muted-foreground">{row.abbreviation}</span>
      </span>
    ),
  },
  {
    key: "kind",
    header: "Counts as",
    cell: (row: UnitOption) =>
      row.isBase ? (
        <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[10.5px] text-primary">Base unit</span>
      ) : (
        <span className="rounded bg-muted px-1.5 py-0.5 text-[10.5px] text-muted-foreground">Pack</span>
      ),
  },
  {
    key: "fraction",
    header: "Base units each",
    align: "right",
    cell: (row: UnitOption) =>
      row.defaultFraction === null ? (
        <span className="text-muted-foreground">varies by product</span>
      ) : (
        <span className="tabular-nums">{formatQuantityString(row.defaultFraction)}</span>
      ),
  },
  {
    key: "used",
    header: "Used by",
    align: "right",
    cell: (row: UnitOption) => <span className="tabular-nums">{row.productCount} product{row.productCount === 1 ? "" : "s"}</span>,
  },
]

export function UnitsScreen() {
  const [rows, setRows] = React.useState<UnitOption[]>([])
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState("")
  const [nonce, setNonce] = React.useState(0)
  const [formOpen, setFormOpen] = React.useState(false)
  const [editing, setEditing] = React.useState<UnitOption | null>(null)

  React.useEffect(() => {
    const controller = new AbortController()
    listUnits()
      .then((next) => {
        setRows(next)
        setError("")
      })
      .catch((cause: unknown) => {
        if (cause instanceof DOMException && cause.name === "AbortError") return
        setError(cause instanceof Error ? cause.message : "The unit list could not be read.")
      })
      .finally(() => setLoading(false))
    return () => controller.abort()
  }, [nonce])

  const reload = () => setNonce((value) => value + 1)

  const actions = (row: UnitOption): MasterAction<UnitOption>[] => [
    {
      label: "Edit",
      run: async () => {
        setEditing(row)
        setFormOpen(true)
      },
    },
    {
      label: "Delete",
      danger: true,
      confirm:
        row.productCount > 0
          ? `${row.productCount} product${row.productCount === 1 ? "" : "s"} count stock in ${row.name}. The database will refuse this until they are moved to another unit — and it should.`
          : `Remove ${row.name} from the shop's units. Nothing uses it, so nothing will change on any document.`,
      run: async () => {
        await deleteUnit(row.id)
        reload()
      },
    },
  ]

  return (
    <>
      <MasterList
        title="Units"
        description="How stock is counted. A pack multiplies a base unit; the number is the shop's own, never a default."
        columns={columns}
        rows={rows}
        matches={(row: UnitOption, needle: string) =>
          row.name.toLowerCase().includes(needle) || row.abbreviation.toLowerCase().includes(needle)
        }
        emptyMessage="No units yet. Every product needs a base unit before it can hold stock."
        loading={loading}
        error={error}
        onRetry={reload}
        searchLabel="Search units by name or abbreviation"
        createLabel="New unit"
        onCreate={() => {
          setEditing(null)
          setFormOpen(true)
        }}
        actions={actions}
        rowLabel={(row: UnitOption) => row.name}
        note="whole table, read from /api/v1/units"
      />
      <UnitForm
        record={editing ?? undefined}
        open={formOpen}
        onOpenChange={(open: boolean) => {
          setFormOpen(open)
          if (!open) setEditing(null)
        }}
        onSaved={() => {
          setFormOpen(false)
          setEditing(null)
          reload()
        }}
      />
    </>
  )
}
