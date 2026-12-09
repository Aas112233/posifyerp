"use client";

import { z } from "zod";
import { toast } from "sonner";
import { FormDialog, type EditableFormProps } from "@/components/shared/form-dialog";
import { TextInput, TextAreaInput, SelectInput } from "@/components/shared/form-field";
import { LineItemsField } from "@/components/shared/line-items-field";
import { DocumentTotals } from "@/components/shared/document-totals";
import { COSTING_FIELDS, INVOICE_LINES } from "@/components/forms/purchases-forms";
import {
  documentSettings,
  documentTotals,
  dueDateFrom,
  linesSummary,
} from "@/lib/data/documents";
import {
  branchesStore,
  brandsStore,
  categoriesStore,
  productsStore,
  suppliersStore,
  unitsStore,
} from "@/lib/data/collections";
import { InventoryError } from "@/lib/data/stock-posting";
import { receivePurchaseInvoice } from "@/lib/data/purchasing";
import { VatField } from "@/components/shared/vat-field";
import { defaultVatId, vatNameOf, vatRateOf } from "@/lib/data/vat";
import type { Product } from "@/types";

const branchItems = () => branchesStore.get().map((b) => ({ value: b.id, label: b.name }));
const supplierItems = () => suppliersStore.get().map((s) => ({ value: s.id, label: s.name }));
const unitItems = () => unitsStore.get().map((u) => ({ value: u.name, label: u.name }));
const categoryItems = () => categoriesStore.get().map((c) => ({ value: c.id, label: c.name }));
const brandItems = () => brandsStore.get().map((b) => ({ value: b.id, label: b.name }));

export function RawMaterialForm(props: EditableFormProps = {}) {
  const build = (values: {
    name: string;
    sku: string;
    unitName: string;
    categoryId: string;
    brandId: string;
    cost: number;
    reorderPoint: number;
  }) => ({
    name: values.name,
    sku: values.sku,
    unitName: values.unitName,
    categoryId: values.categoryId,
    categoryName: categoriesStore.get().find((c) => c.id === values.categoryId)?.name ?? "",
    brandId: values.brandId,
    brandName: brandsStore.get().find((b) => b.id === values.brandId)?.name ?? "",
    cost: Number(values.cost) || 0,
    reorderPoint: Number(values.reorderPoint) || 0,
  });

  return (
    <FormDialog
      trigger="New raw material"
      title="New raw material"
      description="An input your recipes consume. Stock arrives through a purchase invoice."
      submitLabel="Add raw material"
      successMessage="Raw material added"
      collection={productsStore}
      toRecord={build}
      {...props}
      schema={z.object({
        name: z.string().min(2, "Name is required"),
        sku: z.string().min(2, "SKU is required"),
        unitName: z.string().min(1, "Pick a unit"),
        categoryId: z.string().min(1, "Pick a category"),
        brandId: z.string().min(1, "Pick a brand"),
        cost: z.coerce.number().min(0, "Cannot be negative"),
        reorderPoint: z.coerce.number().min(0, "Cannot be negative"),
      })}
      defaultValues={{
        unitName: unitsStore.get().find((u) => u.name === "Kilogram")?.name ?? unitsStore.get()[0]?.name ?? "",
        categoryId: categoriesStore.get().find((c) => c.name === "Groceries")?.id ?? "",
        brandId: brandsStore.get().find((b) => b.name === "Unbranded")?.id ?? "",
        cost: 0,
        reorderPoint: 0,
      }}
      onSubmit={(values) => {
        productsStore.add({
          ...build(values),
          barcode: `62${String(Date.now()).slice(-9)}`,
          price: 0,
          stock: 0,
          status: "active",
          saleable: false,
          purchasable: true,
          rawMaterial: true,
        } satisfies Omit<Product, "id">);
      }}
    >
      {({ control }) => (
        <>
          <div className="grid grid-cols-2 gap-4">
            <TextInput control={control} name="name" label="Name" required placeholder="e.g. Wheat Flour" />
            <TextInput control={control} name="sku" label="SKU" required placeholder="e.g. SKU-RM06" />
          </div>
          <div className="grid grid-cols-3 gap-4">
            <SelectInput control={control} name="unitName" label="Unit" required items={unitItems()} />
            <SelectInput control={control} name="categoryId" label="Category" required items={categoryItems()} />
            <SelectInput control={control} name="brandId" label="Brand" required items={brandItems()} />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <TextInput
              control={control}
              name="cost"
              label="Cost per unit"
              type="number"
              step="0.01"
              description="Updated by each receiving invoice"
            />
            <TextInput control={control} name="reorderPoint" label="Reorder point" type="number" step="0.01" />
          </div>
        </>
      )}
    </FormDialog>
  );
}

