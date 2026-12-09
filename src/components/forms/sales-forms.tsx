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
  quotationsStore,
  returnsStore,
  productsStore,
  registersStore,
  salesStore,
} from "@/lib/data/collections";
import { defaultPaymentType, paymentTypeItems } from "@/lib/data/payment-types";
import type { Sale } from "@/types";
// Read through the store so warehouses added on the Warehouses screen appear.
const branchItems = () => branchesStore.get().map((b) => ({ value: b.id, label: b.name }));

/**
 * A sales invoice filed from the back office: same document maths as the POS,
 * but typed as paperwork — customer, terms, optional payment taken now.
 */
export function SalesInvoiceForm() {
  const settings = documentSettings();
  return (
    <FormDialog
      trigger="New sales invoice"
      title="New sales invoice"
      description="Bill a customer directly, without going through the POS."
      submitLabel="Save invoice"
      size="document"
      schema={z.object({
        customerName: z.string().min(2, "Customer is required"),
        channel: z.enum(["in-store", "back-office"]),
        invoicedAt: z.string().min(1, "Invoice date required"),
        dueAt: z.string().min(1, "Pay-by date required"),
        method: z.string(),
        amountPaid: z.coerce.number().min(0, "Cannot be negative").default(0),
        discountMode: z.enum(["amount", "percent"]),
        discount: z.coerce.number().min(0, "Cannot be negative").default(0),
        taxRate: z.coerce.number().min(0, "Cannot be negative").max(100, "Cannot exceed 100").default(0),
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
        channel: "back-office",
        // dueDateFrom(0) rather than new Date(): reading the clock while building
        // defaultValues is an unstable value during prerender.
        invoicedAt: dueDateFrom(0),
        dueAt: dueDateFrom(settings.customerTermsDays),
        method: defaultPaymentType({ usage: "sale" })?.value ?? "",
        amountPaid: 0,
        discountMode: "amount",
        discount: 0,
        taxRate: settings.defaultTaxRate,
        notes: "",
        lines: [{ productId: "", quantity: 1, unitCost: 0, discount: 0, discountMode: "amount" }],
      }}
      onSubmit={(values) => {
        // A catalogued product prices itself; the typed price is only the fallback.
        const priced = values.lines.map((l) => {
          const p = productsStore.get().find((x) => x.id === l.productId);
          return { ...l, unitCost: p?.price ?? l.unitCost };
        });
        const items = linesSummary(priced);
        const maths = documentTotals({
          subtotal: items.gross,
          itemDiscount: items.itemDiscount,
          discountMode: values.discountMode,
          discount: values.discount,
          taxRate: values.taxRate,
          inclusive: settings.taxInclusive,
        });
        const paid = Math.min(values.amountPaid ?? 0, maths.total);
        // Keep the receipt timestamp on the invoiced day but at the real clock time,
        // so the list reads "Dec 8, 9:41 PM" instead of midnight.
        const [year, month, day] = values.invoicedAt.split("-").map(Number);
        const at = new Date();
        if (year && month && day) at.setFullYear(year, month - 1, day);
        salesStore.add({
          receiptNo: nextDocumentRef("invoice"),
          at: at.toISOString(),
          customerName: values.customerName,
          staffName: "Demo Owner",
          branchName: branchesStore.get()[0]?.name ?? "Main Branch",
          channel: values.channel,
          items: values.lines.length,
          total: maths.total,
          subtotal: maths.subtotal,
          discount: maths.discount,
          discountMode: values.discountMode,
          lineDiscount: maths.itemDiscount,
          taxRate: values.taxRate,
          tax: maths.tax,
          dueAt: values.dueAt,
          notes: values.notes,
          method: paid > 0 ? values.method || "Cash" : "—",
          status: paid >= maths.total && maths.total > 0 ? "completed" : "due",
        } as Omit<Sale, "id">);
      }}
    >
      {({ control, setValue }) => (
        <>
          <div className="grid grid-cols-2 gap-4">
            <TextInput control={control} name="customerName" label="Customer" required placeholder="Customer name" />
            <SelectInput
              control={control}
              name="channel"
              label="Channel"
              items={[{ value: "in-store", label: "In-store" }, { value: "back-office", label: "Back office" }]}
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <TextInput control={control} name="invoicedAt" label="Invoice date" type="date" required />
            <TextInput
              control={control}
              name="dueAt"
              label="Pay by"
              type="date"
              required
              description={`Set from the ${settings.customerTermsDays}-day customer terms.`}
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <SelectInput
              control={control}
              name="method"
              label="Payment method"
              items={paymentTypeItems({ usage: "sale" })}
            />
            <TextInput
              control={control}
              name="amountPaid"
              label="Amount paid now"
              type="number"
              step="0.01"
              description="Leave 0 to file the invoice as unpaid."
            />
          </div>
          <div className="grid grid-cols-3 gap-4">
            <SelectInput
              control={control}
              name="discountMode"
              label="Discount type"
              items={[...DISCOUNT_MODES]}
              description="Off the whole invoice. Lines can be discounted on top of this."
            />
            <TextInput control={control} name="discount" label="Discount value" type="number" step="0.01" />
            <TextInput
              control={control}
              name="taxRate"
              label={`${settings.taxLabel} (%)`}
              type="number"
              step="0.01"
              description={settings.taxInclusive ? "Prices typed already include the tax." : "Added on top of the lines."}
            />
          </div>
          <div className="space-y-1">
            <span className="text-sm font-medium">Lines</span>
            <LineItemsField control={control} name="lines" purpose="sale" unitLabel="Price" setValue={setValue} />
          </div>
          <DocumentTotals
            control={control}
            lines="lines"
            discountMode="discountMode"
            discount="discount"
            taxRate="taxRate"
            taxLabel={settings.taxLabel}
            inclusive={settings.taxInclusive}
          />
          <TextAreaInput
            control={control}
            name="notes"
            label="Notes on this invoice"
            rows={2}
            placeholder="Delivery, payment or warranty wording."
          />
        </>
      )}
    </FormDialog>
  );
}

export function QuotationForm() {
  // Tax rate, terms and the numbering all come from Settings → Documents, so the
  // quote carries the business's rules without the form hardcoding any of them.
  const settings = documentSettings();
  return (
    <FormDialog
      trigger="New quotation"
      title="New quotation"
      description="Draft a quote you can convert into a sale."
      submitLabel="Create quotation"
      size="document"
      schema={z.object({
        customerName: z.string().min(2, "Customer is required"),
        channel: z.enum(["in-store", "back-office"]),
        validUntil: z.string().min(1, "Pick a validity date"),
        // Document-level discount, typed as money or as a percentage of the quote.
        discountMode: z.enum(["amount", "percent"]),
        discount: z.coerce.number().min(0, "Cannot be negative").default(0),
        taxRate: z.coerce.number().min(0, "Cannot be negative").max(100, "Cannot exceed 100").default(0),
        notes: z.string(),
        lines: z.array(z.object({
          productId: z.string().min(1, "Pick a product"),
          quantity: z.coerce.number().positive(),
          unitCost: z.coerce.number().min(0),
          // Item-wise discount, same two shapes, applied line by line.
          discount: z.coerce.number().min(0, "Cannot be negative").default(0),
          discountMode: z.enum(["amount", "percent"]).default("amount"),
        })).min(1, "Add at least one line"),
      })}
      defaultValues={{
        channel: "back-office",
        validUntil: dueDateFrom(settings.customerTermsDays),
        discountMode: "amount",
        discount: 0,
        taxRate: settings.defaultTaxRate,
        notes: "",
        lines: [{ productId: "", quantity: 1, unitCost: 0, discount: 0, discountMode: "amount" }],
      }}
      onSubmit={(values) => {
        // A line's typed unit cost is only the fallback: a catalogued product
        // prices itself, and the item discount comes off that.
        const priced = values.lines.map((l) => {
          const p = productsStore.get().find((x) => x.id === l.productId);
          return { ...l, unitCost: p?.price ?? l.unitCost };
        });
        const items = linesSummary(priced);
        const maths = documentTotals({
          subtotal: items.gross,
          itemDiscount: items.itemDiscount,
          discountMode: values.discountMode,
          discount: values.discount,
          taxRate: values.taxRate,
          inclusive: settings.taxInclusive,
        });
        quotationsStore.add({
          receiptNo: nextDocumentRef("quotation"),
          at: new Date().toISOString(),
          customerName: values.customerName,
          staffName: "Demo Owner",
          branchName: branchesStore.get()[0]?.name ?? "Main Branch",
          channel: values.channel,
          items: values.lines.length,
          total: maths.total,
          subtotal: maths.subtotal,
          discount: maths.discount,
          discountMode: values.discountMode,
          // What the item-wise discounts took off, kept so the document can be
          // reprinted showing both kinds.
          lineDiscount: maths.itemDiscount,
          taxRate: values.taxRate,
          tax: maths.tax,
          dueAt: values.validUntil,
          notes: values.notes,
          method: "—",
          status: "due",
        } as Omit<Sale, "id">);
      }}
    >
      {({ control, setValue }) => (
        <>
          <TextInput control={control} name="customerName" label="Customer" required placeholder="Customer name" />
          <div className="grid grid-cols-2 gap-4">
            <SelectInput
              control={control}
              name="channel"
              label="Channel"
              items={[{ value: "in-store", label: "In-store" }, { value: "back-office", label: "Back office" }]}
            />
            <TextInput
              control={control}
              name="validUntil"
              label="Valid until"
              type="date"
              required
              description={`Set from the ${settings.customerTermsDays}-day customer terms.`}
            />
          </div>
          <div className="grid grid-cols-3 gap-4">
            <SelectInput
              control={control}
              name="discountMode"
              label="Discount type"
              items={[...DISCOUNT_MODES]}
              description="Off the whole quote. Lines can be discounted on top of this."
            />
            <TextInput control={control} name="discount" label="Discount value" type="number" step="0.01" />
            <TextInput
              control={control}
              name="taxRate"
              label={`${settings.taxLabel} (%)`}
              type="number"
              step="0.01"
              description={settings.taxInclusive ? "Prices typed already include the tax." : "Added on top of the lines."}
            />
          </div>
          <div className="space-y-1">
            <span className="text-sm font-medium">Lines</span>
            <LineItemsField control={control} name="lines" purpose="sale" unitLabel="Unit" setValue={setValue} />
          </div>
          <DocumentTotals
            control={control}
            lines="lines"
            discountMode="discountMode"
            discount="discount"
            taxRate="taxRate"
            taxLabel={settings.taxLabel}
            inclusive={settings.taxInclusive}
          />
          <TextAreaInput
            control={control}
            name="notes"
            label="Notes on this quote"
            rows={2}
            placeholder="Delivery, payment or warranty wording."
          />
        </>
      )}
    </FormDialog>
  );
}

export function ReturnForm() {
  return (
    <FormDialog
      trigger="New return"
      title="New return"
      description="Refund a completed sale."
      submitLabel="Record return"
      schema={z.object({
        saleId: z.string().min(1, "Pick a receipt"),
        amount: z.coerce.number().positive("Refund amount required"),
        reason: z.string().min(2, "Give a short reason"),
      })}
      defaultValues={{}}
      onSubmit={(values) => {
        const sale = salesStore.get().find((s) => s.id === values.saleId);
        returnsStore.add({
          receiptNo: sale?.receiptNo ?? "RCP-000000",
          at: new Date().toISOString(),
          customerName: sale?.customerName ?? "Walk-in Customer",
          staffName: "Demo Owner",
          branchName: sale?.branchName ?? branchesStore.get()[0]?.name ?? "Main Branch",
          channel: sale?.channel ?? "in-store",
          items: sale?.items ?? 1,
          total: values.amount,
          method: sale?.method ?? "Cash",
          status: "returned",
        } as Omit<Sale, "id">);
      }}
    >
      {({ control }) => (
        <>
          <SelectInput
            control={control}
            name="saleId"
            label="Receipt"
            required
            items={salesStore.get().filter((s) => s.status === "completed").map((s) => ({ value: s.id, label: `${s.receiptNo} · ${s.customerName}` }))}
          />
          <TextInput control={control} name="amount" label="Refund amount" type="number" step="0.01" required />
          <TextInput control={control} name="reason" label="Reason" required placeholder="e.g. Damaged item" />
        </>
      )}
    </FormDialog>
  );
}

export function OpenRegisterForm() {
  return (
    <FormDialog
      trigger="Open register"
      title="Open a register"
      description="Count the drawer to start a shift."
      submitLabel="Open drawer"
      schema={z.object({
        branchId: z.string().min(1, "Pick a branch"),
        name: z.string().min(1, "Register name required"),
        float: z.coerce.number().min(0),
      })}
      defaultValues={{ name: "Register 1", float: 200 }}
      onSubmit={(values) => {
        const branch = branchesStore.get().find((b) => b.id === values.branchId);
        registersStore.add({
          name: values.name,
          branchId: values.branchId,
          branchName: branch?.name ?? "",
          status: "open",
          openedBy: "Demo Owner",
          openedAt: new Date().toISOString(),
          float: values.float ?? 0,
          cashSales: 0,
          expectedCash: values.float ?? 0,
        });
      }}
    >
      {({ control }) => (
        <>
          <SelectInput control={control} name="branchId" label="Branch" required items={branchItems()} />
          <TextInput control={control} name="name" label="Register name" required />
          <TextInput control={control} name="float" label="Opening float" type="number" step="0.01" />
        </>
      )}
    </FormDialog>
  );
}
