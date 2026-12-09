// Shared model for the product form's tabs: schema, tab metadata and column
// configs. New product, Edit product and View product all read from here, so
// their labels, tab order and number formats cannot drift apart.
//
// One row array. `productUnits` drives all four tabs: the unit and its barcodes on
// Units, its base sale price and list prices on Price channel, and its thresholds
// on Threshold. Keeping the prices on the unit row is what makes the price table a
// matrix: a row *is* a unit, so a price cannot
// name a unit the product does not have, and renaming or removing a unit takes its
// prices with it instead of orphaning them.

import { z } from "zod";
import type { TableColumn } from "@/components/shared/repeating-table-field";
import { MAX_BARCODES_PER_UNIT } from "@/components/shared/barcode-list-cell";
import { defaultVatId, vatsFor, type VatScope } from "@/lib/data/vat";
import { shelfChannel } from "@/lib/data/pricing";
import { documentSettings } from "@/lib/data/documents";
import type { PriceChannelRow, Product, ProductUnit, Unit } from "@/types";

/** One cell of the price matrix: this unit's price on this list. */
const channelCellSchema = z.object({
  price: z.coerce.number().min(0, "Price cannot be negative"),
  /** Percentage off the price beside it, applied by lib/data/pricing.ts. */
  discount: z.coerce.number().min(0).max(100, "Discount is a percentage"),
});

const productRowSchema = z
  .object({
    // Units tab
    unitName: z.string().min(1, "Unit name is required"),
    unitCode: z.string().min(1, "Code is required"),
    barcode: z.string(),
    // Additional codes for the same unit — a vendor's EAN, an inner-pack label.
    // The editor caps the list at the same number the cell allows.
    altBarcodes: z.array(z.string()).max(MAX_BARCODES_PER_UNIT, `${MAX_BARCODES_PER_UNIT} codes per unit is the limit`),
    fraction: z.coerce.number().min(0.001, "Must be above 0"),
    costPrice: z.coerce.number().min(0, "Cost cannot be negative"),
    // The base sale price for this unit: what `Product.price` holds and what a
    // customer without a price list is charged. The Price channel tab edits it in
    // its own column, beside the list prices, because one number gets one editor.
    price: z.coerce.number().min(0, "Price cannot be negative"),
    // Price channel tab, keyed by `PriceChannelRow.code`. An absent code means
    // "not priced on this list" — the base sale price above stands instead — which is
    // why a blank cell is not the same thing as a price of zero.
    channels: z.record(z.string(), channelCellSchema),
    // Threshold management tab
    min: z.coerce.number().min(0, "Cannot be negative"),
    max: z.coerce.number().min(0, "Cannot be negative"),
    reorderAlert: z.coerce.number().min(0, "Cannot be negative"),
  })
  .refine((row) => row.max >= row.min, {
    message: "Max must be at or above Min",
    path: ["max"],
  });

const productSchemaBase = z.object({
  // Description
  name: z.string().min(2, "Product name is required"),
  nameAlt: z.string(),
  categoryId: z.string().min(1, "Pick a category"),
  brandId: z.string(),
  description: z.string(),
  sku: z.string().min(2, "SKU is required"),
  // Availability. `active` maps onto the stored status field, not a new one.
  saleable: z.boolean(),
  purchasable: z.boolean(),
  active: z.boolean(),
  // One row per unit, shared by all four tabs and holding the base sale price and
  // the list prices.
  productUnits: z.array(productRowSchema).min(1, "Add at least one unit"),
  // Tax: ids into the shared VAT master, one per direction of trade. A product
  // is sold under one type and bought under another; the percentage lives only
  // on the master row, never on this form.
  saleVatId: z.string().min(1, "Pick the VAT charged when selling"),
  purchaseVatId: z.string().min(1, "Pick the VAT paid when buying"),
  taxInclusive: z.boolean(),
  taxExempt: z.boolean(),
});

export type ProductFormValues = z.infer<typeof productSchemaBase>;
export type ProductRowValues = ProductFormValues["productUnits"][number];

/**
 * The product schema plus the checks that need to see more than one field: barcode
 * uniqueness and unit-name uniqueness.
 *
 * A blank barcode is allowed — not every item is labelled — but any code that is
 * entered must appear once inside the form and once across the catalog. The
 * catalog check arrives as a callback so this module stays free of store
 * imports, and the caller excludes the product being edited, otherwise saving a
 * product would collide with itself.
 */
