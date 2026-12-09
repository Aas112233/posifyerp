"use client";

import { CheckIcon, XIcon } from "lucide-react";
import { toast } from "sonner";
import { DataTablePage, type Column } from "@/components/shared/data-table-page";
import { StatusBadge } from "@/components/shared/status-badge";
import { approvalQueue, type ApprovalItem } from "@/lib/data/hr";
import { claimsStore, leaveStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";

const columns: Column<ApprovalItem>[] = [
  { key: "kind", header: "Kind", cell: (r) => <span className="font-medium">{r.kind}</span>, sortValue: (r) => r.kind },
  { key: "who", header: "From", cell: (r) => r.who, sortValue: (r) => r.who },
  {
    key: "what",
    header: "What",
    cell: (r) => (
      <span className="grid">
        <span className="max-w-[320px] truncate">{r.what}</span>
        {r.asked && <span className="max-w-[320px] truncate text-xs text-muted-foreground">{r.asked}</span>}
      </span>
    ),
  },
  { key: "status", header: "Status", align: "right", cell: (r) => <StatusBadge status={r.status} /> },
];

export default function Page() {
  // Subscribing to both collections is what makes the queue live: a request typed
  // a moment ago appears, and deciding one takes it out and shows it as decided on
  // its own screen. Nothing here is a copy of a static list.
  useCollection(leaveStore);
  useCollection(claimsStore);
  const items = approvalQueue();

  return (
    <DataTablePage
      title="Approvals"
      description={
        items.length
          ? `${items.length} request${items.length === 1 ? "" : "s"} waiting for a decision.`
          : "Nothing is waiting for a decision."
      }
      searchPlaceholder="Search approval…"
      searchKeys={(r) => `${r.kind} ${r.who} ${r.what}`}
      columns={columns}
      rows={items}
      // Built per row, so the menu can differ by request later (a claim will offer
      // "Reimburse" once it is approved) without the page knowing about it.
      rowActions={(row) => [
        {
          label: "Approve",
          icon: CheckIcon,
          onClick: () => {
            row.decide("approved");
            toast.success(`${row.kind} approved for ${row.who}`);
          },
        },
        {
          label: "Decline",
          icon: XIcon,
          destructive: true,
          onClick: () => {
            row.decide("declined", "Declined from the approvals queue");
            toast.success(`${row.kind} declined for ${row.who}`);
          },
        },
      ]}
    />
  );
}
