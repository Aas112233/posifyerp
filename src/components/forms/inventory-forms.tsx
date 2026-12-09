"use client";

import { z } from "zod";
import { toast } from "sonner";
import { FormDialog, type EditableFormProps } from "@/components/shared/form-dialog";
import { SwitchInput, TextInput, SelectInput } from "@/components/shared/form-field";
import { ProductPickerInput } from "@/components/shared/product-picker";
import { branchesStore } from "@/lib/data/collections";
import {
  applyAdjustment,
  applyCount,
  applyTransfer,
  availableAt,
  setOpeningStock,
} from "@/lib/data/inventory";
import { InventoryError, stockRowOf } from "@/lib/data/stock-posting";
import type { Branch } from "@/types";

// Read through the store, not the frozen mock array, so a warehouse created on
// the Warehouses screen shows up here.
const branchItems = () => branchesStore.get().map((b) => ({ value: b.id, label: b.name }));

// The service functions throw InventoryError when an invariant is broken at
// write time (races, edits outside the form). The schemas catch the common
// cases inline first; this keeps the dialog open with a clear message for the
// rest, so nothing looks saved when nothing was written.
function guarded(run: () => void) {
  try {
    run();
  } catch (error) {
    if (error instanceof InventoryError) toast.error(error.message);
    // Rethrow so FormDialog keeps the dialog open: it only closes and toasts
    // "Saved" when the submit returns normally.
    throw error;
  }
}

export function AdjustmentForm() {
  return (
    <FormDialog
      trigger="New adjustment"
      title="Stock adjustment"
      description="Correct a stock count for one product. The change posts to the branch immediately and is written to the movement ledger."
      submitLabel="Record adjustment"
      successMessage="Adjustment recorded"
      schema={z
        .object({
          productId: z.string().min(1, "Pick a product"),
          branchId: z.string().min(1, "Pick a branch"),
          quantity: z.coerce
            .number()
            .refine((v) => Number.isFinite(v), "Enter a number")
            .refine((v) => v !== 0, "Cannot be zero"),
          reason: z.string().min(2, "Give a reason"),
        })
        .superRefine((v, ctx) => {
          // Live store reads: the check runs at submit time, not render time.
          const row = stockRowOf(v.productId, v.branchId);
          if (v.quantity < 0 && !row)
            ctx.addIssue({ code: "custom", message: "No stock at this branch to remove", path: ["branchId"] });
          else if (row && row.onHand + v.quantity < 0)
            ctx.addIssue({
              code: "custom",
              message: `Only ${row.onHand} on hand — cannot remove ${-v.quantity}`,
              path: ["quantity"],
            });
        })}
      defaultValues={{}}
      onSubmit={(values) =>
        guarded(() => {
          applyAdjustment({
            productId: values.productId,
            branchId: values.branchId,
            quantity: values.quantity,
            reason: values.reason,
          });
        })
      }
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
      description="Move stock between branches. Both legs are recorded under one reference and neither branch can end up below zero."
      submitLabel="Create transfer"
      successMessage="Transfer created"
      schema={z
        .object({
          productId: z.string().min(1, "Pick a product"),
          fromBranchId: z.string().min(1, "Pick origin"),
          toBranchId: z.string().min(1, "Pick destination"),
          quantity: z.coerce
            .number()
            .refine((v) => Number.isFinite(v), "Enter a number")
            .positive("Quantity must be positive"),
        })
        .refine((v) => v.fromBranchId !== v.toBranchId, { message: "Branches must differ", path: ["toBranchId"] })
        .superRefine((v, ctx) => {
          const available = availableAt(v.productId, v.fromBranchId);
          if (available < v.quantity)
            ctx.addIssue({
              code: "custom",
              message: `Origin holds only ${available} of this product`,
              path: ["quantity"],
            });
        })}
      defaultValues={{}}
      onSubmit={(values) =>
        guarded(() => {
          applyTransfer(values);
        })
      }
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
      description="Log what is physically on the shelf. A disagreement with the book is posted as a linked adjustment so stock ends where the shelf says it is."
      submitLabel="Save count"
      successMessage="Count saved"
      schema={z.object({
        productId: z.string().min(1, "Pick a product"),
        branchId: z.string().min(1, "Pick a branch"),
        counted: z.coerce
          .number()
          .refine((v) => Number.isFinite(v), "Enter a number")
          .min(0, "Cannot be negative"),
      })}
      defaultValues={{}}
      onSubmit={(values) =>
        guarded(() => {
          const { variance } = applyCount(values);
          if (variance !== 0)
            toast.info(
              `Variance of ${variance > 0 ? "+" : ""}${variance} posted as an adjustment`,
            );
        })
      }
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
      description="Set starting quantities for a product at a branch that holds none yet. Products already holding stock must be corrected through an adjustment."
      submitLabel="Save opening stock"
      successMessage="Opening stock saved"
      schema={z
        .object({
          productId: z.string().min(1, "Pick a product"),
          branchId: z.string().min(1, "Pick a branch"),
          quantity: z.coerce
            .number()
            .refine((v) => Number.isFinite(v), "Enter a number")
            .min(0, "Cannot be negative"),
        })
        .superRefine((v, ctx) => {
          if (stockRowOf(v.productId, v.branchId))
            ctx.addIssue({
              code: "custom",
              message: "This branch already holds this product — use an adjustment instead",
              path: ["branchId"],
            });
        })}
      defaultValues={{}}
      onSubmit={(values) =>
        guarded(() => {
          setOpeningStock(values);
        })
      }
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
