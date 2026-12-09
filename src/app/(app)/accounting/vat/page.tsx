"use client";

// The VAT master: one row per type, one percentage per type. Every tax picker
// in the app — products, sale/purchase documents, tills, settings defaults —
// lists these rows instead of letting anyone type a number.

import { Percent } from "lucide-react";
import { VatDefaultsControls, VatForm } from "@/components/forms/vat-forms";
import { DataTablePage, type Column } from "@/components/shared/data-table-page";
import { documentSettings, documentSettingsStore } from "@/lib/data/documents";
import { vatTypesStore } from "@/lib/data/collections";
import { defaultVatId } from "@/lib/data/vat";
import { useCollection } from "@/lib/data/store";
import type { VatType } from "@/types";

const kindLabels: Record<VatType["kind"], string> = {
  sale: "sale",
  purchase: "purchase",
  both: "sale + purchase",
};

// Built per render so the "default" chips always point at the live settings
// row — the defaults editor and this table read the same two fields.
function buildColumns(saleDefault: string, purchaseDefault: string): Column<VatType>[] {
  return [
    {
      key: "name",
      header: "VAT type",
      cell: (r) => (
        <span className="flex items-center gap-2">
          <span className="font-medium">{r.name}</span>
          {r.id === purchaseDefault && (
            <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] text-primary">purchase default</span>
          )}
          {r.id === saleDefault && (
            <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] text-primary">sale default</span>
          )}
        </span>
      ),
      sortValue: (r) => r.name,
    },
    {
      key: "rate",
      header: "Rate",
      align: "right",
      // The app's only tax-rate input lives here; every other screen reads it.
      cell: (r) => <span className="tabular-nums font-medium">{r.rate}%</span>,
      sortValue: (r) => r.rate,
    },
    {
      key: "kind",
      header: "Applies to",
      cell: (r) => (
        <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
          <Percent className="size-3" />
          {kindLabels[r.kind]}
        </span>
      ),
      sortValue: (r) => r.kind,
    },
    {
      key: "note",
      header: "Note",
      cell: (r) => r.note || <span className="text-xs text-muted-foreground">—</span>,
    },
  ];
}

export default function Page() {
  const rows = useCollection(vatTypesStore);
  // Subscribe to settings so the default chips move the moment the picker does.
  useCollection(documentSettingsStore);
  const settings = documentSettings();
  return (
    <DataTablePage
      title="VAT types"
      description="The percentages the whole app shares: sale documents pick from sale types, purchase documents from purchase types. Changing one here changes what new documents apply — paper already issued keeps the rate it printed with."
      searchPlaceholder="Search VAT type…"
      searchKeys={(r) => `${r.name} ${r.note ?? ""}`}
      columns={buildColumns(defaultVatId("sale", settings.defaultSaleVatId), defaultVatId("purchase", settings.defaultPurchaseVatId))}
      rows={rows}
      collection={vatTypesStore}
      action={<VatForm />}
      toolbarExtra={<VatDefaultsControls />}
      editWithForm
    />
  );
}
