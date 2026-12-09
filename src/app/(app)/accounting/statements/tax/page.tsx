"use client";

import { PageHeader } from "@/components/layout/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatCurrency } from "@/lib/utils";

const rows = [
  { label: "Sales before tax", value: 3705.51 },
  { label: "Tax collected (15%)", value: 555.83 },
  { label: "Tax paid on purchases", value: 368.8 },
  { label: "Tax payable", value: 187.03, bold: true },
];

export default function Page() {
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Tax Report" description="Tax collected and payable, for the period." />
      <Card className="gap-0 max-w-2xl py-0">
        <CardHeader className="border-b py-4">
          <CardTitle className="text-base">December 2026</CardTitle>
        </CardHeader>
        <CardContent className="divide-y">
          {rows.map((r) => (
            <div key={r.label} className={`flex items-center justify-between py-3 ${r.bold ? "font-semibold" : ""}`}>
              <span className={r.bold ? "" : "text-muted-foreground"}>{r.label}</span>
              <span className="tabular-nums">{formatCurrency(r.value)}</span>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
