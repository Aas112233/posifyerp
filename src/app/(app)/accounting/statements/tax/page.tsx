"use client";

// The tax report, grouped by the shared VAT types each document was issued
// under — not by bare percentages and not by the hardcoded figures this page
// used to print. All aggregation lives in lib/data/tax-report.ts, which scans
// a bounded window and stops with a `truncated` flag; this page only formats.

import * as React from "react";
import { AlertTriangleIcon } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  purchaseInvoicesStore,
  purchaseReturnsStore,
  returnsStore,
  salesStore,
} from "@/lib/data/collections";
import { documentSettings } from "@/lib/data/documents";
import { taxReport, type VatReportGroup } from "@/lib/data/tax-report";
import { useCollection } from "@/lib/data/store";
import { formatCurrency } from "@/lib/utils";

function GroupTable({ groups, empty }: { groups: VatReportGroup[]; empty: string }) {
  return (
    <Table>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead className="text-xs uppercase">VAT type</TableHead>
          <TableHead className="text-right text-xs uppercase">Docs</TableHead>
          <TableHead className="text-right text-xs uppercase">Taxable value</TableHead>
          <TableHead className="text-right text-xs uppercase">VAT</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {groups.length === 0 ? (
          <TableRow>
            <TableCell colSpan={4} className="py-6 text-center text-sm text-muted-foreground">
              {empty}
            </TableCell>
          </TableRow>
        ) : (
          groups.map((g) => (
            <TableRow key={g.key}>
              <TableCell className="py-2">
                <span className="flex items-center gap-2">
                  <span className="font-medium">{g.name}</span>
                  <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] tabular-nums text-muted-foreground">
                    {g.rate}%
                  </span>
                  {g.unclassified && (
                    <span
                      className="rounded-full border border-amber-400/60 px-2 py-0.5 text-[11px] text-amber-600 dark:text-amber-400"
                      title="This document was issued before the VAT master — the rate is real, the type was never recorded."
                    >
                      unclassified
                    </span>
                  )}
                </span>
              </TableCell>
              <TableCell className="py-2 text-right tabular-nums">{g.docs}</TableCell>
              <TableCell className="py-2 text-right tabular-nums">{formatCurrency(g.net)}</TableCell>
              <TableCell className="py-2 text-right tabular-nums font-medium">{formatCurrency(g.tax)}</TableCell>
            </TableRow>
          ))
        )}
      </TableBody>
    </Table>
  );
}

function Line({ label, value, bold }: { label: string; value: number; bold?: boolean }) {
  return (
    <div className={`flex items-center justify-between py-2 ${bold ? "font-semibold" : ""}`}>
      <span className={bold ? "" : "text-muted-foreground"}>{label}</span>
      <span className="tabular-nums">{formatCurrency(value)}</span>
    </div>
  );
}

export default function Page() {
  const settings = documentSettings();
  // Subscribe so creating a sale or invoice re-renders the report; the scan is
  // bounded by the window below and the service's row limit, not by history.
  const sales = useCollection(salesStore);
  const invoices = useCollection(purchaseInvoicesStore);
  const saleReturns = useCollection(returnsStore);
  const purchaseReturns = useCollection(purchaseReturnsStore);

  // Default window: the month the books actually end in, read off the newest
  // document date. Deliberately not new Date() — the clock is refused during
  // client render in this build — and empty on the server, like
  // `postingDayDefault()`, so the browser fills the real period.
  const [range, setRange] = React.useState<{ from: string; to: string } | null>(() => {
    if (typeof window === "undefined") return null;
    const days = [...salesStore.get(), ...purchaseInvoicesStore.get()]
      .map((d) => (d.at ?? "").slice(0, 10))
      .filter((d) => d !== "")
      .sort();
    const last = days[days.length - 1];
    return last ? { from: `${last.slice(0, 7)}-01`, to: last } : null;
  });

  // The arrays are the subscription: any sale or invoice posted re-runs the
  // (bounded) grouping without the component owning a second copy of the maths.
  const report = React.useMemo(
    () =>
      range
        ? taxReport(range.from, range.to, { sales, invoices, saleReturns, purchaseReturns })
        : null,
    [range, sales, invoices, saleReturns, purchaseReturns],
  );

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Tax Report"
        description="VAT collected and paid, grouped by the types from the VAT screen. Each document keeps the type and rate it was issued with, so editing a rate later never rewrites this."
        actions={
          <div className="flex items-end gap-3">
            <div className="grid gap-1">
              <Label htmlFor="taxFrom" className="text-xs text-muted-foreground">From</Label>
              <Input
                id="taxFrom"
                type="date"
                className="h-8 w-40 text-xs"
                value={range?.from ?? ""}
                onChange={(e) => setRange((r) => ({ from: e.target.value, to: r?.to ?? e.target.value }))}
              />
            </div>
            <div className="grid gap-1">
              <Label htmlFor="taxTo" className="text-xs text-muted-foreground">To</Label>
              <Input
                id="taxTo"
                type="date"
                className="h-8 w-40 text-xs"
                value={range?.to ?? ""}
                onChange={(e) => setRange((r) => ({ from: r?.from ?? e.target.value, to: e.target.value }))}
              />
            </div>
          </div>
        }
      />

      {report && (
        <div className="grid max-w-5xl gap-4 lg:grid-cols-3">
          <Card className="gap-0 lg:col-span-2 py-0">
            <CardHeader className="border-b py-4">
              <CardTitle className="text-base">{`${settings.taxLabel} collected on sales`}</CardTitle>
              <CardDescription className="text-xs">
                Sale documents in the window, grouped by their sale VAT type. Voided and fully
                returned sales are excluded; refunds are shown on the right.
              </CardDescription>
            </CardHeader>
            <CardContent className="px-0">
              <GroupTable groups={report.collected} empty="No taxed sales in this window." />
            </CardContent>
          </Card>

          <Card className="gap-0 py-0">
            <CardHeader className="border-b py-4">
              <CardTitle className="text-base">Payable</CardTitle>
            </CardHeader>
            <CardContent className="divide-y px-6">
              <Line label={`${settings.taxLabel} collected`} value={report.totals.collected} />
              <Line label={`${settings.taxLabel} paid on purchases`} value={-report.totals.paid} />
              <Line label="Net payable" value={report.totals.payable} bold />
              <div className="grid gap-1 pt-2 pb-3 text-xs text-muted-foreground">
                <span>
                  Returns in the window: {report.reversals.saleDocs} sale refunds (
                  {formatCurrency(report.reversals.saleRefunded)}) and {report.reversals.purchaseDocs}{" "}
                  purchase credits ({formatCurrency(report.reversals.purchaseCredited)}). The return
                  ledgers move money, not per-type {settings.taxLabel}, so they are listed, not netted.
                </span>
                {report.truncated && (
                  <span className="flex items-center gap-1 text-amber-600 dark:text-amber-400">
                    <AlertTriangleIcon className="size-3.5" />
                    The scan hit its row limit — this window is too wide for live counting and the
                    figures are partial.
                  </span>
                )}
              </div>
            </CardContent>
          </Card>

          <Card className="gap-0 py-0 lg:col-span-3">
            <CardHeader className="border-b py-4">
              <CardTitle className="text-base">{`${settings.taxLabel} paid on purchases`}</CardTitle>
              <CardDescription className="text-xs">
                Purchase invoices in the window, grouped by their purchase VAT type — what is
                claimable as input.
              </CardDescription>
            </CardHeader>
            <CardContent className="px-0">
              <GroupTable groups={report.paid} empty="No taxed purchase invoices in this window." />
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
