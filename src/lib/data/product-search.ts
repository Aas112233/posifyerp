"use client";

// The product selection model: one definition of what a product can be found by
// and which products may be picked, shared by every picker so a search box
// behaves the same in a purchase order, a stock adjustment and the register.

import { formatCurrency } from "@/lib/utils";
import type { Product } from "@/types";

/** Why a product is being picked. Availability flags differ per purpose. */
export type ProductPurpose = "sale" | "purchase" | "stock" | "material" | "output";

/**
 * Every barcode a product answers to: the flat catalog one, each unit's own code
 * and each unit's extra codes. Uniqueness on the form, catalog search and the
 * register all go through this one rule, so a code typed on the Units tab can
 * never hide from a scan at the till.
 */
export function barcodesOf(product: Pick<Product, "barcode" | "productUnits">): string[] {
  const all = [
    product.barcode,
    ...(product.productUnits ?? []).flatMap((unit) => [
      unit.barcode,
      ...(unit.altBarcodes ?? []),
    ]),
  ];
  return all.map((code) => code.trim()).filter((code) => code !== "");
}

/**
 * Every string a product should be findable by: name, its second-language name,
 * SKU, brand, category, unit and every per-unit code and every barcode entered on
 * the product form.
 */
export function productKeywords(product: Product): string[] {
  const units = product.productUnits ?? [];
  return [
    product.name,
    product.nameAlt ?? "",
    product.sku,
    product.brandName,
    product.categoryName,
    product.unitName,
    ...units.flatMap((unit) => [unit.unitName, unit.unitCode]),
    ...barcodesOf(product),
  ]
    .map((value) => value.trim().toLowerCase())
    .filter((value) => value !== "");
}

export function productSearchKey(product: Product): string {
  return productKeywords(product).join(" ");
}

/** Every word must match somewhere; word order does not matter. */
export function matchesProductQuery(product: Product, query: string): boolean {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const key = productSearchKey(product);
  return words.every((word) => key.includes(word));
}

/**
 * Matches, best first: an exact barcode hit (a scanner followed by Enter should
 * not need a second click), then an exact SKU, then the name starting with the
 * query, then everything else alphabetically.
 */
export function searchProducts(products: Product[], query: string): Product[] {
  const matches = products.filter((product) => matchesProductQuery(product, query));
  const needle = query.trim().toLowerCase();
  if (needle === "") return matches;

  const rank = (product: Product) => {
    // Any code the product answers to counts as a scanner hit, extras included.
    if (barcodesOf(product).some((code) => code.toLowerCase() === needle)) return 0;
    if (product.sku.toLowerCase() === needle) return 1;
    if (product.name.toLowerCase().startsWith(needle)) return 2;
    if (product.name.toLowerCase().includes(needle)) return 3;
    return 4;
  };

  return [...matches].sort(
    (a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name),
  );
}

/**
 * Whether a product may be picked for this purpose. Catalog rows that predate the
 * availability flags have them undefined, which means "on".
 */
export function isAvailableFor(product: Product, purpose: ProductPurpose): boolean {
  if (product.status === "archived") return false;
  if (purpose === "sale") return product.saleable !== false;
  if (purpose === "purchase") return product.purchasable !== false;
  if (purpose === "material") return product.rawMaterial === true;
  if (purpose === "output") return product.rawMaterial !== true;
  return true;
}

/** One line of supporting detail for a result row. */
export function productSummary(product: Product): string {
  return [product.sku, `${product.stock} ${product.unitName}`, formatCurrency(product.price)].join(" · ");
}
