"use client";

// The catalog's one form: filing a product and correcting one are the same job with the same
// fields, so there is one component rather than a create page that drifts from the edit page.
//
// WHY EVERY AMOUNT AND COUNT IS A TEXT BOX
//   `price`, `cost`, `fraction`, `min` and the channel discounts are `numeric` columns, and the
//   contract guarding them (`lib/server/contracts/products.ts`) accepts a DECIMAL STRING and refuses
//   a number: "250.00", never 250.00000000000003. A `type="number"` input hands the form a
//   JavaScript number the moment a digit is typed, which is the float this repo forbids. So the
//   cells are text, the form validates them with the same shape the server validates, and the
//   string is sent unchanged. Nothing here multiplies two of them either: a carton's price is a
//   channel row the server holds, not a figure assembled in the browser.
//
// WHY THE THREE GRIDS REPLACE WHOLE
//   `PATCH /api/v1/products/:id` treats `units`, `channelPrices` and `thresholds` as the new grid
//   rather than a patch per row — the service deletes and reinserts inside its transaction. The
//   form therefore renders every row it was given, and a row removed here is a row removed there.
//   A per-row mutation endpoint alongside this one would be two vocabularies for one grid, and the
//   form would have to diff them correctly to avoid losing a price.
//
// WHAT THE FORM CANNOT SET
//   Stock, on-hand, reserved, branch. The endpoints have no field for those and neither does this
//   form: a product that could write its own shelf would be a way to invent inventory without a
//   goods receipt or a count sheet behind it.
//
// THE BASE UNIT IS A FACT WITH A MEMORY
//   Once the product has stock the server refuses to change `unitId` — a stored count is a count
//   OF that unit, so re-pointing it relabels history instead of converting it. The refusal is
//   surfaced in the dialog rather than pre-empted by disabling the picker, because only the
//   database knows whether a branch or movement row exists; this page knows only the page it shows.

import * as React from "react";
import { z } from "zod";
import { useWatch, type Control, type UseFormSetValue } from "react-hook-form";

import { FormDialog, type EditableFormProps } from "@/components/shared/form-dialog";
import { FieldGrid, FormSection } from "@/components/shared/form-section";
import { RepeatingTableField, type TableColumn } from "@/components/shared/repeating-table-field";
import { SelectInput, SwitchInput, TextAreaInput, TextInput } from "@/components/shared/form-field";
import { vatItems } from "@/components/shared/vat-field";
import { useIdempotencyKey } from "@/lib/api/use-idempotency-key"
import {
  createProduct,
  updateProduct,
  useBrands,
  useCategories,
  usePriceChannels,
  useUnits,
  useVatTypes,
  type PriceChannelOption,
  type ProductCreateBody,
  type ProductDetail,
  type UnitOption,
} from "@/lib/api/catalog";

/** Mirrors the contract: two decimals for money, three for counts, no sign, no exponent. */
const MONEY = /^\d{1,12}(\.\d{1,2})?$/;
const QTY = /^\d{1,12}(\.\d{1,3})?$/;
const MONEY_MSG = 'Money is an amount like "250.00" — digits and up to two decimals.';
const QTY_MSG = 'A quantity is a count like "24" or "0.5" — digits and up to three decimals.';

/** Required amount: blank is a hole in the catalog, not a zero. */
const moneyField = (required: string) => z.string().trim().min(1, required).regex(MONEY, MONEY_MSG);

/** A money or count cell that may be left blank, meaning "not filed" rather than zero. */
const optionalMoney = z.string().trim().regex(/^$|^\d{1,12}(\.\d{1,2})?$/, MONEY_MSG);
const optionalQty = z.string().trim().regex(/^$|^\d{1,12}(\.\d{1,3})?$/, QTY_MSG);

/**
 * A master id, or "" for "none".
 *
 * Deliberately not a uuid pattern: the only way to produce a value here is a select whose items are
 * the ids the master returned, so a shape check in the browser would guard against a bug that
 * cannot happen, while the real check stays where it belongs — a foreign key on the server.
 */
const masterId = z.string();

const packRowSchema = z.object({
  unitId: z.string().min(1, "Pick the unit this pack is."),
  fraction: z
    .string()
    .trim()
    .regex(QTY, QTY_MSG)
    .refine((value) => value !== "" && Number(value) > 0, "A pack must hold more than zero base units."),
  barcode: z.string().trim().max(64),
  altBarcodes: z.array(z.string().trim().max(64)).max(20),
  costPrice: optionalMoney,
});

