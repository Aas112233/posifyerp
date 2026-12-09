"use client";

import * as React from "react";
import { z } from "zod";
import { useWatch, type Control, type FieldValues } from "react-hook-form";
import { toast } from "sonner";
import { FormDialog, type EditableFormProps } from "@/components/shared/form-dialog";
import { TextInput, TextAreaInput, SelectInput } from "@/components/shared/form-field";
import { ProductPickerInput } from "@/components/shared/product-picker";
import { RepeatingTableField } from "@/components/shared/repeating-table-field";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { DIALOG_HEIGHTS, DIALOG_SIZES } from "@/components/shared/dialog-sizes";
import {
  branchesStore,
  movementsStore,
  productionOrdersStore,
  productsStore,
  recipesStore,
  stockStore,
} from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import { postStock } from "@/lib/data/stock-posting";
import { cn } from "@/lib/utils";
import type { ProductionOrder, RecipeComponent, RecipeRow, StockItem } from "@/types";

const branchItems = () => branchesStore.get().map((b) => ({ value: b.id, label: b.name }));
const materialItems = () =>
  productsStore
    .get()
    .filter((p) => p.rawMaterial)
    .map((p) => ({ value: p.id, label: `${p.name} (${p.unitName})` }));

const round3 = (value: number) => Math.round(value * 1000) / 1000;

function activeRecipeFor(productId: string) {
  return recipesStore.get().find((r) => r.productId === productId && r.status === "active");
}

// ---- Material requirements ----

export type MaterialRequirement = {
  productId: string;
  productName: string;
  unitName: string;
  required: number;
  /** What the source warehouse holds right now. */
  available: number;
  /** How much is missing; 0 when the warehouse covers the line. */
  short: number;
};

/** What a batch of `gross` finished units needs, against what `branchId` holds. */
export function materialRequirements(
  productId: string,
  branchId: string,
  gross: number,
  stock: StockItem[] = stockStore.get(),
): MaterialRequirement[] {
  const recipe = activeRecipeFor(productId);
  if (!recipe) return [];
  return recipe.components.map((component) => {
    const required = round3((component.quantity / recipe.yieldQuantity) * gross);
    const available = round3(
      stock
        .filter((s) => s.productId === component.productId && s.branchId === branchId)
        .reduce((sum, s) => sum + s.onHand, 0),
    );
    return {
      productId: component.productId,
      productName: component.productName,
      unitName: component.unitName,
      required,
      available,
      short: round3(Math.max(0, required - available)),
    };
  });
}

