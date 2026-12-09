"use client";

// The rules behind the paper documents: how each one is numbered, how tax is
// treated and how long people get to pay. Document forms read these instead of
// carrying their own literals, so changing a prefix here changes the next
// quotation, order or bill.

import { z } from "zod";
import { FormDialog } from "@/components/shared/form-dialog";
import { SelectInput, SwitchInput, TextAreaInput, TextInput } from "@/components/shared/form-field";
import { VatField } from "@/components/shared/vat-field";
import { defaultVatId, vatItems } from "@/lib/data/vat";
import { documentSettings, documentSettingsStore } from "@/lib/data/documents";

const whole = (label: string) =>
  z.coerce.number().int(`${label} must be a whole number`).min(1, `${label} is required`);

const schema = z.object({
  quotationPrefix: z.string().min(1, "Required"),
  quotationNext: whole("Quotation number"),
  invoicePrefix: z.string().min(1, "Required"),
  invoiceNext: whole("Invoice number"),
  orderPrefix: z.string().min(1, "Required"),
  orderNext: whole("Order number"),
  billPrefix: z.string().min(1, "Required"),
  billNext: whole("Bill number"),
  purchaseInvoicePrefix: z.string().min(1, "Required"),
  purchaseInvoiceNext: whole("Purchase invoice number"),
  useYear: z.boolean(),
  padding: z.coerce.number().int("Digits must be a whole number").min(3).max(6),
  taxLabel: z.string().min(1, "Required"),
  // The defaults are ids into the VAT master now; defaultTaxRate stays as the
  // sale type's echo for the till maths, kept in step by the picker below.
  defaultTaxRate: z.coerce.number().min(0, "Cannot be negative").max(100, "Cannot exceed 100"),
  defaultSaleVatId: z.string(),
  defaultPurchaseVatId: z.string(),
  taxInclusive: z.boolean(),
  customerTermsDays: z.coerce.number().int("Days must be whole").min(0).max(365),
  supplierTermsDays: z.coerce.number().int("Days must be whole").min(0).max(365),
  invoiceFooter: z.string(),
});

export function DocumentSettingsForm() {
  const row = documentSettings();
  // Legacy rows predate the master: preselect the first type in scope so the
  // form always shows a real default instead of an empty picker.
  const saleVat = defaultVatId("sale", row.defaultSaleVatId);
  const purchaseVat = defaultVatId("purchase", row.defaultPurchaseVatId);
  return (
    <FormDialog
      trigger="Edit document settings"
      title="Document settings"
      description="Numbering, tax and payment terms for quotations, invoices and purchase orders."
      submitLabel="Save settings"
      successMessage="Document settings saved"
      size="document"
      schema={schema}
      defaultValues={{ defaultSaleVatId: saleVat, defaultPurchaseVatId: purchaseVat }}
      collection={documentSettingsStore}
      record={row}
      toRecord={(values) => ({
        quotationPrefix: values.quotationPrefix.toUpperCase(),
        quotationNext: values.quotationNext,
        invoicePrefix: values.invoicePrefix.toUpperCase(),
        invoiceNext: values.invoiceNext,
        orderPrefix: values.orderPrefix.toUpperCase(),
        orderNext: values.orderNext,
        billPrefix: values.billPrefix.toUpperCase(),
        billNext: values.billNext,
        purchaseInvoicePrefix: values.purchaseInvoicePrefix.toUpperCase(),
        purchaseInvoiceNext: values.purchaseInvoiceNext,
        useYear: values.useYear,
        padding: values.padding,
        taxLabel: values.taxLabel,
        defaultTaxRate: values.defaultTaxRate,
        defaultSaleVatId: values.defaultSaleVatId,
        defaultPurchaseVatId: values.defaultPurchaseVatId,
        taxInclusive: values.taxInclusive,
        customerTermsDays: values.customerTermsDays,
        supplierTermsDays: values.supplierTermsDays,
        invoiceFooter: values.invoiceFooter,
      })}
    >
      {({ control, setValue }) => (
        <>
          <p className="text-xs font-medium uppercase tracking-[0.08em] text-muted-foreground">
            Numbering
          </p>
          <div className="grid grid-cols-2 gap-4">
            <TextInput control={control} name="quotationPrefix" label="Quotation prefix" required />
            <TextInput control={control} name="quotationNext" label="Next quotation number" type="number" required />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <TextInput control={control} name="invoicePrefix" label="Invoice prefix" required />
            <TextInput control={control} name="invoiceNext" label="Next invoice number" type="number" required />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <TextInput control={control} name="orderPrefix" label="Purchase order prefix" required />
            <TextInput control={control} name="orderNext" label="Next order number" type="number" required />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <TextInput control={control} name="billPrefix" label="Supplier bill prefix" required />
            <TextInput control={control} name="billNext" label="Next bill number" type="number" required />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <TextInput control={control} name="purchaseInvoicePrefix" label="Purchase invoice prefix" required />
            <TextInput control={control} name="purchaseInvoiceNext" label="Next purchase invoice number" type="number" required />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <SelectInput
              control={control}
              name="padding"
              label="Number digits"
              items={[3, 4, 5, 6].map((n) => ({ value: String(n), label: `0`.padStart(n, "0") }))}
            />
            <SwitchInput
              control={control}
              name="useYear"
              label="Include the year"
              description="QTN-2026-0412 rather than QTN-0412."
            />
          </div>

          <p className="text-xs font-medium uppercase tracking-[0.08em] text-muted-foreground">
            Tax
          </p>
          <div className="grid grid-cols-2 gap-4">
            <TextInput control={control} name="taxLabel" label="Tax name" required placeholder="VAT" />
            {/* The two defaults are VAT types, not typed numbers: picking one
                writes its rate into defaultTaxRate, which the till maths reads. */}
            <VatField
              control={control}
              setValue={setValue}
              scope="sale"
              name="defaultSaleVatId"
              rateName="defaultTaxRate"
              label="Default sale VAT"
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <SelectInput
              control={control}
              name="defaultPurchaseVatId"
              label="Default purchase VAT"
              items={vatItems("purchase")}
              description="Purchase documents preselect this type; its rate is claimed as input VAT."
            />
          </div>
          <SwitchInput
            control={control}
            name="taxInclusive"
            label="Prices already include tax"
            description="Off means tax is added on top of the line prices."
          />

          <p className="text-xs font-medium uppercase tracking-[0.08em] text-muted-foreground">
            Payment terms
          </p>
          <div className="grid grid-cols-2 gap-4">
            <TextInput
              control={control}
              name="customerTermsDays"
              label="Customers pay within (days)"
              type="number"
            />
            <TextInput
              control={control}
              name="supplierTermsDays"
              label="You pay suppliers within (days)"
              type="number"
            />
          </div>
          <TextAreaInput
            control={control}
            name="invoiceFooter"
            label="Footer on quotes and invoices"
            rows={3}
          />
        </>
      )}
    </FormDialog>
  );
}
