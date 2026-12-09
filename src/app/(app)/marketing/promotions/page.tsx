"use client";

import { PromotionForm } from "@/components/forms/marketing-forms";
import { promotionsStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import { DataTablePage, type Column } from "@/components/shared/data-table-page";
import { StatusBadge } from "@/components/shared/status-badge";

type Promo = { id: string; name: string; kind: string; when: string; status: string };

const promos: Promo[] = [
  { id: "pr-1", name: "Happy hour −15%", kind: "Time-based discount", when: "Daily 14:00–16:00", status: "active" },
  { id: "pr-2", name: "Buy 2 get 1 free", kind: "Bundle deal", when: "Bakery items", status: "active" },
  { id: "pr-3", name: "Weekend −10%", kind: "Category discount", when: "Beverages", status: "inactive" },
];

const columns: Column<Promo>[] = [
  { key: "name", header: "Promotion", cell: (r) => <span className="font-medium">{r.name}</span>, sortValue: (r) => r.name },
  { key: "kind", header: "Kind", cell: (r) => r.kind },
  { key: "when", header: "Applies", cell: (r) => r.when },
  { key: "status", header: "Status", align: "right", cell: (r) => <StatusBadge status={r.status} /> },
];

export default function Page() {
  const promos = useCollection(promotionsStore);
  return (
    <DataTablePage
      title="Promotions"
      description="Automatic discounts by time, bundle or category."
      searchPlaceholder="Search promotion…"
      searchKeys={(r) => `${r.name} ${r.kind}`}
      columns={columns}
      rows={promos}
      collection={promotionsStore}
      action={<PromotionForm />}
      editWithForm
    />
  );
}