function RequirementsTable({ rows }: { rows: MaterialRequirement[] }) {
  if (rows.length === 0) {
    return (
      <p className="rounded-lg border border-dashed px-3 py-4 text-sm text-muted-foreground">
        No recipe for this product, so no materials will be consumed.
      </p>
    );
  }
  return (
    <div className="rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="text-xs tracking-wide text-muted-foreground uppercase">Raw material</TableHead>
            <TableHead className="text-right text-xs tracking-wide text-muted-foreground uppercase">Required</TableHead>
            <TableHead className="text-right text-xs tracking-wide text-muted-foreground uppercase">In warehouse</TableHead>
            <TableHead className="text-right text-xs tracking-wide text-muted-foreground uppercase">Status</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.productId}>
              <TableCell>{row.productName}</TableCell>
              <TableCell className="text-right tabular-nums">
                {row.required} {row.unitName}
              </TableCell>
              <TableCell className={cn("text-right tabular-nums", row.short > 0 && "text-destructive")}>
                {row.available} {row.unitName}
              </TableCell>
              <TableCell className="text-right">
                {row.short > 0 ? (
                  <span className="text-destructive">Short {row.short} {row.unitName}</span>
                ) : (
                  <span className="text-emerald-600 dark:text-emerald-400">Covered</span>
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

/** Live requirement check inside the order form, as the product, source and quantities change. */
function RequirementsPreview<T extends FieldValues>({ control }: { control: Control<T> }) {
  const watched = useWatch({
    control,
    name: ["productId", "fromBranchId", "quantity", "wastage"] as never,
  }) as unknown as [string, string, number, number] | undefined;
  const [productId, fromBranchId, quantity, wastage] = watched ?? ["", "", 0, 0];
  const rows = materialRequirements(
    productId ?? "",
    fromBranchId ?? "",
    (Number(quantity) || 0) + (Number(wastage) || 0),
  );
  return (
    <div className="grid gap-2">
      <span className="text-sm font-medium">Raw materials required</span>
      <RequirementsTable rows={rows} />
    </div>
  );
}

// ---- Order lifecycle ----

export function startProductionOrder(order: ProductionOrder) {
  productionOrdersStore.update(order.id, { status: "in_progress" });
}

export function cancelProductionOrder(order: ProductionOrder) {
  productionOrdersStore.update(order.id, { status: "cancelled" });
}

/**
 * Draws materials from the source warehouse, then saves the good units into the
 * destination. Returns false and changes nothing when the source is short.
 */
export function completeProductionOrder(order: ProductionOrder): boolean {
  const gross = order.quantity + order.wastage;
  if (materialRequirements(order.productId, order.fromBranchId, gross).some((row) => row.short > 0)) {
    return false;
  }
  const at = new Date().toISOString();
  const recipe = activeRecipeFor(order.productId);
  if (recipe) {
    for (const component of recipe.components) {
      const consumed = round3((component.quantity / recipe.yieldQuantity) * gross);
      postStock(component.productId, order.fromBranchId, -consumed);
      movementsStore.add({
        at,
        type: "production_out",
        productName: component.productName,
        sku: productsStore.get().find((p) => p.id === component.productId)?.sku ?? "",
        quantity: -consumed,
        branchName: order.fromBranchName,
        reference: order.reference,
        staffName: order.staffName,
      });
    }
  }
  postStock(order.productId, order.toBranchId, order.quantity);
  movementsStore.add({
    at,
    type: "production_in",
    productName: order.productName,
    sku: order.sku,
    quantity: order.quantity,
    branchName: order.toBranchName,
    reference: order.reference,
    staffName: order.staffName,
  });
  productionOrdersStore.update(order.id, { status: "completed" });
  return true;
}

export function CompleteOrderDialog({
  order,
  open,
  onOpenChange,
}: {
  order: ProductionOrder;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  // Subscribing keeps the availability column honest while the dialog is open.
  const stock = useCollection(stockStore);
  const rows = React.useMemo(
    () => materialRequirements(order.productId, order.fromBranchId, order.quantity + order.wastage, stock),
    [order, stock],
  );
  const blocked = rows.some((row) => row.short > 0);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={cn("overflow-y-auto", DIALOG_HEIGHTS.default, DIALOG_SIZES.default)}>
        <DialogHeader>
          <DialogTitle>Complete {order.reference}</DialogTitle>
          <DialogDescription>
            {order.quantity} {order.unitName} of {order.productName} into {order.toBranchName}, materials from{" "}
            {order.fromBranchName}.
          </DialogDescription>
        </DialogHeader>
        <RequirementsTable rows={rows} />
        {blocked && (
          <p className="text-sm text-destructive">
            {order.fromBranchName} does not hold enough raw material. Receive stock or pick another source warehouse.
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            disabled={blocked}
            onClick={() => {
              if (completeProductionOrder(order)) {
                toast.success(`${order.reference} completed — materials consumed, finished stock added`);
                onOpenChange(false);
              }
            }}
          >
            Complete order
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---- Forms ----

export function ProductionOrderForm(props: EditableFormProps<ProductionOrder> = {}) {
  const build = (values: {
    productId: string;
    fromBranchId: string;
    toBranchId: string;
    quantity: number;
    wastage: number;
    notes?: string;
  }) => {
    const p = productsStore.get().find((x) => x.id === values.productId);
    const recipe = activeRecipeFor(values.productId);
    const quantity = Number(values.quantity);
    const wastage = Number(values.wastage) || 0;
    return {
      productId: values.productId,
      productName: p?.name ?? "",
      sku: p?.sku ?? "",
      unitName: p?.unitName ?? "",
      fromBranchId: values.fromBranchId,
      fromBranchName: branchesStore.get().find((b) => b.id === values.fromBranchId)?.name ?? "",
      toBranchId: values.toBranchId,
      toBranchName: branchesStore.get().find((b) => b.id === values.toBranchId)?.name ?? "",
      quantity,
      wastage,
      cost: Math.round((recipe?.cost ?? p?.cost ?? 0) * (quantity + wastage) * 100) / 100,
      notes: values.notes ?? "",
    };
  };

  const defaultBranchId = branchesStore.get().find((b) => b.isDefault)?.id ?? "";

  return (
    <FormDialog
      trigger="New production order"
      title="New production order"
      description="A batch that turns raw materials into finished stock."
      submitLabel="Create order"
      successMessage="Production order created"
      collection={productionOrdersStore}
      toRecord={build}
      {...props}
      schema={z.object({
        productId: z.string().min(1, "Pick a product"),
        fromBranchId: z.string().min(1, "Pick the materials warehouse"),
        toBranchId: z.string().min(1, "Pick the finished goods warehouse"),
        quantity: z.coerce.number().positive("Quantity required"),
        wastage: z.coerce.number().min(0, "Cannot be negative").default(0),
        notes: z.string().optional(),
      })}
      defaultValues={{
        fromBranchId: defaultBranchId,
        toBranchId: defaultBranchId,
        wastage: 0,
      }}
      onSubmit={(values) => {
        productionOrdersStore.add({
          ...build(values),
          reference: `MO-${1001 + productionOrdersStore.get().length}`,
          at: new Date().toISOString(),
          status: "draft",
          staffName: "Demo Owner",
        });
      }}
    >
      {({ control }) => (
        <>
          <ProductPickerInput control={control} name="productId" label="Product to make" required purpose="output" />
          <div className="grid grid-cols-2 gap-4">
            <SelectInput
              control={control}
              name="fromBranchId"
              label="Materials from"
              required
              items={branchItems()}
              description="Warehouse the raw materials are drawn from"
            />
            <SelectInput
              control={control}
              name="toBranchId"
              label="Finished goods into"
              required
              items={branchItems()}
              description="Warehouse the finished units are saved into"
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <TextInput
              control={control}
              name="quantity"
              label="Good quantity"
              type="number"
              step="0.01"
              required
              description="Units that enter stock"
            />
            <TextInput
              control={control}
              name="wastage"
              label="Wastage"
              type="number"
              step="0.01"
              description="Lost units; materials are still consumed for them"
            />
          </div>
          <RequirementsPreview control={control} />
          <TextAreaInput control={control} name="notes" label="Notes" placeholder="Batch details, shift, instructions…" />
        </>
      )}
    </FormDialog>
  );
}

export function RecipeForm(props: EditableFormProps<RecipeRow> = {}) {
  const build = (values: {
    productId: string;
    yieldQuantity: number;
    components: { productId: string; quantity: number }[];
  }) => {
    const p = productsStore.get().find((x) => x.id === values.productId);
    const yieldQuantity = Number(values.yieldQuantity);
    const components: RecipeComponent[] = values.components.map((c) => {
      const material = productsStore.get().find((x) => x.id === c.productId);
      return {
        productId: c.productId,
        productName: material?.name ?? "",
        unitName: material?.unitName ?? "",
        quantity: Number(c.quantity),
      };
    });
    const batchCost = components.reduce(
      (sum, c) => sum + c.quantity * (productsStore.get().find((x) => x.id === c.productId)?.cost ?? 0),
      0,
    );
    return {
      productId: values.productId,
      productName: p?.name ?? "",
      sku: p?.sku ?? "",
      unitName: p?.unitName ?? "",
      yieldQuantity,
      components,
      cost: Math.round((batchCost / yieldQuantity) * 100) / 100,
    };
  };

  return (
    <FormDialog
      trigger="New recipe"
      title="New recipe"
      description="The raw materials one batch consumes and how many finished units it yields."
      submitLabel="Create recipe"
      successMessage="Recipe created"
      size="document"
      collection={recipesStore}
      toRecord={build}
      fromRecord={(record) => ({
        components: (record.components as RecipeComponent[]).map((c) => ({
          productId: c.productId,
          quantity: c.quantity,
        })),
      })}
      {...props}
      schema={z.object({
        productId: z.string().min(1, "Pick a product"),
        yieldQuantity: z.coerce.number().positive("Yield must be positive"),
        components: z
          .array(
            z.object({
              productId: z.string().min(1, "Pick a raw material"),
              quantity: z.coerce.number().positive("Must be positive"),
            }),
          )
          .min(1, "Add at least one raw material"),
      })}
      defaultValues={{ yieldQuantity: 1, components: [{ productId: "", quantity: 1 }] }}
      onSubmit={(values) => {
        recipesStore.add({ ...build(values), status: "active" });
      }}
    >
      {({ control }) => (
        <>
          <div className="grid grid-cols-2 gap-4">
            <ProductPickerInput control={control} name="productId" label="Finished product" required purpose="output" />
            <TextInput
              control={control}
              name="yieldQuantity"
              label="Yield per batch"
              type="number"
              step="0.01"
              required
              description="Finished units one batch makes, in the product's own unit"
            />
          </div>
          <RepeatingTableField
            control={control}
            name="components"
            addLabel="Add raw material"
            emptyRow={{ productId: "", quantity: 1 }}
            columns={[
              { key: "productId", header: "Raw material", type: "select", items: materialItems() },
              { key: "quantity", header: "Qty per batch", type: "number", step: "0.01", min: 0, width: "w-32" },
            ]}
          />
        </>
      )}
    </FormDialog>
  );
}
