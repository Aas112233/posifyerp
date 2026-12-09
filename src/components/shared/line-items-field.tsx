"use client";

// Repeating line-item editor used by purchase orders and quotations.
// `name` points at a FieldValues array of { productId, quantity, unitCost }.
// The product cell is the shared searchable picker, so a line can be added by
// typing a name, an SKU or a scanned barcode.

import * as React from "react";
import {
  Controller,
  useFieldArray,
  useWatch,
  type Control,
  type FieldValues,
  type Path,
  type UseFormSetValue,
} from "react-hook-form";
import { PlusIcon, Trash2Icon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ProductBrowserButton, ProductCombobox } from "@/components/shared/product-picker";
import { productsStore } from "@/lib/data/collections";
import { lineTotal } from "@/lib/data/documents";
import type { ProductPurpose } from "@/lib/data/product-search";

// One template for the header and the rows, so the columns can never drift apart.
// #, product, qty, price, discount (value + flat/percent switch), total, remove.
const LINE_COLUMNS = "grid grid-cols-[28px_1fr_64px_96px_132px_88px_32px] gap-2";

type WatchedLine = {
  productId?: string;
  quantity?: number;
  unitCost?: number;
  discount?: number;
  discountMode?: "amount" | "percent";
};

export function LineItemsField<T extends FieldValues>({
  control,
  name,
  purpose = "purchase",
  unitLabel = "Unit",
  setValue,
}: {
  control: Control<T>;
  name: Path<T>;
  /** Sale hides non-saleable items, purchase non-purchasable ones. */
  purpose?: ProductPurpose;
  /** What the price column is called: "Unit" on a quote, "Cost" on an order. */
  unitLabel?: string;
  /** From the host form; lets picking a product auto-fill the price cell. */
  setValue?: UseFormSetValue<T>;
}) {
  const { fields, append, remove } = useFieldArray({ control, name: name as never });
  // Live values so each line's total reads as you type, the way a paper document does.
  const watchedLines = (useWatch({ control, name: name as never }) ?? []) as WatchedLine[];

  const findProduct = (id?: string) => productsStore.get().find((item) => item.id === id);
  const priceOf = (product: { cost?: number; price?: number } | undefined) =>
    product ? (purpose === "purchase" ? product.cost : product.price) : undefined;

  // Bulk add from the catalog browser: one line per chosen product, priced from
  // the record so a PO line starts at cost and a quotation line at price.
  function addMany(productIds: string[]) {
    for (const id of productIds) {
      append({
        productId: id,
        quantity: 1,
        unitCost: priceOf(findProduct(id)) ?? 0,
        discount: 0,
        discountMode: "amount",
      } as never);
    }
  }

  /**
   * Picking a product fills the empty price cell with its catalog price/cost.
   * Re-picking a different product also updates a price that is still the
   * previous product's auto price — a hand-typed price is never overwritten.
   */
  function onProductChange(index: number, id: string) {
    const previous = watchedLines[index];
    const current = Number(previous?.unitCost) || 0;
    const previousAuto = priceOf(findProduct(previous?.productId)) ?? -1;
    const auto = priceOf(findProduct(id));
    if (setValue && id && auto !== undefined && (current === 0 || current === previousAuto)) {
      setValue(`${name}.${index}.unitCost` as never, auto as never);
    }
  }

  return (
    <div className="grid gap-2">
      <div className={`${LINE_COLUMNS} px-1 text-[11px] text-muted-foreground`}>
        <span>#</span>
        <span>Product</span>
        <span>Qty</span>
        <span>{unitLabel}</span>
        <span>Disc.</span>
        <span className="text-right">Total</span>
        <span />
      </div>
      {fields.map((field, index) => {
        const watched = watchedLines[index];
        const total = lineTotal({
          quantity: Number(watched?.quantity) || 1,
          unitCost: Number(watched?.unitCost) || 0,
          discount: Number(watched?.discount) || 0,
          discountMode: watched?.discountMode === "percent" ? "percent" : "amount",
        });
        return (
        <div key={field.id} className={`${LINE_COLUMNS} items-end`}>
          {/* Numbered because a document line is what a customer or supplier
              quotes back when querying it — "line 3 is wrong", not "the second
              row". */}
          <span className="flex h-8 items-center text-xs tabular-nums text-muted-foreground">
            {index + 1}
          </span>
          <Controller
            control={control}
            name={`${name}.${index}.productId` as never}
            render={({ field: product, fieldState }) => (
              <ProductCombobox
                purpose={purpose}
                value={(product.value as string) ?? ""}
                invalid={fieldState.invalid}
                onChange={(id) => {
                  product.onChange(id);
                  onProductChange(index, id);
                  product.onBlur();
                }}
                onBlur={product.onBlur}
              />
            )}
          />
          <Controller
            control={control}
            name={`${name}.${index}.quantity` as never}
            render={({ field: quantity }) => (
              <Input
                type="number"
                min={1}
                className="h-8"
                value={(quantity.value as number) ?? 1}
                onChange={(event) => quantity.onChange(Number(event.target.value) || 1)}
              />
            )}
          />
          <Controller
            control={control}
            name={`${name}.${index}.unitCost` as never}
            render={({ field: cost }) => (
              <Input
                type="number"
                step="0.01"
                min={0}
                className="h-8"
                placeholder="0.00"
                value={(cost.value as number) ?? ""}
                onChange={(event) =>
                  cost.onChange(event.target.value === "" ? 0 : Number(event.target.value))
                }
              />
            )}
          />
          {/* Item-wise discount: a money amount off this line, or a percentage of
              it, switched by the small button next to the field. */}
          <Controller
            control={control}
            name={`${name}.${index}.discount` as never}
            render={({ field: discount }) => (
              <div className="flex items-center gap-1">
                <Input
                  type="number"
                  step="0.01"
                  min={0}
                  className="h-8"
                  placeholder="0"
                  aria-label={`Discount for line ${index + 1}`}
                  value={(discount.value as number) ?? ""}
                  onChange={(event) =>
                    discount.onChange(event.target.value === "" ? 0 : Number(event.target.value))
                  }
                />
                <Controller
                  control={control}
                  name={`${name}.${index}.discountMode` as never}
                  render={({ field: mode }) => (
                    <Button
                      type="button"
                      variant={mode.value === "percent" ? "secondary" : "outline"}
                      size="icon-sm"
                      className="h-8 shrink-0 text-[11px] font-medium"
                      title="Switch this line between a money amount and a percentage"
                      onClick={() => mode.onChange(mode.value === "percent" ? "amount" : "percent")}
                    >
                      {mode.value === "percent" ? "%" : "amt"}
                    </Button>
                  )}
                />
              </div>
            )}
          />
          {/* Net of this line's own discount, before document-level discount and tax. */}
          <span className="flex h-8 items-center justify-end text-sm tabular-nums">
            {total.net.toFixed(2)}
          </span>
          {fields.length > 1 ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="h-8 text-muted-foreground"
              aria-label={`Remove line ${index + 1}`}
              onClick={() => remove(index)}
            >
              <Trash2Icon className="size-3.5" />
            </Button>
          ) : (
            <span />
          )}
        </div>
        );
      })}
      <div className="flex gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() =>
            append({ productId: "", quantity: 1, unitCost: 0, discount: 0, discountMode: "amount" } as never)
          }
        >
          <PlusIcon className="size-3.5" />
          Add line
        </Button>
        <ProductBrowserButton purpose={purpose} onAdd={addMany} />
      </div>
    </div>
  );
}
