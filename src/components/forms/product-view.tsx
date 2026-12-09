"use client";

// Read-only twin of the product form: same tabs, same column labels, values
// instead of inputs. Everything comes from product-fields, so the view cannot
// fall out of step with create/edit.

import * as React from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DIALOG_HEIGHTS, DIALOG_SIZES } from "@/components/shared/dialog-sizes";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { TableColumn } from "@/components/shared/repeating-table-field";
import { SectionIntro } from "@/components/forms/product-section";
import {
  PRODUCT_TABS,
  channelColumns,
  defaultsFor,
  taxCategories,
  thresholdColumns,
  unitColumns,
} from "@/components/forms/product-fields";
import type { Product } from "@/types";
import { cn, formatCurrency } from "@/lib/utils";

function formatCell(col: TableColumn, value: unknown): string {
  if (typeof value === "number") {
    if (col.format === "currency") return formatCurrency(value);
    if (col.format === "percent") return `${value}%`;
    return String(value);
  }
  const text = typeof value === "string" ? value.trim() : "";
  return text === "" ? "—" : text;
}

function ReadOnlyTable({
  columns,
  rows,
  emptyHint,
}: {
  columns: TableColumn[];
  rows: readonly object[];
  emptyHint: string;
}) {
  if (rows.length === 0) {
    return (
      <p className="rounded-lg border border-dashed px-3 py-6 text-center text-sm text-muted-foreground">
        {emptyHint}
      </p>
    );
  }

  return (
    <div className="rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            {columns.map((col) => (
              <TableHead
                key={col.key}
                className={cn(
                  "text-xs tracking-wide text-muted-foreground uppercase",
                  col.width,
                )}
              >
                {col.header}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row, i) => (
            <TableRow key={i}>
              {columns.map((col) => (
                <TableCell key={col.key} className="tabular-nums">
                  {formatCell(col, (row as Record<string, unknown>)[col.key])}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function Meta({ label, value }: { label: string; value?: string }) {
  const text = value?.trim();
  return (
    <div className="grid gap-0.5">
      <span className="text-xs tracking-wide text-muted-foreground uppercase">{label}</span>
      <span className="text-sm">{text ? text : "—"}</span>
    </div>
  );
}

export function ProductView({
  product,
  open,
  onOpenChange,
}: {
  product: Product;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  // defaultsFor also back-fills the tables from flat fields, so catalog rows
  // that predate the tabs still show their real numbers here.
  const model = defaultsFor(product);
  const taxLabel =
    taxCategories.find((t) => t.value === model.taxCategory)?.label ?? model.taxCategory;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className={cn("overflow-y-auto", DIALOG_HEIGHTS.grid, DIALOG_SIZES.grid)}
      >
        <DialogHeader>
          <DialogTitle>{product.name}</DialogTitle>
          <DialogDescription>
            {product.sku} · {product.categoryName} · {product.brandName}
          </DialogDescription>
        </DialogHeader>

        <Tabs className="min-w-0">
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
              <Meta label="Product name" value={model.name} />
              <Meta label="Product name (second language)" value={model.nameAlt} />
              <Meta label="Product category" value={product.categoryName} />
              <Meta label="Brand" value={product.brandName} />
            </div>
            <Meta label="Product description" value={model.description} />
            <Meta label="SKU" value={model.sku} />
            <div className="grid grid-cols-2 gap-4">
              <Meta label="Saleable" value={model.saleable ? "Yes" : "No"} />
              <Meta label="Purchasable" value={model.purchasable ? "Yes" : "No"} />
              <Meta label="Status" value={model.active ? "Active" : "Archived"} />
            </div>
          </TabsContent>

          <TabsContent value="units" className="grid gap-4 pt-4">
            <SectionIntro tab="units" />
            <ReadOnlyTable columns={unitColumns} rows={model.productUnits} emptyHint="No units recorded." />
          </TabsContent>

          <TabsContent value="price" className="grid gap-4 pt-4">
            <SectionIntro tab="price" />
            <ReadOnlyTable
              columns={channelColumns}
              rows={model.productUnits}
              emptyHint="No price channels recorded."
            />
          </TabsContent>

          <TabsContent value="tax" className="grid gap-4 pt-4">
            <SectionIntro tab="tax" />
            <div className="grid grid-cols-2 gap-4">
              <Meta label="Tax category" value={taxLabel} />
              <Meta label="Tax rate" value={`${model.taxRate}%`} />
              <Meta label="Prices include tax" value={model.taxInclusive ? "Yes" : "No"} />
              <Meta label="Tax exempt" value={model.taxExempt ? "Yes" : "No"} />
            </div>
          </TabsContent>

          <TabsContent value="threshold" className="grid gap-4 pt-4">
            <SectionIntro tab="threshold" />
            <ReadOnlyTable
              columns={thresholdColumns}
              rows={model.productUnits}
              emptyHint="No thresholds recorded."
            />
          </TabsContent>
        </Tabs>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange?.(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