export function ReceiveRawMaterialForm() {
  const settings = documentSettings();
  // Purchase side of the shared VAT master, same default as every other
  // purchase document.
  const purchaseVat = defaultVatId("purchase", settings.defaultPurchaseVatId);
  return (
    <FormDialog
      trigger="Receive stock"
      triggerVariant="outline"
      title="Receive raw materials"
      description="Records a purchase invoice and puts the materials into stock."
      submitLabel="Receive & create invoice"
      successMessage="Stock received — purchase invoice created"
      size="document"
      schema={z.object({
        supplierId: z.string().min(1, "Pick a supplier"),
        branchId: z.string().min(1, "Pick a branch"),
        invoiceDate: z.string().min(1, "Invoice date required"),
        dueAt: z.string().min(1, "Pay-by date required"),
        ...COSTING_FIELDS,
        notes: z.string(),
        lines: z.array(z.object(INVOICE_LINES)).min(1, "Add at least one line"),
      })}
      defaultValues={{
        invoiceDate: dueDateFrom(0),
        dueAt: dueDateFrom(settings.supplierTermsDays),
        discountMode: "amount",
        discount: 0,
        vatId: purchaseVat,
        taxRate: vatRateOf(purchaseVat),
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
        // Moving average, accumulated per material BEFORE the posting moves
        // `stock` under us. Grouped by product so two lines of the same
        // material average together instead of the last one winning — the
        // weighted average is associative, so one pass equals line-by-line.
        const received = new Map<string, { held: number; qty: number; value: number; cost: number }>();
        for (const line of values.lines) {
          const product = productsStore.find(line.productId);
          if (!product) continue;
          const row = received.get(product.id) ?? {
            held: Math.max(0, product.stock),
            qty: 0,
            value: 0,
            cost: product.cost,
          };
          const quantity = Number(line.quantity) || 0;
          row.qty += quantity;
          row.value += quantity * (Number(line.unitCost) || 0);
          received.set(product.id, row);
        }
        const costUpdates = [...received.entries()].map(([productId, r]) => {
          const unitCost = r.qty > 0 ? r.value / r.qty : r.cost;
          const cost = r.held > 0 ? (r.held * r.cost + r.value) / (r.held + r.qty) : unitCost;
          return { productId, cost: Math.round(cost * 100) / 100 };
        });

        try {
          // Receiving IS the stock movement, for materials exactly as for goods.
          // The shared writer validates every line first, posts base quantities
          // and writes a movement row that names its product and branch — then
          // stores the invoice. Doing it the other way round (invoice first,
          // stock after) leaves an invoice on the books whose goods never
          // arrived, which is what this screen used to do.
          receivePurchaseInvoice({
            supplierName: supplier?.name ?? "",
            supplierId: values.supplierId,
            branchName: branch?.name ?? "",
            branchId: values.branchId,
            // What actually arrived, so a later return can be capped per item.
            // O(1) id lookups — never a scan of the catalog per line.
            items: values.lines.map((l) => ({
              productId: l.productId,
              productName: productsStore.find(l.productId)?.name ?? "",
              quantity: Number(l.quantity) || 0,
              unitCost: Number(l.unitCost) || 0,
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
            // The purchase VAT type behind the rate, captured at issue time.
            vatTypeId: values.vatId,
            vatType: vatNameOf(values.vatId),
            tax: maths.tax,
            freight: maths.freight,
            paid: 0,
            status: "open",
            notes: values.notes,
          });

          // Only after the goods are in: the recipe cost follows what was paid.
          for (const c of costUpdates) productsStore.update(c.productId, { cost: c.cost });
        } catch (error) {
          if (error instanceof InventoryError) toast.error(error.message);
          throw error;
        }
      }}
    >
      {({ control, setValue }) => (
        <>
          <div className="grid grid-cols-2 gap-4">
            <SelectInput control={control} name="supplierId" label="Supplier" required items={supplierItems()} />
            <SelectInput control={control} name="branchId" label="Receive into" required items={branchItems()} />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <TextInput control={control} name="invoiceDate" label="Invoice date" type="date" required />
            <TextInput control={control} name="dueAt" label="Pay by" type="date" required />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <VatField
              control={control}
              setValue={setValue}
              scope="purchase"
              label={`${settings.taxLabel} type`}
              description="Input VAT on this delivery, from the shared list."
            />
            <TextInput control={control} name="freight" label="Freight" type="number" step="0.01" />
          </div>
          <div className="space-y-1">
            <span className="text-sm font-medium">Lines</span>
            <LineItemsField control={control} name="lines" purpose="material" unitLabel="Cost" setValue={setValue} taxRateName="taxRate" inclusive={settings.taxInclusive} />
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
          <TextAreaInput control={control} name="notes" label="Notes" rows={2} placeholder="Delivery note, batch numbers, anything worth remembering." />
        </>
      )}
    </FormDialog>
  );
}
