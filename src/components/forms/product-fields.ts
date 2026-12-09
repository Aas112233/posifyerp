// Shared model for the product form's tabs: schema, tab metadata and column
// configs. New product, Edit product and View product all read from here, so
// their labels, tab order and number formats cannot drift apart.
//
// One row array drives the Units, Price channel and Threshold tabs: each unit
// carries its own selling price and its own limits, so those two tabs are
// always the same rows as Units rather than separate lists.

import { z } from "zod";
import type { TableColumn } from "@/components/shared/repeating-table-field";
import type { Product, ProductUnit } from "@/types";

const productRowSchema = z
  .object({
    // Units tab
    unitName: z.string().min(1, "Unit name is required"),
    unitCode: z.string().min(1, "Code is required"),
    barcode: z.string(),
    fraction: z.coerce.number().min(0.001, "Must be above 0"),
    costPrice: z.coerce.number().min(0, "Cost cannot be negative"),
    // Price channel tab
    channelCode: z.string().min(1, "Channel is required"),
    price: z.coerce.number().min(0, "Price cannot be negative"),
    discount: z.coerce.number().min(0).max(100, "Discount is a percentage"),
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
  // One row per unit, shared by the Units / Price channel / Threshold tabs.
  productUnits: z.array(productRowSchema).min(1, "Add at least one unit"),
  // Tax management
  taxCategory: z.string().min(1, "Pick a tax category"),
  taxRate: z.coerce.number().min(0).max(100, "Rate is a percentage"),
  taxInclusive: z.boolean(),
  taxExempt: z.boolean(),
});

export type ProductFormValues = z.infer<typeof productSchemaBase>;
export type ProductRowValues = ProductFormValues["productUnits"][number];

/** Every barcode a product carries: the flat catalog one plus each unit row. */
export function barcodesOf(product: Pick<Product, "barcode" | "productUnits">): string[] {
  const all = [product.barcode, ...(product.productUnits ?? []).map((unit) => unit.barcode)];
  return all.map((code) => code.trim()).filter((code) => code !== "");
}

/**
 * The product schema plus barcode uniqueness.
 *
 * A blank barcode is allowed — not every item is labelled — but any code that is
 * entered must appear once inside the form and once across the catalog. The
 * catalog check arrives as a callback so this module stays free of store
 * imports, and the caller excludes the product being edited, otherwise saving a
 * product would collide with itself.
 */
export function makeProductSchema(barcodeTaken?: (barcode: string) => boolean) {
  return productSchemaBase.superRefine((values, ctx) => {
    const firstSeen = new Map<string, number>();

    values.productUnits.forEach((row, index) => {
      const barcode = row.barcode.trim();
      if (barcode === "") return;

      const first = firstSeen.get(barcode);
      const message =
        first !== undefined
          ? `Same barcode as row ${first + 1}`
          : barcodeTaken?.(barcode)
            ? "Already used by another product"
            : null;

      if (first === undefined) firstSeen.set(barcode, index);
      if (message === null) return;

      ctx.addIssue({ code: "custom", message, path: ["productUnits", index, "barcode"] });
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
    hint: "Every packaging unit this product trades in. A product needs at least one.",
  },
  {
    value: "price",
    label: "Price channel",
    title: "Price channel",
    hint: "One selling price per unit. These are the same rows as Units, so add rows there.",
  },
  {
    value: "tax",
    label: "Tax",
    title: "Tax management",
    hint: "How this product is taxed.",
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
  taxCategory: "tax",
  taxRate: "tax",
  taxInclusive: "tax",
  taxExempt: "tax",
};

// And which tab owns each column of a shared row.
const ROW_KEY_TAB: Record<string, FormTab> = {
  unitName: "units",
  unitCode: "units",
  barcode: "units",
  fraction: "units",
  costPrice: "units",
  channelCode: "price",
  price: "price",
  discount: "price",
  min: "threshold",
  max: "threshold",
  reorderAlert: "threshold",
};

export function tabForErrors(errors: Record<string, unknown>): FormTab | null {
  // Row errors arrive as errors.productUnits.<index>.<key>, so dig one level in
  // to land on the tab that actually holds the bad cell.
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

export const taxCategories = [
  { value: "standard", label: "Standard" },
  { value: "reduced", label: "Reduced" },
  { value: "zero", label: "Zero-rated" },
  { value: "exempt", label: "Exempt" },
];

export const unitColumns: TableColumn[] = [
  { key: "unitName", header: "Unit name", placeholder: "e.g. Piece" },
  { key: "unitCode", header: "Unit code", placeholder: "PC", width: "w-24" },
  { key: "barcode", header: "Barcode", placeholder: "Scan or type" },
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

export const channelColumns: TableColumn[] = [
  // Owned by the Units tab: shown for context so rows line up, never editable here.
  { key: "unitName", header: "Unit", readOnly: true },
  { key: "channelCode", header: "Channel code", placeholder: "RETAIL", width: "w-32" },
  {
    key: "price",
    header: "Selling price",
    type: "number",
    step: "0.01",
    min: 0,
    format: "currency",
    width: "w-32",
  },
  {
    key: "discount",
    header: "Discount %",
    type: "number",
    step: "1",
    min: 0,
    format: "percent",
    width: "w-28",
  },
];

export const thresholdColumns: TableColumn[] = [
  { key: "unitName", header: "Unit", readOnly: true },
  { key: "min", header: "Min qty", type: "number", min: 0, width: "w-28" },
  { key: "max", header: "Max qty", type: "number", min: 0, width: "w-28" },
  { key: "reorderAlert", header: "Reorder at", type: "number", min: 0, width: "w-28" },
];

/** One blank row of the shared table. All three tabs append this same shape. */
export const EMPTY_ROW: ProductRowValues = {
  unitName: "",
  unitCode: "",
  barcode: "",
  fraction: 1,
  costPrice: 0,
  channelCode: "RETAIL",
  price: 0,
  discount: 0,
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
  taxCategory: "standard",
  taxRate: 15,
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
 * Flattens the three stored arrays back into one row per unit. Catalog rows that
 * predate the tabs have no sub-records at all, so the first row picks up the flat
 * price / reorderPoint values — the same rule the form applies when saving.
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

  return units.map((unit, i) => {
    const channel = matchByUnit(product.priceChannels, unit.unitName, i, (c) => c.unitName);
    const threshold = matchByUnit(product.thresholds, unit.unitName, i, (t) => t.unitName);
    return {
      unitName: unit.unitName,
      unitCode: unit.unitCode ?? "",
      barcode: unit.barcode ?? "",
      fraction: unit.fraction ?? 1,
      costPrice: unit.costPrice ?? 0,
      channelCode: channel?.channelCode ?? (i === 0 ? "RETAIL" : ""),
      price: channel?.price ?? (i === 0 ? product.price : 0),
      discount: channel?.discount ?? 0,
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
    return { ...BLANK_VALUES, productUnits: BLANK_VALUES.productUnits.map((row) => ({ ...row })) };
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
    taxCategory: product.tax?.category ?? "standard",
    taxRate: product.tax?.rate ?? 15,
    taxInclusive: product.tax?.inclusive ?? false,
    taxExempt: product.tax?.exempt ?? false,
  };
}
