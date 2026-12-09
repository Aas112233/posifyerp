"use client";

// Declares which collections point at which, so Delete is blocked when it would
// orphan rows — a unit still used by a product, a category still holding items,
// and so on.
//
// Kept as data rather than scattered across screens: a new entity needs one edge
// here, not a change to each page. Matching has three shapes because this app's
// model has three shapes:
//   byId    the child stores the parent's id    (products.categoryId)
//   byName  the child stores a denormalised name (sales.customerName)
//   counter the row carries a count of references (coupons.used)
//
// A rule never matches the row against itself: the id check compares against the
// deleted row's id, and callers pass the parent they are deleting.

import {
  accountsStore,
  adjustmentsStore,
  attendanceStore,
  branchesStore,
  brandsStore,
  campaignsStore,
  cashAccountsStore,
  categoriesStore,
  claimsStore,
  couponsStore,
  customerGroupsStore,
  customerReceiptsStore,
  customersStore,
  expensesStore,
  journalEntriesStore,
  leaveStore,
  optionTemplatesStore,
  paymentTypesStore,
  productionOrdersStore,
  productsStore,
  priceChannelsStore,
  purchaseInvoicesStore,
  purchaseOrdersStore,
  recipesStore,
  registersStore,
  salesStore,
  segmentsStore,
  staffStore,
  stockStore,
  suppliersStore,
  supplierBillsStore,
  supplierPaymentsStore,
  transfersStore,
  unitsStore,
  vatTypesStore,
} from "@/lib/data/collections";
import { documentsStore } from "@/lib/data/printing";
import { posTerminalsStore } from "@/lib/data/pos";

/** A group of records that would be left pointing at a deleted row. */
export type Usage = {
  /** Noun for the referencing records, e.g. "products". */
  group: string;
  count: number;
};

/** Just the read side of a collection, so any store can be registered. */
type AnyCollection = { get: () => { id: string }[] };

type Edge = {
  child: AnyCollection;
  group: string;
  byId?: string;
  byName?: string;
  /** Parent field compared against for byName. Defaults to "name". */
  from?: string;
  /** For children that embed the parent in a larger string instead of a field. */
  match?: (child: { id: string }, parent: { id: string }) => boolean;
};

type CounterEdge = {
  group: string;
  /** Numeric field on the row holding the reference count. */
  counter: string;
};

