"use client";

import { z } from "zod";
import { FormDialog, type EditableFormProps } from "@/components/shared/form-dialog";
import { SwitchInput, TextInput, SelectInput } from "@/components/shared/form-field";
import { ProductPickerInput } from "@/components/shared/product-picker";
import {
  adjustmentsStore,
  branchesStore,
  transfersStore,
  countsStore,
  openingStore,
  stockStore,
  productsStore,
} from "@/lib/data/collections";
import type { Branch, StockMovement, StockItem } from "@/types";

// Read through the store, not the frozen mock array, so a warehouse created on
// the Warehouses screen shows up here.
const branchItems = () => branchesStore.get().map((b) => ({ value: b.id, label: b.name }));

function today() {
  return new Date().toISOString();
}

export function AdjustmentForm() {
  return (
    <FormDialog
      trigger="New adjustment"
      title="Stock adjustment"
      description="Correct a stock count for one product."
      submitLabel="Submit for approval"
      schema={z.object({
        productId: z.string().min(1, "Pick a product"),
        branchId: z.string().min(1, "Pick a branch"),
        quantity: z.coerce.number().refine((v) => v !== 0, "Cannot be zero"),
        reason: z.string().min(2, "Give a reason"),
      })}
      defaultValues={{}}
      onSubmit={(values) => {
        const branch = branchesStore.get().find((b) => b.id === values.branchId);
        const p = productsStore.get().find((x) => x.id === values.productId);
        adjustmentsStore.add({
          at: today(),
          type: "adjustment",
          productName: p?.name ?? "",
          sku: p?.sku ?? "",
          quantity: values.quantity,
          branchName: branch?.name ?? "",
          reference: `ADJ-${2100 + adjustmentsStore.get().length}`,
          staffName: "Demo Owner",
        } as StockMovement);
      }}
    >
      {({ control }) => (
        <>
          <ProductPickerInput control={control} name="productId" label="Product" required purpose="stock" />
          <SelectInput control={control} name="branchId" label="Branch" required items={branchItems()} />
          <TextInput control={control} name="quantity" label="Quantity change (+/−)" type="number" required description="Use a negative number to remove stock" />
          <TextInput control={control} name="reason" label="Reason" required placeholder="e.g. Damaged on shelf" />
        </>
      )}
    </FormDialog>
  );
}

export function TransferForm() {
  return (
    <FormDialog
      trigger="New transfer"
      title="Transfer stock"
      description="Move stock between branches."
      submitLabel="Create transfer"
      schema={z.object({
        productId: z.string().min(1, "Pick a product"),
        fromBranchId: z.string().min(1, "Pick origin"),
        toBranchId: z.string().min(1, "Pick destination"),
        quantity: z.coerce.number().positive("Quantity required"),
      }).refine((v) => v.fromBranchId !== v.toBranchId, { message: "Branches must differ", path: ["toBranchId"] })}
      defaultValues={{}}
      onSubmit={(values) => {
        const from = branchesStore.get().find((b) => b.id === values.fromBranchId);
        const p = productsStore.get().find((x) => x.id === values.productId);
        transfersStore.add({
          at: today(),
          type: "transfer_out",
          productName: p?.name ?? "",
          sku: p?.sku ?? "",
          quantity: -values.quantity,
          branchName: `${from?.name} → ${branchesStore.get().find((b) => b.id === values.toBranchId)?.name}`,
          reference: `TRF-${1400 + transfersStore.get().length}`,
          staffName: "Demo Owner",
        } as StockMovement);
      }}
    >
      {({ control }) => (
        <>
          <ProductPickerInput control={control} name="productId" label="Product" required purpose="stock" />
          <div className="grid grid-cols-2 gap-4">
            <SelectInput control={control} name="fromBranchId" label="From" required items={branchItems()} />
            <SelectInput control={control} name="toBranchId" label="To" required items={branchItems()} />
          </div>
          <TextInput control={control} name="quantity" label="Quantity" type="number" required />
        </>
      )}
    </FormDialog>
  );
}

