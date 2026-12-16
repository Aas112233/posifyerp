"use client"

// /production/batches — the batch register, on /api/v1/production/batches.
//
// It records the label, not the shelf: a batch's number, size, the day it was made and the day it goes off.
// Producing a batch does not put it in stock, because the database has no recipe to consume — the reason is
// in docs/production-batches.md, and the screen says it in one line rather than letting an operator discover
// it by watching a quantity that did not move.

import * as React from "react"
import { z } from "zod"

import { FormDialog } from "@/components/shared/form-dialog"
import { FieldGrid } from "@/components/shared/form-section"
import { TextInput } from "@/components/shared/form-field"
import { ServerTable, type ServerColumn } from "@/components/shared/server-table"
import { StockProductSearch } from "@/components/forms/stock-lines"
import type { StockProductRow } from "@/lib/api/inventory"
import type { PageParams } from "@/lib/api/use-server-page"
import { formatQuantityString } from "@/lib/utils"
import { newIdempotencyKey } from "@/lib/api/client"
import { useIdempotencyKey } from "@/lib/api/use-idempotency-key"
import {
  BATCH_STATE_LABEL,
  createBatch,
  deleteBatch,
  listBatches,
  type BatchRow,
  type BatchState,
} from "@/lib/api/production"

const TABS: { value: string; label: string }[] = [
  { value: "soon", label: "Expires soon" },
  { value: "expired", label: "Expired" },
  { value: "later", label: "In date" },
  { value: "none", label: "No expiry" },
  { value: "all", label: "All" },
]

function today(): string {
  return new Date().toISOString().slice(0, 10)
}

const schema = z.object({
  batchNo: z.string().trim().min(2, "A batch number two characters long is not distinguishable from a typo."),
  quantity: z
    .string()
    .trim()
    .regex(/^\d{1,11}(\.\d{1,3})?$/u, "Digits, with up to three decimals."),
  producedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/u, "Pick the day it was made."),
  // Either blank or a real date: the field is optional, and a half-typed date should fail here rather than
  // arrive at the server as nothing at all.
  expiresOn: z.string().regex(/^$|^\d{4}-\d{2}-\d{2}$/u, "Either nothing, or a YYYY-MM-DD date."),
})
type FormValues = z.infer<typeof schema>

const DEFAULTS: FormValues = { batchNo: "", quantity: "", producedOn: today(), expiresOn: "" }

