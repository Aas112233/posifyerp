"use client";

import { PageHeader } from "@/components/layout/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatCurrency } from "@/lib/utils";

const rows = [
  { label: "Total sales", value: 3705.51, bold: false },
  { label: "Cost of sales", value: -2458.69, bold: false },
  { label: "Gross profit", value: 1246.82, bold: true },
  { label: "Operating expenses", value: -6.05, bold: false },
  { label: "Other income less other expenses", value: -1777.99, bold: false },
  { label: "Net profit", value: -537.22, bold: true, negative: true },
];

export default function Page() {
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Profit & Loss" description="From the 1st to today, for the branches shown." />
      <Card className="gap-0 max-w-2xl py-0">
        <CardHeader className="border-b py-4">
          <CardTitle className="text-base">This month so far</CardTitle>
        </CardHeader>
        <CardContent className="divide-y">
          {rows.map((r) => (
            <div key={r.label} className={`flex items-center justify-between py-3 ${r.bold ? "font-semibold" : ""}`}>
              <span className={r.bold ? "" : "text-muted-foreground"}>{r.label}</span>
              <span className={`tabular-nums ${r.negative ? "text-red-600 dark:text-red-400" : ""}`}>
                {formatCurrency(r.value)}
              </span>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
