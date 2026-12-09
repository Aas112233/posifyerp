"use client";

import * as React from "react";
import { useWatch, type Control, type Path } from "react-hook-form";
import { z } from "zod";
import { toast } from "sonner";
import { FormDialog } from "@/components/shared/form-dialog";
import { TextAreaInput, TextInput, SelectInput, SwitchInput } from "@/components/shared/form-field";
import { Input } from "@/components/ui/input";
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
  productsStore,
  registersStore,
  salesStore,
} from "@/lib/data/collections";
import { defaultPaymentType, paymentTypeItems } from "@/lib/data/payment-types";
import { recordSaleReturn, saleReturnState } from "@/lib/data/returns";
import { InventoryError } from "@/lib/data/stock-posting";
import { VatField } from "@/components/shared/vat-field";
import { defaultVatId, vatNameOf, vatRateOf } from "@/lib/data/vat";
import { formatCurrency } from "@/lib/utils";
import type { Sale } from "@/types";
// Read through the store so warehouses added on the Warehouses screen appear.
const branchItems = () => branchesStore.get().map((b) => ({ value: b.id, label: b.name }));

/**
 * A sales invoice filed from the back office: same document maths as the POS,
 * but typed as paperwork — customer, terms, optional payment taken now.
 */
export function SalesInvoiceForm() {
  const settings = documentSettings();
  // Sale documents prefill from the shared master's sale default; the typed
  // percentage is gone — the picker below is the only way in.
  const saleVat = defaultVatId("sale", settings.defaultSaleVatId);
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
        vatId: z.string(),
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
        vatId: saleVat,
        taxRate: vatRateOf(saleVat),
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
          // Which shared type charged the rate, named at issue time so the
          // document never re-reads the master.
          vatTypeId: values.vatId,
          vatType: vatNameOf(values.vatId),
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
            <VatField
              control={control}
              setValue={setValue}
              scope="sale"
              label={`${settings.taxLabel} type`}
              description={settings.taxInclusive ? "Prices typed already include the tax." : "Added on top of the lines."}
            />
          </div>
          <div className="space-y-1">
            <span className="text-sm font-medium">Lines</span>
            <LineItemsField control={control} name="lines" purpose="sale" unitLabel="Price" setValue={setValue} taxRateName="taxRate" inclusive={settings.taxInclusive} />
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
  // Tax type, terms and the numbering all come from Settings → Documents and
  // the shared VAT master, so the quote carries the business's rules without
  // the form hardcoding any of them.
  const settings = documentSettings();
  const saleVat = defaultVatId("sale", settings.defaultSaleVatId);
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
        vatId: z.string(),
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
        vatId: saleVat,
        taxRate: vatRateOf(saleVat),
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
          vatTypeId: values.vatId,
          vatType: vatNameOf(values.vatId),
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
            <VatField
              control={control}
              setValue={setValue}
              scope="sale"
              label={`${settings.taxLabel} type`}
              description={settings.taxInclusive ? "Prices typed already include the tax." : "Added on top of the lines."}
            />
          </div>
          <div className="space-y-1">
            <span className="text-sm font-medium">Lines</span>
            <LineItemsField control={control} name="lines" purpose="sale" unitLabel="Unit" setValue={setValue} taxRateName="taxRate" inclusive={settings.taxInclusive} />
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

/**
 * Per-line return quantities, driven by the chosen receipt. Inputs default to
 * everything still returnable, because most returns are the whole line.
 */
function SaleReturnLines<T extends { saleId: string }>({
  control,
  qtys,
  setQtys,
}: {
  control: Control<T>;
  qtys: Record<string, number>;
  setQtys: React.Dispatch<React.SetStateAction<Record<string, number>>>;
}) {
  const saleId = useWatch({ control, name: "saleId" as Path<T> }) as string;
  const sale = salesStore.get().find((s) => s.id === saleId);
  const state = sale ? saleReturnState(sale) : null;
  // Fresh receipt → fresh defaults: return everything that is still returnable.
  React.useEffect(() => {
    if (state) setQtys(Object.fromEntries(state.lines.map((l) => [l.line.productId, l.returnable])));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saleId]);
  if (!sale || !state) return null;
  if (!sale.lines?.length)
    return (
      <p className="text-xs text-muted-foreground">
        This receipt carries no item lines (it predates line tracking), so it refunds money only and cannot
        restock. Newer sales and POS receipts return item by item.
      </p>
    );
  return (
    <div className="space-y-2">
      <span className="text-sm font-medium">Items to return</span>
      {state.lines.map(({ line, alreadyReturned, returnable }) => (
        <div key={`${saleId}-${line.productId}`} className="grid grid-cols-[1fr_96px_84px_88px] items-center gap-2 text-sm">
          <span className="min-w-0 truncate">
            {line.productName}
            {alreadyReturned > 0 && <span className="ml-1 text-xs text-muted-foreground">({alreadyReturned} already returned)</span>}
          </span>
          <span className="text-right tabular-nums text-muted-foreground">{line.quantity} sold</span>
          <span className="text-right tabular-nums text-muted-foreground">{returnable} returnable</span>
          <Input
            type="number"
            min={0}
            max={returnable}
            step="1"
            disabled={returnable === 0}
            value={qtys[line.productId] ?? returnable}
            onChange={(e) => {
              const raw = Number(e.target.value);
              const v = Number.isFinite(raw) ? Math.min(Math.max(raw, 0), returnable) : 0;
              setQtys((prev) => ({ ...prev, [line.productId]: v }));
            }}
            aria-label={`Quantity of ${line.productName} to return`}
          />
        </div>
      ))}
    </div>
  );
}

export function ReturnForm() {
  const [qtys, setQtys] = React.useState<Record<string, number>>({});
  return (
    <FormDialog
      trigger="New return"
      title="Return items"
      description="Refund a completed sale item by item. Choose whether the goods go back on the shelf; a damaged return keeps stock where it is."
      submitLabel="Record return"
      successMessage="Return recorded"
      schema={z.object({
        saleId: z.string().min(1, "Pick a receipt"),
        amount: z.coerce.number().positive("Refund amount required"),
        restock: z.boolean(),
        method: z.string().min(1, "Pick how the refund is paid"),
        reason: z.string().min(2, "Give a short reason"),
      })}
      defaultValues={{ restock: true, amount: 0, method: defaultPaymentType({ usage: "sale" })?.value ?? "" }}
      onSubmit={(values) => {
        try {
          recordSaleReturn({ ...values, qtys });
          setQtys({});
        } catch (error) {
          if (error instanceof InventoryError) toast.error(error.message);
          throw error; // keep the dialog open; nothing was written
        }
      }}
    >
      {({ control, setValue }) => (
        <>
          <SelectInput
            control={control}
            name="saleId"
            label="Receipt"
            required
            // Bounded: the most recent refunds-in-eligible sales. At production
            // scale this picker is a searchable server query (receipt number,
            // customer, date range) — it must never list every sale.
            items={salesStore
              .get()
              .filter((s) => s.status === "completed" || s.status === "part_returned")
              .slice(-40)
              .reverse()
              .map((s) => ({ value: s.id, label: `${s.receiptNo} · ${s.customerName} · ${formatCurrency(s.total)}` }))}
          />
          <SaleReturnLines control={control} qtys={qtys} setQtys={setQtys} />
          <SwitchInput
            control={control}
            name="restock"
            label="Add returned items back to stock"
            description="Off for damaged or refused goods: the refund is recorded, stock is not restocked."
          />
          <div className="grid grid-cols-2 gap-4">
            <TextInput
              control={control}
              name="amount"
              label="Refund amount"
              type="number"
              step="0.01"
              required
              description="Capped at what this sale has not already refunded."
            />
            <SelectInput
              control={control}
              name="method"
              label="Refund via"
              required
              items={paymentTypeItems({ usage: "sale" })}
            />
          </div>
          <TextAreaInput control={control} name="reason" label="Reason" rows={2} required placeholder="e.g. Damaged item, wrong size" />
          <button
            type="button"
            className="text-left text-xs text-muted-foreground hover:text-foreground"
            onClick={() => {
              const sale = salesStore.get().find((s) => s.id === (control._formValues as { saleId?: string }).saleId);
              if (sale) setValue("amount", saleReturnState(sale).refundable);
            }}
          >
            Fill the full refundable amount
          </button>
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
