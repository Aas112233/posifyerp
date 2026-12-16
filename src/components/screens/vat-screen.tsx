"use client"

// The VAT master, on the API that has always existed for it: /api/v1/vat-types.
// Until this screen the only way to change a tax rate was to run a seed script — while the product
// form, the till, purchases and the tax report all read the row it writes. docs/accounting-vat.md

import * as React from "react"
import { z } from "zod"

import { FormDialog, type EditableFormProps } from "@/components/shared/form-dialog"
import { FieldGrid } from "@/components/shared/form-section"
import { SelectInput, TextAreaInput, TextInput } from "@/components/shared/form-field"
import { MasterList, type MasterAction, type MasterColumn } from "@/components/shared/master-list"
import { createVatType, deleteVatType, updateVatType, useVatTypes, type VatTypeOption } from "@/lib/api/catalog"
import { useIdempotencyKey } from "@/lib/api/use-idempotency-key"

const KINDS = ["sale", "purchase", "both"] as const
type Kind = (typeof KINDS)[number]
const KIND_LABEL: Record<Kind, string> = { sale: "Sales", purchase: "Purchases", both: "Both" }

// Mirrors `vatTypeCreateSchema` so the obvious mistake is caught before a request. The endpoint's own
// validation and the table's CHECK are still the authority — this only saves a round trip.
const schema = z.object({
  name: z.string().trim().min(2, "Name this rate.").max(80),
  rate: z
    .string()
    .trim()
    .regex(/^\d{1,3}(\.\d{1,2})?$/u, "The rate is a percentage, 0 to 100.")
    .refine((value) => Number(value) <= 100, "The rate is a percentage, 0 to 100."),
  kind: z.enum(KINDS),
  note: z.string().trim().max(500),
})
type FormValues = z.infer<typeof schema>

const DEFAULTS: FormValues = { name: "", rate: "", kind: "sale", note: "" }

function toRecord(values: FormValues) {
  return { name: values.name.trim(), rate: values.rate, kind: values.kind, note: values.note.trim() || undefined }
}


function VatForm({ record, ...props }: EditableFormProps<VatTypeOption> & { onSaved?: () => void }) {
  const editing = record ?? null
  const key = useIdempotencyKey("vat-create")

  return (
    <FormDialog
      trigger="New rate"
      hideTrigger
      title="New VAT type"
      description="The percentage every picker will offer. Documents already issued keep the rate they were filed at."
      submitLabel="Create rate"
      editTitle="Edit VAT type"
      editSubmitLabel="Save rate"
      {...props}
      schema={schema}
      defaultValues={editing ? { name: editing.name, rate: editing.rate, kind: editing.kind, note: editing.note ?? "" } : DEFAULTS}
      onSubmit={async (values) => {
        const body = toRecord(values)
        if (editing) await updateVatType(editing.id, body)
        else await createVatType(body, key.current)
        key.rotate()
        props.onSaved?.()
      }}
    >
      {({ control }) => (
        <>
          <FieldGrid cols={2}>
            <TextInput control={control} name="name" label="Name" required placeholder="Standard" />
            <TextInput control={control} name="rate" label="Rate %" required placeholder="15" />
          </FieldGrid>
          <SelectInput
            control={control}
            name="kind"
            label="Applies to"
            items={KINDS.map((kind) => ({ value: kind, label: KIND_LABEL[kind] }))}
            description="Narrowing this later is refused while products are filed under the side you would remove."
          />
          <TextAreaInput control={control} name="note" label="Note (optional)" />
        </>
      )}
    </FormDialog>
  )
}

export function VatScreen() {
  const vat = useVatTypes()
  const [editing, setEditing] = React.useState<VatTypeOption | null>(null)
  const [open, setOpen] = React.useState(false)

  const columns: MasterColumn<VatTypeOption>[] = [
    { key: "name", header: "Name", cell: (row) => <span className="font-medium">{row.name}</span> },
    { key: "rate", header: "Rate", align: "right", cell: (row) => `${row.rate}%` },
    { key: "kind", header: "Applies to", cell: (row) => KIND_LABEL[row.kind] },
    { key: "note", header: "Note", cell: (row) => row.note ?? <span className="text-muted-foreground">—</span> },
  ]

  return (
    <>
      <MasterList
        title="VAT types"
        description="The percentages the whole shop taxes at. Sales, purchases and the tax report all read these rows."
        columns={columns}
        rows={vat.rows}
        loading={vat.loading}
        error={vat.error ?? ""}
        onRetry={vat.reload}
        matches={(row, needle) => `${row.name} ${row.rate} ${KIND_LABEL[row.kind]}`.toLowerCase().includes(needle.toLowerCase())}
        searchLabel="Find a rate"
        createLabel="New rate"
        onCreate={() => {
          setEditing(null)
          setOpen(true)
        }}
        emptyMessage="No VAT types yet. Add the percentage this shop charges before building the catalogue."
        actions={(row): MasterAction<VatTypeOption>[] => [
          {
            label: "Edit",
            run: async () => {
              setEditing(row)
              setOpen(true)
            },
          },
          {
            label: "Delete",
            danger: true,
            confirm: `Delete ${row.name} (${row.rate}%)? It cannot be removed while any product is filed under it.`,
            run: () => deleteVatType(row.id),
          },
        ]}
        rowLabel={(row) => `${row.name} ${row.rate}%`}
        note="Rates apply to new documents. A receipt already printed keeps the rate it was issued at."
      />
      <VatForm
        record={editing ?? undefined}
        open={open}
        onOpenChange={(next) => {
          setOpen(next)
          if (!next) setEditing(null)
        }}
        onSaved={vat.reload}
      />
    </>
  )
}
