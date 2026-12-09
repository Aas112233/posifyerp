"use client";

import { CustomerGroupForm } from "@/components/forms/customers-forms";
import { customerGroupsStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import { DataTablePage, type Column } from "@/components/shared/data-table-page";
import type { Customer } from "@/types";

const columns: Column<{ id: string; groupName: string; count: number; limit: number }>[] = [
  { key: "name", header: "Group", cell: (r) => <span className="font-medium">{r.groupName}</span> },
  { key: "members", header: "Customers", align: "right", cell: (r) => r.count },
  { key: "limit", header: "Default credit limit", align: "right", cell: (r) => (r.limit ? `${r.limit}` : "—") },
];

export default function Page() {
  const groups = useCollection(customerGroupsStore);
  return (
    <DataTablePage
      title="Customer Groups"
      description="Segments like Regular, Wholesale and VIP."
      searchPlaceholder="Search group…"
      searchKeys={(r) => r.groupName}
      columns={columns}
      rows={groups}
      collection={customerGroupsStore}
      action={<CustomerGroupForm />}
      editWithForm
    />
  );
}