const channelPriceRowSchema = z.object({
  channelCode: z.string().min(1, "Pick the price list this price belongs to."),
  unitId: z.string().min(1, "Pick the unit this price is for."),
  price: moneyField("Every priced row needs an amount."),
  discount: z
    .string()
    .trim()
    .regex(/^$|^\d{1,3}(\.\d{1,2})?$/, "The discount is a percentage, 0 to 100.")
    .refine((value) => value === "" || Number(value) <= 100, "The discount is a percentage, 0 to 100."),
});

const thresholdRowSchema = z
  .object({
    unitId: z.string().min(1, "Pick the unit these limits are counted in."),
    min: optionalQty,
    max: optionalQty,
    reorderAlert: optionalQty,
  })
  .refine((row) => row.max === "" || row.min === "" || Number(row.max) >= Number(row.min), {
    path: ["max"],
    // `product_thresholds` has this as a CHECK, so the alternative to saying it here is a 422 that
    // arrives after the operator has filled the whole form.
    message: "A maximum cannot sit below the minimum it is supposed to cap.",
  });

const productSchema = z
  .object({
    sku: z.string().trim().min(1, "A product without a SKU cannot be counted apart from its twins.").max(64),
    barcode: z.string().trim().max(64),
    name: z.string().trim().min(1, "The name prints on the receipt and the shelf label.").max(200),
    nameAlt: z.string().trim().max(200),
    description: z.string().trim().max(4000),
    categoryId: masterId,
    brandId: masterId,
    unitId: masterId,
    price: moneyField("The selling price is required. Use 0 for something you give away."),
    cost: moneyField("The cost is required. Use 0 when it genuinely has none."),
    reorderPoint: optionalQty,
    saleVatId: masterId,
    purchaseVatId: masterId,
    loyaltyMode: z.enum(["default", "fixed", "none"]),
    loyaltyPoints: optionalMoney,
    status: z.enum(["active", "archived"]),
    saleable: z.boolean(),
    purchasable: z.boolean(),
    rawMaterial: z.boolean(),
    packs: z.array(packRowSchema).max(20),
    channelPrices: z.array(channelPriceRowSchema).max(60),
    thresholds: z.array(thresholdRowSchema).max(20),
  })
  .refine((values) => values.loyaltyMode !== "fixed" || Number(values.loyaltyPoints || 0) > 0, {
    path: ["loyaltyPoints"],
    message: "A fixed loyalty override needs points per unit above zero — otherwise it is the same as “none”.",
  })
  .superRefine((values, ctx) => {
    // A channel price or a stock limit for a unit this product is not held in is the one catalog
    // inconsistency the database cannot catch: `product_channel_prices.unit_id` and
    // `product_thresholds.unit_id` are real units, they simply are not units OF this product. The
    // till would never offer that price and the low-stock report would never reach that limit, so
    // the row would sit there looking like a decision nobody made.
    const held = new Set([values.unitId, ...values.packs.map((row) => row.unitId)].filter(Boolean));
    const refuse = (path: [string, number, string]) =>
      ctx.addIssue({
        code: "custom",
        path,
        message: "This unit is not one the product is held in. Add its pack row first, or remove this row.",
      });
    values.channelPrices.forEach((row, index) => {
      if (row.unitId && !held.has(row.unitId)) refuse(["channelPrices", index, "unitId"]);
    });
    values.thresholds.forEach((row, index) => {
      if (row.unitId && !held.has(row.unitId)) refuse(["thresholds", index, "unitId"]);
    });
  });

type ProductFormValues = z.infer<typeof productSchema>;

const DEFAULT_VALUES: ProductFormValues = {
  sku: "",
  barcode: "",
  name: "",
  nameAlt: "",
  description: "",
  categoryId: "",
  brandId: "",
  unitId: "",
  price: "",
  cost: "",
  reorderPoint: "",
  saleVatId: "",
  purchaseVatId: "",
  loyaltyMode: "default",
  loyaltyPoints: "",
  status: "active",
  saleable: true,
  purchasable: true,
  rawMaterial: false,
  packs: [],
  channelPrices: [],
  thresholds: [],
};

