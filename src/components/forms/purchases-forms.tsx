"use client";

import { z } from "zod";
import * as React from "react";
import { toast } from "sonner";
import { FormDialog } from "@/components/shared/form-dialog";
import { TextAreaInput, TextInput, SelectInput } from "@/components/shared/form-field";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DatePicker } from "@/components/shared/date-picker";
import { availableAt } from "@/lib/data/inventory";
import { receivePurchaseInvoice } from "@/lib/data/purchasing";
import { invoiceReturnable, recordPurchaseReturn, supplierPurchases, SUPPLIER_CREDIT } from "@/lib/data/returns";
import {
  DISCOUNT_MODES,
  documentSettings,
  documentTotals,
  dueDateFrom,
  linesSummary,
  nextDocumentRef,
} from "@/lib/data/documents";
import { DocumentTotals } from "@/components/shared/document-totals";
import { FieldGrid, FormSection } from "@/components/shared/form-section";
import { LineItemsField } from "@/components/shared/line-items-field";
import { PurchaseHistoryDialog } from "@/components/purchases/purchase-history-dialog";
import { lastPurchaseOf } from "@/lib/data/purchase-history";
import {
  branchesStore,
  cashAccountsStore,
  purchaseOrdersStore,
  purchaseInvoicesStore,
  productsStore,
  supplierBillsStore,
  supplierPaymentsStore,
  suppliersStore,
} from "@/lib/data/collections";
import { defaultPaymentType, paymentTypeItems } from "@/lib/data/payment-types";
import { InventoryError } from "@/lib/data/stock-posting";
import { formatCurrency } from "@/lib/utils";
import { VatField } from "@/components/shared/vat-field";
import { defaultVatId, vatNameOf, vatRateOf } from "@/lib/data/vat";
import type { PurchaseOrder, SupplierBill } from "@/types";
// Read through the store so warehouses added on the Warehouses screen appear.
const branchItems = () => branchesStore.get().map((b) => ({ value: b.id, label: b.name }));
const supplierItems = () => suppliersStore.get().map((s) => ({ value: s.id, label: s.name }));

