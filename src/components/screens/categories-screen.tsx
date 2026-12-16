"use client"

// The category master, reading and writing `/api/v1/categories`.
//
// THE PARENT BOX CANNOT PICK ITS OWN DESCENDANT
//   A category tree with a cycle in it has no depth, so a product filed under it would sit at an
//   undefined place in every report that groups by category. The server refuses a cycle; this screen
//   also refuses to offer it — a row can never be parented to itself. Deeper cycles are the
//   database's to catch, and its sentence is what the dialog shows.
//
// `productCount` is shown for the same reason as on the other masters: it is the database's own count
// and the only reason a category cannot simply be deleted.

import * as React from "react"
import { z } from "zod"

import { FormDialog, type EditableFormProps } from "@/components/shared/form-dialog"
import { MasterList, type MasterAction, type MasterColumn } from "@/components/shared/master-list"
import { SelectInput, TextInput } from "@/components/shared/form-field"
import { useIdempotencyKey } from "@/lib/api/use-idempotency-key"
import {
  createCategory,
  deleteCategory,
  listCategories,
  updateCategory,
  type CategoryCreateBody,
  type CategoryOption,
} from "@/lib/api/catalog"

const categorySchema = z.object({
  name: z.string().trim().min(2, "A category needs a name worth printing.").max(120),
  parentId: z.string().trim().optional(),
})

type CategoryFormValues = z.infer<typeof categorySchema>

function CategoryForm({
  onSaved,
  categories,
  ...props
}: EditableFormProps<CategoryOption> & { onSaved?: () => void; categories: CategoryOption[] }) {
  const idempotencyKey = useIdempotencyKey("category-create")
  const items = [
    { value: "", label: "No parent — a top-level category" },
    ...categories
      .filter((category) => category.id !== props.record?.id)
      .map((category) => ({ value: category.id, label: category.parentName ? `${category.parentName} / ${category.name}` : category.name })),
  ]

  return (
    <FormDialog
      trigger="New category"
      hideTrigger
      title="New category"
      description="How the shelf and the reports are grouped."
      submitLabel="Create category"
      editTitle="Edit category"
      editSubmitLabel="Save category"
      {...props}
      schema={categorySchema}
      defaultValues={props.record ? { name: props.record.name, parentId: props.record.parentId ?? "" } : { name: "", parentId: "" }}
      onSubmit={async (values: CategoryFormValues) => {
        const body: CategoryCreateBody = {
          name: values.name.trim(),
          parentId: values.parentId && values.parentId.length > 0 ? values.parentId : null,
        }
        if (props.record) {
          await updateCategory(props.record.id, body)
        } else {
          await createCategory(body, idempotencyKey.current)
          idempotencyKey.rotate()
        }
        onSaved?.()
      }}
    >
      {({ control }) => (
        <>
          <TextInput control={control} name="name" label="Category name" required placeholder="e.g. Beverages" />
          <SelectInput
            control={control}
            name="parentId"
            label="Sits under"
            items={items}
            description="One level of grouping is enough for most shops. Reports group by the category a product is filed in, whatever its depth."
          />
        </>
      )}
    </FormDialog>
  )
}

const columns: MasterColumn<CategoryOption>[] = [
  { key: "name", header: "Category", cell: (row: CategoryOption) => <span className="font-medium">{row.name}</span> },
  {
    key: "parent",
    header: "Under",
    cell: (row: CategoryOption) =>
      row.parentName ?? <span className="text-muted-foreground">top level</span>,
  },
  {
    key: "used",
    header: "Used by",
    align: "right",
    cell: (row: CategoryOption) => (
      <span className="tabular-nums">
        {row.productCount} product{row.productCount === 1 ? "" : "s"}
      </span>
    ),
  },
]

export function CategoriesScreen() {
  const [rows, setRows] = React.useState<CategoryOption[]>([])
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState("")
  const [nonce, setNonce] = React.useState(0)
  const [formOpen, setFormOpen] = React.useState(false)
  const [editing, setEditing] = React.useState<CategoryOption | null>(null)

  React.useEffect(() => {
    listCategories()
      .then((next) => {
        setRows(next)
        setError("")
      })
      .catch((cause: unknown) =>
        setError(cause instanceof Error ? cause.message : "The category list could not be read."),
      )
      .finally(() => setLoading(false))
  }, [nonce])

  const reload = () => setNonce((value) => value + 1)

  const actions = (row: CategoryOption): MasterAction<CategoryOption>[] => [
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
          ? `${row.productCount} product${row.productCount === 1 ? "" : "s"} are filed under ${row.name}. The database will refuse until they are moved, because deleting the group would silently move them in every report.`
          : `Remove ${row.name} from the category tree. Nothing is filed under it.`,
      run: async () => {
        await deleteCategory(row.id)
        reload()
      },
    },
  ]

  return (
    <>
      <MasterList
        title="Categories"
        description="How the shelf and the reports group products. A product with no category still sells; it just lands in no group on a report."
        columns={columns}
        rows={rows}
        matches={(row: CategoryOption, needle: string) =>
          row.name.toLowerCase().includes(needle) || (row.parentName ?? "").toLowerCase().includes(needle)
        }
        emptyMessage="No categories yet. Add the groups your reports should break sales into."
        loading={loading}
        error={error}
        onRetry={reload}
        searchLabel="Search categories by name or parent"
        createLabel="New category"
        onCreate={() => {
          setEditing(null)
          setFormOpen(true)
        }}
        actions={actions}
        rowLabel={(row: CategoryOption) => row.name}
        note="whole table, read from /api/v1/categories"
      />
      <CategoryForm
        categories={rows}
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
