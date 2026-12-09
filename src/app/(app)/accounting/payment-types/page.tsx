"use client";

import * as React from "react";
import { DataTablePage, type Column } from "@/components/shared/data-table-page";
import { DocumentSettingsForm } from "@/components/forms/document-settings-form";
import { PaymentTypeForm } from "@/components/forms/payment-type-form";
import { paymentTypesStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import type { PaymentUsage } from "@/lib/data/payment-types";
import type { PaymentTypeRow } from "@/types";

const YesNo = ({ value }: { value: boolean }) => (
  <span className={value ? "text-foreground" : "text-muted-foreground"}>
    {value ? "Yes" : "No"}
  </span>
);

const usableOn =
  (usage: PaymentUsage) =>
  (row: PaymentTypeRow) =>
    usage === "sale" ? row.atSale : row.atPurchase;

const isDefaultOn = (row: PaymentTypeRow, usage: PaymentUsage) =>
  usage === "sale" ? row.defaultSale : row.defaultPurchase;

/**
 * The two sides of the same list. A type can appear on both tabs — cash and card
 * genuinely are used both ways — so this is a view over one collection rather than
 * two entities, and a row deleted here is deleted for both sides.
 */
function columnsFor(usage: PaymentUsage): Column<PaymentTypeRow>[] {
  return [
    {
      key: "name",
      header: "Payment type",
      cell: (r) => (
        <span className="font-medium">
          {r.name}
          {r.active && isDefaultOn(r, usage) && (
            <span className="ml-2 rounded-full bg-primary/10 px-2 py-0.5 text-xs text-primary">
              Default
            </span>
          )}
        </span>
      ),
      sortValue: (r) => r.name,
    },
    {
      key: "code",
      header: "Code",
      cell: (r) => <span className="font-mono text-xs">{r.code}</span>,
      sortValue: (r) => r.code,
    },
    { key: "kind", header: "Kind", cell: (r) => r.kind, sortValue: (r) => r.kind },
    {
      key: "accountName",
      header: usage === "sale" ? "Settles into" : "Comes from",
      cell: (r) => r.accountName || <span className="text-muted-foreground">Not tracked</span>,
      sortValue: (r) => r.accountName,
    },
    // The till is a money-in idea, so the column only belongs on that tab.
    ...(usage === "sale"
      ? [
          {
            key: "atTill",
            header: "At till",
            cell: (r: PaymentTypeRow) => <YesNo value={r.atTill} />,
            sortValue: (r: PaymentTypeRow) => (r.atTill ? 1 : 0),
          },
        ]
      : []),
    {
      key: "active",
      header: "Status",
      cell: (r) =>
        r.active ? (
          <span className="text-emerald-600 dark:text-emerald-400">Active</span>
        ) : (
          <span className="text-muted-foreground">Hidden</span>
        ),
      sortValue: (r) => (r.active ? 1 : 0),
    },
  ];
}

export default function Page() {
  const paymentTypes = useCollection(paymentTypesStore);
  const [usage, setUsage] = React.useState<PaymentUsage>("sale");
  // Editing goes through the same form as creating, so the one-default rule and
  // the unique name/code checks apply to both paths. Keyed by id so switching
  // straight to another row re-seeds the fields.
  const [editing, setEditing] = React.useState<PaymentTypeRow | null>(null);

  return (
    <>
      <DataTablePage
        title="Payment types"
        description={
          usage === "sale"
            ? "Ways customers pay you, and where each one settles."
            : "Ways you pay suppliers, and where each one comes from."
        }
        searchPlaceholder="Search payment type…"
        searchKeys={(r) => `${r.name} ${r.code} ${r.kind} ${r.accountName}`}
        tabs={[
          { value: "sale", label: "Sales", count: paymentTypes.filter(usableOn("sale")).length },
          { value: "purchase", label: "Purchases", count: paymentTypes.filter(usableOn("purchase")).length },
        ]}
        activeTab={usage}
        onTabChange={(value) => setUsage(value === "purchase" ? "purchase" : "sale")}
        columns={columnsFor(usage)}
        rows={paymentTypes.filter(usableOn(usage))}
        collection={paymentTypesStore}
        // Re-keyed per tab so a new type starts offered on the tab it was made from.
        action={<PaymentTypeForm key={`new-${usage}`} defaultUsage={usage} />}
        rowLabel={(r) => r.name}
        onEdit={(row) => setEditing(row)}
        // Numbering, tax and terms for these documents live next to the tender
        // list until a Settings screen of its own is built for them.
        toolbarExtra={<DocumentSettingsForm />}
      />
      {editing && (
        <PaymentTypeForm
          key={editing.id}
          paymentType={editing}
          open
          onOpenChange={(next) => {
            if (!next) setEditing(null);
          }}
        />
      )}
    </>
  );
}