/** The two cells on a unit row that can carry a barcode. */
type RowCodeKey = "barcode" | "altBarcodes";

export function makeProductSchema(barcodeTaken?: (barcode: string) => boolean) {
  return productSchemaBase.superRefine((values, ctx) => {
    // One registry for every code in the form, because a unit now carries several
    // of them. The first cell to claim a code keeps it and every later claimant is
    // told which cell already owns it, so the fix is obvious from wherever the
    // complaint appears. Blank codes stay allowed — not every item is labelled.
    const claimed = new Map<string, { row: number; key: RowCodeKey }>();

    const claim = (code: string, row: number, key: RowCodeKey) => {
      if (code === "") return;

      const prior = claimed.get(code);
      if (prior) {
        const where =
          prior.row === row
            ? "another code on this unit"
            : `row ${prior.row + 1}${prior.key === "altBarcodes" ? "'s extra barcodes" : ""}`;
        ctx.addIssue({
          code: "custom",
          message: `Same barcode as ${where}`,
          path: ["productUnits", row, key],
        });
        return;
      }
      claimed.set(code, { row, key });

      if (barcodeTaken?.(code)) {
        ctx.addIssue({
          code: "custom",
          message: "Already used by another product",
          path: ["productUnits", row, key],
        });
      }
    };

    values.productUnits.forEach((row, index) => {
      claim(row.barcode.trim(), index, "barcode");
      for (const code of row.altBarcodes ?? []) claim(code.trim(), index, "altBarcodes");
    });

    // Unit names are the key the price matrix and the thresholds file their cells
    // under, and the till looks a price up by name. Two rows answering to one name
    // would file one row's prices under the other and the till would charge
    // whichever it found first — so a duplicate is refused here rather than
    // resolved silently somewhere else.
    const named = new Map<string, number>();
    values.productUnits.forEach((row, index) => {
      const name = row.unitName.trim().toLowerCase();
      if (name === "") return;
      const first = named.get(name);
      if (first !== undefined) {
        ctx.addIssue({
          code: "custom",
          message: `Same unit as row ${first + 1}`,
          path: ["productUnits", index, "unitName"],
        });
        return;
      }
      named.set(name, index);
    });
  });
}

export type FormTab = "description" | "units" | "price" | "tax" | "threshold";

export const PRODUCT_TABS: {
  value: FormTab;
  /** Short label for the tab strip. */
  label: string;
  /** Full section name shown above the tab's contents. */
  title: string;
  hint: string;
}[] = [
  {
    value: "description",
    label: "Description",
    title: "Description",
    hint: "Naming and categorisation for this product.",
  },
  {
    value: "units",
    label: "Units",
    title: "Units",
    hint: "Row 1 is the base unit stock is counted in — pick it once, it does not change. Other rows fill their code and fraction from the unit list. A unit can answer to several barcodes: add the rest under Extra barcodes, each one unique across the catalog. What the unit sells for is set on the Price channel tab.",
  },
  {
    value: "price",
    label: "Price channel",
    title: "Price channel",
    hint: "One row per unit, one column per price list — the same rows as the Units tab, so a unit added there appears here. Base sale price is what a customer with no list pays; it shows without and with VAT — typing either fills the other from the sale VAT on the Tax tab. Type what this unit costs on a list and, beside it, that list's own percentage off; the till applies the percentage, so the number stored is the one you typed. Lists themselves are maintained on Products → Price Channels.",
  },
  {
    value: "tax",
    label: "Tax",
    title: "Tax management",
    hint: "One VAT type for selling, one for buying — both picked from the VAT types screen, never typed.",
  },
  {
    value: "threshold",
    label: "Threshold",
    title: "Threshold management",
    hint: "Min, max and reorder level per unit. These are the same rows as Units.",
  },
];

// Which tab owns each top-level field, so a failed submit can reveal the tab
// holding the first error instead of failing invisibly behind a hidden panel.
const TAB_BY_FIELD: Record<string, FormTab> = {
  name: "description",
  nameAlt: "description",
  categoryId: "description",
  brandId: "description",
  description: "description",
  sku: "description",
  saleable: "description",
  purchasable: "description",
  active: "description",
  saleVatId: "tax",
  purchaseVatId: "tax",
  taxInclusive: "tax",
  taxExempt: "tax",
};

