"use client";

import { z } from "zod";
import { FormDialog } from "@/components/shared/form-dialog";
import { TextInput, SelectInput } from "@/components/shared/form-field";
import { categories, brands, units } from "@/lib/data/mock";
import { productsStore } from "@/lib/data/collections";
import type { Product } from "@/types";

const productSchema = z.object({
  name: z.string().min(2, "Name is required"),
  sku: z.string().min(2, "SKU is required"),
  barcode: z.string().optional(),
  categoryId: z.string().min(1, "Pick a category"),
  brandId: z.string().optional(),
  unitId: z.string().optional(),
  price: z.coerce.number().positive("Price must be greater than 0"),
  cost: z.coerce.number().min(0, "Cost cannot be negative"),
  reorderPoint: z.coerce.number().min(0).default(10),
});

export function ProductForm() {
  return (
    <FormDialog
      trigger="New product"
      title="New product"
      description="Add an item to your catalog."
      submitLabel="Create product"
      schema={productSchema}
      defaultValues={{ reorderPoint: 10 }}
      onSubmit={(values) => {
        const category = categories.find((c) => c.id === values.categoryId);
        const brand = brands.find((b) => b.id === values.brandId);
        const unit = units.find((u) => u.id === values.unitId);
        productsStore.add({
          name: values.name,
          sku: values.sku,
          barcode: values.barcode ?? "",
          categoryId: values.categoryId,
          categoryName: category?.name ?? "No category",
          brandId: values.brandId ?? "",
          brandName: brand?.name ?? "Unbranded",
          unitName: unit?.name ?? "Piece",
          price: values.price,
          cost: values.cost ?? 0,
          stock: 0,
          reorderPoint: values.reorderPoint ?? 10,
          status: "active",
        } as Omit<Product, "id">);
      }}
    >
      {({ control }) => (
        <>
          <TextInput control={control} name="name" label="Product name" required placeholder="e.g. Arabica Coffee Beans 500g" />
          <div className="grid grid-cols-2 gap-4">
            <TextInput control={control} name="sku" label="SKU" required placeholder="SKU-1042" />
            <TextInput control={control} name="barcode" label="Barcode" placeholder="Scan or type" />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <SelectInput
              control={control}
              name="categoryId"
              label="Category"
              required
              items={categories.map((c) => ({ value: c.id, label: c.name }))}
            />
            <SelectInput control={control} name="brandId" label="Brand" items={brands.map((b) => ({ value: b.id, label: b.name }))} />
          </div>
          <SelectInput control={control} name="unitId" label="Unit" items={units.map((u) => ({ value: u.id, label: u.name }))} />
          <div className="grid grid-cols-3 gap-4">
            <TextInput control={control} name="price" label="Price" type="number" step="0.01" required />
            <TextInput control={control} name="cost" label="Cost" type="number" step="0.01" />
            <TextInput control={control} name="reorderPoint" label="Reorder at" type="number" />
          </div>
        </>
      )}
    </FormDialog>
  );
}
