"use client";

import { DataTablePage, type Column } from "@/components/shared/data-table-page";
import { sales } from "@/lib/data/mock";
import { formatCurrency } from "@/lib/utils";

type TillRow = { id: string; name: string; sales: number; total: number };

const columns: Column<TillRow>[] = [
  { key: "name", header: "Cashier", cell: (r) => <span className="font-medium">{r.name}</span>, sortValue: (r) => r.name },
  { key: "sales", header: "Transactions", align: "right", cell: (r) => r.sales, sortValue: (r) => r.sales },
  { key: "total", header: "Net sales", align: "right", cell: (r) => <span className="font-medium tabular-nums">{formatCurrency(r.total)}</span>, sortValue: (r) => r.total },
  { key: "avg", header: "Avg. sale", align: "right", cell: (r) => <span className="tabular-nums">{formatCurrency(r.total / r.sales)}</span> },
];

export default function Page() {
  const byStaff = new Map<string, { sales: number; total: number }>();
  for (const s of sales) {
    const agg = byStaff.get(s.staffName) ?? { sales: 0, total: 0 };
    agg.sales += 1;
    agg.total += s.total;
    byStaff.set(s.staffName, agg);
  }

  return (
    <DataTablePage
      title="Till Reports"
      description="Net sales and transactions per cashier."
      searchPlaceholder="Search cashier…"
      searchKeys={(r) => r.name}
      columns={columns}
      rows={[...byStaff.entries()].map(([name, agg], i) => ({ id: `s-${i}`, name, ...agg }))}
    />
  );
}
