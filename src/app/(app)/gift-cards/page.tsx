"use client";

import { GiftCardForm } from "@/components/forms/customers-forms";
import { giftCardsStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import { DataTablePage, type Column } from "@/components/shared/data-table-page";
import { StatusBadge } from "@/components/shared/status-badge";

type GiftCard = { id: string; code: string; balance: number; issuedTo: string; status: string };

const cards: GiftCard[] = [
  { id: "gc-1", code: "GC-8842-1001", balance: 50, issuedTo: "Walk-in Customer", status: "active" },
  { id: "gc-2", code: "GC-8842-1002", balance: 12.5, issuedTo: "Rahel Gebre", status: "active" },
  { id: "gc-3", code: "GC-8842-1003", balance: 0, issuedTo: "Amara Alemu", status: "inactive" },
];

const columns: Column<GiftCard>[] = [
  { key: "code", header: "Card", cell: (r) => <span className="font-mono text-sm font-medium">{r.code}</span>, sortValue: (r) => r.code },
  { key: "issuedTo", header: "Issued to", cell: (r) => r.issuedTo },
  { key: "balance", header: "Balance", align: "right", cell: (r) => <span className="font-medium tabular-nums">{r.balance.toFixed(2)}</span>, sortValue: (r) => r.balance },
  { key: "status", header: "Status", align: "right", cell: (r) => <StatusBadge status={r.status} /> },
];

export default function Page() {
  const cards = useCollection(giftCardsStore);
  return (
    <DataTablePage
      title="Gift Cards"
      description="Stored-value cards issued and redeemed at the till."
      searchPlaceholder="Search card…"
      searchKeys={(r) => `${r.code} ${r.issuedTo}`}
      columns={columns}
      rows={cards}
      collection={giftCardsStore}
      action={<GiftCardForm />}
      editWithForm
    />
  );
}
