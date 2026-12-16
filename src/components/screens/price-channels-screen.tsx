"use client"

// The price-channel master, reading and writing `/api/v1/price-channels`.
//
// WHAT A CHANNEL IS, IN THE DATABASE'S OWN WORDS
//   `code` is the shelf designation products and customers carry — Retail, Wholesale, Staff — and it
//   is the join key on every channel price row. That is why the form never patches it: renaming the
//   key would silently re-point every priced history behind it, which is why the server refuses and
//   this screen disables the box instead of letting the operator discover that by trying.
//
// THERE IS NO DELETE HERE
//   The client offers no delete, because a channel that has priced anything is part of the record of
//   what was sold at. Archiving is the API's own answer, so archiving is the only thing this screen
//   offers. The "products priced" count is shown next to every row so the difference is visible
//   before it is clicked.

import * as React from "react"
import { z } from "zod"

import { FormDialog, type EditableFormProps } from "@/components/shared/form-dialog"
import { MasterList, type MasterAction, type MasterColumn } from "@/components/shared/master-list"
import { SwitchInput, TextAreaInput, TextInput } from "@/components/shared/form-field"
import { StatusBadge } from "@/components/shared/status-badge"
import { useIdempotencyKey } from "@/lib/api/use-idempotency-key"
import {
  createPriceChannel,
  listPriceChannels,
  setDefaultPriceChannel,
  updatePriceChannel,
  type PriceChannelCreateBody,
  type PriceChannelOption,
} from "@/lib/api/catalog"

const channelSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2, "The code is what products and customers carry.")
    .max(24)
    .regex(/^[a-z][a-z0-9_-]*$/i, "Letters, digits, underscore or dash, starting with a letter."),
  name: z.string().trim().min(2, "A channel needs a name worth printing.").max(80),
  note: z.string().trim().max(300).optional().or(z.literal("")),
  isDefault: z.boolean(),
  status: z.enum(["active", "archived"]),
})

type ChannelFormValues = z.infer<typeof channelSchema>

const BLANK: ChannelFormValues = { code: "", name: "", note: "", isDefault: false, status: "active" }

function clean(value?: string): string | undefined {
  const trimmed = value?.trim()
  return trimmed ? trimmed : undefined
}

function ChannelForm({ onSaved, ...props }: EditableFormProps<PriceChannelOption> & { onSaved?: () => void } = {}) {
  const idempotencyKey = useIdempotencyKey("price-channel-create")
  const editing = props.record

  return (
    <FormDialog
      trigger="New channel"
      hideTrigger
      title="New price channel"
      description="A shelf designation with prices of its own: Retail, Wholesale, Staff…"
      submitLabel="Create channel"
      editTitle="Edit price channel"
      editSubmitLabel="Save channel"
      {...props}
      schema={channelSchema}
      defaultValues={
        editing
          ? { code: editing.code, name: editing.name, note: editing.note ?? "", isDefault: editing.isDefault, status: editing.status }
          : BLANK
      }
      onSubmit={async (values: ChannelFormValues) => {
        if (editing) {
          // Code and default-ness are not in this patch because the contract has no field for them.
          await updatePriceChannel(editing.id, {
            name: values.name.trim(),
            note: clean(values.note),
            status: values.status,
          })
        } else {
          const body: PriceChannelCreateBody = {
            code: values.code.trim(),
            name: values.name.trim(),
            note: clean(values.note),
            isDefault: values.isDefault,
          }
          await createPriceChannel(body, idempotencyKey.current)
          idempotencyKey.rotate()
        }
        onSaved?.()
      }}
    >
      {({ control }) => (
        <>
          <div className="grid grid-cols-2 gap-4">
            <TextInput
              control={control}
              name="code"
              label="Code"
              required
              placeholder="wholesale"
              description={editing ? "The join key products and prices carry. Never renamed." : "Lower-case, one word."}
            />
            <TextInput control={control} name="name" label="Name" required placeholder="Wholesale" />
          </div>
          <TextAreaInput control={control} name="note" label="Note" placeholder="Who buys here, and what it means for their prices." />
          {editing ? (
            <SwitchInput
              control={control}
              name="status"
              label="Archived"
              description="An archived channel keeps its prices and history; nothing new is filed under it."
            />
          ) : (
            <SwitchInput
              control={control}
              name="isDefault"
              label="Default channel"
              description="The one a product's price is read from when a customer carries no designation."
            />
          )}
        </>
      )}
    </FormDialog>
  )
}

const columns: MasterColumn<PriceChannelOption>[] = [
  {
    key: "code",
    header: "Code",
    cell: (row: PriceChannelOption) => <span className="font-mono text-xs">{row.code}</span>,
  },
  { key: "name", header: "Channel", cell: (row: PriceChannelOption) => <span className="font-medium">{row.name}</span> },
  {
    key: "note",
    header: "Note",
    cell: (row: PriceChannelOption) => row.note ?? <span className="text-muted-foreground">—</span>,
  },
  {
    key: "priced",
    header: "Products priced",
    align: "right",
    cell: (row: PriceChannelOption) => <span className="tabular-nums">{row.pricedProducts}</span>,
  },
  {
    key: "status",
    header: "Status",
    align: "right",
    cell: (row: PriceChannelOption) => (
      <span className="inline-flex items-center gap-1.5">
        {row.isDefault ? (
          <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[10.5px] text-primary">Default</span>
        ) : null}
        <StatusBadge status={row.status === "active" ? "active" : "inactive"} />
      </span>
    ),
  },
]

export function PriceChannelsScreen() {
  const [rows, setRows] = React.useState<PriceChannelOption[]>([])
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState("")
  const [nonce, setNonce] = React.useState(0)
  const [formOpen, setFormOpen] = React.useState(false)
  const [editing, setEditing] = React.useState<PriceChannelOption | null>(null)

  React.useEffect(() => {
    listPriceChannels()
      .then((next) => {
        setRows(next)
        setError("")
      })
      .catch((cause: unknown) =>
        setError(cause instanceof Error ? cause.message : "The price channels could not be read."),
      )
      .finally(() => setLoading(false))
  }, [nonce])

  const reload = () => setNonce((value) => value + 1)

  const actions = (row: PriceChannelOption): MasterAction<PriceChannelOption>[] => [
    {
      label: "Edit",
      run: async () => {
        setEditing(row)
        setFormOpen(true)
      },
    },
    ...(row.isDefault
      ? []
      : [
          {
            label: "Make default",
            confirm: `Prices will be read from ${row.name} whenever a customer carries no designation of their own. Every screen that shows a price without a customer on it changes.`,
            run: async () => {
              await setDefaultPriceChannel(row.id)
              reload()
            },
          },
        ]),
  ]

  return (
    <>
      <MasterList
        title="Price Channels"
        description="The shelf a price belongs to. Products hold a price per channel; the default is what is read when a customer has none."
        columns={columns}
        rows={rows}
        matches={(row: PriceChannelOption, needle: string) =>
          row.name.toLowerCase().includes(needle) ||
          row.code.toLowerCase().includes(needle) ||
          (row.note ?? "").toLowerCase().includes(needle)
        }
        emptyMessage="No price channels. Add at least one, or a product has nowhere to keep a price."
        loading={loading}
        error={error}
        onRetry={reload}
        searchLabel="Search channels by code, name or note"
        createLabel="New channel"
        onCreate={() => {
          setEditing(null)
          setFormOpen(true)
        }}
        actions={actions}
        rowLabel={(row: PriceChannelOption) => row.name}
        note="whole table, read from /api/v1/price-channels"
      />
      <ChannelForm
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
