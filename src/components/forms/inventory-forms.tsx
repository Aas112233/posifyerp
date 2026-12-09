"use client";

import { z } from "zod";
import { toast } from "sonner";
import { useWatch, type Control, type Path } from "react-hook-form";
import { FormDialog, type EditableFormProps } from "@/components/shared/form-dialog";
import { SwitchInput, TextInput, TextAreaInput, SelectInput } from "@/components/shared/form-field";
import { ProductPickerInput } from "@/components/shared/product-picker";
import { LineItemsField } from "@/components/shared/line-items-field";
import { branchesStore, productsStore, stockStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import {
  applyAdjustment,
  applyCount,
  availableAt,
  createTransfer,
  createTransferRequest,
  setOpeningStock,
} from "@/lib/data/inventory";
import { dueDateFrom } from "@/lib/data/documents";
import { InventoryError, stockRowOf } from "@/lib/data/stock-posting";
import { round3, toBase, unitSnapshot } from "@/lib/data/uom";
import type { Branch } from "@/types";

// Read through the store, not the frozen mock array, so a warehouse created on
// the Warehouses screen shows up here.
const branchItems = () => branchesStore.get().map((b) => ({ value: b.id, label: b.name }));

/**
 * How many base units one of the picked unit makes (dozen ×12, box ×24…).
 * Read through the product's own unit rows, the same snapshot the service
 * takes when the line is written — never a second formula.
 */
function fractionOf(productId: string, unitName?: string): number {
  const p = productsStore.find(productId);
  return p ? unitSnapshot(p, unitName).fraction : 1;
}

/**
 * The transfer's item table, bound to the chosen origin: the on-hand column
 * shows what the SENDING warehouse holds, in the line's own unit — "2 box" of
 * a product stocked 24 deep at boxes of twelve. Reads go through the stock-row
 * index, and the subscription re-renders when any posting moves the shelf.
 */
function TransferLines<T extends { fromBranchId: string; lines: { productId: string; quantity: number; unitName?: string }[] }>({
  control,
}: {
  control: Control<T>;
}) {
  const from = useWatch({ control, name: "fromBranchId" as Path<T> }) as string;
  useCollection(stockStore);
  return (
    <LineItemsField
      control={control}
      // Generic-host cast: RHF's Path<T> cannot resolve a literal field name
      // through an unresolved generic parameter (same `as never` idiom the
      // shared field components use internally).
      name={"lines" as never}
      purpose="stock"
      pricing={false}
      units
      stockOf={(id) => (from ? availableAt(id, from) : undefined)}
    />
  );
}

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
              message: `You asked to remove ${-v.quantity}, but only ${row.onHand} are available here.`,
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
      description="Move stock between warehouses as one document: a date, a route, notes, and an item table. Every line is checked against the origin's on-hand, and both legs post under one reference."
      submitLabel="Create transfer"
      successMessage="Transfer created"
      size="document"
      schema={z
        .object({
          at: z.string().min(1, "Pick the transfer date"),
          fromBranchId: z.string().min(1, "Pick the origin warehouse"),
          toBranchId: z.string().min(1, "Pick the destination warehouse"),
          notes: z.string(),
          lines: z
            .array(
              z.object({
                productId: z.string().min(1, "Pick an item"),
                quantity: z.coerce
                  .number()
                  .refine((v) => Number.isFinite(v) && v > 0, "Quantity must be positive"),
                unitCost: z.coerce.number().min(0).default(0),
                discount: z.coerce.number().min(0).default(0),
                discountMode: z.enum(["amount", "percent"]).default("amount"),
                unitName: z.string().optional(),
              }),
            )
            .min(1, "Add at least one item"),
        })
        .refine((v) => v.fromBranchId !== v.toBranchId, { message: "Warehouses must differ", path: ["toBranchId"] })
        .superRefine((v, ctx) => {
          // Live store reads at submit time; quantities reach the check in
          // BASE units (qty × fraction), the same conversion the service applies.
          const perProduct = new Map<string, number>();
          for (const l of v.lines) {
            const base = toBase(Number(l.quantity), fractionOf(l.productId, l.unitName));
            perProduct.set(l.productId, round3((perProduct.get(l.productId) ?? 0) + base));
          }
          for (const [productId, qty] of perProduct) {
            const available = availableAt(productId, v.fromBranchId);
            if (available < qty) {
              const name = productsStore.find(productId)?.name ?? productId;
              const from = branchesStore.find(v.fromBranchId)?.name ?? "the origin";
              const entered = v.lines
                .filter((l) => l.productId === productId)
                .map((l) => `${l.quantity} ${l.unitName ?? ""}×${fractionOf(productId, l.unitName)}`)
                .join(" + ");
              ctx.addIssue({
                code: "custom",
                message: `You requested ${qty} of ${name} from ${from}, but only ${available} are available there (${entered}).`,
                path: ["lines"],
              });
            }
          }
        })}
      defaultValues={{
        // dueDateFrom(0), not new Date(): reading the clock during render is an
        // unstable value for prerender; the browser supplies the date.
        at: dueDateFrom(0),
        notes: "",
        lines: [{ productId: "", quantity: 1, unitCost: 0, discount: 0, discountMode: "amount" }],
      }}
      onSubmit={(values) =>
        guarded(() => {
          createTransfer({
            at: values.at,
            fromBranchId: values.fromBranchId,
            toBranchId: values.toBranchId,
            notes: values.notes,
            lines: values.lines.map((l) => ({
              productId: l.productId,
              quantity: l.quantity,
              unitName: l.unitName,
            })),
          });
        })
      }
    >
      {({ control, errors }) => (
        <>
          <div className="grid grid-cols-3 gap-4">
            <TextInput control={control} name="at" label="Date" type="date" required />
            <SelectInput control={control} name="fromBranchId" label="From warehouse" required items={branchItems()} />
            <SelectInput control={control} name="toBranchId" label="To warehouse" required items={branchItems()} />
          </div>
          <TextAreaInput
            control={control}
            name="notes"
            label="Notes"
            rows={2}
            placeholder="Vehicle, handler, delivery window — anything this transfer should be remembered by."
          />
          <div className="space-y-1">
            <span className="text-sm font-medium">Items</span>
            <TransferLines control={control} />
            {/* The array-level stock failure has no single cell to attach to,
                so it reads here, under the table, with both numbers. */}
            {(() => {
              const e = errors.lines as { message?: string; root?: { message?: string } } | undefined;
              const message = e?.message ?? e?.root?.message;
              return message ? <p className="text-xs font-medium text-red-600 dark:text-red-400">{message}</p> : null;
            })()}
          </div>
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

export function TransferRequestForm() {
  return (
    <FormDialog
      trigger="New transfer request"
      title="Request a stock transfer"
      description="Ask for stock to move between warehouses. Nothing leaves the shelf yet — the on-hand figures are shown for planning, and a request may ask for more than the origin holds today."
      submitLabel="Submit request"
      successMessage="Transfer request submitted"
      size="document"
      schema={z
        .object({
          at: z.string().min(1, "Pick the requested date"),
          fromBranchId: z.string().min(1, "Pick the origin warehouse"),
          toBranchId: z.string().min(1, "Pick the destination warehouse"),
          notes: z.string(),
          lines: z
            .array(
              z.object({
                productId: z.string().min(1, "Pick an item"),
                quantity: z.coerce
                  .number()
                  .refine((v) => Number.isFinite(v) && v > 0, "Quantity must be positive"),
                unitCost: z.coerce.number().min(0).default(0),
                discount: z.coerce.number().min(0).default(0),
                discountMode: z.enum(["amount", "percent"]).default("amount"),
                unitName: z.string().optional(),
              }),
            )
            .min(1, "Add at least one item"),
        })
        .refine((v) => v.fromBranchId !== v.toBranchId, { message: "Warehouses must differ", path: ["toBranchId"] })}
      defaultValues={{
        at: dueDateFrom(0),
        notes: "",
        lines: [{ productId: "", quantity: 1, unitCost: 0, discount: 0, discountMode: "amount", unitName: "" }],
      }}
      onSubmit={(values) =>
        guarded(() => {
          createTransferRequest({
            at: values.at,
            fromBranchId: values.fromBranchId,
            toBranchId: values.toBranchId,
            notes: values.notes,
            lines: values.lines.map((l) => ({
              productId: l.productId,
              quantity: l.quantity,
              unitName: l.unitName,
            })),
          });
        })
      }
    >
      {({ control }) => (
        <>
          <div className="grid grid-cols-3 gap-4">
            <TextInput control={control} name="at" label="Date" type="date" required />
            <SelectInput control={control} name="fromBranchId" label="From warehouse" required items={branchItems()} />
            <SelectInput control={control} name="toBranchId" label="To warehouse" required items={branchItems()} />
          </div>
          <TextAreaInput
            control={control}
            name="notes"
            label="Notes"
            rows={2}
            placeholder="Why the move is needed, when it should happen, anything the approver should know."
          />
          <div className="space-y-1">
            <span className="text-sm font-medium">Items</span>
            <TransferLines control={control} />
            <p className="text-xs text-muted-foreground">
              On-hand is shown for planning. Red rows simply mean the origin cannot ship that much today —
              the request still submits.
            </p>
          </div>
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
