"use client";

import { DataTablePage, type Column } from "@/components/shared/data-table-page";
import { CustomerForm } from "@/components/forms/customer-form";
import { customersStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import { balanceOf, cardsOfCustomer } from "@/lib/data/gift-cards";
import type { Customer } from "@/types";
import { formatCurrency } from "@/lib/utils";

/**
 * Money sitting on this customer's cards.
 *
 * Deliberately judged on the stored status only. Whether a card is *expired* needs
 * the clock, and this table's columns are built at module scope, where reading the
 * date would bake one moment into the prerendered HTML — see hooks/use-clock.ts.
 * The gift card register is the authority on what can actually be spent today; this
 * column answers "how much of their money is in this shop".
 */
function cardMoney(customerId: string): number {
  return cardsOfCustomer(customerId)
    .filter((card) => card.status === "active")
    .reduce((sum, card) => sum + balanceOf(card.id), 0);
}

const columns: Column<Customer>[] = [
  { key: "name", header: "Customer", cell: (r) => <span className="font-medium">{r.name}</span>, sortValue: (r) => r.name },
  { key: "phone", header: "Phone", cell: (r) => <span className="font-mono text-xs">{r.phone}</span> },
  { key: "group", header: "Group", cell: (r) => r.groupName },
  { key: "visits", header: "Visits", align: "right", cell: (r) => r.visits, sortValue: (r) => r.visits },
  { key: "spent", header: "Total spent", align: "right", cell: (r) => <span className="font-medium tabular-nums">{formatCurrency(r.totalSpent)}</span>, sortValue: (r) => r.totalSpent },
  { key: "due", header: "Due", align: "right", cell: (r) => <span className={r.due > 0 ? "font-medium tabular-nums text-red-600 dark:text-red-400" : "tabular-nums text-muted-foreground"}>{formatCurrency(r.due)}</span>, sortValue: (r) => r.due },
  {
    key: "points",
    header: "Loyalty",
    align: "right",
    // Derived from the points ledger, so it agrees with what the till may spend.
    cell: (r) => <span className="tabular-nums">{r.loyaltyPoints} pt</span>,
    sortValue: (r) => r.loyaltyPoints,
  },
  {
    key: "cards",
    header: "On cards",
    align: "right",
    cell: (r) => {
      const held = cardMoney(r.id);
      return held > 0 ? (
        <span className="font-medium tabular-nums">{formatCurrency(held)}</span>
      ) : (
        <span className="text-muted-foreground">—</span>
      );
    },
    sortValue: (r) => cardMoney(r.id),
  },
];

export default function Page() {
  const customers = useCollection(customersStore);
  return (
    <DataTablePage
      title="All Customers"
      description="Everyone who shops with you, plus dues and loyalty."
      searchPlaceholder="Search customer…"
      searchKeys={(r) => `${r.name} ${r.phone} ${r.email ?? ""} ${r.groupName}`}
      columns={columns}
      rows={customers}
      collection={customersStore}
      action={<CustomerForm />}
      editWithForm
    />
  );
}