/** An untouched optional box is omitted, not sent as an empty string the contract would reject. */
function text(value: string): string | undefined {
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}

/**
 * Form values → request body.
 *
 * Every amount passes through as the string that was typed: this function reshapes and omits, it
 * never parses, rounds or scales. That is the whole difference between this form and the demo screen
 * it replaces, which multiplied a pack price by a fraction in the browser and filed the result as
 * though it had been written down.
 */
function toBody(values: ProductFormValues): ProductCreateBody {
  return {
    sku: values.sku.trim(),
    barcode: text(values.barcode),
    name: values.name.trim(),
    nameAlt: text(values.nameAlt),
    description: text(values.description),
    categoryId: values.categoryId || null,
    brandId: values.brandId || null,
    unitId: values.unitId || null,
    price: values.price.trim(),
    cost: values.cost.trim(),
    reorderPoint: text(values.reorderPoint),
    saleVatId: values.saleVatId || null,
    purchaseVatId: values.purchaseVatId || null,
    loyaltyMode: values.loyaltyMode,
    loyaltyPoints: text(values.loyaltyPoints),
    status: values.status,
    saleable: values.saleable,
    purchasable: values.purchasable,
    rawMaterial: values.rawMaterial,
    units: values.packs.map((row) => ({
      unitId: row.unitId,
      fraction: row.fraction.trim(),
      barcode: text(row.barcode),
      altBarcodes: row.altBarcodes.map((code) => code.trim()).filter(Boolean),
      costPrice: text(row.costPrice),
    })),
    channelPrices: values.channelPrices.map((row) => ({
      channelCode: row.channelCode,
      unitId: row.unitId,
      price: row.price.trim(),
      discount: text(row.discount),
    })),
    thresholds: values.thresholds.map((row) => ({
      unitId: row.unitId,
      min: text(row.min) ?? "0",
      max: text(row.max),
      reorderAlert: text(row.reorderAlert),
    })),
  };
}

/**
 * "24.000" → "24", "0.500" → "0.5".
 *
 * A label only. Trimming zeros off a string is presentation; the figure that gets filed is still the
 * operator's own text, and nothing here parses a quantity into a number to shorten it.
 */
function showFraction(fraction: string): string {
  return fraction.includes(".") ? fraction.replace(/0+$/, "").replace(/\.$/, "") : fraction;
}

/** A unit as the operator knows it: name, code, the size the master pins for a pack, and its role here. */
function unitLabel(unit: UnitOption, baseUnitId: string): string {
  const parts: string[] = [];
  if (unit.abbreviation) parts.push(unit.abbreviation);
  if (!unit.isBase && unit.defaultFraction) parts.push(`×${showFraction(unit.defaultFraction)}`);
  if (unit.id === baseUnitId) parts.push("base");
  return parts.length > 0 ? `${unit.name} (${parts.join(" · ")})` : unit.name;
}


// ---------------------------------------------------------------------------
// The three grids
//
// Each is its own component for one reason: it has to read the rows beside it — which units are
// already taken, which units this product is held in — and reading them means watching the array,
// which means a hook. Hooks do not belong in `FormDialog`'s children callback: that runs inside the
// dialog's own render, so a hook there would register against the dialog's hook list and break the
// moment the dialog's own hooks changed.
// ---------------------------------------------------------------------------

type UnitItem = { value: string; label: string };

/** The units this product exists in: its base unit, then every pack row, in that order. */
function heldUnitItems(units: UnitOption[], baseUnitId: string, packs: { unitId: string }[]): UnitItem[] {
  const seen = new Set<string>();
  const items: UnitItem[] = [];
  for (const id of [baseUnitId, ...packs.map((row) => row.unitId)]) {
    if (!id || seen.has(id)) continue;
    const unit = units.find((candidate) => candidate.id === id);
    if (!unit) continue;
    seen.add(id);
    items.push({ value: unit.id, label: unitLabel(unit, baseUnitId) });
  }
  return items;
}

