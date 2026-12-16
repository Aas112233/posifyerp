"use client";

// Raising a production order: the finished good, how many, and the raw materials that pay for them.
//
// WHY THE LINES ARE NOT SENT THROUGH `parseStockLines`
//   That helper returns signed numbers, which is what an adjustment's `quantityChange` column wants. This
//   document's contract wants the operator's own decimal *text* — the net need and the wastage as two separate
//   stated figures, because the gross is Postgres' arithmetic and not anybody else's. So the shared editor is
//   used for what it is actually good at (picking a product, holding its unit id, refusing a duplicate) and
//   the conversion below keeps the strings intact.
//
// WHY THE OUTPUT IS NOT REDUCED BY WASTAGE
//   The operator states how many they made. Wastage sits on the material that suffered it, so the shelf pays
//   more ingredients for the same declared output. Multiplying the output by a yield as well would count the
//   same loss twice, and it would be invisible on the paper.

import * as React from "react";
import { useWatch, type Control } from "react-hook-form";
import { z } from "zod";

import { FormDialog } from "@/components/shared/form-dialog";
import { FieldGrid, FormSection } from "@/components/shared/form-section";
import { TextAreaInput, TextInput } from "@/components/shared/form-field";
import { StockLineEditor, StockProductSearch, type StockDraftLine } from "@/components/forms/stock-lines";
import type { StockProductRow } from "@/lib/api/inventory";
import { createProductionOrder, type ProductionOrderLineInput } from "@/lib/api/production";
import { useIdempotencyKey } from "@/lib/api/use-idempotency-key"