function BatchForm({ onSaved }: { onSaved?: () => void }) {
  // The product lives outside the form for the same reason a transfer's lines do: the picker hands over a
  // row (name, SKU, base unit) and a form value would keep only its id, so the dialog would forget what it
  // had just been shown. `submit` refuses when nothing was picked.
  const [product, setProduct] = React.useState<StockProductRow | null>(null)
  const key = useIdempotencyKey("batch-create")


  function reset() {
    setProduct(null)
  }

  return (
    <FormDialog
      trigger="Record a batch"
      title="Record a batch"
      description="The batch number on the label, how much is in it and when it goes off. This does not change the shelf count — a batch is a record of what was made, and the stock figure is still moved by receipts, transfers and corrections."
      submitLabel="File the batch"
      successMessage="Batch filed"
      schema={schema}
      defaultValues={DEFAULTS}
      onSubmit={async (values) => {
        if (!product) throw new Error("Say which product this batch is.")
        await createBatch(
          {
            productId: product.id,
            batchNo: values.batchNo.trim(),
            quantity: values.quantity.trim(),
            producedOn: values.producedOn,
            expiresOn: values.expiresOn || undefined,
          },
          key.current,
        )
        key.rotate()
        reset()
        onSaved?.()
      }}
    >
      {({ control }) => (
        <div className="grid gap-4">
          <div className="grid gap-1">
            <span className="text-sm font-medium">Which product was made</span>
            {product ? (
              <div className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2">
                <span className="grid min-w-0">
                  <span className="truncate text-sm font-medium">{product.name}</span>
                  <span className="text-xs text-muted-foreground">
                    {[product.sku, product.baseUnitName ? `base unit: ${product.baseUnitName}` : null]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
                <button type="button" className="text-xs underline underline-offset-4" onClick={reset}>
                  change
                </button>
              </div>
            ) : (
              <StockProductSearch
                placeholder="Search the product by name, SKU or barcode…"
                onPick={(picked) => setProduct(picked)}
              />
            )}
          </div>
          <FieldGrid cols={2}>
            <TextInput control={control} name="batchNo" label="Batch number" placeholder="B-2026-12-11-A" />
            <TextInput
              control={control}
              name="quantity"
              label={product?.baseUnitName ? `How many (${product.baseUnitName.toLowerCase()})` : "How many"}
              placeholder="0"
            />
            <TextInput control={control} name="producedOn" label="Made on" type="date" />
            <TextInput control={control} name="expiresOn" label="Expires on (optional)" type="date" />
          </FieldGrid>
        </div>
      )}
    </FormDialog>
  )
}

const columns: ServerColumn<BatchRow>[] = [
  {
    key: "productName",
    header: "Product",
    cell: (row) => (
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="truncate text-sm font-medium">{row.productName}</span>
        <span className="text-xs text-muted-foreground">{row.sku}</span>
      </span>
    ),
  },
  { key: "batchNo", header: "Batch", cell: (row) => <span className="font-mono text-sm">{row.batchNo}</span> },
  {
    key: "quantity",
    header: "Size",
    align: "right",
    className: "font-medium",
    cell: (row) => (
      <span>
        {formatQuantityString(row.quantity)}
        {row.unitName ? <span className="text-xs text-muted-foreground"> {row.unitName}</span> : null}
      </span>
    ),
  },
  { key: "producedOn", header: "Made", cell: (row) => <span className="whitespace-nowrap">{row.producedOn}</span> },
  {
    key: "expiresOn",
    header: "Expiry",
    cell: (row) => (
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className={row.state === "expired" ? "text-sm text-destructive" : "text-sm"}>
          {row.expiresOn ?? <span className="text-muted-foreground">No expiry</span>}
        </span>
        <span className="text-xs text-muted-foreground">
          {row.state === "none"
            ? BATCH_STATE_LABEL.none
            : row.state === "expired"
              ? `expired ${Math.abs(row.daysToExpiry ?? 0)} d ago`
              : `${row.daysToExpiry} d left`}
        </span>
      </span>
    ),
  },
]

export function BatchesScreen() {
  // Opens on the bucket that needs action: a batch about to go off is the only kind worth showing first.
  const [tab, setTab] = React.useState<string>("soon")
  const [reloadKey, setReloadKey] = React.useState(0)
  const reload = () => setReloadKey((key) => key + 1)

  // `filters` already holds the tab and nothing else, so "all" arrives as no filter rather than as a word
  // the endpoint does not know.
  const fetchBatches = React.useCallback(
    (params: PageParams) =>
      listBatches({
        q: params.q,
        limit: params.limit,
        cursor: params.cursor,
        state: params.filters?.state as BatchState | undefined,
      }),
    [],
  )

  return (
    <ServerTable
      title="Batches"
      description="Every batch recorded at this location, and how long each has left. A batch is the number on the label: it is what a recall or a supplier complaint is answered with. Shelf quantities are a different record — stock moves on receipts, transfers and corrections, not on this page."
      searchPlaceholder="Batch number, product or SKU…"
      columns={columns}
      fetcher={fetchBatches}
      pageSize={20}
      reloadKey={reloadKey}
      tabs={TABS}
      activeTab={tab}
      onTabChange={setTab}
      filters={tab === "all" ? undefined : { state: tab }}
      emptyMessage="No batches in this bucket. Start with “Record a batch” — the number printed on the label is enough to begin with."
      action={<BatchForm onSaved={reload} />}
      onDelete={async (row) => {
        await deleteBatch(row.id, newIdempotencyKey("batch-delete"))
        reload()
      }}
      rowLabel={(row) => `${row.batchNo} of ${row.productName}`}
    />
  )
}