// And which tab owns each column of a shared row.
const ROW_KEY_TAB: Record<string, FormTab> = {
  unitName: "units",
  unitCode: "units",
  barcode: "units",
  altBarcodes: "units",
  fraction: "units",
  costPrice: "units",
  // The base sale price is a column of the Price channel tab; the list prices
  // hang off the same rows and are edited beside it, there.
  price: "price",
  channels: "price",
  min: "threshold",
  max: "threshold",
  reorderAlert: "threshold",
};

export function tabForErrors(errors: Record<string, unknown>): FormTab | null {
  // Row errors arrive as errors.productUnits.<index>.<key>, so dig one level in
  // to land on the tab that actually holds the bad cell. A price-matrix cell
  // reports as `channels`, which is why that key maps to the price tab.
  const unitsError = errors.productUnits;
  if (unitsError && typeof unitsError === "object") {
    for (const rowError of Object.values(unitsError as Record<string, unknown>)) {
      if (!rowError || typeof rowError !== "object") continue;
      for (const key of Object.keys(rowError)) {
        const tab = ROW_KEY_TAB[key];
        if (tab) return tab;
      }
    }
    return "units";
  }
  for (const key of Object.keys(errors)) {
    const tab = TAB_BY_FIELD[key];
    if (tab) return tab;
  }
  return null;
}

// The tax tab has no option list of its own any more: it lists the shared VAT
// master. This maps a legacy stored category name ("standard") onto the type
// that now owns that name, so an old product opens showing real VAT types
// instead of a dead string. Read at form time, never at module load.
function legacyVatId(category: string | undefined, scope: VatScope): string | undefined {
  if (!category) return undefined;
  return vatsFor(scope).find((v) => v.name.toLowerCase() === category.toLowerCase())?.id;
}

export const unitColumns: TableColumn[] = [
  { key: "unitName", header: "Unit name", placeholder: "e.g. Piece" },
  { key: "unitCode", header: "Unit code", placeholder: "PC", width: "w-24" },
  { key: "barcode", header: "Barcode", placeholder: "Scan or type" },
  // Several codes can name the same unit; they are curated in a popover rather
  // than typed into the cell above, so the column holds a button and a count.
  { key: "altBarcodes", header: "Extra barcodes", type: "barcodes", width: "w-28" },
  { key: "fraction", header: "Unit fraction", type: "number", step: "0.001", min: 0, width: "w-28" },
  {
    key: "costPrice",
    header: "Cost price",
    type: "number",
    step: "0.01",
    min: 0,
    format: "currency",
    width: "w-28",
  },
];

/** "Carton (ctn ×24)" — the code and fixed size are visible at pick time. */
export function unitOptionLabel(unit: Unit): string {
  const fixed = unit.fraction && unit.fraction > 0 ? ` ×${unit.fraction}` : "";
  return `${unit.name} (${unit.abbreviation}${fixed})`;
}

/**
 * Units-tab columns with the unit name driven by the master unit list.
 *
 * Choosing a master unit lets the form autowrite its abbreviation as the unit
 * code and its fixed fraction; typing the name of a unit that is not on the
 * master list leaves both blank for the shop to fill, exactly as before. The
 * list arrives as an argument (not imported) so this module stays store-free.
 * `extraNames` merges in names used by the product being edited but no longer
 * on the master, so an edit never silently blanks a saved unit.
 *
 * The first row is the product's base unit — the one every other row is carved
 * from and the one stock is counted in — so it gets two extra modes:
 * `baseOnly` offers only master base units and pins the fraction at 1, and
 * `lockIdentity` freezes name/code/fraction outright for an existing product,
 * because re-basing a live product would silently change what every stock row
 * and ledger entry means.
 */
