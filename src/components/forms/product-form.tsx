"use client";

// Create and edit share this component: pass `product` to edit, omit it to
// create. View lives in product-view.tsx and reads the same field metadata.

import * as React from "react";
import { FormDialog } from "@/components/shared/form-dialog";
import { SelectInput, SwitchInput, TextAreaInput, TextInput } from "@/components/shared/form-field";
import { RepeatingTableField } from "@/components/shared/repeating-table-field";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { categories, brands } from "@/lib/data/mock";
import { productsStore } from "@/lib/data/collections";
import type { Product } from "@/types";
import {
  EMPTY_ROW,
  PRODUCT_TABS,
  barcodesOf,
  channelColumns,
  defaultsFor,
  makeProductSchema,
  tabForErrors,
  taxCategories,
  thresholdColumns,
  unitColumns,
  type FormTab,
  type ProductFormValues,
} from "@/components/forms/product-fields";
import { SectionIntro } from "@/components/forms/product-section";

export function ProductForm({
  product,
  open,
  onOpenChange,
}: {
  /** When set the form edits this product instead of creating one. */
  product?: Product;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
} = {}) {
  const editing = Boolean(product);
  // Lives outside FormDialog's children so both onInvalid and <Tabs> see it.
  const [tab, setTab] = React.useState<FormTab>("description");

  // Barcode uniqueness needs the catalog, so the schema is built with the live
  // store: products created earlier in the session count too. The product being
  // edited is excluded by id, otherwise saving would collide with itself.
  const schema = React.useMemo(
    () =>
      makeProductSchema((barcode) =>
        productsStore
          .get()
          .some((other) => other.id !== product?.id && barcodesOf(other).includes(barcode)),
      ),
    [product?.id],
  );

  return (
    <FormDialog
      trigger="New product"
      title={editing ? "Edit product" : "New product"}
      description={editing ? `Update ${product?.name}.` : "Add an item to your catalog."}
      submitLabel={editing ? "Save changes" : "Create product"}
      successMessage={editing ? "Product updated" : "Product created"}
      hideTrigger={editing}
      open={open}
      onOpenChange={onOpenChange}
      schema={schema}
      size="grid"
      onInvalid={(errors) => {
        const next = tabForErrors(errors as Record<string, unknown>);
        if (next) setTab(next);
      }}
      defaultValues={defaultsFor(product)}
      onSubmit={(values: ProductFormValues) => {
        // One shared row array in, three stored collections out. The products
        // list still reads the flat price / cost / reorderPoint / unitName /
        // barcode fields too, so those come off the first row rather than being
        // asked for twice; an empty value falls back to what is already stored,
        // so editing one tab cannot silently zero another.
        const rows = values.productUnits;
        const primaryRow = rows[0];
        const category = categories.find((c) => c.id === values.categoryId);
        const brand = brands.find((b) => b.id === values.brandId);

        const productUnits = rows.map((row) => ({
          unitName: row.unitName,
          unitCode: row.unitCode,
          barcode: row.barcode,
          fraction: row.fraction,
          costPrice: row.costPrice,
        }));
        const priceChannels = rows
          .filter((row) => row.channelCode !== "" || row.price > 0)
          .map((row) => ({
            unitName: row.unitName,
            channelCode: row.channelCode || "RETAIL",
            price: row.price,
            discount: row.discount,
          }));
        const thresholds = rows
          .filter((row) => row.min > 0 || row.max > 0 || row.reorderAlert > 0)
          .map((row) => ({
            unitName: row.unitName,
            min: row.min,
            max: row.max,
            reorderAlert: row.reorderAlert,
          }));

        const payload = {
          name: values.name,
          nameAlt: values.nameAlt,
          description: values.description,
          sku: values.sku,
          barcode: primaryRow?.barcode || product?.barcode || "",
          categoryId: values.categoryId,
          categoryName: category?.name ?? "No category",
          brandId: values.brandId,
          brandName: brand?.name ?? "Unbranded",
          unitName: primaryRow?.unitName || product?.unitName || "Piece",
          price: rows.find((row) => row.price > 0)?.price ?? product?.price ?? 0,
          cost: primaryRow?.costPrice ?? product?.cost ?? 0,
          reorderPoint: primaryRow?.reorderAlert ?? product?.reorderPoint ?? 0,
          saleable: values.saleable,
          purchasable: values.purchasable,
          // The Active toggle owns status, which the list renders as a badge.
          status: values.active ? "active" : "archived",
          // Never reset on edit: stock is owned by other screens.
          stock: product?.stock ?? 0,
          productUnits,
          priceChannels,
          thresholds,
          tax: {
            category: values.taxCategory,
            rate: values.taxRate,
            inclusive: values.taxInclusive,
            exempt: values.taxExempt,
          },
        } satisfies Omit<Product, "id">;

        if (product) productsStore.update(product.id, payload);
        else productsStore.add(payload);
      }}
    >
      {({ control }) => (
        <Tabs value={tab} onValueChange={(value) => setTab(value as FormTab)} className="min-w-0">
          <TabsList className="w-full justify-start gap-1 overflow-x-auto">
            {PRODUCT_TABS.map((t) => (
              <TabsTrigger key={t.value} value={t.value}>
                {t.label}
              </TabsTrigger>
            ))}
          </TabsList>

          <TabsContent value="description" className="grid gap-4 pt-4">
            <SectionIntro tab="description" />
            <div className="grid grid-cols-2 gap-4">
              <TextInput control={control} name="name" label="Product name" required placeholder="e.g. Arabica Coffee Beans 500g" />
              <TextInput control={control} name="nameAlt" label="Product name (second language)" placeholder="Optional" />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <SelectInput
                control={control}
                name="categoryId"
                label="Product category"
                required
                items={categories.map((c) => ({ value: c.id, label: c.name }))}
              />
              <SelectInput control={control} name="brandId" label="Brand" items={brands.map((b) => ({ value: b.id, label: b.name }))} />
            </div>
            <TextAreaInput
              control={control}
              name="description"
              label="Product description"
              placeholder="Shown on the product page and receipts"
            />
            <div className="grid grid-cols-2 gap-4">
              <TextInput control={control} name="sku" label="SKU" required placeholder="SKU-1042" />
            </div>
            <div className="grid gap-1 rounded-lg border p-3">
              <SwitchInput
                control={control}
                name="saleable"
                label="Saleable"
                description="Can be sold to customers"
              />
              <SwitchInput
                control={control}
                name="purchasable"
                label="Purchasable"
                description="Can be bought from suppliers"
              />
              <SwitchInput
                control={control}
                name="active"
                label="Active"
                description="Listed in the catalog. Turning this off archives the product."
              />
            </div>
          </TabsContent>

          <TabsContent value="units" className="grid gap-4 pt-4">
            <SectionIntro tab="units" />
            <RepeatingTableField
              control={control}
              name="productUnits"
              columns={unitColumns}
              emptyRow={EMPTY_ROW}
              addLabel="Add unit"
            />
          </TabsContent>

          <TabsContent value="price" className="grid gap-4 pt-4">
            <SectionIntro tab="price" />
            <RepeatingTableField
              control={control}
              name="productUnits"
              columns={channelColumns}
              emptyRow={EMPTY_ROW}
              addLabel="Add unit"
            />
          </TabsContent>

          <TabsContent value="tax" className="grid gap-4 pt-4">
            <SectionIntro tab="tax" />
            <div className="grid grid-cols-2 gap-4">
              <SelectInput control={control} name="taxCategory" label="Tax category" required items={taxCategories} />
              <TextInput control={control} name="taxRate" label="Tax rate (%)" type="number" step="0.01" />
            </div>
            <div className="grid gap-1 rounded-lg border p-3">
              <SwitchInput control={control} name="taxInclusive" label="Prices include tax" />
              <SwitchInput control={control} name="taxExempt" label="Tax exempt" />
            </div>
          </TabsContent>

          <TabsContent value="threshold" className="grid gap-4 pt-4">
            <SectionIntro tab="threshold" />
            <RepeatingTableField
              control={control}
              name="productUnits"
              columns={thresholdColumns}
              emptyRow={EMPTY_ROW}
              addLabel="Add unit"
            />
          </TabsContent>
        </Tabs>
      )}
    </FormDialog>
  );
}
