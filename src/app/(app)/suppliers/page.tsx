"use client";

import { DataTablePage, type Column } from "@/components/shared/data-table-page";
import { SupplierForm } from "@/components/forms/supplier-form";
import { suppliersStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import type { Supplier } from "@/types";
import { formatCurrency } from "@/lib/utils";

const columns: Column<Supplier>[] = [
  { key: "name", header: "Supplier", cell: (r) => <span className="font-medium">{r.name}</span>, sortValue: (r) => r.name },
  { key: "phone", header: "Phone", cell: (r) => <span className="font-mono text-xs">{r.phone}</span> },
  { key: "email", header: "Email", cell: (r) => <span className="max-w-[200px] truncate text-muted-foreground">{r.email}</span> },
  { key: "products", header: "Products", align: "right", cell: (r) => r.productCount, sortValue: (r) => r.productCount },
  { key: "balance", header: "Balance", align: "right", cell: (r) => <span className="font-medium tabular-nums">{formatCurrency(r.balance)}</span>, sortValue: (r) => r.balance },
  { key: "overdue", header: "Overdue", align: "right", cell: (r) => <span className={r.overdueBalance > 0 ? "font-medium tabular-nums text-red-600 dark:text-red-400" : "tabular-nums text-muted-foreground"}>{formatCurrency(r.overdueBalance)}</span> },
];

export default function Page() {
  const suppliers = useCollection(suppliersStore);
  return (
    <DataTablePage
      title="Suppliers"
      description="Who you buy from and what you owe them."
      searchPlaceholder="Search supplier…"
      searchKeys={(r) => `${r.name} ${r.email} ${r.phone}`}
      columns={columns}
      rows={suppliers}
      collection={suppliersStore}
      action={<SupplierForm />}
      editWithForm
    />
  );
}
