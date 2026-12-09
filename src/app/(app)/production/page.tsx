"use client";

import * as React from "react";
import { BanIcon, CheckIcon, PlayIcon } from "lucide-react";
import { toast } from "sonner";
import {
  CompleteOrderDialog,
  ProductionOrderForm,
  cancelProductionOrder,
  startProductionOrder,
} from "@/components/forms/production-forms";
import { productionOrdersStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import { DataTablePage, type Column } from "@/components/shared/data-table-page";
import { StatusBadge } from "@/components/shared/status-badge";
import { formatCurrency } from "@/lib/utils";
import type { ProductionOrder } from "@/types";

const columns: Column<ProductionOrder>[] = [
  { key: "ref", header: "Order", cell: (r) => <span className="font-mono text-xs font-medium">{r.reference}</span>, sortValue: (r) => r.reference },
  { key: "at", header: "Date", cell: (r) => new Date(r.at).toLocaleDateString("en-US", { month: "short", day: "numeric" }), sortValue: (r) => r.at },
  { key: "product", header: "Product", cell: (r) => <span className="max-w-[220px] truncate">{r.productName}</span>, sortValue: (r) => r.productName },
  { key: "qty", header: "Good qty", align: "right", cell: (r) => <span className="tabular-nums">{r.quantity} <span className="text-xs text-muted-foreground">{r.unitName}</span></span>, sortValue: (r) => r.quantity },
  { key: "wastage", header: "Wastage", align: "right", cell: (r) => <span className="tabular-nums text-muted-foreground">{r.wastage}</span>, sortValue: (r) => r.wastage },
  { key: "from", header: "Materials from", cell: (r) => r.fromBranchName },
  { key: "to", header: "Finished into", cell: (r) => r.toBranchName },
  { key: "cost", header: "Material cost", align: "right", cell: (r) => <span className="font-medium tabular-nums">{formatCurrency(r.cost)}</span>, sortValue: (r) => r.cost },
  { key: "status", header: "Status", align: "right", cell: (r) => <StatusBadge status={r.status} /> },
];

export default function Page() {
  const rows = useCollection(productionOrdersStore);
  const [completing, setCompleting] = React.useState<ProductionOrder | null>(null);

  return (
    <>
      <DataTablePage
        title="Production Orders"
        description="Batches that turn raw materials into finished stock."
        searchPlaceholder="Search order or product…"
        searchKeys={(r) => `${r.reference} ${r.productName} ${r.fromBranchName} ${r.toBranchName}`}
        columns={columns}
        rows={rows}
        collection={productionOrdersStore}
        action={<ProductionOrderForm />}
        editWithForm
        rowLabel={(r) => r.reference}
        rowActions={(r) => [
          {
            label: "Start",
            icon: PlayIcon,
            disabled: r.status !== "draft",
            onClick: (row) => {
              startProductionOrder(row);
              toast.success(`${row.reference} started`);
            },
          },
          {
            label: "Complete",
            icon: CheckIcon,
            disabled: r.status === "completed" || r.status === "cancelled",
            onClick: (row) => setCompleting(row),
          },
          {
            label: "Cancel",
            icon: BanIcon,
            destructive: true,
            disabled: r.status === "completed" || r.status === "cancelled",
            onClick: (row) => {
              cancelProductionOrder(row);
              toast(`${row.reference} cancelled`);
            },
          },
        ]}
      />
      {completing && (
        <CompleteOrderDialog
          order={completing}
          open
          onOpenChange={(next) => {
            if (!next) setCompleting(null);
          }}
        />
      )}
    </>
  );
}
