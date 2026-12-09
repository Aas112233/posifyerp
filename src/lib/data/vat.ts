"use client";

// The one place that knows how the VAT master is read. Every tax picker,
// default and rate lookup in the app goes through these helpers, so no module
// keeps a percentage of its own. All reads are by id (O(1) store index) or a
// pass over a reference table of a handful of rows — never over transactions.

import { vatTypesStore } from "@/lib/data/collections";
import type { VatType } from "@/types";

/** Which side of a trade a picker is offering VAT types for. */
export type VatScope = "sale" | "purchase";

export function vatMatchesScope(vat: VatType, scope: VatScope): boolean {
  return vat.kind === "both" || vat.kind === scope;
}

/** The types a scope may use, in master order. */
export function vatsFor(scope: VatScope, rows?: VatType[]): VatType[] {
  const all = rows ?? vatTypesStore.get();
  return all.filter((vat) => vatMatchesScope(vat, scope));
}

/** Select items: "Standard · 15%" — the number is shown, never typed. */
export function vatItems(scope: VatScope, rows?: VatType[]): { value: string; label: string }[] {
  return vatsFor(scope, rows).map((vat) => ({
    value: vat.id,
    label: `${vat.name} · ${vat.rate}%`,
  }));
}

export function vatById(id?: string): VatType | undefined {
  return id ? vatTypesStore.find(id) : undefined;
}

/** The percentage behind an id; 0 when the id is missing or retired. */
export function vatRateOf(id?: string): number {
  return vatById(id)?.rate ?? 0;
}

/**
 * The id a form preselects: the configured default when it still exists and
 * fits the scope, otherwise the first type in scope. Returns "" only when the
 * master is empty — a fresh install where no rate can be applied yet.
 */
export function defaultVatId(scope: VatScope, preferred?: string): string {
  const vat = vatById(preferred);
  if (vat && vatMatchesScope(vat, scope)) return vat.id;
  return vatsFor(scope)[0]?.id ?? "";
}

/** Label to capture on a document at issue time ("Standard"), by id. */
export function vatNameOf(id?: string): string {
  return vatById(id)?.name ?? "";
}