export function unitColumnsFor(
  units: Unit[],
  extraNames?: string[],
  opts: {
    baseOnly?: boolean;
    lockIdentity?: boolean;
  } = {},
): TableColumn[] {
  // With no base unit flagged yet (a fresh install), every unit is fair game —
  // a product still needs a first row.
  const pool = opts.baseOnly && units.some((u) => u.isBase) ? units.filter((u) => u.isBase) : units;
  const known = new Set(pool.map((u) => u.name));
  const items = pool.map((u) => ({ value: u.name, label: unitOptionLabel(u) }));
  for (const name of extraNames ?? []) {
    if (name && !known.has(name)) items.push({ value: name, label: `${name} (not in units list)` });
  }
  return [
    opts.lockIdentity
      ? { key: "unitName", header: "Unit (base)", readOnly: true }
      : { key: "unitName", header: opts.baseOnly ? "Unit (base)" : "Unit", type: "select", items },
    opts.lockIdentity
      ? { key: "unitCode", header: "Unit code", width: "w-24", readOnly: true }
      : { key: "unitCode", header: "Unit code", placeholder: "auto-filled", width: "w-24" },
    { key: "barcode", header: "Barcode", placeholder: "Scan or type" },
    { key: "altBarcodes", header: "Extra barcodes", type: "barcodes", width: "w-28" },
    opts.lockIdentity || opts.baseOnly
      ? { key: "fraction", header: "Unit fraction", type: "number", width: "w-28", readOnly: true }
      : {
          key: "fraction",
          header: "Unit fraction",
          type: "number",
          step: "0.001",
          min: 0,
          width: "w-28",
          placeholder: "auto if fixed",
        },
    {
      key: "costPrice",
      header: "Cost price",
      type: "number",
      step: "0.01",
      min: 0,
      format: "currency",
      width: "w-28",
    },
    // No price column here: what the unit SELLS for is the base sale price, and
    // it is edited — with its untaxed/taxed pair — on the Price channel tab.
  ];
}

/**
 * Values the form should autowrite after the user picks `unitName` from the
 * master list. The unit code always follows the abbreviation — it *is* the
 * abbreviation. The fraction only follows when the master unit has a fixed
 * size, the cell has not been typed by hand (still 0/1 or another unit's fixed
 * value), and it does not already match — a per-product size like "this carton
 * is 20" must survive switching units.
 */
export function autofillForUnit(
  units: Unit[],
  unitName: string,
  row: Record<string, unknown> | undefined,
): { unitCode?: string; fraction?: number } {
  const unit = units.find((u) => u.name === unitName);
  if (!unit) return {};
  const patch: { unitCode?: string; fraction?: number } = {};
  const currentCode = typeof row?.unitCode === "string" ? row.unitCode : "";
  if (unit.abbreviation && unit.abbreviation !== currentCode) patch.unitCode = unit.abbreviation;
  const current = Number(row?.fraction ?? 0);
  const handTyped = current !== 0 && current !== 1 && !units.some((u) => u.fraction === current);
  if (unit.fraction && unit.fraction > 0 && unit.fraction !== current && !handTyped) {
    patch.fraction = unit.fraction;
  }
  return patch;
}

/**
 * The Price channel tab's columns: the unit, its BASE SALE PRICE, then one
 * column per price list.
 *
 * The rows are the product's own units, so this table has no unit picker — a unit
 * is named once, on the Units tab. The base sale price (the shelf list's price,
 * `row.price`) is edited HERE, in its own first column with the untaxed/taxed
 * pair, because that is the number every list column is a departure from and the
 * price a customer without a list pays. The Units tab keeps none of it, so there
 * is still exactly one editable copy of the figure.
 *
 * `shelfReadOnly` is the View's mode: show the number as stored, no editor.
 *
 * A list's code is a `PriceChannelRow.code` — letters, digits, `-` and `_` only —
 * so it is safe as a field path segment, which is what lets one column address
 * `channels.WHOLESALE` on the unit row.
 */
export function priceColumnsFor(
  channels: PriceColumn[],
  opts: {
    /** The product's sale-VAT view for the base price pair. */
    tax?: { rate: number; inclusive: boolean };
    shelfReadOnly?: boolean;
  } = {},
): TableColumn[] {
  const shelf = shelfCode();
  const shelfColumn = channels.find((channel) => channel.code === shelf);

  return [
    { key: "unitName", header: "Unit", readOnly: true, width: "w-32" },
    ...(shelfColumn
      ? opts.shelfReadOnly
        ? [
            {
              key: "price",
              header: "Base sale price",
              type: "number" as const,
              min: 0,
              format: "currency" as const,
              readOnly: true,
              width: "w-32",
            },
          ]
        : [
            {
              key: "price",
              header: opts.tax ? `Base sale price · VAT ${opts.tax.rate}%` : "Base sale price",
              type: "number" as const,
              step: "0.01",
              min: 0,
              format: "currency" as const,
              width: "w-40",
              ...(opts.tax
                ? {
                    taxRate: opts.tax.rate,
                    taxMode: opts.tax.inclusive ? ("gross" as const) : ("net" as const),
                  }
                : {}),
            },
          ]
      : []),
    ...channels
      .filter((channel) => channel.code !== shelf)
      .map((channel) => ({
        key: `channels.${channel.code}`,
        header: channel.name,
        type: "price" as const,
        percent: true,
        step: "0.01",
        min: 0,
        width: "w-44",
      })),
  ];
}