export function PurchaseOrderForm() {
  // Terms, tax type and numbering come from Settings → Documents and the shared
  // VAT master — no purchase form types a percentage any more.
  const settings = documentSettings();
  const purchaseVat = defaultVatId("purchase", settings.defaultPurchaseVatId);
  return (
    <FormDialog
      trigger="New purchase order"
      title="New purchase order"
      description="Order stock from a supplier."
      submitLabel="Create order"
      size="document"
      schema={z.object({
        supplierId: z.string().min(1, "Pick a supplier"),
        branchId: z.string().min(1, "Pick a branch"),
        expectedAt: z.string().min(1, "Expected date required"),
        dueAt: z.string().min(1, "Pay-by date required"),
        discountMode: z.enum(["amount", "percent"]),
        discount: z.coerce.number().min(0, "Cannot be negative").default(0),
        taxRate: z.coerce.number().min(0, "Cannot be negative").max(100, "Cannot exceed 100").default(0),
        // Purchase VAT type id; taxRate is the master's echo, never typed.
        vatId: z.string(),
        freight: z.coerce.number().min(0, "Cannot be negative").default(0),
        notes: z.string(),
        // Same line shape as the manual purchase invoice: a bought line and an
        // ordered line are the same fact, so they share one definition below.
        lines: z.array(z.object(INVOICE_LINES)).min(1, "Add at least one line"),
      })}
      defaultValues={{
        dueAt: dueDateFrom(settings.supplierTermsDays),
        discountMode: "amount",
        discount: 0,
        vatId: purchaseVat,
        taxRate: vatRateOf(purchaseVat),
        freight: 0,
        notes: "",
        lines: [{ productId: "", quantity: 1, unitCost: 0, discount: 0, discountMode: "amount", unitName: "", unitCode: "", fraction: 1 }],
      }}
      onSubmit={(values) => {
        const supplier = suppliersStore.get().find((s) => s.id === values.supplierId);
        const branch = branchesStore.get().find((b) => b.id === values.branchId);
        const items = linesSummary(values.lines);
        const maths = documentTotals({
          subtotal: items.gross,
          itemDiscount: items.itemDiscount,
          discountMode: values.discountMode,
          discount: values.discount,
          taxRate: values.taxRate,
          freight: values.freight,
          inclusive: settings.taxInclusive,
        });
        purchaseOrdersStore.add({
          orderNo: nextDocumentRef("order"),
          supplierName: supplier?.name ?? "",
          branchName: branch?.name ?? "",
          // Receiving posts stock to this id, so the order carries it: a name
          // is not enough to land goods in a warehouse.
          branchId: branch?.id,
          at: new Date().toISOString().slice(0, 10),
          expectedAt: values.expectedAt,
          dueAt: values.dueAt,
          lines: values.lines.length,
          total: maths.total,
          subtotal: maths.subtotal,
          discount: maths.discount,
          discountMode: values.discountMode,
          lineDiscount: maths.itemDiscount,
          taxRate: values.taxRate,
          // The purchase VAT type behind that rate, named at issue time.
          vatTypeId: values.vatId,
          vatType: vatNameOf(values.vatId),
          tax: maths.tax,
          freight: maths.freight,
          notes: values.notes,
          // Lines are captured at order time: receiving turns the order into an
          // invoice without asking again, and the order stays auditable after
          // the fact. Each line keeps the unit it was typed in.
          items: values.lines.map((l) => ({
            productId: l.productId,
            productName: productsStore.find(l.productId)?.name ?? "",
            quantity: l.quantity,
            unitCost: l.unitCost,
            unitName: l.unitName,
            unitCode: l.unitCode,
            fraction: l.fraction,
          })),
          status: "draft",
        } as Omit<PurchaseOrder, "id">);
      }}
    >
      {({ control, setValue }) => (
        <>
          <div className="grid grid-cols-2 gap-4">
            <SelectInput control={control} name="supplierId" label="Supplier" required items={supplierItems()} />
            <SelectInput control={control} name="branchId" label="Deliver to" required items={branchItems()} />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <TextInput control={control} name="expectedAt" label="Expected delivery" type="date" required />
            <TextInput
              control={control}
              name="dueAt"
              label="Pay by"
              type="date"
              required
              description={`Set from the ${settings.supplierTermsDays}-day supplier terms.`}
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <SelectInput
              control={control}
              name="discountMode"
              label="Discount type"
              items={[...DISCOUNT_MODES]}
              description="Off the whole order. Lines can be discounted on top of this."
            />
            <TextInput control={control} name="discount" label="Discount value" type="number" step="0.01" />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <VatField
              control={control}
              setValue={setValue}
              scope="purchase"
              label={`${settings.taxLabel} type`}
              description="Input VAT on this order, from the shared list."
            />
            <TextInput control={control} name="freight" label="Freight" type="number" step="0.01" />
          </div>
          <div className="space-y-1">
            <span className="text-sm font-medium">Lines</span>
            <LineItemsField control={control} name="lines" purpose="purchase" unitLabel="Cost" setValue={setValue} units taxRateName="taxRate" inclusive={settings.taxInclusive} />
          </div>
          <DocumentTotals
            control={control}
            lines="lines"
            discountMode="discountMode"
            discount="discount"
            taxRate="taxRate"
            freight="freight"
            taxLabel={settings.taxLabel}
            inclusive={settings.taxInclusive}
          />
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
  );
}

// Routed through dueDateFrom so the clock is only read in the browser: a bare
// new Date() inside defaultValues is an unstable value during prerender.
const todayISO = () => dueDateFrom(0);

export const INVOICE_LINES = {
  productId: z.string().min(1, "Pick a product"),
  quantity: z.coerce.number().positive(),
  unitCost: z.coerce.number().min(0),
  discount: z.coerce.number().min(0, "Cannot be negative").default(0),
  discountMode: z.enum(["amount", "percent"]).default("amount"),
  // Same unit capture as the order form: the line records what it was typed in.
  unitName: z.string().default(""),
  unitCode: z.string().default(""),
  fraction: z.coerce.number().min(0.001).default(1),
} as const;

/** The costing half shared by the PO form and the manual purchase invoice form. */
export const COSTING_FIELDS = {
  discountMode: z.enum(["amount", "percent"]),
  discount: z.coerce.number().min(0, "Cannot be negative").default(0),
  taxRate: z.coerce.number().min(0, "Cannot be negative").max(100, "Cannot exceed 100").default(0),
  // Purchase VAT type id, from the shared master; taxRate is its echo.
  vatId: z.string(),
  freight: z.coerce.number().min(0, "Cannot be negative").default(0),
} as const;

export function PurchaseInvoiceForm() {
  const settings = documentSettings();
  const purchaseVat = defaultVatId("purchase", settings.defaultPurchaseVatId);
  // The line whose price history is open. One at a time — the buyer is pricing
  // one product, not browsing an archive.
  const [historyProductId, setHistoryProductId] = React.useState<string | null>(null);
  return (
    <FormDialog
      trigger="New purchase invoice"
      title="New purchase invoice"
      description="What a supplier is charging you — and the goods arriving. Saving posts every line into stock at the chosen warehouse."
      submitLabel="Save invoice"
      size="document"
      schema={z.object({
        supplierId: z.string().min(1, "Pick a supplier"),
        branchId: z.string().min(1, "Pick a branch"),
        invoiceDate: z.string().min(1, "Invoice date required"),
        dueAt: z.string().min(1, "Pay-by date required"),
        supplierRef: z.string(),
        ...COSTING_FIELDS,
        notes: z.string(),
        // z.array needs a schema, not the bare shape object, or the element type
        // collapses to unknown and everything downstream loses its typing.
        lines: z.array(z.object(INVOICE_LINES)).min(1, "Add at least one line"),
      })}
      defaultValues={{
        invoiceDate: todayISO(),
        dueAt: dueDateFrom(settings.supplierTermsDays),
        supplierRef: "",
        discountMode: "amount",
        discount: 0,
        vatId: purchaseVat,
        taxRate: vatRateOf(purchaseVat),
        freight: 0,
        notes: "",
        lines: [{ productId: "", quantity: 1, unitCost: 0, discount: 0, discountMode: "amount", unitName: "", unitCode: "", fraction: 1 }],
      }}
      onSubmit={(values) => {
        const supplier = suppliersStore.get().find((s) => s.id === values.supplierId);
        const branch = branchesStore.get().find((b) => b.id === values.branchId);
        const items = linesSummary(values.lines);
        const maths = documentTotals({
          subtotal: items.gross,
          itemDiscount: items.itemDiscount,
          discountMode: values.discountMode,
          discount: values.discount,
          taxRate: values.taxRate,
          freight: values.freight,
          inclusive: settings.taxInclusive,
        });
        try {
          // The invoice IS the delivery in this shop: saving it posts the goods
          // to the warehouse, writes a movement per line and only then stores
          // the document. A rejected invoice leaves no stock and no number.
          receivePurchaseInvoice({
            supplierName: supplier?.name ?? "",
            supplierId: values.supplierId,
            branchName: branch?.name ?? "",
            branchId: values.branchId,
            // The items, not just their count: a return has to know what was
            // bought to cap what can go back. O(1) id lookups — a catalog-sized
            // scan per line is the one thing this must not be.
            items: values.lines.map((l) => ({
              productId: l.productId,
              productName: productsStore.find(l.productId)?.name ?? "",
              quantity: l.quantity,
              unitCost: l.unitCost,
              unitName: l.unitName,
              unitCode: l.unitCode,
              fraction: l.fraction,
            })),
            at: values.invoiceDate,
            dueAt: values.dueAt,
            lines: values.lines.length,
            total: maths.total,
            subtotal: maths.subtotal,
            discount: maths.discount,
            taxRate: values.taxRate,
            // Purchase VAT type charged, named at issue time.
            vatTypeId: values.vatId,
            vatType: vatNameOf(values.vatId),
            tax: maths.tax,
            freight: maths.freight,
            paid: 0,
            status: "open",
            notes: values.notes,
          });
        } catch (error) {
          // Keep the dialog open on a rejected receive: the form only closes
          // and reports "Saved" when the submit returns normally.
          if (error instanceof InventoryError) toast.error(error.message);
          throw error;
        }
      }}
    >
      {({ control, setValue }) => (
        <>
          <FormSection
            title="Invoice"
            hint="Who billed you, where the goods land, and the two dates on their paper."
          >
            <FieldGrid cols={4}>
              <SelectInput control={control} name="supplierId" label="Supplier" required items={supplierItems()} />
              <SelectInput control={control} name="branchId" label="Deliver to" required items={branchItems()} />
              <TextInput control={control} name="invoiceDate" label="Invoice date" type="date" required />
              <TextInput
                control={control}
                name="dueAt"
                label="Pay by"
                type="date"
                required
                description={`Set from the ${settings.supplierTermsDays}-day supplier terms.`}
              />
            </FieldGrid>
            <TextInput
              control={control}
              name="supplierRef"
              label="Supplier's invoice no."
              placeholder="As printed on their paper, if any"
              description="Quoted back at you if there is a query about this bill, so keep what they wrote."
            />
          </FormSection>

          <FormSection
            title="Lines"
            hint="Saving posts every line into stock at the warehouse above — a wrong unit is a wrong shelf."
          >
            <LineItemsField
              control={control}
              name="lines"
              purpose="purchase"
              unitLabel="Cost"
              setValue={setValue}
              units
              taxRateName="taxRate"
              inclusive={settings.taxInclusive}
              // History beside the cost field: the buyer prices the line while
              // looking at what every supplier charged before.
              lastPurchaseOf={lastPurchaseOf}
              onPurchaseHistory={(productId) => {
                if (productId) setHistoryProductId(productId);
              }}
            />
          </FormSection>

          {/* The charges sit beside the total they produce. This form used to show
              the arithmetic only on the saved document, so a buyer entered a
              percentage and a freight figure with no idea what the invoice came to.
              The preview watches the same fields the submit reads, through the same
              maths, so what is watched is what gets stored. */}
          <FormSection title="Charges" hint="Anything taken off or added to the lines.">
            <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(16rem,20rem)]">
              <FieldGrid cols={2}>
                <SelectInput
                  control={control}
                  name="discountMode"
                  label="Discount type"
                  items={[...DISCOUNT_MODES]}
                  description="Off the whole invoice. Lines can be discounted on top of this."
                />
                <TextInput control={control} name="discount" label="Discount value" type="number" step="0.01" />
                <VatField
                  control={control}
                  setValue={setValue}
                  scope="purchase"
                  label={`${settings.taxLabel} type`}
                  description="Input VAT on this invoice, from the shared list."
                />
                <TextInput control={control} name="freight" label="Freight" type="number" step="0.01" />
              </FieldGrid>
              <DocumentTotals
                control={control}
                lines="lines"
                discountMode="discountMode"
                discount="discount"
                taxRate="taxRate"
                freight="freight"
                taxLabel={settings.taxLabel}
                inclusive={settings.taxInclusive}
              />
            </div>
          </FormSection>

          <TextAreaInput
            control={control}
            name="notes"
            label="Notes"
            rows={2}
            placeholder="References, payment arrangement, anything worth remembering."
          />

          {historyProductId && (
            <PurchaseHistoryDialog
              productId={historyProductId}
              open
              onOpenChange={(open) => !open && setHistoryProductId(null)}
            />
          )}
        </>
      )}
    </FormDialog>
  );
}

export function ReceivePurchaseOrderForm() {
  return (
    <FormDialog
      trigger="Receive a purchase order"
      triggerVariant="outline"
      title="Receive purchase order"
      description="Turn an open purchase order into a purchase invoice by its order number. The goods enter stock at the warehouse the order was addressed to."
      submitLabel="Receive & create invoice"
      successMessage="Purchase order received — stock updated"
      schema={z.object({
        poId: z.string().min(1, "Pick a purchase order"),
        receivedAt: z.string().min(1, "Date required"),
      })}
      defaultValues={{ receivedAt: todayISO() }}
      onSubmit={(values) => {
        const po = purchaseOrdersStore.get().find((p) => p.id === values.poId);
        if (!po) return;
        // An order raised before line capture has nothing to receive: say so
        // instead of storing an invoice that quietly moves no stock.
        if (!po.items?.length) {
          toast.error(`${po.orderNo} carries no line detail — enter the supplier's invoice by hand instead.`);
          throw new InventoryError("no line detail");
        }
        try {
          // Receiving IS the stock movement: the invoice stores the paper and
          // posts every line to the warehouse the order was addressed to.
          receivePurchaseInvoice({
            poNo: po.orderNo,
            supplierName: po.supplierName,
            supplierId: suppliersStore.get().find((s) => s.name === po.supplierName)?.id,
            branchName: po.branchName,
            // The order's own id; the name lookup only covers orders raised
            // before it was captured.
            branchId: po.branchId ?? branchesStore.get().find((b) => b.name === po.branchName)?.id,
            at: values.receivedAt,
            dueAt: po.dueAt,
            lines: po.lines,
            // What the order actually said, carried straight onto the invoice so
            // a later return caps against real quantities.
            items: po.items,
            total: po.total,
            subtotal: po.subtotal,
            discount: po.discount,
            taxRate: po.taxRate,
            // The VAT type travels with the rate: the invoice charges what the
            // order said, not whatever the master says today.
            vatTypeId: po.vatTypeId,
            vatType: po.vatType,
            tax: po.tax,
            freight: po.freight,
            paid: 0,
            status: "open",
            notes: po.notes,
          });
          purchaseOrdersStore.update(po.id, { status: "received" });
        } catch (error) {
          if (error instanceof InventoryError) toast.error(error.message);
          throw error;
        }
      }}
    >
      {({ control }) => (
        <>
          <SelectInput
            control={control}
            name="poId"
            label="Purchase order"
            required
            items={purchaseOrdersStore
              .get()
              .filter((p) => p.status !== "received" && p.status !== "cancelled")
              .map((p) => ({ value: p.id, label: `${p.orderNo} · ${p.supplierName}` }))}
          />
          <TextInput control={control} name="receivedAt" label="Received on" type="date" required />
        </>
      )}
    </FormDialog>
  );
}

export function SupplierBillForm() {
  return (
    <FormDialog
      trigger="Record bill"
      title="Record supplier bill"
      description="What a supplier is charging you."
      submitLabel="Save bill"
      schema={z.object({
        supplierId: z.string().min(1, "Pick a supplier"),
        total: z.coerce.number().positive("Total required"),
        billedOn: z.string().min(1, "Bill date required"),
        dueOn: z.string().min(1, "Due date required"),
      })}
      defaultValues={{}}
      onSubmit={(values) => {
        const supplier = suppliersStore.get().find((s) => s.id === values.supplierId);
        supplierBillsStore.add({
          billNo: `BILL-2026-${String(1190 + supplierBillsStore.get().length)}`,
          supplierName: supplier?.name ?? "",
          at: values.billedOn,
          dueAt: values.dueOn,
          total: values.total,
          paid: 0,
          status: "open",
        } as Omit<SupplierBill, "id">);
      }}
    >
      {({ control }) => (
        <>
          <SelectInput control={control} name="supplierId" label="Supplier" required items={supplierItems()} />
          <TextInput control={control} name="total" label="Total" type="number" step="0.01" required />
          <div className="grid grid-cols-2 gap-4">
            <TextInput control={control} name="billedOn" label="Bill date" type="date" required />
            <TextInput control={control} name="dueOn" label="Due date" type="date" required />
          </div>
        </>
      )}
    </FormDialog>
  );
}

export function SupplierPaymentForm() {
  return (
    <FormDialog
      trigger="Record payment"
      title="Pay a supplier bill"
      description="Record money leaving for a supplier."
      submitLabel="Save payment"
      schema={z.object({
        billId: z.string().min(1, "Pick a bill"),
        amount: z.coerce.number().positive("Amount required"),
        method: z.string().min(1, "Pick a method"),
        paidAt: z.string().min(1, "Date required"),
      })}
      defaultValues={{ method: defaultPaymentType({ usage: "purchase" })?.value ?? "" }}
      onSubmit={(values) => {
        const bill = supplierBillsStore.get().find((b) => b.id === values.billId);
        if (!bill) return;
        const paid = bill.paid + values.amount;
        supplierPaymentsStore.add({
          billNo: bill.billNo,
          supplierName: bill.supplierName,
          amount: values.amount,
          // The picker offers the payment type's own name, so the row matches the
          // records a sale or receipt writes and the delete protection can find it.
          method: values.method,
          paidAt: values.paidAt,
        });
        supplierBillsStore.update(bill.id, {
          paid,
          status: paid >= bill.total ? "paid" : "part_paid",
        });
      }}
    >
      {({ control }) => (
        <>
          <SelectInput
            control={control}
            name="billId"
            label="Bill"
            required
            items={supplierBillsStore.get().filter((b) => b.status !== "paid").map((b) => ({ value: b.id, label: `${b.billNo} · ${b.supplierName}` }))}
          />
          <TextInput control={control} name="amount" label="Amount" type="number" step="0.01" required />
          <div className="grid grid-cols-2 gap-4">
            <SelectInput
              control={control}
              name="method"
              label="Method"
              items={paymentTypeItems({ usage: "purchase" })}
            />
            <TextInput control={control} name="paidAt" label="Paid on" type="date" required />
          </div>
        </>
      )}
    </FormDialog>
  );
}

// Local-state twins of the RHF-bound controls, for the return form's dynamic
// item grid where rows cannot be pre-declared in a schema.
function FormSelect({
  label,
  value,
  onChange,
  items,
  placeholder,
  description,
  disabled,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  items: { value: string; label: string }[];
  placeholder?: string;
  description?: string;
  disabled?: boolean;
}) {
  return (
    <Field>
      {label && <FieldLabel>{label}</FieldLabel>}
      <Select items={items} value={value || null} disabled={disabled} onValueChange={(v) => onChange(String(v))}>
        <SelectTrigger className="w-full">
          <SelectValue placeholder={placeholder ?? `Select ${label.toLowerCase()}…`} />
        </SelectTrigger>
        <SelectContent>
          {items.map((i) => (
            <SelectItem key={i.value} value={i.value}>
              {i.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {description && <FieldDescription>{description}</FieldDescription>}
    </Field>
  );
}

function TextInputRaw({ label, value, onChange, type = "text" }: { label: string; value: string; onChange: (v: string) => void; type?: string }) {
  return (
    <Field>
      <FieldLabel>{label}</FieldLabel>
      {type === "date" ? (
        <DatePicker id={label} value={value} onChange={onChange} invalid={false} />
      ) : (
        <Input type={type} value={value} onChange={(e) => onChange(e.target.value)} />
      )}
    </Field>
  );
}

function TextAreaInputRaw({ label, value, onChange, rows = 2, placeholder }: { label: string; value: string; onChange: (v: string) => void; rows?: number; placeholder?: string }) {
  return (
    <Field>
      <FieldLabel>{label}</FieldLabel>
      <Textarea rows={rows} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
    </Field>
  );
}

/**
 * Purchase returns, two shapes:
 * 1. Specific invoice — pick the purchase invoice; supplier, warehouse and the
 *    purchased items autofill, each capped by what that invoice still has
 *    unreturned AND what the warehouse actually holds.
 * 2. Wildcard — pick supplier + period; search the items bought from them in
 *    that window, and return quantities against that aggregate.
 * Warehouses: one warehouse for the whole return (goods must be linked to it),
 * or several, choosing a warehouse per returned item.
 */
export function PurchaseReturnForm() {
  const [mode, setMode] = React.useState<"invoice" | "wildcard">("invoice");
  const [invoiceId, setInvoiceId] = React.useState("");
  const [supplierId, setSupplierId] = React.useState("");
  const [from, setFrom] = React.useState(dueDateFrom(-30));
  const [to, setTo] = React.useState(dueDateFrom(0));
  const [warehouseMode, setWarehouseMode] = React.useState<"single" | "multi">("single");
  const [branchId, setBranchId] = React.useState("");
  const [lineBranch, setLineBranch] = React.useState<Record<string, string>>({});
  const [qty, setQty] = React.useState<Record<string, number>>({});
  const [search, setSearch] = React.useState("");
  const [creditTo, setCreditTo] = React.useState(SUPPLIER_CREDIT);
  const [reason, setReason] = React.useState("");

  // Invoice mode: the chosen invoice is the whole context.
  const inv = mode === "invoice" && invoiceId ? invoiceReturnable(invoiceId) : null;

  const wild = mode === "wildcard" && supplierId && from && to ? supplierPurchases(supplierId, from, to) : null;

  // A different document, supplier or window changes what is returnable, so
  // the picked quantities reset with it — never silently carried across.
  function resetLines() {
    setQty({});
    setLineBranch({});
  }

  // The candidate rows differ by mode but render the same grid.
  type Candidate = { productId: string; productName: string; unitCost: number; returnable: number; alreadyReturned: number; inQty: number; warehouses: string[] };
  let candidates: Candidate[] = [];
  if (inv && !inv.legacy) {
    candidates = inv.lines.map((l) => ({
      productId: l.productId,
      productName: l.productName,
      unitCost: l.unitCost,
      returnable: l.returnable,
      alreadyReturned: l.alreadyReturned,
      inQty: l.quantity,
      warehouses: inv.invoiceBranchId ? [inv.invoiceBranchId] : [],
    }));
  } else if (wild) {
    candidates = wild.items.map((l) => ({
      productId: l.productId,
      productName: l.productName,
      unitCost: l.unitCost,
      returnable: l.returnable,
      alreadyReturned: l.alreadyReturned,
      inQty: l.purchased,
      warehouses: [...l.warehouses.keys()],
    }));
  }
  const term = search.trim().toLowerCase();
  if (term) candidates = candidates.filter((c) => c.productName.toLowerCase().includes(term) || c.productId.toLowerCase().includes(term));
  // A single warehouse only shows goods that arrived there.
  if (warehouseMode === "single" && branchId) candidates = candidates.filter((c) => c.warehouses.length === 0 || c.warehouses.includes(branchId));
  const chosen = candidates.filter((c) => (qty[c.productId] ?? 0) > 0);
  const value = Math.round(chosen.reduce((s, c) => s + (qty[c.productId] ?? 0) * c.unitCost, 0) * 100) / 100;
  const branchNameOf = (id?: string) => branchesStore.get().find((b) => b.id === id)?.name ?? "";
  const onHandAt = (productId: string, forBranch?: string) => (forBranch ? availableAt(productId, forBranch) : 0);

  function submit() {
    if (chosen.length === 0) {
      toast.error("Set a return quantity on at least one item.");
      throw new InventoryError("nothing selected");
    }
    try {
      recordPurchaseReturn({
        mode,
        invoiceId: mode === "invoice" ? invoiceId : undefined,
        supplierId: mode === "wildcard" ? supplierId : undefined,
        from: mode === "wildcard" ? from : undefined,
        to: mode === "wildcard" ? to : undefined,
        warehouseMode,
        branchId: warehouseMode === "single" ? branchId : undefined,
        lines: chosen.map((c) => ({
          productId: c.productId,
          quantity: qty[c.productId] ?? 0,
          unitCost: c.unitCost,
          branchId: warehouseMode === "single" ? branchId : lineBranch[c.productId],
        })),
        creditTo,
        reason,
      });
      setQty({});
      setLineBranch({});
      setReason("");
      setSearch("");
    } catch (error) {
      if (error instanceof InventoryError) toast.error(error.message);
      throw error; // keep the dialog open; nothing was written
    }
  }

  return (
    <FormDialog
      trigger="New return"
      title="Return goods to supplier"
      description="Send stock back against one purchase invoice, or wildcard a supplier and period. Goods always leave stock; the value goes to an account you choose."
      submitLabel="Record return"
      successMessage="Purchase return recorded"
      size="document"
      schema={z.object({})}
      defaultValues={{}}
      onSubmit={submit}
    >
      <div className="grid grid-cols-2 gap-4">
        <FormSelect label="Return type" value={mode} onChange={(v) => { setMode(v as "invoice" | "wildcard"); resetLines(); }} items={[{ value: "invoice", label: "Specific invoice" }, { value: "wildcard", label: "Wildcard (supplier + period)" }]} />
        <FormSelect
          label="Warehouses"
          value={warehouseMode}
          onChange={(v) => { setWarehouseMode(v as "single" | "multi"); resetLines(); }}
          items={[{ value: "single", label: "Single warehouse" }, { value: "multi", label: "Multiple warehouses" }]}
          description={warehouseMode === "single" ? "Pick one warehouse for the whole return." : "Pick a warehouse on every item row."}
        />
      </div>

      {mode === "invoice" ? (
        <div className="grid grid-cols-2 gap-4">
          <FormSelect
            label="Purchase invoice"
            value={invoiceId}
            onChange={(v) => {
              setInvoiceId(v);
              resetLines();
              // The goods physically sit where the invoice delivered them.
              const picked = purchaseInvoicesStore.get().find((x) => x.id === v);
              const linked = picked?.branchId ?? branchesStore.get().find((b) => b.name === picked?.branchName)?.id;
              if (linked) setBranchId(linked);
            }}
            items={purchaseInvoicesStore
              .get()
              .filter((v) => v.items?.length)
              .map((v) => ({ value: v.id, label: `${v.invoiceNo} · ${v.supplierName} · ${v.at}` }))}
            placeholder="Select invoice…"
            description="Supplier, warehouse and items fill themselves from the invoice."
          />
          {inv ? (
            <div className="rounded-lg border bg-muted/40 px-3 py-2 text-xs">
              <p><span className="text-muted-foreground">Supplier:</span> {inv.invoice.supplierName}</p>
              <p><span className="text-muted-foreground">Received at:</span> {inv.invoice.branchName}</p>
              <p><span className="text-muted-foreground">Value:</span> {formatCurrency(inv.invoice.total)}</p>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="grid grid-cols-3 gap-4">
          <FormSelect label="Supplier" value={supplierId} onChange={(v) => { setSupplierId(v); resetLines(); }} items={supplierItems()} placeholder="Select supplier…" />
          <TextInputRaw label="Purchased from" type="date" value={from} onChange={(v) => { setFrom(v); resetLines(); }} />
          <TextInputRaw label="Purchased to" type="date" value={to} onChange={(v) => { setTo(v); resetLines(); }} />
        </div>
      )}

      {warehouseMode === "single" ? (
        <FormSelect
          label="Warehouse"
          value={branchId}
          onChange={setBranchId}
          items={branchItems()}
          placeholder="Select warehouse…"
          description={mode === "invoice" ? "Locked to the invoice's warehouse — these goods were received there." : undefined}
          disabled={mode === "invoice" && Boolean(inv?.invoiceBranchId)}
        />
      ) : null}

      {mode === "wildcard" ? (
        <Input placeholder="Search items purchased from this supplier…" value={search} onChange={(e) => setSearch(e.target.value)} />
      ) : null}

      {mode === "invoice" && invoiceId && inv?.legacy ? (
        <p className="text-xs text-muted-foreground">This invoice predates item capture — no lines to autofill. Use a wildcard return instead.</p>
      ) : null}

      {candidates.length > 0 ? (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium">{mode === "invoice" ? "Items on the invoice" : "Items purchased in the period"}</span>
            {mode === "wildcard" && wild && wild.invoices.length === 0 ? (
              <span className="text-xs text-muted-foreground">Nothing purchase-invoiced from this supplier in that window.</span>
            ) : null}
          </div>
          <div className="grid grid-cols-[1fr_64px_72px_72px_72px_88px_130px] gap-2 text-xs font-medium text-muted-foreground">
            <span>Item</span><span className="text-right">Bought</span><span className="text-right">Returned</span><span className="text-right">Returnable</span><span className="text-right">On hand</span><span className="text-right">Qty back</span><span>Warehouse</span>
          </div>
          {candidates.map((c) => {
            const lineWh = warehouseMode === "multi" ? lineBranch[c.productId] : branchId;
            return (
              <div key={c.productId} className="grid grid-cols-[1fr_64px_72px_72px_72px_88px_130px] items-center gap-2 text-sm">
                <span className="min-w-0 truncate">{c.productName}</span>
                <span className="text-right tabular-nums text-muted-foreground">{c.inQty}</span>
                <span className="text-right tabular-nums text-muted-foreground">{c.alreadyReturned || "—"}</span>
                <span className="text-right tabular-nums">{c.returnable}</span>
                <span className="text-right tabular-nums">{onHandAt(c.productId, lineWh)}</span>
                <Input
                  type="number"
                  min={0}
                  max={c.returnable}
                  step="1"
                  disabled={c.returnable === 0}
                  value={qty[c.productId] ?? ""}
                  onChange={(e) => {
                    const raw = Number(e.target.value);
                    setQty((prev) => ({ ...prev, [c.productId]: Number.isFinite(raw) && e.target.value !== "" ? Math.min(Math.max(raw, 0), c.returnable) : 0 }));
                  }}
                  aria-label={`Quantity of ${c.productName} to return`}
                />
                {warehouseMode === "multi" ? (
                  <FormSelect
                    label=""
                    value={lineBranch[c.productId] ?? ""}
                    onChange={(v) => setLineBranch((prev) => ({ ...prev, [c.productId]: v }))}
                    items={c.warehouses.length ? c.warehouses.map((id) => ({ value: id, label: branchNameOf(id) })) : branchItems()}
                    placeholder="Pick…"
                  />
                ) : (
                  <span className="truncate text-xs text-muted-foreground">{branchNameOf(branchId) || "—"}</span>
                )}
              </div>
            );
          })}
          <p className="text-xs text-muted-foreground">
            {chosen.length > 0
              ? `${chosen.length} item${chosen.length === 1 ? "" : "s"} · value ${formatCurrency(value)} · stock is subtracted from ${warehouseMode === "single" ? branchNameOf(branchId) || "the picked warehouse" : "each item's warehouse"}.`
              : "Set quantities on the items going back."}
          </p>
        </div>
      ) : (mode === "invoice" && !invoiceId) || (mode === "wildcard" && !supplierId) ? (
        <p className="text-xs text-muted-foreground">
          {mode === "invoice" ? "Select a purchase invoice to load its items." : "Pick the supplier and the period the goods were bought in."}
        </p>
      ) : null}

      <div className="grid grid-cols-2 gap-4">
        <FormSelect
          label="Return value saved to"
          value={creditTo}
          onChange={setCreditTo}
          items={[
            { value: SUPPLIER_CREDIT, label: "Supplier credit (reduce open bills)" },
            ...cashAccountsStore.get().map((a) => ({ value: a.id, label: `${a.account} · ${a.kind} · ${formatCurrency(a.balance)}` })),
          ]}
          description="Money refunds raise the chosen account; a credit writes the supplier's oldest open bills down."
        />
        <TextAreaInputRaw label="Reason" rows={2} value={reason} onChange={setReason} placeholder="e.g. Damaged in transit" />
      </div>
    </FormDialog>
  );
}
