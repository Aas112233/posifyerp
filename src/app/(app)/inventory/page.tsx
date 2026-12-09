"use client";

import * as React from "react";
import { ShieldAlertIcon, ShieldCheckIcon } from "lucide-react";
import { DataTablePage, type Column } from "@/components/shared/data-table-page";
import { StatusBadge } from "@/components/shared/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { stockStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import { auditInventory, type Discrepancy } from "@/lib/data/inventory";
import { cn } from "@/lib/utils";
import type { StockItem } from "@/types";

const columns: Column<StockItem>[] = [
  { key: "name", header: "Product", cell: (r) => <span className="font-medium">{r.productName}</span>, sortValue: (r) => r.productName },
  { key: "sku", header: "SKU", cell: (r) => <span className="font-mono text-xs">{r.sku}</span>, sortValue: (r) => r.sku },
  { key: "branch", header: "Branch", cell: (r) => r.branchName },
  { key: "onHand", header: "On hand", align: "right", cell: (r) => <span className={cn("font-medium tabular-nums", r.onHand < 0 && "text-red-600 dark:text-red-400")}>{r.onHand}</span>, sortValue: (r) => r.onHand },
  { key: "reserved", header: "Reserved", align: "right", cell: (r) => <span className="tabular-nums text-muted-foreground">{r.reserved}</span> },
  { key: "incoming", header: "Incoming", align: "right", cell: (r) => <span className="tabular-nums">{r.incoming}</span> },
  { key: "reorder", header: "Reorder at", align: "right", cell: (r) => <span className="tabular-nums text-muted-foreground">{r.reorderPoint}</span> },
  { key: "status", header: "Status", align: "right", cell: (r) => <StatusBadge status={r.status} /> },
];

/**
 * Integrity readout over the live stores. The forms refuse changes that would
 * break an invariant, but edits through tables (and history older than the
 * rules) can still disagree — this lists every discrepancy instead of hiding
 * it. On purpose it runs WHEN ASKED, not on every store change: a check whose
 * cost is one pass over the stock table plus a movement window must never be
 * something a render loop triggers by itself, and in the real backend this
 * whole panel reads the results of a scheduled job instead of computing them.
 */
function IntegritySummary() {
  const [issues, setIssues] = React.useState<Discrepancy[] | null>(null);
  const [busy, setBusy] = React.useState(false);
  const errors = issues?.filter((i) => i.severity === "error").length ?? 0;

  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border px-4 py-3",
        issues === null
          ? "border-border bg-card"
          : errors
            ? "border-red-200 bg-red-50/60 dark:bg-red-950/20"
            : "border-emerald-200 bg-emerald-50/60 dark:bg-emerald-950/20",
      )}
    >
      <div className="flex items-center gap-2">
        {issues === null ? (
          <ShieldCheckIcon className="size-4 text-muted-foreground" />
        ) : errors ? (
          <ShieldAlertIcon className="size-4 text-red-600 dark:text-red-400" />
        ) : (
          <ShieldCheckIcon className="size-4 text-emerald-600 dark:text-emerald-400" />
        )}
        <span className="text-sm font-medium">
          {issues === null
            ? "Integrity check not run yet"
            : issues.length === 0
              ? "Inventory integrity checks pass"
              : `${issues.length} integrity ${issues.length === 1 ? "issue" : "issues"}${errors ? ` · ${errors} need fixing` : ""}`}
        </span>
      </div>
      <Button
        size="sm"
        variant="outline"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          // Yield a frame so the button visibly responds before the scan runs;
          // on a big dataset this job belongs on the server anyway.
          setTimeout(() => {
            setIssues(auditInventory());
            setBusy(false);
          }, 0);
        }}
      >
        {busy ? "Checking…" : "Run integrity check"}
      </Button>
      {issues?.slice(0, 4).map((issue) => (
        <Badge key={issue.id} variant={issue.severity === "error" ? "destructive" : "warning"} className="max-w-full justify-start text-[11px] font-normal">
          <span className="capitalize">{issue.area}:</span>&nbsp;{issue.message}
        </Badge>
      ))}
      {issues && issues.length > 4 && <span className="text-xs text-muted-foreground">+{issues.length - 4} more</span>}
    </div>
  );
}

export default function Page() {
  // Live store, not the frozen mock: the table follows every posted change.
  const rows = useCollection(stockStore);
  return (
    <DataTablePage
      title="Stock"
      description="On-hand quantities by branch, with incoming stock."
      searchPlaceholder="Search product or SKU…"
      searchKeys={(r) => `${r.productName} ${r.sku} ${r.branchName}`}
      columns={columns}
      rows={rows}
      summary={<IntegritySummary />}
      primaryAction={{ label: "Adjust stock" }}
    />
  );
}