/** One column of the price matrix: the list's code and what the screens call it. */
export type PriceColumn = { code: string; name: string };

/**
 * The lists this product should show a column for: every live list, plus any
 * retired one the product is still priced on.
 *
 * Dropping a retired column would silently delete a price the shop set and the
 * till still reads for the customers already on that list, so a kept code stays
 * visible (and editable) until the shop clears it. The shelf list sorts first:
 * it is the number every other column is a departure from.
 */
export function channelColumnsFor(
  master: PriceChannelRow[],
  keep: (string | undefined)[] = [],
): PriceColumn[] {
  const live = master.filter((channel) => channel.status === "active");
  const retired: PriceChannelRow[] = [];
  for (const code of keep) {
    const row = master.find((channel) => channel.code === code);
    if (row && row.status !== "active" && !retired.some((kept) => kept.code === row.code)) {
      retired.push(row);
    }
  }

  const shelf = shelfChannel(master)?.code;
  const ordered = [...live, ...retired].sort(
    (a, b) => Number(b.code === shelf) - Number(a.code === shelf),
  );
  return ordered.map((channel) => ({ code: channel.code, name: channel.name }));
}

export const thresholdColumns: TableColumn[] = [
  { key: "unitName", header: "Unit", readOnly: true },
  { key: "min", header: "Min qty", type: "number", min: 0, width: "w-28" },
  { key: "max", header: "Max qty", type: "number", min: 0, width: "w-28" },
  { key: "reorderAlert", header: "Reorder at", type: "number", min: 0, width: "w-28" },
];

/** One blank row of the units table. The Units and Threshold tabs append this shape. */
export const EMPTY_ROW: ProductRowValues = {
  unitName: "",
  unitCode: "",
  barcode: "",
  // Copied per appended row by RepeatingTableField, so this shared blank never
  // ends up as one list owned by every unit.
  altBarcodes: [],
  fraction: 1,
  costPrice: 0,
  price: 0,
  // No list prices: an item that costs the same to everybody is on no list, and
  // that is the honest blank. Cells arrive when the shop prices it for someone.
  channels: {},
  min: 0,
  max: 0,
  reorderAlert: 0,
};

export const BLANK_VALUES: ProductFormValues = {
  name: "",
  nameAlt: "",
  categoryId: "",
  brandId: "",
  description: "",
  sku: "",
  saleable: true,
  purchasable: true,
  active: true,
  productUnits: [{ ...EMPTY_ROW }],
  // Resolved against the master in defaultsFor, never frozen here: a module
  // load-time store read would bake one snapshot of the VAT list into a const.
  saleVatId: "",
  purchaseVatId: "",
  taxInclusive: false,
  taxExempt: false,
};

function matchByUnit<T>(
  rows: T[] | undefined,
  unitName: string,
  index: number,
  nameOf: (row: T) => string,
): T | undefined {
  if (!rows || rows.length === 0) return undefined;
  // Name first: rows may have been reordered since they were saved.
  return rows.find((row) => nameOf(row) === unitName) ?? rows[index];
}

/**
 * The channel whose prices *are* the unit's price. Read through lib/data/pricing.ts
 * so the form, the till and the customer screen all agree on which list that is.
 */
export function shelfCode(): string {
  return shelfChannel()?.code ?? "";
}

/**
 * Same unit, tolerating the case and spacing a form or a spreadsheet can leave.
 * Deliberately the rule lib/data/pricing.ts applies when it looks a price up: if
 * the editor were stricter it would hide a price the till actually charges.
 */
function sameUnitName(a: string | undefined, b: string | undefined): boolean {
  const left = (a ?? "").trim().toLowerCase();
  const right = (b ?? "").trim().toLowerCase();
  return left !== "" && left === right;
}

