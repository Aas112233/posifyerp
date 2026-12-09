"use client";

// The price-channel master. A channel is a list price the shop can sell at — walk-in
// retail, wholesale, staff, a VIP list. Products carry a price per channel they are
// priced in, customers carry the one channel they buy at, and the till asks
// lib/data/pricing.ts which price applies. Nothing here decides a price on its own.

import { BadgePercentIcon } from "lucide-react";
import { DataTablePage, type Column } from "@/components/shared/data-table-page";
import { StatusBadge } from "@/components/shared/status-badge";
import { PriceChannelForm } from "@/components/forms/price-channel-forms";
import { customersStore, priceChannelsStore, productsStore } from "@/lib/data/collections";
import { findUsages } from "@/lib/data/relations";
import { useCollection } from "@/lib/data/store";
import { formatNumber } from "@/lib/utils";
import type { Customer, PriceChannelRow, Product } from "@/types";

/**
 * How much of the shop hangs on each channel.
 *
 * One pass over the products and one over the customers, whatever the number of
 * channels — the naive version (filter per row) is channels × products and would
 * grow with the catalog. Both inputs are already this screen's reactive rows, so
 * this costs nothing extra to read; the SQL version is two grouped counts.
 */
function usageCounts(products: Product[], customers: Customer[]) {
  const priced = new Map<string, number>();
  for (const product of products) {
    for (const code of new Set((product.priceChannels ?? []).map((entry) => entry.channelCode))) {
      priced.set(code, (priced.get(code) ?? 0) + 1);
    }
  }
  const buying = new Map<string, number>();
  for (const customer of customers) {
    if (customer.priceChannel) buying.set(customer.priceChannel, (buying.get(customer.priceChannel) ?? 0) + 1);
  }
  return { priced, buying };
}

type Counts = ReturnType<typeof usageCounts>;

function buildColumns(counts: Counts): Column<PriceChannelRow>[] {
  return [
    {
      key: "name",
      header: "Price channel",
      cell: (r) => (
        <span className="flex items-center gap-2">
          <span className="font-medium">{r.name}</span>
          <span className="rounded-full bg-muted px-2 py-0.5 font-mono text-[11px] text-muted-foreground">
            {r.code}
          </span>
          {r.isDefault && (
            <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[11px] text-primary">
              <BadgePercentIcon className="size-3" />
              base sale price
            </span>
          )}
        </span>
      ),
      sortValue: (r) => r.name,
    },
    {
      key: "note",
      header: "Note",
      cell: (r) => r.note || <span className="text-xs text-muted-foreground">—</span>,
    },
    {
      key: "priced",
      header: "Products priced",
      align: "right",
      cell: (r) => <span className="tabular-nums">{formatNumber(counts.priced.get(r.code) ?? 0)}</span>,
      sortValue: (r) => counts.priced.get(r.code) ?? 0,
    },
    {
      key: "buying",
      header: "Customers on it",
      align: "right",
      cell: (r) => <span className="tabular-nums">{formatNumber(counts.buying.get(r.code) ?? 0)}</span>,
      sortValue: (r) => counts.buying.get(r.code) ?? 0,
    },
    {
      key: "status",
      header: "Status",
      cell: (r) => <StatusBadge status={r.status} />,
    },
  ];
}

export default function Page() {
  const channels = useCollection(priceChannelsStore);
  // Reactive, so the counts move when a product is priced or a customer reassigned
  // somewhere else in the app.
  const products = useCollection(productsStore);
  const customers = useCollection(customersStore);
  const counts = usageCounts(products, customers);

  return (
    <DataTablePage
      title="Price channels"
      description="The list prices you sell at. Products carry a price for each list they are on, a customer is assigned to one list, and the till charges that price when the customer is on the sale. Anyone without a list pays the base sale price."
      searchPlaceholder="Search channel…"
      searchKeys={(r) => `${r.name} ${r.code} ${r.note ?? ""}`}
      columns={buildColumns(counts)}
      rows={channels}
      collection={priceChannelsStore}
      rowLabel={(r) => r.name}
      action={<PriceChannelForm />}
      // Retiring a channel is allowed with rows still pointing at it — that is what
      // retirement means here — but the base sale price cannot be deleted out from
      // under the catalog, and a list with customers or product prices on it cannot
      // vanish.
      getUsages={(row) =>
        row.isDefault
          ? [{ group: "base sale price", count: 1 }, ...findUsages(priceChannelsStore, row)]
          : findUsages(priceChannelsStore, row)
      }
      editWithForm
    />
  );
}
