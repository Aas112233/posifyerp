"use client";

// Gift cards, as money rather than as a list of balances.
//
// Nothing on this screen can type a balance. Every column is read from the card's
// own ledger, and the only ways in are the five operations that write an entry:
// issue, top up, adjust, transfer, void. A row therefore always answers the two
// questions a dispute is actually about — how much is left, and who moved it last.

import * as React from "react";
import { toast } from "sonner";
import { SnowflakeIcon, SunIcon } from "lucide-react";
import { DataTablePage, type Column } from "@/components/shared/data-table-page";
import { StatusBadge } from "@/components/shared/status-badge";
import {
  AdjustGiftCardForm,
  GiftCardForm,
  ReloadGiftCardForm,
  TransferGiftCardForm,
  VoidGiftCardForm,
} from "@/components/forms/customers-forms";
import {
  balanceOf,
  effectiveStatus,
  freezeGiftCard,
  giftCardLiability,
  giftCardStore,
  thawGiftCard,
  txnsOf,
} from "@/lib/data/gift-cards";
import { useCollection } from "@/lib/data/store";
import { useClock } from "@/hooks/use-clock";
import type { GiftCard } from "@/types";
import { formatCurrency } from "@/lib/utils";

const TABS = [
  { value: "all", label: "All" },
  { value: "active", label: "Spendable" },
  { value: "exhausted", label: "Empty" },
  { value: "expired", label: "Expired" },
  { value: "frozen", label: "Frozen" },
  { value: "voided", label: "Voided" },
] as const;

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString() : "never");

/**
 * Built per render because expiry has to be judged against a clock the browser
 * supplies; reading the date at module scope would bake one moment into the
 * prerendered HTML. See hooks/use-clock.ts.
 */
const cardColumns = (now: Date | null): Column<GiftCard>[] => [
  {
    key: "code",
    header: "Card",
    cell: (r) => <span className="font-mono text-sm font-medium">{r.code}</span>,
    sortValue: (r) => r.code,
  },
  {
    key: "customerName",
    header: "Holder",
    cell: (r) => (r.customerId ? r.customerName : <span className="text-muted-foreground">{r.customerName}</span>),
    sortValue: (r) => r.customerName,
  },
  {
    key: "balance",
    header: "Balance",
    align: "right",
    // Derived, always. Two rows can never disagree about what a card holds.
    cell: (r) => <span className="font-medium tabular-nums">{formatCurrency(balanceOf(r.id))}</span>,
    sortValue: (r) => balanceOf(r.id),
  },
  {
    key: "issuedAmount",
    header: "Paid in",
    align: "right",
    cell: (r) => <span className="tabular-nums text-muted-foreground">{formatCurrency(r.issuedAmount)}</span>,
    sortValue: (r) => r.issuedAmount,
  },
  {
    key: "movement",
    header: "Last movement",
    cell: (r) => {
      const last = txnsOf(r.id)[0];
      if (!last) return <span className="text-muted-foreground">—</span>;
      return (
        <span className="text-xs text-muted-foreground">
          {last.amount > 0 ? "+" : ""}
          {last.amount.toFixed(2)} · {last.kind} · {last.actor}
        </span>
      );
    },
    sortValue: (r) => txnsOf(r.id)[0]?.at ?? r.issuedAt,
  },
  {
    key: "expiresAt",
    header: "Expires",
    cell: (r) => <span className="text-xs text-muted-foreground">{day(r.expiresAt)}</span>,
    sortValue: (r) => r.expiresAt ?? "9999",
  },
  {
    key: "status",
    header: "Status",
    align: "right",
    cell: (r) => <StatusBadge status={effectiveStatus(r, now)} />,
    sortValue: (r) => effectiveStatus(r, now),
  },
];

export default function Page() {
  const cards = useCollection(giftCardStore);
  const [tab, setTab] = React.useState<string>("all");
  const now = useClock();
  const columns = cardColumns(now);

  const withStatus = cards.map((card) => ({ card, status: effectiveStatus(card, now) }));
  const rows = (tab === "all" ? withStatus : withStatus.filter((r) => r.status === tab)).map((r) => r.card);

  return (
    <DataTablePage
      title="Gift Cards"
      description="Stored value the shop holds for its customers. Balances come from each card's ledger, never from a typed field."
      searchPlaceholder="Search code or holder…"
      searchKeys={(r) => `${r.code} ${r.customerName}`}
      columns={columns}
      rows={rows}
      // No `collection` on purpose: a card is not an editable row, and deleting
      // one would erase money the shop still owes.
      rowLabel={(r) => r.code}
      tabs={TABS.map((t) => ({ value: t.value, label: t.label, count: t.value === "all" ? cards.length : withStatus.filter((r) => r.status === t.value).length }))}
      activeTab={tab}
      onTabChange={setTab}
      summary={
        <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
          <div>
            <span className="text-muted-foreground">Owed on cards </span>
            <span className="font-medium tabular-nums">{formatCurrency(giftCardLiability(now))}</span>
          </div>
          <div>
            <span className="text-muted-foreground">Cards </span>
            <span className="font-medium tabular-nums">{cards.length}</span>
          </div>
          <div>
            <span className="text-muted-foreground">Spendable </span>
            <span className="font-medium tabular-nums">{withStatus.filter((r) => r.status === "active").length}</span>
          </div>
        </div>
      }
      action={<GiftCardForm />}
      toolbarExtra={
        <div className="flex flex-wrap gap-2">
          <ReloadGiftCardForm />
          <AdjustGiftCardForm />
          <TransferGiftCardForm />
          <VoidGiftCardForm />
        </div>
      }
      rowActions={(row) => {
        const status = effectiveStatus(row, now);
        if (status === "voided") return [];
        if (row.status === "frozen") {
          return [
            {
              label: "Unfreeze",
              icon: SunIcon,
              onClick: (card: GiftCard) => {
                const result = thawGiftCard(card.id, "Back office");
                if (result.ok) toast.success(`${card.code} is live again.`);
                else toast.error(result.error);
              },
            },
          ];
        }
        return [
          {
            label: "Freeze",
            icon: SnowflakeIcon,
            disabled: status === "draft",
            onClick: (card: GiftCard) => {
              const result = freezeGiftCard(card.id, "Back office");
              if (result.ok) toast.success(`${card.code} is frozen until unfrozen.`);
              else toast.error(result.error);
            },
          },
        ];
      }}
    />
  );
}