/**
 * Flattens the stored arrays into one row per unit. Catalog rows that predate the
 * tabs have no sub-records at all, so the first row picks up the flat price /
 * reorderPoint values — the same rule the form applies when saving.
 *
 * Both the base sale price and the list prices are folded into the row: the base
 * one into `price`, every other list into `channels` keyed by its code. That is the
 * shape the price matrix edits, so the tab can be a plain table of these rows.
 */
export function rowsFor(product: Product): ProductRowValues[] {
  const units: ProductUnit[] = product.productUnits?.length
    ? product.productUnits
    : [
        {
          unitName: product.unitName || "Piece",
          unitCode: "",
          barcode: product.barcode,
          fraction: 1,
          costPrice: product.cost,
        },
      ];

  const code = shelfCode();
  const shelfRows = (product.priceChannels ?? []).filter((entry) => entry.channelCode === code);

  return units.map((unit, i) => {
    const shelf = matchByUnit(shelfRows, unit.unitName, i, (c) => c.unitName);
    const threshold = matchByUnit(product.thresholds, unit.unitName, i, (t) => t.unitName);
    // The shelf list is skipped here: its price is `price` below, and carrying it
    // in both places is exactly the double representation this shape avoids.
    const channels: ProductRowValues["channels"] = {};
    for (const entry of product.priceChannels ?? []) {
      if (entry.channelCode === code) continue;
      if (!sameUnitName(entry.unitName, unit.unitName)) continue;
      channels[entry.channelCode] = { price: entry.price, discount: entry.discount ?? 0 };
    }
    return {
      unitName: unit.unitName,
      unitCode: unit.unitCode ?? "",
      barcode: unit.barcode ?? "",
      // A copy: the editor replaces the list, and a stored product's array must
      // not become the form's working copy.
      altBarcodes: [...(unit.altBarcodes ?? [])],
      fraction: unit.fraction ?? 1,
      costPrice: unit.costPrice ?? 0,
      // The base sale price for this unit, or for a product that predates the tabs,
      // the flat catalog price on the first row.
      price: shelf?.price ?? (i === 0 ? product.price : 0),
      channels,
      min: threshold?.min ?? 0,
      max: threshold?.max ?? 0,
      reorderAlert: threshold?.reorderAlert ?? (i === 0 ? product.reorderPoint : 0),
    };
  });
}

export function defaultsFor(product?: Product): ProductFormValues {
  // Fresh copy: this object seeds useFieldArray, and a shared module reference
  // would let one form's appended rows leak into the next form opened.
  if (!product) {
    // Fresh rows *and* fresh lists: a shared empty array would turn every unit the
    // shop appends into one barcode list, and a shared price record into one set
    // of list prices for every unit.
    return {
      ...BLANK_VALUES,
      // A new product opens on the defaults chosen on the VAT screen.
      saleVatId: defaultVatId("sale", documentSettings().defaultSaleVatId),
      purchaseVatId: defaultVatId("purchase", documentSettings().defaultPurchaseVatId),
      productUnits: BLANK_VALUES.productUnits.map((row) => ({
        ...row,
        altBarcodes: [...row.altBarcodes],
        channels: {},
      })),
    };
  }
  return {
    name: product.name,
    nameAlt: product.nameAlt ?? "",
    categoryId: product.categoryId,
    brandId: product.brandId,
    description: product.description ?? "",
    sku: product.sku,
    saleable: product.saleable ?? true,
    purchasable: product.purchasable ?? true,
    active: product.status === "active",
    productUnits: rowsFor(product),
    // Prefer the stored type; fall back to the legacy category name's match on
    // the master, then to that scope's default. An old product keeps its tax
    // meaning without a migration and without a number the form can invent.
    saleVatId:
      product.tax?.saleVatId ??
      legacyVatId(product.tax?.category, "sale") ??
      defaultVatId("sale", documentSettings().defaultSaleVatId),
    purchaseVatId:
      product.tax?.purchaseVatId ??
      legacyVatId(product.tax?.category, "purchase") ??
      defaultVatId("purchase", documentSettings().defaultPurchaseVatId),
    taxInclusive: product.tax?.inclusive ?? false,
    taxExempt: product.tax?.exempt ?? false,
  };
}
