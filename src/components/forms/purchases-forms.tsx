"use client"

// The purchasing dialogs, writing to /api/v1/purchases.
//
// WHAT THIS FILE REPLACED
//   Every form here used to write into a client-side collection: an order saved into
//   `purchaseOrdersStore`, an invoice that "received" goods by pushing a row into an array. On a
//   screen backed by `purchase_orders` / `purchase_invoices`, that row is gone on the next load —
//   and worse, an invoice pushed into an array never moved stock, so the shelf and the screen
//   disagreed while both looked finished. There is no collection anywhere below this comment.
//
// THE SERVER DECIDES THE NUMBERS
//   No form sends a subtotal, a tax figure, a total, a paid amount, a bill status, an order
//   number, or a stock quantity. `CreateOrderBody`, `ReceiveInvoiceBody`, `PayBillBody` and
//   `CreateReturnBody` have no field for them and the contracts refuse them, so a control here
//   that pre-computed a total would be a control that teaches the operator a figure the paper
//   will not carry. What the operator types is the line: a product, a quantity in a unit, and the
//   cost printed on the supplier's paper.
//
// MONEY AND QUANTITIES ARE STRINGS ON THE WAY OUT
//   A cost, a discount, a freight charge, a payment amount and a bill's outstanding figure are
//   decimal strings. They are typed as text and validated against the contract's own shape, never
//   coerced through a float: `numeric(14,2)` is exact and a `number` is not.
//
// ONE IDEMPOTENCY KEY PER INTENT
//   Each write mints its key when the dialog opens and reuses it for every retry of that same
//   save (`newIdempotencyKey`). On `POST /purchases/invoices` a second key for the same intent is
//   a second delivery: stock booked twice and a payable the shop does not owe. A save that
//   succeeds closes the dialog, so the next open is genuinely a new intent and mints a new key.
//
// WHERE THE PRODUCT PICKER COMES FROM
//   The shared `ProductCombobox`/`ProductBrowserButton` in `src/components/shared/product-picker.tsx`
//   — the same search every other product form uses (server-side over `/api/v1/products`, name +
//   SKU + barcode in one query, `purpose="purchase"` filtered server-side). A `ProductSummary` row
//   carries the name and SKU a line needs, and `useProductLookup` fetches the product's pack grid
//   once the line is added, by id — the same hydration `line-items-field.tsx` performs. The old
//   local picker (searching the till's catalog because "there is no products API client yet") is
//   gone: that client exists now, and two searches for one catalogue meant two drift points.

import * as React from "react"
import { z } from "zod"
import { Controller, type Control, type FieldValues, type Path } from "react-hook-form"
import { Trash2Icon } from "lucide-react"
import { toast } from "sonner"

import { DatePicker } from "@/components/shared/date-picker"
import { FormDialog } from "@/components/shared/form-dialog"
import { TextAreaInput, TextInput, SelectInput } from "@/components/shared/form-field"
import { FieldGrid, FormSection } from "@/components/shared/form-section"
import {
  ProductBrowserButton,
  ProductCombobox,
} from "@/components/shared/product-picker"
import { getProduct, useProductLookup, type ProductSummary } from "@/lib/api/catalog"
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { newIdempotencyKey } from "@/lib/api/client"
import {
  cancelPurchaseOrder,
  closePurchaseOrder,
  createPurchaseOrder,
  createPurchaseReturn,
  getPurchaseInvoice,
  listPurchaseInvoices,
  listPurchaseOrders,
  listSupplierBills,
  receivePurchaseInvoice,
  recordBillPayment,
  updatePurchaseOrder,
  type PurchaseInvoiceDetail,
  type PurchaseOrderDetail,
  type PurchaseOrderLine,
  type PurchaseOrderLineBody,
  type ReceiveInvoiceBody,
  type SupplierBill,
} from "@/lib/api/purchases"
import { listSuppliers, type SupplierSummary } from "@/lib/api/suppliers"
import { formatMoneyString } from "@/lib/utils"
import { useIdempotencyKey } from "@/lib/api/use-idempotency-key"

// ---------------------------------------------------------------------------
// The shape of a line while it is being typed
// ---------------------------------------------------------------------------

/**
 * One line as the operator is building it.
 *
 * `quantity` and `unitCost` are held as the text that was typed, not as numbers: the cost is a
 * decimal string all the way to the database, and re-formatting a quantity the operator wrote
 * ("1.5") through a float is how a document stops matching its paper. They are read as numbers
 * only at submit, by the contract's own coercion.
 *
 * The line carries no unit array: the unit choices are read live from the product's detail
 * (`useProductLookup`), so a pack added after the dialog opened still appears without a reload.
 */
type DraftLine = {
  key: string
  productId: string
  productName: string
  sku: string
  /** The product's base unit NAME, for the unit picker's default label. */
  baseUnit: string | null
  /** Empty means the product's base unit — the server's own default. */
  unitId: string
  quantity: string
  unitCost: string
  /**
   * True when a prefilled line's product could not be re-read. The order/invoice DTO carries the
   * unit NAME, not its id, and the contract only takes an id — so a line that cannot resolve its
   * unit would silently post "2" where the paper said "2 Cartons". It is blocked instead.
   */
  unitUnknown?: boolean
}

// ---------------------------------------------------------------------------
// Small shared pieces
// ---------------------------------------------------------------------------

