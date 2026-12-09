"use client";

import { z } from "zod";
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
  nextDocumentRef,
} from "@/lib/data/documents";
import {
  branchesStore,
  brandsStore,
  categoriesStore,
  movementsStore,
  productsStore,
  purchaseInvoicesStore,
  suppliersStore,
  unitsStore,
} from "@/lib/data/collections";
import { postStock } from "@/lib/data/stock-posting";
import type { Product, PurchaseInvoice } from "@/types";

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
        const invoiceNo = nextDocumentRef("purchaseInvoice");
        purchaseInvoicesStore.add({
          invoiceNo,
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

        const at = new Date().toISOString();
        for (const line of values.lines) {
          const product = productsStore.get().find((p) => p.id === line.productId);
          if (!product) continue;
          const quantity = Number(line.quantity);
          const unitCost = Number(line.unitCost) || 0;
          const heldBefore = Math.max(0, product.stock);
          postStock(product.id, values.branchId, quantity);
          // Weighted average, so the recipe cost follows what the last delivery cost.
          const cost =
            heldBefore > 0
              ? (heldBefore * product.cost + quantity * unitCost) / (heldBefore + quantity)
              : unitCost;
          productsStore.update(product.id, { cost: Math.round(cost * 100) / 100 });
          movementsStore.add({
            at,
            type: "purchase",
            productName: product.name,
            sku: product.sku,
            quantity,
            branchName: branch?.name ?? "",
            reference: invoiceNo,
            staffName: "Demo Owner",
          });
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
            <TextInput control={control} name="taxRate" label={`${settings.taxLabel} (%)`} type="number" step="0.01" />
            <TextInput control={control} name="freight" label="Freight" type="number" step="0.01" />
          </div>
          <div className="space-y-1">
            <span className="text-sm font-medium">Lines</span>
            <LineItemsField control={control} name="lines" purpose="material" unitLabel="Cost" setValue={setValue} />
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
