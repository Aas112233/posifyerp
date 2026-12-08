"use client";

import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { PlusIcon } from "lucide-react";
import { DataTablePage, type Column } from "@/components/shared/data-table-page";
import { StatusBadge } from "@/components/shared/status-badge";
import { sales } from "@/lib/data/mock";
import type { Sale } from "@/types";
import { formatCurrency } from "@/lib/utils";

const columns: Column<Sale>[] = [
  { key: "receiptNo", header: "Receipt", cell: (r) => <span className="font-mono text-xs">{r.receiptNo}</span>, sortValue: (r) => r.receiptNo },
  { key: "at", header: "Date", cell: (r) => new Date(r.at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }), sortValue: (r) => r.at },
  { key: "customer", header: "Customer", cell: (r) => r.customerName, sortValue: (r) => r.customerName },
  { key: "staff", header: "Staff", cell: (r) => r.staffName },
  { key: "branch", header: "Branch", cell: (r) => r.branchName },
  { key: "items", header: "Items", align: "right", cell: (r) => r.items, sortValue: (r) => r.items },
  { key: "method", header: "Method", cell: (r) => r.method },
  { key: "total", header: "Total", align: "right", cell: (r) => <span className="font-medium tabular-nums">{formatCurrency(r.total)}</span>, sortValue: (r) => r.total },
  { key: "status", header: "Status", align: "right", cell: (r) => <StatusBadge status={r.status} /> },
];

export default function Page() {
  return (
    <DataTablePage
      title="All Sales"
      description="Every sale, return and void across your branches."
      searchPlaceholder="Search receipt or customer…"
      searchKeys={(r) => `${r.receiptNo} ${r.customerName} ${r.staffName} ${r.method}`}
      columns={columns}
      rows={sales}
      action={
        <Link href="/pos" className={buttonVariants()}>
          <PlusIcon />
          New sale
        </Link>
      }
    />
  );
}
