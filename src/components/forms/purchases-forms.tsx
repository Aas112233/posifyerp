"use client";

import { z } from "zod";
import { FormDialog } from "@/components/shared/form-dialog";
import { TextAreaInput, TextInput, SelectInput } from "@/components/shared/form-field";
import {
  DISCOUNT_MODES,
  documentSettings,
  documentTotals,
  dueDateFrom,
  linesSummary,
  nextDocumentRef,
} from "@/lib/data/documents";
import { DocumentTotals } from "@/components/shared/document-totals";
import { LineItemsField } from "@/components/shared/line-items-field";
import {
  branchesStore,
  purchaseOrdersStore,
  purchaseInvoicesStore,
  supplierBillsStore,
  supplierPaymentsStore,
  purchaseReturnsStore,
  suppliersStore,
} from "@/lib/data/collections";
import { defaultPaymentType, paymentTypeItems } from "@/lib/data/payment-types";
import type { PurchaseInvoice, PurchaseOrder, SupplierBill } from "@/types";
// Read through the store so warehouses added on the Warehouses screen appear.
const branchItems = () => branchesStore.get().map((b) => ({ value: b.id, label: b.name }));
const supplierItems = () => suppliersStore.get().map((s) => ({ value: s.id, label: s.name }));

export function PurchaseOrderForm() {
  // Terms, tax and numbering come from Settings → Documents.
  const settings = documentSettings();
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
        freight: z.coerce.number().min(0, "Cannot be negative").default(0),
        notes: z.string(),
        lines: z.array(z.object({
          productId: z.string().min(1, "Pick a product"),
          quantity: z.coerce.number().positive(),
          unitCost: z.coerce.number().min(0),
          discount: z.coerce.number().min(0, "Cannot be negative").default(0),
          discountMode: z.enum(["amount", "percent"]).default("amount"),
        })).min(1, "Add at least one line"),
      })}
      defaultValues={{
        dueAt: dueDateFrom(settings.supplierTermsDays),
        discountMode: "amount",
        discount: 0,
        taxRate: settings.defaultTaxRate,
        freight: 0,
        notes: "",
        lines: [{ productId: "", quantity: 1, unitCost: 0, discount: 0, discountMode: "amount" }],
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
          tax: maths.tax,
          freight: maths.freight,
          notes: values.notes,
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
            <TextInput control={control} name="taxRate" label={`${settings.taxLabel} (%)`} type="number" step="0.01" />
            <TextInput control={control} name="freight" label="Freight" type="number" step="0.01" />
          </div>
          <div className="space-y-1">
            <span className="text-sm font-medium">Lines</span>
            <LineItemsField control={control} name="lines" purpose="purchase" unitLabel="Cost" setValue={setValue} />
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
} as const;

/** The costing half shared by the PO form and the manual purchase invoice form. */
export const COSTING_FIELDS = {
  discountMode: z.enum(["amount", "percent"]),
  discount: z.coerce.number().min(0, "Cannot be negative").default(0),
  taxRate: z.coerce.number().min(0, "Cannot be negative").max(100, "Cannot exceed 100").default(0),
  freight: z.coerce.number().min(0, "Cannot be negative").default(0),
} as const;

export function PurchaseInvoiceForm() {
  const settings = documentSettings();
  return (
    <FormDialog
      trigger="New purchase invoice"
      title="New purchase invoice"
      description="What a supplier is charging you."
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
        taxRate: settings.defaultTaxRate,
        freight: 0,
        notes: "",
        lines: [{ productId: "", quantity: 1, unitCost: 0, discount: 0, discountMode: "amount" }],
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
        purchaseInvoicesStore.add({
          invoiceNo: nextDocumentRef("purchaseInvoice"),
          supplierName: supplier?.name ?? "",
          branchName: branch?.name ?? "",
          at: values.invoiceDate,
          dueAt: values.dueAt,
          lines: values.lines.length,
          total: maths.total,
          subtotal: maths.subtotal,
          discount: maths.discount,
          taxRate: values.taxRate,
          tax: maths.tax,
          freight: maths.freight,
          paid: 0,
          status: "open",
          notes: values.notes,
        } as Omit<PurchaseInvoice, "id">);
      }}
    >
      {({ control, setValue }) => (
        <>
          <div className="grid grid-cols-2 gap-4">
            <SelectInput control={control} name="supplierId" label="Supplier" required items={supplierItems()} />
            <SelectInput control={control} name="branchId" label="Deliver to" required items={branchItems()} />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <TextInput control={control} name="invoiceDate" label="Invoice date" type="date" required />
            <TextInput
              control={control}
              name="dueAt"
              label="Pay by"
              type="date"
              required
              description={`Set from the ${settings.supplierTermsDays}-day supplier terms.`}
            />
          </div>
          <TextInput
            control={control}
            name="supplierRef"
            label="Supplier's invoice no."
            placeholder="As printed on their paper, if any"
          />
          <div className="grid grid-cols-2 gap-4">
            <SelectInput
              control={control}
              name="discountMode"
              label="Discount type"
              items={[...DISCOUNT_MODES]}
              description="Off the whole invoice. Lines can be discounted on top of this."
            />
            <TextInput control={control} name="discount" label="Discount value" type="number" step="0.01" />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <TextInput control={control} name="taxRate" label={`${settings.taxLabel} (%)`} type="number" step="0.01" />
            <TextInput control={control} name="freight" label="Freight" type="number" step="0.01" />
          </div>
          <div className="space-y-1">
            <span className="text-sm font-medium">Lines</span>
            <LineItemsField control={control} name="lines" purpose="purchase" unitLabel="Cost" setValue={setValue} />
          </div>
          <TextAreaInput
            control={control}
            name="notes"
            label="Notes"
            rows={2}
            placeholder="References, payment arrangement, anything worth remembering."
          />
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
      description="Turn an open purchase order into a purchase invoice by its order number."
      submitLabel="Receive & create invoice"
      successMessage="Purchase order received"
      schema={z.object({
        poId: z.string().min(1, "Pick a purchase order"),
        receivedAt: z.string().min(1, "Date required"),
      })}
      defaultValues={{ receivedAt: todayISO() }}
      onSubmit={(values) => {
        const po = purchaseOrdersStore.get().find((p) => p.id === values.poId);
        if (!po) return;
        purchaseInvoicesStore.add({
          invoiceNo: nextDocumentRef("purchaseInvoice"),
          poNo: po.orderNo,
          supplierName: po.supplierName,
          branchName: po.branchName,
          at: values.receivedAt,
          dueAt: po.dueAt,
          lines: po.lines,
          total: po.total,
          subtotal: po.subtotal,
          discount: po.discount,
          taxRate: po.taxRate,
          tax: po.tax,
          freight: po.freight,
          paid: 0,
          status: "open",
          notes: po.notes,
        } as Omit<PurchaseInvoice, "id">);
        purchaseOrdersStore.update(po.id, { status: "received" });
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

export function PurchaseReturnForm() {
  return (
    <FormDialog
      trigger="New return"
      title="Return goods to supplier"
      description="Send defective or excess stock back."
      submitLabel="Record return"
      schema={z.object({
        supplierId: z.string().min(1, "Pick a supplier"),
        amount: z.coerce.number().positive("Value required"),
        reason: z.string().min(2, "Give a short reason"),
      })}
      defaultValues={{}}
      onSubmit={(values) => {
        const supplier = suppliersStore.get().find((s) => s.id === values.supplierId);
        purchaseReturnsStore.add({
          orderNo: `RTN-2026-${String(210 + purchaseReturnsStore.get().length)}`,
          supplierName: supplier?.name ?? "",
          lines: 1,
          total: values.amount,
          at: new Date().toISOString().slice(0, 10),
          expectedAt: "",
          status: "sent",
        } as Omit<PurchaseOrder, "id">);
      }}
    >
      {({ control }) => (
        <>
          <SelectInput control={control} name="supplierId" label="Supplier" required items={supplierItems()} />
          <TextInput control={control} name="amount" label="Return value" type="number" step="0.01" required />
          <TextInput control={control} name="reason" label="Reason" required placeholder="e.g. Damaged in transit" />
        </>
      )}
    </FormDialog>
  );
}