function PackGrid({
  control,
  setValue,
  units,
}: {
  control: Control<ProductFormValues>;
  setValue: UseFormSetValue<ProductFormValues>;
  units: UnitOption[];
}) {
  const baseUnitId = useWatch({ control, name: "unitId" }) ?? "";
  const packs = useWatch({ control, name: "packs" }) ?? [];

  /**
   * A unit appears once per product, so the rows offer each other's exclusions.
   *
   * A row's own choice always stays in its list, even if the base unit has just become that unit:
   * the pick-list may refuse to point a NEW row at the base, but it must not pretend a row that
   * already exists says nothing. Whether the combination is legal is the server's decision and it
   * says so loudly (a fraction must be above zero, and a base-unit change under stock is a CONFLICT).
   */
  function optionsFor(rowIndex: number): UnitItem[] {
    const own = packs[rowIndex]?.unitId ?? "";
    const usedElsewhere = new Set(
      packs.filter((_, index) => index !== rowIndex).map((row) => row?.unitId).filter(Boolean),
    );
    const items = units
      .filter((unit) => unit.id !== baseUnitId && !usedElsewhere.has(unit.id))
      .map((unit) => ({ value: unit.id, label: unitLabel(unit, baseUnitId) }));
    if (own && !items.some((item) => item.value === own)) {
      const unit = units.find((candidate) => candidate.id === own);
      items.unshift({
        value: own,
        label: unit ? unitLabel(unit, baseUnitId) : "That unit is no longer on the master",
      });
    }
    return items;
  }

  const columns: TableColumn[] = [
    { key: "unitId", header: "Pack unit", type: "select", width: "w-56" },
    { key: "fraction", header: "Base units in one", type: "text", width: "w-36", placeholder: "24" },
    { key: "costPrice", header: "Pack cost", type: "text", width: "w-28", placeholder: "0.00" },
    { key: "barcode", header: "Barcode", type: "text", width: "w-40", placeholder: "The pack's own code" },
    { key: "altBarcodes", header: "Other codes on this pack", type: "barcodes" },
  ];

  return (
    <RepeatingTableField
      control={control}
      name="packs"
      columns={columns}
      columnsFor={(rowIndex) =>
        columns.map((column) => (column.key === "unitId" ? { ...column, items: optionsFor(rowIndex) } : column))
      }
      emptyRow={{ unitId: "", fraction: "", costPrice: "", barcode: "", altBarcodes: [] }}
      minRows={0}
      addLabel="Add pack"
      emptyHint="Counted and sold in its base unit only. Add a pack when the shop also trades a carton, case or bag of this."
      codesFor={(row) => [
        String(row.barcode ?? ""),
        ...(Array.isArray(row.altBarcodes) ? (row.altBarcodes as string[]) : []),
      ]}
      onValueChange={(rowIndex, key, value) => {
        if (key !== "unitId") return;
        // The master's fixed pack size fills an EMPTY cell: a carton this shop already describes as
        // 24 should not have to say so twice, and a figure the operator typed by hand is theirs.
        if ((packs[rowIndex]?.fraction ?? "").trim() !== "") return;
        const unit = units.find((candidate) => candidate.id === value);
        if (unit?.defaultFraction) setValue(`packs.${rowIndex}.fraction`, unit.defaultFraction);
      }}
    />
  );
}

function ChannelPriceGrid({
  control,
  units,
  channels,
}: {
  control: Control<ProductFormValues>;
  units: UnitOption[];
  channels: PriceChannelOption[];
}) {
  const baseUnitId = useWatch({ control, name: "unitId" }) ?? "";
  const packs = useWatch({ control, name: "packs" }) ?? [];
  const unitItems = heldUnitItems(units, baseUnitId, packs);

  const columns: TableColumn[] = [
    {
      key: "channelCode",
      header: "Price list",
      type: "select",
      width: "w-48",
      items: channels.map((channel) => ({
        value: channel.code,
        label: channel.isDefault ? `${channel.name} · default` : channel.name,
      })),
    },
    { key: "unitId", header: "Unit", type: "select", width: "w-52", items: unitItems },
    { key: "price", header: "Price", type: "text", width: "w-28", placeholder: "0.00" },
    { key: "discount", header: "% off", type: "text", width: "w-24", placeholder: "0" },
  ];

  return (
    <RepeatingTableField
      control={control}
      name="channelPrices"
      columns={columns}
      emptyRow={{ channelCode: "", unitId: "", price: "", discount: "" }}
      minRows={0}
      addLabel="Add price"
      emptyHint="Sells at the price above on every list. A row here is what makes a wholesale or staff price for one unit of this product."
    />
  );
}

