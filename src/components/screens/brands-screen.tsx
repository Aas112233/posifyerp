"use client"

// The brand master, reading and writing `/api/v1/brands`.
//
// One field, and the screen still says where a brand is used: `productCount` is the database's own
// count of products wearing the name. It is the only reason a brand cannot simply be deleted, and
// the operator should see it before the refusal arrives rather than after.

import * as React from "react"
import { z } from "zod"

import { FormDialog, type EditableFormProps } from "@/components/shared/form-dialog"
import { MasterList, type MasterAction, type MasterColumn } from "@/components/shared/master-list"
import { TextInput } from "@/components/shared/form-field"
import { createBrand, deleteBrand, listBrands, updateBrand, type BrandOption } from "@/lib/api/catalog"
import { useIdempotencyKey } from "@/lib/api/use-idempotency-key"

const brandSchema = z.object({
  name: z.string().trim().min(2, "A brand needs a name worth printing.").max(120),
})

type BrandFormValues = z.infer<typeof brandSchema>

function BrandForm({ onSaved, ...props }: EditableFormProps<BrandOption> & { onSaved?: () => void } = {}) {
  const idempotencyKey = useIdempotencyKey("brand-create")

  return (
    <FormDialog
      trigger="New brand"
      hideTrigger
      title="New brand"
      description="Who makes it. Printed on orders, labels and reports."
      submitLabel="Create brand"
      editTitle="Edit brand"
      editSubmitLabel="Save brand"
      {...props}
      schema={brandSchema}
      defaultValues={props.record ? { name: props.record.name } : { name: "" }}
      onSubmit={async (values: BrandFormValues) => {
        const body = { name: values.name.trim() }
        if (props.record) {
          await updateBrand(props.record.id, body)
        } else {
          await createBrand(body, idempotencyKey.current)
          idempotencyKey.rotate()
        }
        onSaved?.()
      }}
    >
      {({ control }) => <TextInput control={control} name="name" label="Brand name" required placeholder="e.g. Nestlé" />}
    </FormDialog>
  )
}

const columns: MasterColumn<BrandOption>[] = [
  { key: "name", header: "Brand", cell: (row: BrandOption) => <span className="font-medium">{row.name}</span> },
  {
    key: "used",
    header: "Used by",
    align: "right",
    cell: (row: BrandOption) => (
      <span className="tabular-nums">
        {row.productCount} product{row.productCount === 1 ? "" : "s"}
      </span>
    ),
  },
]

export function BrandsScreen() {
  const [rows, setRows] = React.useState<BrandOption[]>([])
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState("")
  const [nonce, setNonce] = React.useState(0)
  const [formOpen, setFormOpen] = React.useState(false)
  const [editing, setEditing] = React.useState<BrandOption | null>(null)

  React.useEffect(() => {
    listBrands()
      .then((next) => {
        setRows(next)
        setError("")
      })
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : "The brand list could not be read."))
      .finally(() => setLoading(false))
  }, [nonce])

  const reload = () => setNonce((value) => value + 1)

  const actions = (row: BrandOption): MasterAction<BrandOption>[] => [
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
          ? `${row.productCount} product${row.productCount === 1 ? "" : "s"} wear this brand, so the database will refuse. Clear the name off them first.`
          : `Remove ${row.name} from the shop's brands. Nothing carries it.`,
      run: async () => {
        await deleteBrand(row.id)
        reload()
      },
    },
  ]

  return (
    <>
      <MasterList
        title="Brands"
        description="Who makes what you sell. A brand is a label on the shelf, not a supplier — those are a different list."
        columns={columns}
        rows={rows}
        matches={(row: BrandOption, needle: string) => row.name.toLowerCase().includes(needle)}
        emptyMessage="No brands yet. Products can be sold without one; this list only exists to group them."
        loading={loading}
        error={error}
        onRetry={reload}
        searchLabel="Search brands by name"
        createLabel="New brand"
        onCreate={() => {
          setEditing(null)
          setFormOpen(true)
        }}
        actions={actions}
        rowLabel={(row: BrandOption) => row.name}
        note="whole table, read from /api/v1/brands"
      />
      <BrandForm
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