/** The operator's own day, in `YYYY-MM-DD`. Read only when a dialog opens — never while a page renders. */
function isoToday(): string {
  const now = new Date()
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10)
}

/**
 * `numeric(14,2)`, as the contract describes it.
 *
 * Validated here as a string rather than by `Number()` so `12.505` is a refusal the operator can
 * read instead of a silently rounded cost on a supplier's paper.
 */
const MONEY = /^\d{1,12}(\.\d{1,2})?$/

function moneyString(value: string, field: string): string {
  const trimmed = value.trim()
  if (!MONEY.test(trimmed)) {
    throw new Error(`${field} has to be an amount with at most two decimals, e.g. 12.50.`)
  }
  return trimmed
}

/** An untouched optional box is omitted rather than sent as an empty string. */
function clean(value?: string | null): string | undefined {
  const trimmed = value?.trim()
  return trimmed ? trimmed : undefined
}

/** A stored `numeric(14,3)` quantity shown in an input: "2.000" is "2". */
function editableQuantity(value: string): string {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? String(parsed) : ""
}

/**
 * A date field that seeds itself with today on the first open.
 *
 * `FormDialog` builds its defaults while the page renders, and a page may not read the clock
 * there (the prerender would bake the build's date into the markup). Dialog content only mounts
 * when the dialog opens, in the browser, so the clock is read here — once, and only when the
 * field is still empty, which leaves an edited row's own date alone.
 */
function TodayDateField<T extends FieldValues>({
  control,
  name,
  label,
  description,
  required,
}: {
  control: Control<T>
  name: Path<T>
  label: string
  description?: string
  required?: boolean
}) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => (
        <Field data-invalid={fieldState.invalid || undefined}>
          <FieldLabel htmlFor={name as string}>
            {label}
            {required && <span className="text-destructive"> *</span>}
          </FieldLabel>
          <SeededDatePicker
            id={name as string}
            value={(field.value as string) ?? ""}
            onChange={(value) => {
              field.onChange(value)
              field.onBlur()
            }}
            invalid={fieldState.invalid}
          />
          {description && !fieldState.error && <FieldDescription>{description}</FieldDescription>}
          {fieldState.error && <FieldError>{fieldState.error.message}</FieldError>}
        </Field>
      )}
    />
  )
}

function SeededDatePicker({
  value,
  onChange,
  id,
  invalid,
}: {
  value: string
  onChange: (value: string) => void
  id: string
  invalid: boolean
}) {
  // Runs on mount of the dialog content, which is the moment the dialog opens.
  React.useEffect(() => {
    if (!value) onChange(isoToday())
    // eslint-disable-next-line react-hooks/exhaustive-deps -- seed once, on open
  }, [])
  return <DatePicker id={id} value={value} onChange={onChange} invalid={invalid} />
}

/** The supplier list every purchasing document needs. One request on mount, one page. */
function useSupplierOptions() {
  const [items, setItems] = React.useState<{ value: string; label: string }[]>([])
  const [error, setError] = React.useState<string | null>(null)

  React.useEffect(() => {
    let cancelled = false
    listSuppliers({ active: true, limit: 100 })
      .then((page) => {
        if (cancelled) return
        setItems(page.rows.map((supplier: SupplierSummary) => ({ value: supplier.id, label: supplier.name })))
      })
      .catch((cause: unknown) => {
        if (cancelled) return
        setError(cause instanceof Error ? cause.message : "The supplier list could not be read.")
      })
    return () => {
      cancelled = true
    }
  }, [])

  return { items, error }
}

/**
 * The product picker for a purchasing line — the shared search, not a private one.
 *
 * The combobox covers the typist (name, SKU, barcode); the browse button covers the
 * shopper who would rather tick from the catalog table. Both deliver whole rows through
 * one callback each — the ids-only callbacks fire alongside them and are deliberately
 * ignored here, so a pick adds a line exactly once.
 */
function ProductLinePicker({ onPickRows }: { onPickRows: (products: ProductSummary[]) => void }) {
  return (
    <div className="grid gap-2">
      <ProductCombobox
        purpose="purchase"
        value=""
        onChange={() => {}}
        onPickProduct={(product) => onPickRows([product])}
      />
      <div>
        <ProductBrowserButton
          purpose="purchase"
          label="Browse catalog"
          onAdd={() => {}}
          onPickProducts={onPickRows}
        />
      </div>
    </div>
  )
}