export function StockCountForm() {
  return (
    <FormDialog
      trigger="Start count"
      title="Record a count"
      description="Log what is physically on the shelf."
      submitLabel="Save count"
      schema={z.object({
        productId: z.string().min(1, "Pick a product"),
        branchId: z.string().min(1, "Pick a branch"),
        counted: z.coerce.number().min(0, "Cannot be negative"),
      })}
      defaultValues={{}}
      onSubmit={(values) => {
        const branch = branchesStore.get().find((b) => b.id === values.branchId);
        const p = productsStore.get().find((x) => x.id === values.productId);
        const expected = p?.stock ?? 0;
        countsStore.add({
          id: `cnt-${p?.id ?? Date.now()}`,
          productId: p?.id ?? "",
          productName: p?.name ?? "",
          sku: p?.sku ?? "",
          branchId: values.branchId,
          branchName: branch?.name ?? "",
          onHand: values.counted,
          reserved: 0,
          incoming: 0,
          reorderPoint: p?.reorderPoint ?? 0,
          status: values.counted === 0 ? "out" : values.counted <= (p?.reorderPoint ?? 0) ? "low" : "in_stock",
        } as StockItem);
        void expected;
      }}
    >
      {({ control }) => (
        <>
          <ProductPickerInput control={control} name="productId" label="Product" required purpose="stock" />
          <SelectInput control={control} name="branchId" label="Branch" required items={branchItems()} />
          <TextInput control={control} name="counted" label="Counted quantity" type="number" required />
        </>
      )}
    </FormDialog>
  );
}

export function OpeningStockForm() {
  return (
    <FormDialog
      trigger="Add opening stock"
      title="Opening stock"
      description="Set starting quantities for a product."
      submitLabel="Save opening stock"
      schema={z.object({
        productId: z.string().min(1, "Pick a product"),
        branchId: z.string().min(1, "Pick a branch"),
        quantity: z.coerce.number().min(0, "Cannot be negative"),
      })}
      defaultValues={{}}
      onSubmit={(values) => {
        const branch = branchesStore.get().find((b) => b.id === values.branchId);
        const p = productsStore.get().find((x) => x.id === values.productId);
        const row: StockItem = {
          id: `op-${p?.id ?? Date.now()}`,
          productId: p?.id ?? "",
          productName: p?.name ?? "",
          sku: p?.sku ?? "",
          branchId: values.branchId,
          branchName: branch?.name ?? "",
          onHand: values.quantity,
          reserved: 0,
          incoming: 0,
          reorderPoint: p?.reorderPoint ?? 0,
          status: values.quantity <= (p?.reorderPoint ?? 0) ? "low" : "in_stock",
        };
        openingStore.add(row);
        stockStore.add(row);
      }}
    >
      {({ control }) => (
        <>
          <ProductPickerInput control={control} name="productId" label="Product" required purpose="stock" />
          <SelectInput control={control} name="branchId" label="Branch" required items={branchItems()} />
          <TextInput control={control} name="quantity" label="Opening quantity" type="number" required />
        </>
      )}
    </FormDialog>
  );
}

export function WarehouseForm(props: EditableFormProps<Branch> = {}) {
  // One default location at a time, on both paths. The row being edited is left
  // alone, otherwise saving it would clear the flag it is about to set.
  const build = (values: { name: string; city: string; isDefault: boolean }) => {
    if (values.isDefault) {
      for (const branch of branchesStore.get()) {
        if (branch.isDefault && branch.id !== props.record?.id) {
          branchesStore.update(branch.id, { isDefault: false });
        }
      }
    }
    return { name: values.name, city: values.city, isDefault: values.isDefault };
  };

  return (
    <FormDialog
      trigger="New warehouse"
      title="New warehouse"
      description="A location that holds stock and runs registers."
      submitLabel="Create warehouse"
      successMessage="Warehouse created"
      collection={branchesStore}
      toRecord={build}
      {...props}
      schema={z.object({
        name: z.string().min(2, "Name is required"),
        city: z.string().min(2, "City is required"),
        isDefault: z.boolean(),
      })}
      defaultValues={{ name: "", city: "", isDefault: false }}
      onSubmit={(values) => {
        branchesStore.add(build(values) satisfies Omit<Branch, "id">);
      }}
    >
      {({ control }) => (
        <>
          <div className="grid grid-cols-2 gap-4">
            <TextInput control={control} name="name" label="Warehouse name" required placeholder="e.g. Airport Warehouse" />
            <TextInput control={control} name="city" label="City" required placeholder="e.g. Addis Ababa" />
          </div>
          <SwitchInput
            control={control}
            name="isDefault"
            label="Default location"
            description="Used by screens that have no location chosen yet."
          />
        </>
      )}
    </FormDialog>
  );
}