function localDay(): string {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

const schema = z
  .object({
    quantity: z
      .string()
      .trim()
      .regex(/^\d{1,11}(\.\d{1,3})?$/u, "How many, with up to three decimals."),
    /** Blank means today, which is the server's own default. */
    date: z.string().regex(/^$|^\d{4}-\d{2}-\d{2}$/u, "Use the date picker."),
    note: z.string().trim().max(300),
    backdateReason: z.string().trim().max(300),
  })
  .superRefine((values, context) => {
    // The server's rule, quoted rather than paraphrased. The grant is deliberately not mirrored here: the
    // server tests `inventory.backdate` before it tests the reason, and a browser copy would hide the grant
    // the moment somebody is given it.
    if (values.date !== "" && values.date < localDay() && values.backdateReason.trim().length < 3) {
      context.addIssue({
        code: "custom",
        path: ["backdateReason"],
        message: "Say why this run is dated earlier than today.",
      });
    }
  });

type FormValues = z.infer<typeof schema>;

const DEFAULTS: FormValues = { quantity: "", date: "", note: "", backdateReason: "" };

/** The draft lines as this document's contract wants them: text in, text out, nothing multiplied here. */
function linesForOrder(lines: StockDraftLine[]): ProductionOrderLineInput[] {
  if (lines.length === 0) {
    throw new Error("An order with no materials would put finished goods on the shelf for nothing. Add what it consumes.");
  }
  return lines.map((line) => {
    if (!line.productId) throw new Error("Every material line needs a product.");
    const quantity = line.quantity.trim();
    if (!/^\d{1,11}(\.\d{1,3})?$/.test(quantity) || Number(quantity) <= 0) {
      throw new Error(`${line.productName}: enter a positive quantity, with at most three decimals.`);
    }
    const wastage = (line.wastage ?? "0").trim() || "0";
    if (!/^\d{1,3}(\.\d{1,2})?$/.test(wastage) || Number(wastage) > 100) {
      throw new Error(`${line.productName}: wastage is a percentage up to 100, with at most two decimals.`);
    }
    return {
      productId: line.productId,
      quantity,
      wastagePercent: wastage,
      // "" means the product's base unit, which is what the contract's own default is.
      unitId: line.unitId || null,
    };
  });
}

/**
 * The fields in their own component, because the back-date reason has to watch the date field properly.
 * `useWatch` cannot live inside `FormDialog`'s render-prop: it would attach to the dialog's component and
 * break the first time somebody reorders two children.
 */
function OrderFields({
  control,
  product,
  onPickProduct,
  onClearProduct,
  lines,
  onLinesChange,
}: {
  control: Control<FormValues>;
  product: StockProductRow | null;
  onPickProduct: (product: StockProductRow) => void;
  onClearProduct: () => void;
  lines: StockDraftLine[];
  onLinesChange: (next: StockDraftLine[]) => void;
}) {
  const date = useWatch({ control, name: "date" });
  const [today, setToday] = React.useState("");
  React.useEffect(() => setToday(localDay()), []);
  const backdated = today !== "" && date !== "" && date < today;

  return (
    <>
      <FormSection
        title="What is being made"
        hint="The finished good and how many of them. The quantity is in the product's own base unit, because a run is counted in things made, not in the packaging they will later be sold in."
      >
        {product ? (
          <div className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2">
            <span className="grid min-w-0">
              <span className="truncate text-sm font-medium">{product.name}</span>
              <span className="text-xs text-muted-foreground">
                {[product.sku, product.baseUnitName ? `base unit: ${product.baseUnitName}` : null, product.rawMaterial ? "flagged as a raw material" : null]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </span>
            <button type="button" className="text-xs underline underline-offset-4" onClick={onClearProduct}>
              change
            </button>
          </div>
        ) : (
          <StockProductSearch placeholder="The finished good, by name, SKU or barcode…" onPick={onPickProduct} />
        )}
        <FieldGrid cols={2}>
          <TextInput
            control={control}
            name="quantity"
            label={product?.baseUnitName ? `How many (${product.baseUnitName.toLowerCase()})` : "How many"}
            placeholder="0"
            required
          />
          <TextInput control={control} name="date" label="Made on (blank means today)" type="date" />
        </FieldGrid>
        <TextAreaInput
          control={control}
          name="note"
          label="Note (optional)"
          rows={2}
          placeholder="Two trays, the small loaves, for the Saturday delivery"
        />
        {backdated && (
          <TextAreaInput
            control={control}
            name="backdateReason"
            label="Why it is dated earlier than today"
            required
            rows={2}
            placeholder="Made on the Tuesday, keyed on the Thursday when the paperwork caught up"
            description="A past date also needs the inventory.backdate grant, and the reason is stored on the order."
          />
        )}
      </FormSection>

      <FormSection
        title="What it consumes"
        hint="One line per raw material. The quantity is what the run should absorb; the wastage on that line is the loss on that material — oil in the pan and packaging do not waste at the same rate, so it is never one number for the whole order. Approving the order takes net + wastage off the shelf and puts the finished goods on it, in one step."
      >
        <StockLineEditor
          lines={lines}
          onChange={onLinesChange}
          withWastage
          quantityHeader="Net used"
          searchPlaceholder="Add a raw material by name, SKU or barcode…"
          emptyHint="Nothing on this order yet. An order with no materials would create goods out of nothing, and the server refuses it."
        />
      </FormSection>
    </>
  );
}

export function ProductionOrderForm({ onSaved }: { onSaved?: () => void }) {
  // Both held outside the form, exactly as the adjustment and transfer forms do: the picker hands over a
  // product row and a drafted line list, neither of which survives being flattened into form values.
  const [product, setProduct] = React.useState<StockProductRow | null>(null);
  const [lines, setLines] = React.useState<StockDraftLine[]>([]);
  const key = useIdempotencyKey("production-order");

  return (
    <FormDialog
      trigger="Raise a production order"
      title="Raise a production order"
      description="Say what you are making and what it eats. Filing the order moves nothing: it waits for somebody holding the approval grant, and their approval is the moment the materials leave the shelf and the finished goods arrive on it."
      submitLabel="File the order"
      successMessage="Production order filed"
      size="document"
      schema={schema}
      defaultValues={DEFAULTS}
      onSubmit={async (values) => {
        if (!product) throw new Error("Say which product is being produced.");
        const past = values.date !== "" && values.date < localDay();
        await createProductionOrder(
          {
            productId: product.id,
            quantity: values.quantity.trim(),
            producedOn: values.date || localDay(),
            note: values.note.trim() || undefined,
            // Sent only for a past date, so a stale reason cannot end up explaining the wrong day.
            backdateReason: past ? values.backdateReason.trim() : undefined,
            lines: linesForOrder(lines),
          },
          key.current,
        );
        key.rotate();
        setProduct(null);
        setLines([]);
        onSaved?.();
      }}
    >
      {({ control }) => (
        <OrderFields
          control={control}
          product={product}
          onPickProduct={(picked) => {
            // The finished good cannot also be an ingredient of itself; the contract says the same thing,
            // and refusing the pick beats a 422 after the operator has typed the whole order.
            if (lines.some((line) => line.productId === picked.id)) {
              setLines(lines.filter((line) => line.productId !== picked.id));
            }
            setProduct(picked);
          }}
          onClearProduct={() => setProduct(null)}
          lines={lines}
          onLinesChange={(next) => {
            // And the reverse of the pick rule above: an ingredient line naming the chosen finished good is
            // dropped rather than filed, because a run that eats itself has no answer for how much is left.
            setLines(product ? next.filter((line) => line.productId !== product.id) : next);
          }}
        />
      )}
    </FormDialog>
  );
}