const EDGES = new Map<AnyCollection, Edge[]>([
  // Catalog structure
  [
    unitsStore,
    [{ child: productsStore, group: "products", byName: "unitName" }],
  ],
  // A retired VAT type must not orphan products still sold or bought under it —
  // the tax on the paper is decided by which master row the product points at.
  [
    vatTypesStore,
    [
      {
        child: productsStore,
        group: "products",
        match: (child, parent) => {
          const tax = (child as { tax?: { saleVatId?: string; purchaseVatId?: string } }).tax;
          return tax?.saleVatId === parent.id || tax?.purchaseVatId === parent.id;
        },
      },
    ],
  ],
  [categoriesStore, [{ child: productsStore, group: "products", byId: "categoryId" }]],
  // A price list that products carry prices for, or that customers buy at, cannot
  // disappear — the till resolves a customer's price through the code on both sides.
  // Retiring the channel is the move that is allowed, and the master form says so.
  [
    priceChannelsStore,
    [
      { child: customersStore, group: "customers", byName: "priceChannel", from: "code" },
      {
        child: productsStore,
        group: "products priced in it",
        match: (child, parent) =>
          ((child as { priceChannels?: { channelCode: string }[] }).priceChannels ?? []).some(
            (entry) => entry.channelCode === (parent as { code?: string }).code,
          ),
      },
    ],
  ],
  [brandsStore, [{ child: productsStore, group: "products", byId: "brandId" }]],
  [
    productsStore,
    [
      { child: stockStore, group: "stock records", byId: "productId" },
      { child: adjustmentsStore, group: "stock adjustments", byName: "productName" },
      {
        child: transfersStore,
        group: "stock transfers",
        // Transfers are documents now: the product lives inside the line table.
        match: (child, parent) =>
          ((child as { lines?: { productId: string }[] }).lines ?? []).some((l) => l.productId === parent.id),
      },
      { child: productionOrdersStore, group: "production orders", byId: "productId" },
      { child: recipesStore, group: "recipes", byId: "productId" },
      {
        child: recipesStore,
        group: "recipes",
        // Components embed the product id inside an array, not a top-level field.
        match: (child, parent) =>
          ((child as Record<string, unknown>).components as { productId: string }[] | undefined)?.some(
            (c) => c.productId === parent.id,
          ) ?? false,
      },
    ],
  ],
  // Locations, shown in the app as Warehouses
  [
    branchesStore,
    [
      { child: stockStore, group: "stock records", byId: "branchId" },
      { child: registersStore, group: "registers", byId: "branchId" },
      { child: posTerminalsStore, group: "POS tills", byName: "branchName" },
      { child: staffStore, group: "staff", byId: "branchId" },
      { child: salesStore, group: "sales", byName: "branchName" },
      { child: purchaseOrdersStore, group: "purchase orders", byName: "branchName" },
      { child: adjustmentsStore, group: "stock adjustments", byName: "branchName" },
      { child: productionOrdersStore, group: "production orders", byId: "fromBranchId" },
      { child: productionOrdersStore, group: "production orders", byId: "toBranchId" },
      {
        child: transfersStore,
        group: "stock transfers",
        // Header rows carry both ends as ids; matching on ids (not the route
        // string) is what the "references use ids" rule demands.
        match: (child, parent) =>
          (child as { fromBranchId?: string; toBranchId?: string }).fromBranchId === parent.id ||
          (child as { fromBranchId?: string; toBranchId?: string }).toBranchId === parent.id,
      },
    ],
  ],
  [
    recipesStore,
    [
      {
        child: productionOrdersStore,
        group: "production orders",
        // Orders link the finished product, not the recipe id.
        match: (child, parent) =>
          (child as Record<string, unknown>).productId === (parent as Record<string, unknown>).productId,
      },
    ],
  ],
  // People
  [
    customersStore,
    [
      { child: salesStore, group: "sales", byName: "customerName" },
      { child: customerReceiptsStore, group: "customer receipts", byName: "customer" },
    ],
  ],
  [
    suppliersStore,
    [
      { child: purchaseOrdersStore, group: "purchase orders", byName: "supplierName" },
      { child: purchaseInvoicesStore, group: "purchase invoices", byName: "supplierName" },
      { child: supplierBillsStore, group: "supplier bills", byName: "supplierName" },
      { child: supplierPaymentsStore, group: "supplier payments", byName: "supplierName" },
    ],
  ],
  [
    staffStore,
    [
      { child: attendanceStore, group: "attendance entries", byName: "staffName" },
      { child: leaveStore, group: "leave requests", byName: "staffName" },
      { child: claimsStore, group: "expense claims", byName: "who" },
      { child: salesStore, group: "sales", byName: "staffName" },
      { child: expensesStore, group: "expenses", byName: "staffName" },
      {
        child: posTerminalsStore,
        group: "POS tills",
        // Assignment holds names inside an array on the till, so no field compares.
        match: (child, parent) =>
          ((child as Record<string, unknown>).staffNames as string[] | undefined)?.includes(
            String((parent as Record<string, unknown>).name ?? ""),
          ) ?? false,
      },
    ],
  ],
  [
    customerGroupsStore,
    [{ child: customersStore, group: "customers", byName: "groupName", from: "groupName" }],
  ],
  // Money
  [
    accountsStore,
    [
      // Journal lines name their accounts rather than linking ids, on both sides
      // of the entry, so the same child is checked twice.
      { child: journalEntriesStore, group: "journal entries", byName: "debit" },
      { child: journalEntriesStore, group: "journal entries", byName: "credit" },
    ],
  ],
  [
    cashAccountsStore,
    [{ child: expensesStore, group: "expenses", byName: "paidFrom", from: "account" }],
  ],
  // Tender types. Records store the method name, so a type used by any past
  // sale, receipt or supplier payment cannot be removed.
  [
    paymentTypesStore,
    [
      { child: salesStore, group: "sales", byName: "method" },
      { child: customerReceiptsStore, group: "customer receipts", byName: "method" },
      { child: supplierPaymentsStore, group: "supplier payments", byName: "method" },
    ],
  ],
  // Tills. A counter that has printed something keeps its history: deactivate it
  // instead of deleting it, otherwise the reprint of an old receipt names a till
  // that no longer exists.
  [
    posTerminalsStore,
    [{ child: documentsStore, group: "printed documents", byId: "terminalId" }],
  ],
  // A drawer a counter is still balancing cannot be deleted out from under it —
  // the next shift would open against a session that is no longer there.
  [
    registersStore,
    [{ child: posTerminalsStore, group: "POS tills", byId: "registerId" }],
  ],
]);

const COUNTERS = new Map<AnyCollection, CounterEdge[]>([
  [couponsStore, [{ group: "sales", counter: "used" }]],
  [optionTemplatesStore, [{ group: "products", counter: "products" }]],
  [segmentsStore, [{ group: "customers", counter: "count" }]],
  [campaignsStore, [{ group: "messages sent", counter: "sent" }]],
]);

/**
 * Groups that reference `row`, merged by name and empty when nothing points at
 * it. Scans the child stores, so call it on demand (a Delete click) rather than
 * while rendering a table.
 */
export function findUsages(parent: AnyCollection, row: { id: string }): Usage[] {
  const source = row as Record<string, unknown>;
  const merged = new Map<string, number>();

  const add = (group: string, count: number) => {
    if (count > 0) merged.set(group, (merged.get(group) ?? 0) + count);
  };

  for (const edge of EDGES.get(parent) ?? []) {
    const rows = edge.child.get();
    if (edge.byId) {
      const idValue = edge.byId;
      add(edge.group, rows.filter((child) => (child as Record<string, unknown>)[idValue] === row.id).length);
      continue;
    }
    if (edge.match) {
      const matcher = edge.match;
      add(edge.group, rows.filter((child) => matcher(child, row)).length);
      continue;
    }
    if (edge.byName) {
      const nameValue = source[edge.from ?? "name"];
      if (typeof nameValue !== "string" || nameValue.trim() === "") continue;
      const nameKey = edge.byName;
      add(
        edge.group,
        rows.filter((child) => (child as Record<string, unknown>)[nameKey] === nameValue).length,
      );
    }
  }

  for (const edge of COUNTERS.get(parent) ?? []) {
    const value = source[edge.counter];
    add(edge.group, typeof value === "number" ? value : 0);
  }

  return [...merged].map(([group, count]) => ({ group, count }));
}

/** "3 products · 1 stock adjustment", for the blocked-delete message. */
export function describeUsages(usages: Usage[]): string {
  return usages.map((usage) => `${usage.count} ${usage.group}`).join(" · ");
}
