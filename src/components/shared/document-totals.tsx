"use client";

// Running totals for the document forms. Two kinds of discount can apply — one per
// line, and one on the whole document, each of which may be a money amount or a
// percentage — so the arithmetic is not something to hold in your head while typing.
//
// WHAT THIS IS NOT: it used to say "what is previewed here is exactly what gets stored",
// because the client did store it. It no longer does. The server derives every document
// total from its own tables — a purchase invoice is priced by `INVOICE_TOTALS` in SQL, a
// sale by the catalogue — so this strip is a preview of the numbers being typed, and the
// stored figure comes back in the DTO as a decimal string. Nothing here is submitted.

import * as React from "react";
import { useWatch, type Control, type FieldValues, type Path } from "react-hook-form";
import { documentTotals, linesSummary, type DiscountMode } from "@/lib/document-math";
import { formatCurrency } from "@/lib/utils";

type Row = { quantity: number; unitCost: number; discount?: number; discountMode?: DiscountMode };

export function DocumentTotals<T extends FieldValues>({
  control,
  lines,
  discountMode,
  discount,
  taxRate,
  freight,
  taxLabel,
  inclusive,
}: {
  control: Control<T>;
  lines: Path<T>;
  discountMode: Path<T>;
  discount: Path<T>;
  taxRate: Path<T>;
  /** Pass only when the document carries a shipping charge. */
  freight?: Path<T>;
  taxLabel: string;
  inclusive?: boolean;
}) {
  const watched = useWatch({
    control,
    name: [lines, discountMode, discount, taxRate, freight ?? lines] as never,
  }) as unknown as [Row[], DiscountMode, number, number, number | undefined];

  const [lineRows, mode, discountValue, rate, shipping] = watched ?? [];
  const summary = linesSummary(Array.isArray(lineRows) ? lineRows : []);
  const maths = documentTotals({
    subtotal: summary.gross,
    itemDiscount: summary.itemDiscount,
    discountMode: mode,
    discount: discountValue,
    taxRate: rate,
    freight: freight ? shipping : 0,
    inclusive,
  });

  const rows: { label: string; value: number; sign?: "+" | "−" }[] = [
    { label: "Lines total", value: maths.subtotal },
  ];
  if (maths.itemDiscount > 0) rows.push({ label: "Item discounts", value: maths.itemDiscount, sign: "−" });
  if (maths.discount > 0) {
    rows.push({
      label: mode === "percent" ? `Discount (${Number(discountValue) || 0}%)` : "Discount",
      value: maths.discount,
      sign: "−",
    });
  }
  if (freight && maths.freight > 0) rows.push({ label: "Freight", value: maths.freight, sign: "+" });
  rows.push({ label: `${taxLabel} (${Number(rate) || 0}%)`, value: maths.tax, sign: "+" });

  return (
    <div className="grid gap-0.5 rounded-lg border bg-muted/40 px-3 py-2">
      {rows.map((row) => (
        <div key={row.label} className="flex items-center justify-between text-sm">
          <span className="text-muted-foreground">
            {row.label}
            {row.sign && <span className="ml-1 text-xs">{row.sign}</span>}
          </span>
          <span className="tabular-nums">{formatCurrency(row.value)}</span>
        </div>
      ))}
      {inclusive && (
        <p className="text-[11px] text-muted-foreground">
          {taxLabel} is included in the prices, not added to them.
        </p>
      )}
      <div className="mt-1 flex items-center justify-between border-t pt-1 text-sm font-semibold">
        <span>Total</span>
        <span className="tabular-nums">{formatCurrency(maths.total)}</span>
      </div>
    </div>
  );
}