function ThresholdGrid({ control, units }: { control: Control<ProductFormValues>; units: UnitOption[] }) {
  const baseUnitId = useWatch({ control, name: "unitId" }) ?? "";
  const packs = useWatch({ control, name: "packs" }) ?? [];
  const unitItems = heldUnitItems(units, baseUnitId, packs);

  const columns: TableColumn[] = [
    { key: "unitId", header: "Unit", type: "select", width: "w-52", items: unitItems },
    { key: "min", header: "Minimum", type: "text", width: "w-28", placeholder: "0" },
    { key: "max", header: "Maximum", type: "text", width: "w-28", placeholder: "—" },
    { key: "reorderAlert", header: "Alert at", type: "text", width: "w-28", placeholder: "—" },
  ];

  return (
    <RepeatingTableField
      control={control}
      name="thresholds"
      columns={columns}
      emptyRow={{ unitId: "", min: "", max: "", reorderAlert: "" }}
      minRows={0}
      addLabel="Add limits"
      emptyHint="No per-unit limits. The reorder point under Prices is counted in base units and stands on its own."
    />
  );
}

// ---------------------------------------------------------------------------
// The form
// ---------------------------------------------------------------------------

export function ProductForm({
  onSaved,
  ...props
}: EditableFormProps<ProductDetail> & { onSaved?: () => void } = {}) {
  // The masters this form is built from. Each hook shares one cached read with every other picker in
  // the app, so opening this dialog costs at most five small GETs rather than five per field.
  const units = useUnits();
  const categories = useCategories();
  const brands = useBrands();
  const vatTypes = useVatTypes();
  const channels = usePriceChannels();

  // One key per intent: a retry after a dropped response reuses it, the next product mints a new one.
  const idempotencyKey = useIdempotencyKey("product-create");

  /**
   * Which masters this form could not read.
   *
   * Named rather than swallowed: an empty category picker looks exactly like a shop with no
   * categories, and an operator who files thirty products during that outage ends up with a catalog
   * no category report can group.
   */
  const mastersDown = [
    { name: "units", error: units.error },
    { name: "categories", error: categories.error },
    { name: "brands", error: brands.error },
    { name: "VAT types", error: vatTypes.error },
    { name: "price lists", error: channels.error },
  ].filter((master) => master.error !== null);

  return (
    <FormDialog
      trigger="New product"
      title="New product"
      description="What the catalog knows: the base unit it counts in, the money it sells and buys for, and the packs, price lists and stock limits built on them."
      submitLabel="File product"
      successMessage="Product filed"
      editSubmitLabel="Save product"
      size="grid"
      {...props}
      schema={productSchema}
      defaultValues={DEFAULT_VALUES}
      fromRecord={(record) => {
        const detail = record as unknown as ProductDetail;
        return {
          packs: (detail.units ?? []).map((row) => ({
            unitId: row.unitId,
            fraction: row.fraction,
            barcode: row.barcode ?? "",
            altBarcodes: row.altBarcodes ?? [],
            costPrice: row.costPrice,
          })),
          channelPrices: (detail.channelPrices ?? []).map((row) => ({
            channelCode: row.channelCode,
            unitId: row.unitId,
            price: row.price,
            discount: row.discount,
          })),
          thresholds: (detail.thresholds ?? []).map((row) => ({
            unitId: row.unitId,
            min: row.min,
            max: row.max ?? "",
            reorderAlert: row.reorderAlert ?? "",
          })),
        };
      }}
      onSubmit={async (values) => {
        const body = toBody(values);
        if (props.record) {
          await updateProduct(props.record.id, body);
        } else {
          await createProduct(body, idempotencyKey.current);
          idempotencyKey.rotate();
        }
        onSaved?.();
      }}
    >
      {({ control, setValue }) => (
        <>
          {mastersDown.length > 0 && (
            <p
              role="alert"
              className="rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive"
            >
              {mastersDown.map((master) => master.name).join(", ")} could not be read
              {mastersDown[0]?.error ? ` — ${mastersDown[0].error}` : ""}. The pickers below will be
              empty, and a product with no base unit cannot be counted — the server will refuse it.
            </p>
          )}

          <FormSection title="What it is" hint="The name and SKU print on every document this product appears on.">
            <FieldGrid cols={2}>
              <TextInput control={control} name="name" label="Name" required placeholder="e.g. Milk, full cream 1 L" />
              <TextInput control={control} name="sku" label="SKU" required placeholder="The shop's own code" />
            </FieldGrid>
            <FieldGrid cols={3}>
              <SelectInput
                control={control}
                name="categoryId"
                label="Category"
                items={[
                  { value: "", label: "No category" },
                  ...categories.rows.map((row) => ({ value: row.id, label: row.name })),
                ]}
              />
              <SelectInput
                control={control}
                name="brandId"
                label="Brand"
                items={[{ value: "", label: "No brand" }, ...brands.rows.map((row) => ({ value: row.id, label: row.name }))]}
              />
              <SelectInput
                control={control}
                name="unitId"
                label="Base unit"
                required
                description="Everything is counted in this. It cannot change once the product has stock."
                items={[
                  { value: "", label: units.loading ? "Loading units…" : "No unit chosen" },
                  ...units.rows.map((row) => ({ value: row.id, label: unitLabel(row, row.id) })),
                ]}
              />
            </FieldGrid>
            <FieldGrid cols={2}>
              <TextInput control={control} name="barcode" label="Barcode" placeholder="The scanner's first match" />
              <TextInput control={control} name="nameAlt" label="Second name" placeholder="For a bilingual shelf" />
            </FieldGrid>
            <TextAreaInput control={control} name="description" label="Description" placeholder="Anything the label does not say" />
          </FormSection>

          <FormSection title="Prices, tax and loyalty" hint="Amounts are typed as money. The server stores what you write, unchanged.">
            <FieldGrid cols={4}>
              <TextInput control={control} name="price" label="Selling price" required placeholder="0.00" />
              <TextInput control={control} name="cost" label="Cost" required placeholder="0.00" />
              <TextInput
                control={control}
                name="reorderPoint"
                label="Reorder point"
                placeholder="0"
                description="Base units. The low-stock report compares this with on hand."
              />
              <SelectInput
                control={control}
                name="loyaltyMode"
                label="Loyalty"
                items={[
                  { value: "default", label: "Shop default" },
                  { value: "fixed", label: "Fixed points per unit" },
                  { value: "none", label: "Earns nothing" },
                ]}
              />
            </FieldGrid>
            <FieldGrid cols={3}>
              <SelectInput
                control={control}
                name="saleVatId"
                label="Sale VAT type"
                items={[{ value: "", label: "No VAT type" }, ...vatItems(vatTypes.rows, "sale")]}
              />
              <SelectInput
                control={control}
                name="purchaseVatId"
                label="Purchase VAT type"
                items={[{ value: "", label: "No VAT type" }, ...vatItems(vatTypes.rows, "purchase")]}
              />
              <TextInput
                control={control}
                name="loyaltyPoints"
                label="Points per unit"
                placeholder="0"
                description="Only used when loyalty is a fixed override."
              />
            </FieldGrid>
          </FormSection>

          <FormSection title="What the shop uses it for" hint="Selling, buying and being consumed by a recipe are three separate claims.">
            <FieldGrid cols={2}>
              <SwitchInput control={control} name="saleable" label="Sells at the counter" />
              <SwitchInput control={control} name="purchasable" label="Can be bought in" />
              <SwitchInput control={control} name="rawMaterial" label="Used as a raw material" />
              <SelectInput
                control={control}
                name="status"
                label="Status"
                description="Archived keeps the history readable and takes it off the shelf."
                items={[
                  { value: "active", label: "Active" },
                  { value: "archived", label: "Archived" },
                ]}
              />
            </FieldGrid>
          </FormSection>

          <FormSection title="Packs" hint="One row per unit. The fraction is how many base units fit in one of these.">
            <PackGrid control={control} setValue={setValue} units={units.rows} />
          </FormSection>

          <FormSection title="Price lists" hint="A price for one unit on one list — wholesale, staff, export.">
            <ChannelPriceGrid control={control} units={units.rows} channels={channels.rows} />
          </FormSection>

          <FormSection
            title="Stock limits per unit"
            hint="For products counted in more than one unit. Minimum and maximum are counted in the row's own unit."
          >
            <ThresholdGrid control={control} units={units.rows} />
          </FormSection>
        </>
      )}
    </FormDialog>
  );
}