/** A select that is not bound to a form field — the line grid is local state, not a schema. */
function LineSelect({
  value,
  onChange,
  items,
  placeholder,
  disabled,
}: {
  value: string
  onChange: (value: string) => void
  items: { value: string; label: string }[]
  placeholder?: string
  disabled?: boolean
}) {
  return (
    <Select items={items} value={value || null} onValueChange={(next) => onChange(String(next))} disabled={disabled}>
      <SelectTrigger className="w-full">
        <SelectValue placeholder={placeholder ?? "Select…"} />
      </SelectTrigger>
      <SelectContent>
        {items.map((item) => (
          <SelectItem key={item.value} value={item.value}>
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/**
 * The line grid shared by the order and the invoice.
 *
 * A cost per line is supplied by the paper, so `showCost` is on for both. Nothing here adds the
 * lines up: the total belongs to the server, and a browser-computed total beside a paper one is
 * how two figures for one delivery end up on a screen.
 */
function LineGrid({
  lines,
  onChange,
  showCost,
}: {
  lines: DraftLine[]
  onChange: (lines: DraftLine[]) => void
  showCost: boolean
}) {
  // A `ProductSummary` row answers the line's identity (name, SKU); its pack grid comes
  // from the id-keyed detail read, the same hydration `line-items-field.tsx` performs.
  const { find: findProduct } = useProductLookup()

  function addProducts(pickedRows: ProductSummary[]) {
    const fresh: DraftLine[] = []
    for (const row of pickedRows) {
      if (lines.some((line) => line.productId === row.id) || fresh.some((line) => line.productId === row.id)) {
        toast.error(`${row.name} is already on this document. One line per product — change its quantity instead.`)
        continue
      }
      fresh.push({
        key: `${row.id}-${Date.now()}`,
        productId: row.id,
        productName: row.name,
        sku: row.sku,
        baseUnit: row.unitName,
        unitId: "",
        quantity: "1",
        unitCost: "",
      })
    }
    if (fresh.length > 0) onChange([...lines, ...fresh])
  }

  function update(key: string, patch: Partial<DraftLine>) {
    onChange(lines.map((line) => (line.key === key ? { ...line, ...patch } : line)))
  }

  return (
    <div className="grid gap-3">
      <ProductLinePicker onPickRows={addProducts} />
      {lines.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          No lines yet. Search for a product above, or browse the catalog; each one becomes a line.
        </p>
      ) : (
        <div className="grid gap-2">
          <div className="grid grid-cols-[minmax(0,1fr)_5rem_9rem_7rem_2rem] items-center gap-2 text-xs font-medium text-muted-foreground">
            <span>Product</span>
            <span>Quantity</span>
            <span>Unit</span>
            {showCost ? <span>Unit cost</span> : <span />}
            <span />
          </div>
          {lines.map((line) => (
            <div key={line.key} className="grid grid-cols-[minmax(0,1fr)_5rem_9rem_7rem_2rem] items-start gap-2">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{line.productName}</p>
                <p className="font-mono text-xs text-muted-foreground">{line.sku}</p>
                {line.unitUnknown && (
                  <p className="text-xs text-destructive">
                    This line&apos;s unit could not be re-read from the catalog. Remove the line and add the product
                    again.
                  </p>
                )}
              </div>
              <Input
                value={line.quantity}
                onChange={(event) => update(line.key, { quantity: event.target.value })}
                inputMode="decimal"
                aria-label={`Quantity of ${line.productName}`}
              />
              <LineSelect
                value={line.unitId}
                onChange={(unitId) => update(line.key, { unitId })}
                placeholder={line.baseUnit ?? "Base unit"}
                items={[
                  { value: "", label: line.baseUnit ?? "Base unit" },
                  ...(findProduct(line.productId)?.units ?? [])
                    .filter((unit) => unit.unitName !== line.baseUnit)
                    .map((unit) => ({ value: unit.unitId, label: unit.unitName })),
                ]}
              />
              {showCost ? (
                <Input
                  value={line.unitCost}
                  onChange={(event) => update(line.key, { unitCost: event.target.value })}
                  inputMode="decimal"
                  placeholder="0.00"
                  aria-label={`Unit cost of ${line.productName}`}
                />
              ) : (
                <span />
              )}
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={`Remove ${line.productName}`}
                onClick={() => onChange(lines.filter((candidate) => candidate.key !== line.key))}
              >
                <Trash2Icon />
              </Button>
            </div>
          ))}
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        Nothing on this form is added up in the browser. The server prices the document from these lines, in
        `numeric`, so the total on the screen is the total on the paper.
      </p>
    </div>
  )
}

/** The typed lines as the contract wants them: a product, a quantity, a unit, a decimal-string cost. */
function toLineBodies(lines: DraftLine[]): PurchaseOrderLineBody[] {
  if (lines.length === 0) throw new Error("Add at least one line before saving.")
  const seen = new Set<string>()
  return lines.map((line) => {
    if (!line.productId) throw new Error("Every line needs a product.")
    if (line.unitUnknown) {
      throw new Error(`${line.productName}: its unit could not be re-read. Remove the line and add it again.`)
    }
    if (seen.has(line.productId)) {
      throw new Error("One line per product. Combine the quantities into a single line.")
    }
    seen.add(line.productId)
    const quantity = Number(line.quantity)
    if (!Number.isFinite(quantity) || quantity <= 0) {
      throw new Error(`Enter a positive quantity for ${line.productName}.`)
    }
    if (Math.round(quantity * 1000) !== quantity * 1000) {
      throw new Error(`${line.productName}: a quantity can have at most three decimal places.`)
    }
    return {
      productId: line.productId,
      quantity,
      unitId: line.unitId || null,
      // The supplier's price, as the decimal string that was typed. Every purchasing document
      // takes a cost per line; what none of them takes is what the lines add up to.
      unitCost: moneyString(line.unitCost, `The unit cost of ${line.productName}`),
    }
  })
}

/**
 * Re-reads a stored line's product so its unit id can be sent again.
 *
 * The order and invoice DTOs keep the unit NAME on the line; `PurchaseOrderLineBody` only accepts
 * an id. Sending the line without one would read "2 Cartons" as 2 base units — a 24× error on the
 * supplier's paper — so the product is fetched by id (`GET /products/:id`) and the unit matched
 * by name. If the read fails the line is flagged and the form refuses to save it.
 */
async function prefillLine(line: PurchaseOrderLine): Promise<DraftLine> {
  const base: DraftLine = {
    key: `${line.productId}-${Math.random().toString(36).slice(2)}`,
    productId: line.productId,
    productName: line.productName,
    sku: line.sku,
    baseUnit: line.baseUnitName,
    unitId: "",
    quantity: editableQuantity(line.quantity),
    unitCost: line.unitCost,
  }
  try {
    const product = await getProduct(line.productId)
    const chosen = line.unitName ? product.units.find((unit) => unit.unitName === line.unitName) : undefined
    return {
      ...base,
      baseUnit: product.unitName ?? line.baseUnitName,
      unitId: chosen?.unitId ?? "",
    }
  } catch {
    return { ...base, unitUnknown: true }
  }
}

// ---------------------------------------------------------------------------
// Purchase orders
// ---------------------------------------------------------------------------

const orderSchema = z.object({
  supplierId: z.string().min(1, "Pick the supplier this order goes to."),
  orderedOn: z.string().min(1, "An order needs the day it was placed."),
  expectedOn: z.string().optional(),
  notes: z.string().max(1000).optional(),
})

type OrderValues = z.infer<typeof orderSchema>

const ORDER_DEFAULTS: OrderValues = { supplierId: "", orderedOn: "", expectedOn: "", notes: "" }

/**
 * A purchase order: what is wanted, from whom.
 *
 * Nothing moves when this saves — no stock, no payable — which is why a draft is editable and an
 * invoice is not. After `send` the document belongs to the supplier, and the server answers a PATCH
 * with 409 in words the operator can act on; that refusal is shown as it arrives rather than
 * pre-empted by hiding the button, because the rule and its wording live in one place only.
 */
export function PurchaseOrderForm({
  record,
  open,
  onOpenChange,
  onSaved,
  trigger = "New purchase order",
}: {
  record?: PurchaseOrderDetail
  open?: boolean
  onOpenChange?: (open: boolean) => void
  onSaved?: () => void
  trigger?: string
}) {
  const suppliers = useSupplierOptions()
  const [lines, setLines] = React.useState<DraftLine[]>([])
  // The order whose lines are in `lines`. Reading a draft takes one catalogue lookup per line (the
  // DTO keeps the unit name, the contract wants its id), so "still reading" is whether that id has
  // arrived yet — not a second flag set twice in an effect.
  const [prefilledFor, setPrefilledFor] = React.useState<string | null>(null)
  // Minted when the dialog opens, reused for every retry of that same save.
  const keyRef = useIdempotencyKey("purchase-order")

  React.useEffect(() => {
    if (!record) return
    let cancelled = false
    Promise.all(record.lines.map(prefillLine)).then((prefilled) => {
      if (cancelled) return
      setLines(prefilled)
      setPrefilledFor(record.id)
    })
    return () => {
      cancelled = true
    }
  }, [record])

  const readingLines = Boolean(record) && prefilledFor !== record?.id

  function handleOpenChange(next: boolean) {
    if (next) {
      keyRef.current = newIdempotencyKey("purchase-order")
      // A fresh dialog is a fresh order: the previous attempt's lines are not carried across.
      if (!record) {
        setLines([])
        setPrefilledFor(null)
      }
    }
    onOpenChange?.(next)
  }

  return (
    <FormDialog
      trigger={trigger}
      title="New purchase order"
      description="Order stock from a supplier. This moves nothing: the supplier's invoice is the delivery."
      submitLabel="Create order"
      editTitle={record ? `Edit ${record.orderNo}` : undefined}
      size="document"
      open={open}
      onOpenChange={handleOpenChange}
      schema={orderSchema}
      defaultValues={ORDER_DEFAULTS}
      onSubmit={async (values) => {
        const bodies = toLineBodies(lines)
        if (record) {
          await updatePurchaseOrder(record.id, {
            supplierId: values.supplierId,
            orderedOn: values.orderedOn || undefined,
            // An emptied box is omitted rather than sent as null: the browser client's patch type
            // expresses "not sent", and a draft is corrected by editing its lines anyway.
            expectedOn: clean(values.expectedOn),
            notes: clean(values.notes),
            lines: bodies,
          })
        } else {
          await createPurchaseOrder(
            {
              supplierId: values.supplierId,
              orderedOn: values.orderedOn || undefined,
              expectedOn: clean(values.expectedOn),
              notes: clean(values.notes),
              lines: bodies,
            },
            keyRef.current,
          )
        }
        onSaved?.()
      }}
    >
      {({ control }) => (
        <>
          <FormSection title="Order" hint="Who it goes to and when you want it.">
            <FieldGrid cols={3}>
              <SelectInput
                control={control}
                name="supplierId"
                label="Supplier"
                required
                items={suppliers.items}
                description="Only active suppliers can be ordered from."
              />
              <TodayDateField control={control} name="orderedOn" label="Ordered on" required />
              <TextInput control={control} name="expectedOn" label="Expected" type="date" />
            </FieldGrid>
            {suppliers.error && <p className="text-xs text-destructive">{suppliers.error}</p>}
          </FormSection>

          <FormSection title="Lines" hint="One line per product. Nothing here is added up in the browser.">
            {readingLines ? (
              <p className="text-xs text-muted-foreground">Reading the order&apos;s lines from the server…</p>
            ) : (
              <LineGrid lines={lines} onChange={setLines} showCost />
            )}
          </FormSection>

          <TextAreaInput
            control={control}
            name="notes"
            label="Notes for the supplier"
            rows={2}
            placeholder="Delivery instructions, packing, references."
          />
        </>
      )}
    </FormDialog>
  )
}

/**
 * Cancelling and closing share one dialog because they share one rule: both need a reason, both
 * keep the order and its number. Which one it is changes the endpoint, not the form.
 */
export function OrderReasonForm({
  order,
  mode,
  open,
  onOpenChange,
  onDone,
}: {
  order: { id: string; orderNo: string } | null
  mode: "cancel" | "close"
  open: boolean
  onOpenChange: (open: boolean) => void
  onDone?: () => void
}) {
  if (!order) return null
  const cancelling = mode === "cancel"

  return (
    <FormDialog
      trigger={cancelling ? "Cancel order" : "Close short"}
      title={`${cancelling ? "Cancel" : "Close"} ${order.orderNo}`}
      description={
        cancelling
          ? "The order keeps its number and gains the reason. Nothing is deleted and no stock moves."
          : "The rest is not coming. The order stays and stops asking the reorder screen."
      }
      submitLabel={cancelling ? "Cancel order" : "Close order"}
      hideTrigger
      open={open}
      onOpenChange={onOpenChange}
      schema={z.object({
        reason: z.string().trim().min(3, "Say why, in a sentence the next person can act on.").max(300),
      })}
      defaultValues={{ reason: "" }}
      onSubmit={async (values) => {
        if (cancelling) {
          await cancelPurchaseOrder(order.id, values.reason.trim())
        } else {
          await closePurchaseOrder(order.id, values.reason.trim())
        }
        onDone?.()
      }}
    >
      {({ control }) => (
        <TextAreaInput
          control={control}
          name="reason"
          label="Reason"
          required
          rows={3}
          placeholder={cancelling ? "e.g. Supplier cannot supply before the season ends" : "e.g. Balance arrived short and is not coming"}
        />
      )}
    </FormDialog>
  )
}

// ---------------------------------------------------------------------------
// Purchase invoices — the delivery, the payable and the audit in one save
// ---------------------------------------------------------------------------

const invoiceSchema = z.object({
  supplierId: z.string().min(1, "Pick the supplier who billed you."),
  poId: z.string().optional(),
  issuedOn: z.string().min(1, "The supplier's paper carries a date."),
  supplierRef: z.string().max(80).optional(),
  discount: z.string().regex(MONEY, "A discount is an amount with at most two decimals, e.g. 5.00."),
  freight: z.string().regex(MONEY, "Freight is an amount with at most two decimals, e.g. 12.50."),
  termsDays: z.coerce.number().int("Days must be a whole number.").min(0).max(365).optional(),
  backdateReason: z.string().max(300).optional(),
  notes: z.string().max(1000).optional(),
})

type InvoiceValues = z.infer<typeof invoiceSchema>

const INVOICE_DEFAULTS: InvoiceValues = {
  supplierId: "",
  poId: "",
  issuedOn: "",
  supplierRef: "",
  discount: "0",
  freight: "0",
  backdateReason: "",
  notes: "",
}

/**
 * Books a delivery.
 *
 * There is no "receive" button anywhere in this module, and this form is why: saving IS the goods
 * receipt. The server validates every line, converts it to base units, posts the stock, writes the
 * payable and derives the order's received state in one transaction — or writes nothing. A screen
 * that offered a second step would be describing a half-delivered document the service refuses to
 * create.
 *
 * A date before today is a backdate: it needs `purchasing.backdate` and a reason, and the server's
 * own 403/422 sentence is what the operator reads here. Nothing is pre-checked in the browser.
 */
export function PurchaseInvoiceForm({
  onSaved,
  trigger = "New purchase invoice",
}: {
  onSaved?: () => void
  trigger?: string
}) {
  const suppliers = useSupplierOptions()
  const [openOrders, setOpenOrders] = React.useState<{ value: string; label: string }[]>([])
  const [lines, setLines] = React.useState<DraftLine[]>([])
  const keyRef = useIdempotencyKey("purchase-invoice")

  React.useEffect(() => {
    let cancelled = false
    listPurchaseOrders({ openOnly: true, limit: 100 })
      .then((page) => {
        if (cancelled) return
        setOpenOrders(page.rows.map((order) => ({ value: order.id, label: `${order.orderNo} · ${order.supplierName}` })))
      })
      .catch(() => {
        // The order link is optional; a failure to read open orders leaves the field empty and the
        // invoice can still be entered against the supplier alone.
        if (!cancelled) setOpenOrders([])
      })
    return () => {
      cancelled = true
    }
  }, [])

  function handleOpenChange(next: boolean) {
    if (next) {
      keyRef.current = newIdempotencyKey("purchase-invoice")
      setLines([])
    }
  }

  return (
    <FormDialog
      trigger={trigger}
      title="New purchase invoice"
      description="What the supplier is charging you — and the goods arriving. Saving posts every line into stock and writes the payable in one transaction."
      submitLabel="Post delivery"
      successMessage="Delivery posted — stock and payable updated"
      size="document"
      onOpenChange={handleOpenChange}
      schema={invoiceSchema}
      defaultValues={INVOICE_DEFAULTS}
      onSubmit={async (values) => {
        const bodies = toLineBodies(lines)
        const body: ReceiveInvoiceBody = {
          supplierId: values.supplierId,
          poId: clean(values.poId),
          issuedOn: values.issuedOn,
          supplierRef: clean(values.supplierRef),
          discount: values.discount.trim(),
          freight: values.freight.trim(),
          termsDays: values.termsDays,
          backdateReason: clean(values.backdateReason),
          notes: clean(values.notes),
          lines: bodies,
        }
        await receivePurchaseInvoice(body, keyRef.current)
        onSaved?.()
      }}
    >
      {({ control }) => (
        <>
          <FormSection
            title="Delivery"
            hint="Their paper, the day on it, and the order it answers if there is one."
          >
            <FieldGrid cols={2}>
              <SelectInput control={control} name="supplierId" label="Supplier" required items={suppliers.items} />
              <TodayDateField
                control={control}
                name="issuedOn"
                label="Invoice date"
                required
                description="A date before today needs the backdate grant and a reason below."
              />
              <TextInput
                control={control}
                name="supplierRef"
                label="Supplier's invoice no."
                placeholder="As printed on their paper"
              />
              <SelectInput
                control={control}
                name="poId"
                label="Purchase order"
                items={openOrders}
                description="Optional. The server refuses an order raised on a different supplier."
              />
            </FieldGrid>
            {suppliers.error && <p className="text-xs text-destructive">{suppliers.error}</p>}
          </FormSection>

          <FormSection
            title="Lines"
            hint="These lines become stock movements and a payable. A wrong unit is a wrong shelf."
          >
            <LineGrid lines={lines} onChange={setLines} showCost />
          </FormSection>

          <FormSection title="Charges" hint="What the paper takes off or adds. The server computes the totals.">
            <FieldGrid cols={4}>
              <TextInput control={control} name="discount" label="Discount" placeholder="0.00" description="Off the goods, in currency." />
              <TextInput control={control} name="freight" label="Freight" placeholder="0.00" description="Added to the total, not taxed." />
              <TextInput control={control} name="termsDays" label="Terms (days)" type="number" step="1" description="Leave empty for the supplier's own terms." />
              <TextInput
                control={control}
                name="backdateReason"
                label="Backdate reason"
                placeholder="Only for a date before today"
                description="Required when the date is earlier than today."
              />
            </FieldGrid>
          </FormSection>

          <TextAreaInput control={control} name="notes" label="Notes" rows={2} placeholder="References, anything worth remembering." />
        </>
      )}
    </FormDialog>
  )
}

// ---------------------------------------------------------------------------
// Paying a bill
// ---------------------------------------------------------------------------

const paymentSchema = z.object({
  billId: z.string().min(1, "Pick the bill this payment settles."),
  amount: z
    .string()
    .regex(MONEY, "An amount with at most two decimals, e.g. 250.00.")
    .refine((value) => !/^0+(\.0+)?$/.test(value.trim()), "A payment has to be more than nothing."),
  method: z.enum(["bank_transfer", "card", "mobile_money", "cash"]),
  paidOn: z.string().min(1, "Say the day the money left."),
  reference: z.string().max(120).optional(),
  backdateReason: z.string().max(300).optional(),
})

type PaymentValues = z.infer<typeof paymentSchema>

const PAYMENT_METHODS = [
  { value: "bank_transfer", label: "Bank transfer" },
  { value: "card", label: "Card" },
  { value: "mobile_money", label: "Mobile money" },
  { value: "cash", label: "Cash" },
] as const

/**
 * Records money leaving the shop for a supplier.
 *
 * The amount is a decimal string, and the remainder is never computed here: an over-payment comes
 * back as a 409 quoting what the bill actually still owes, and the bill's `open` / `part_paid` /
 * `paid` state and its overdue flag arrive from the server on every read. A screen that recomputed
 * either would be a second opinion about a debt.
 *
 * `cash` is accepted but moves no till drawer — a supplier payment has no register in the schema,
 * which is where that decision lives, not here.
 */
export function RecordPaymentForm({
  bill,
  open,
  onOpenChange,
  onSaved,
  trigger = "Record payment",
}: {
  bill?: SupplierBill
  open?: boolean
  onOpenChange?: (open: boolean) => void
  onSaved?: () => void
  trigger?: string
}) {
  // What the picker has read so far: `null` until an answer lands, which is what "loading" means.
  const [readable, setReadable] = React.useState<{ rows: SupplierBill[]; error: string | null } | null>(null)
  const keyRef = useIdempotencyKey("supplier-payment")

  React.useEffect(() => {
    if (bill) return
    let cancelled = false
    // Open and part-paid, asked for as two server-side filters rather than filtering a loaded page:
    // a bill that cannot be paid need not be in the browser at all.
    Promise.all([
      listSupplierBills({ status: "open", limit: 100 }),
      listSupplierBills({ status: "part_paid", limit: 100 }),
    ])
      .then(([openBills, partPaid]) => {
        if (!cancelled) setReadable({ rows: [...openBills.rows, ...partPaid.rows], error: null })
      })
      .catch((cause: unknown) => {
        if (cancelled) return
        setReadable({
          rows: [],
          error: cause instanceof Error ? cause.message : "The open bills could not be read.",
        })
      })
    return () => {
      cancelled = true
    }
  }, [bill])

  const bills = readable?.rows ?? []
  const billsError = readable?.error ?? null
  const loadingBills = !bill && !readable

  const defaults: PaymentValues = {
    billId: bill?.id ?? "",
    amount: "",
    method: "bank_transfer",
    paidOn: "",
    reference: "",
    backdateReason: "",
  }

  const billItems = bills.map((row) => ({
    value: row.id,
    label: `${row.billNo} · ${row.supplierName} · ${formatMoneyString(row.outstanding)} still owing`,
  }))

  return (
    <FormDialog
      trigger={trigger}
      title="Record a supplier payment"
      description="Money leaving the shop against a bill. The server decides what the bill still owes."
      submitLabel="Record payment"
      successMessage="Payment recorded"
      open={open}
      // Driven from a bill's row action, so the form must not also draw its own trigger button.
      hideTrigger={Boolean(bill)}
      onOpenChange={(next) => {
        if (next) keyRef.current = newIdempotencyKey("supplier-payment")
        onOpenChange?.(next)
      }}
      schema={paymentSchema}
      defaultValues={defaults}
      onSubmit={async (values) => {
        await recordBillPayment(
          values.billId,
          {
            amount: values.amount.trim(),
            method: values.method,
            paidOn: values.paidOn || undefined,
            reference: clean(values.reference),
            backdateReason: clean(values.backdateReason),
          },
          keyRef.current,
        )
        onSaved?.()
      }}
    >
      {({ control }) => (
        <>
          {bill ? (
            <div className="grid gap-1 rounded-lg border bg-muted/40 px-3 py-2 text-xs">
              <p className="text-sm font-medium">
                {bill.billNo} · {bill.supplierName}
              </p>
              <p>
                <span className="text-muted-foreground">Total</span> {formatMoneyString(bill.total)} ·{" "}
                <span className="text-muted-foreground">Paid</span> {formatMoneyString(bill.paid)} ·{" "}
                <span className="text-muted-foreground">Outstanding</span> {formatMoneyString(bill.outstanding)}
              </p>
              <p className={bill.overdue ? "text-destructive" : "text-muted-foreground"}>
                {bill.status.replaceAll("_", " ")}
                {bill.overdue ? ` · ${bill.daysOverdue} day${bill.daysOverdue === 1 ? "" : "s"} overdue` : ""}
                {bill.dueOn ? ` · due ${bill.dueOn}` : " · no due date"}
              </p>
            </div>
          ) : (
            <>
              <SelectInput
                control={control}
                name="billId"
                label="Bill"
                required
                items={billItems}
                description={
                  loadingBills
                    ? "Reading the open bills…"
                    : "Open and part-paid bills only — a settled bill has nothing left to pay."
                }
              />
              {billsError && <p className="text-xs text-destructive">{billsError}</p>}
            </>
          )}

          <FieldGrid cols={2}>
            <TextInput
              control={control}
              name="amount"
              label="Amount"
              required
              placeholder="0.00"
              description="More than the bill owes is refused, with the remainder quoted."
            />
            <SelectInput control={control} name="method" label="Method" required items={[...PAYMENT_METHODS]} />
            <TodayDateField control={control} name="paidOn" label="Paid on" required />
            <TextInput control={control} name="reference" label="Reference" placeholder="Cheque or transfer reference" />
          </FieldGrid>

          <TextInput
            control={control}
            name="backdateReason"
            label="Backdate reason"
            placeholder="Only for a date before today"
            description="A payment dated before today needs the backdate grant and this reason."
          />
        </>
      )}
    </FormDialog>
  )
}

// ---------------------------------------------------------------------------
// Purchase returns — quantity only, priced by the delivery
// ---------------------------------------------------------------------------

/** A line waiting to go back: the delivery's own unit and how much of it is coming. */
type ReturnDraft = {
  productId: string
  productName: string
  sku: string
  unitName: string | null
  delivered: string
  quantity: string
}

/**
 * Sends goods back against one delivery.
 *
 * There is no cost field, and its absence is the rule: the credit is priced from the invoice line
 * the goods came off, so a return cannot invent a price the supplier never charged. The quantity is
 * typed in the unit the delivery used — the server multiplies by that line's own fraction — so the
 * form sends a product and a quantity, and nothing else.
 */
export function PurchaseReturnForm({
  onSaved,
  trigger = "New return",
}: {
  onSaved?: () => void
  trigger?: string
}) {
  const [invoices, setInvoices] = React.useState<{ value: string; label: string }[]>([])
  const [invoicesError, setInvoicesError] = React.useState<string | null>(null)
  const [detail, setDetail] = React.useState<PurchaseInvoiceDetail | null>(null)
  const [lines, setLines] = React.useState<ReturnDraft[]>([])
  const [reading, setReading] = React.useState(false)
  const keyRef = useIdempotencyKey("purchase-return")

  React.useEffect(() => {
    let cancelled = false
    listPurchaseInvoices({ limit: 50 })
      .then((page) => {
        if (cancelled) return
        setInvoices(
          page.rows.map((invoice) => ({
            value: invoice.id,
            label: `${invoice.invoiceNo} · ${invoice.supplierName} · ${invoice.issuedOn}`,
          })),
        )
      })
      .catch((cause: unknown) => {
        if (cancelled) return
        setInvoicesError(cause instanceof Error ? cause.message : "The invoices could not be read.")
      })
    return () => {
      cancelled = true
    }
  }, [])

  const loadInvoice = React.useCallback(async (invoiceId: string) => {
    setDetail(null)
    setLines([])
    if (!invoiceId) return
    setReading(true)
    try {
      const invoice = await getPurchaseInvoice(invoiceId)
      setDetail(invoice)
      setLines(
        invoice.lines.map((line) => ({
          productId: line.productId,
          productName: line.productName,
          sku: line.sku,
          unitName: line.unitName,
          delivered: line.quantity,
          quantity: "",
        })),
      )
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "That invoice could not be read.")
    } finally {
      setReading(false)
    }
  }, [])

  return (
    <FormDialog
      trigger={trigger}
      title="Return goods to a supplier"
      description="Against one delivery. The credit is priced from that delivery's own lines."
      submitLabel="Record return"
      successMessage="Return recorded"
      size="document"
      onOpenChange={(next) => {
        if (next) {
          keyRef.current = newIdempotencyKey("purchase-return")
          setDetail(null)
          setLines([])
        }
      }}
      schema={z.object({
        invoiceId: z.string().min(1, "Pick the delivery these goods came from."),
        reason: z.string().trim().min(3, "Say what is coming back and why.").max(300),
      })}
      defaultValues={{ invoiceId: "", reason: "" }}
      onSubmit={async (values) => {
        const chosen = lines
          .map((line) => ({ line, quantity: Number(line.quantity) }))
          .filter((entry) => Number.isFinite(entry.quantity) && entry.quantity > 0)
        if (chosen.length === 0) throw new Error("Set a return quantity on at least one line.")
        await createPurchaseReturn(
          {
            invoiceId: values.invoiceId,
            reason: values.reason.trim(),
            // No unit and no cost: the server prices and converts from the delivery line.
            lines: chosen.map((entry) => ({ productId: entry.line.productId, quantity: entry.quantity })),
          },
          keyRef.current,
        )
        onSaved?.()
      }}
    >
      {({ control }) => (
        <>
          <FormSection title="Delivery" hint="The paper the goods arrived on.">
            <FieldGrid cols={2}>
              <Controller
                control={control}
                name="invoiceId"
                render={({ field, fieldState }) => (
                  <Field data-invalid={fieldState.invalid || undefined}>
                    <FieldLabel htmlFor="return-invoice">Purchase invoice</FieldLabel>
                    <LineSelect
                      value={(field.value as string) ?? ""}
                      onChange={(value) => {
                        field.onChange(value)
                        void loadInvoice(value)
                      }}
                      items={invoices}
                      placeholder={reading ? "Reading…" : "Pick the delivery"}
                    />
                    {invoicesError ? (
                      <FieldError>{invoicesError}</FieldError>
                    ) : (
                      <FieldDescription>
                        Only a delivery that posted stock can be returned against.
                      </FieldDescription>
                    )}
                  </Field>
                )}
              />
              {detail && (
                <div className="grid gap-1 self-end rounded-lg border bg-muted/40 px-3 py-2 text-xs">
                  <p className="text-sm font-medium">
                    {detail.invoiceNo} · {detail.supplierName}
                  </p>
                  <p className="text-muted-foreground">
                    Delivered {detail.issuedOn} · {formatMoneyString(detail.total)}
                    {detail.bill ? ` · ${detail.bill.status.replaceAll("_", " ")}` : ""}
                  </p>
                </div>
              )}
            </FieldGrid>
          </FormSection>

          <FormSection
            title="Coming back"
            hint="Quantity in the unit the goods arrived in. No price: the credit comes from the delivery."
          >
            {reading ? (
              <p className="text-xs text-muted-foreground">Reading the delivery…</p>
            ) : lines.length === 0 ? (
              <p className="text-xs text-muted-foreground">Pick a delivery above to load what it contained.</p>
            ) : (
              <div className="grid gap-2">
                <div className="grid grid-cols-[minmax(0,1fr)_6rem_7rem] items-center gap-2 text-xs font-medium text-muted-foreground">
                  <span>Product</span>
                  <span className="text-right">Delivered</span>
                  <span>Returning</span>
                </div>
                {lines.map((line, index) => (
                  <div key={line.productId} className="grid grid-cols-[minmax(0,1fr)_6rem_7rem] items-center gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{line.productName}</p>
                      <p className="font-mono text-xs text-muted-foreground">{line.sku}</p>
                    </div>
                    <span className="text-right text-sm tabular-nums text-muted-foreground">
                      {editableQuantity(line.delivered)} {line.unitName ?? ""}
                    </span>
                    <Input
                      value={line.quantity}
                      onChange={(event) =>
                        setLines((current) =>
                          current.map((candidate, position) =>
                            position === index ? { ...candidate, quantity: event.target.value } : candidate,
                          ),
                        )
                      }
                      inputMode="decimal"
                      placeholder="0"
                      aria-label={`Quantity of ${line.productName} coming back`}
                    />
                  </div>
                ))}
                <p className="text-xs text-muted-foreground">
                  More than the delivery brought is refused by the server, which quotes what is still returnable.
                </p>
              </div>
            )}
          </FormSection>

          <TextAreaInput
            control={control}
            name="reason"
            label="Reason"
            required
            rows={2}
            placeholder="e.g. Damaged in transit, three cartons."
          />
        </>
      )}
    </FormDialog>
  )
}
