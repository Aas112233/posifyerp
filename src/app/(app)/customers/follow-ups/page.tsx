"use client";

import { FollowUpForm } from "@/components/forms/customers-forms";
import { followUpsStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import { DataTablePage, type Column } from "@/components/shared/data-table-page";
import { StatusBadge } from "@/components/shared/status-badge";
import type { FollowUpRow } from "@/types";

const columns: Column<FollowUpRow>[] = [
  { key: "name", header: "Customer", cell: (r) => <span className="font-medium">{r.name}</span>, sortValue: (r) => r.name },
  { key: "note", header: "Follow-up", cell: (r) => <span className="max-w-[280px] truncate">{r.note}</span> },
  { key: "due", header: "Due", align: "right", cell: (r) => r.due },
  { key: "status", header: "Status", align: "right", cell: (r) => <StatusBadge status={r.status} /> },
];

export default function Page() {
  const followUps = useCollection(followUpsStore);
  return (
    <DataTablePage
      title="Follow-ups"
      description="Reminders to call or message customers."
      searchPlaceholder="Search follow-up…"
      searchKeys={(r) => r.name}
      columns={columns}
      rows={followUps}
      collection={followUpsStore}
      action={<FollowUpForm />}
    />
  );
}
