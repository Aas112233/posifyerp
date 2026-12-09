"use client";

// Create and edit share this component: pass `product` to edit, omit it to
// create. View lives in product-view.tsx and reads the same field metadata.

import * as React from "react";
import { FormDialog } from "@/components/shared/form-dialog";
import { SelectInput, SwitchInput, TextAreaInput, TextInput } from "@/components/shared/form-field";
import { RepeatingTableField } from "@/components/shared/repeating-table-field";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { categories, brands } from "@/lib/data/mock";
import { priceChannelsStore, productsStore, unitsStore } from "@/lib/data/collections";
import { stockRowsOfProduct } from "@/lib/data/stock-posting";
import { baseUnitChangeError } from "@/lib/data/uom";
import { useCollection } from "@/lib/data/store";
import { toast } from "sonner";
import type { Product, Unit } from "@/types";
import {
  EMPTY_ROW,
  PRODUCT_TABS,
  autofillForUnit,
  channelColumnsFor,
  defaultsFor,
  makeProductSchema,
  priceColumnsFor,
  shelfCode,
  tabForErrors,
  thresholdColumns,
  unitColumnsFor,
  type FormTab,
  type PriceColumn,
  type ProductFormValues,
} from "@/components/forms/product-fields";
import { Control, useWatch, type UseFormSetValue } from "react-hook-form";
import { VatField } from "@/components/shared/vat-field";
import { vatNameOf, vatRateOf } from "@/lib/data/vat";
import { SectionIntro } from "@/components/forms/product-section";
import { barcodesOf } from "@/lib/data/product-search";

/**
 * The Price channel tab: the unit's base sale price, then one column per list.
 *
 * It edits the *same* rows as the Units tab (`productUnits`), which is the whole
 * point — the row is the unit, so a price cannot name a unit the product does not
 * have, adding a unit adds a row for free, and renaming or deleting a unit takes
 * its prices with it instead of orphaning them. Neither adding nor removing
 * happens here: a row is a unit, and units are made on the Units tab.
 *
 * Its own component so the empty hint can read the row count and the base-price
 * pair can watch the Tax tab's VAT settings — both need hooks.
 */
function PriceChannelTable({
  control,
  channels,
}: {
  control: Control<ProductFormValues>;
  channels: PriceColumn[];
}) {
  const unitRows = useWatch({ control, name: "productUnits" });
  // The base sale price column is a net / with-VAT pair, and both sibling
  // settings live on the Tax tab of this same form.
  const saleVatId = useWatch({ control, name: "saleVatId" });
  const taxInclusive = useWatch({ control, name: "taxInclusive" });
  const vatRate = vatRateOf(saleVatId);
  const inclusive = Boolean(taxInclusive);
  // Memoised: the column memo below keys on the pair settings, and a fresh
  // object literal every render would rebuild the table on every keystroke.
  const tax = React.useMemo(() => ({ rate: vatRate, inclusive }), [vatRate, inclusive]);
  const columns = React.useMemo(() => priceColumnsFor(channels, { tax }), [channels, tax]);

  return (
    <RepeatingTableField
      control={control}
      name="productUnits"
      columns={columns}
      emptyRow={EMPTY_ROW}
      canAdd={false}
      canRemove={() => false}
      emptyHint={
        (unitRows ?? []).length === 0
          ? "Add a unit on the Units tab first — a price belongs to a unit."
          : "No units yet."
      }
    />
  );
}

/**
 * The Units tab table. Row 1 stays the locked base unit, and the master unit
 * list backs the picker: its abbreviation becomes the unit code and its fixed
 * size the fraction. What a unit SELLS for is not here — the base sale price
 * lives on the Price channel tab, its one editor.
 */
function UnitsTable({
  control,
  setValue,
  unitList,
  product,
  savedNames,
}: {
  control: Control<ProductFormValues>;
  setValue: UseFormSetValue<ProductFormValues>;
  unitList: Unit[];
  product?: Product;
  savedNames: string[];
}) {
  const columns = React.useMemo(
    () => unitColumnsFor(unitList, savedNames),
    [unitList, savedNames],
  );
  // Row 1 is the product's base unit — the yardstick every other row is carved
  // from and the unit the stock ledger counts in. Chosen from base units at
  // creation; locked outright afterwards, because re-basing a live product
  // would silently rewrite what every existing stock row and movement means.
  const firstRowColumns = React.useMemo(
    () =>
      product
        ? unitColumnsFor(unitList, savedNames, { lockIdentity: true })
        : unitColumnsFor(unitList, undefined, { baseOnly: true }),
    [unitList, product, savedNames],
  );

  return (
    <RepeatingTableField
      control={control}
      name="productUnits"
      columns={columns}
      columnsFor={(i) => (i === 0 ? firstRowColumns : columns)}
      canRemove={(i) => i !== 0}
      // What this row already answers to — its own barcode and its extra
      // codes — so the barcode editor can refuse a clash with another unit
      // while the code is being typed instead of at submit.
      codesFor={(row) =>
        [
          typeof row.barcode === "string" ? row.barcode.trim() : "",
          ...(Array.isArray(row.altBarcodes) ? (row.altBarcodes as string[]) : []),
        ].filter((code) => code !== "")
      }
      emptyRow={EMPTY_ROW}
      addLabel="Add unit"
      onValueChange={(i, key, value, row) => {
        // Abbreviation is the unit code: picking a master unit always
        // follows it. The fraction follows only for fixed-size units and
        // only overwrites a cell the shop has not typed by hand.
        if (key !== "unitName") return;
        const patch = autofillForUnit(unitList, String(value), row);
        if (patch.unitCode !== undefined) {
          setValue(`productUnits.${i}.unitCode`, patch.unitCode);
        }
        if (patch.fraction !== undefined) {
          setValue(`productUnits.${i}.fraction`, patch.fraction);
        }
      }}
    />
  );
}

export function ProductForm({
  product,
  open,
  onOpenChange,
}: {
  /** When set the form edits this product instead of creating one. */
  product?: Product;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
} = {}) {
  const editing = Boolean(product);
  // Lives outside FormDialog's children so both onInvalid and <Tabs> see it.
  const [tab, setTab] = React.useState<FormTab>("description");

  // The master unit list backs the Units tab's picker. A reference table of
  // tens of rows — subscribing is cheap and stays correct when a unit is
  // added mid-session.
  const unitList = useCollection(unitsStore);
  const savedNames = React.useMemo(
    () => (product ? [product.unitName, ...(product.productUnits ?? []).map((u) => u.unitName)] : []),
    [product],
  );

  // The price-list master backs the Price channel tab's columns. Subscribing means
  // a list created on the Price Channels screen grows a column without reopening
  // this form. A retired list the product is still priced on keeps its column —
  // dropping it would silently delete a price the shop set.
  const channelMaster = useCollection(priceChannelsStore);
  const keptChannels = React.useMemo(
    () => (product?.priceChannels ?? []).map((entry) => entry.channelCode),
    [product],
  );
  const channelCols = React.useMemo(
    () => channelColumnsFor(channelMaster, keptChannels),
    [channelMaster, keptChannels],
  );

  // Barcode uniqueness needs the catalog, so the schema is built with the live
  // store: products created earlier in the session count too. The product being
  // edited is excluded by id, otherwise saving would collide with itself.
  const schema = React.useMemo(
    () =>
      makeProductSchema((barcode) =>
        productsStore
          .get()
          .some((other) => other.id !== product?.id && barcodesOf(other).includes(barcode)),
      ),
    [product?.id],
  );

  return (
    <FormDialog
      trigger="New product"
      title={editing ? "Edit product" : "New product"}
      description={editing ? `Update ${product?.name}.` : "Add an item to your catalog."}
      submitLabel={editing ? "Save changes" : "Create product"}
      successMessage={editing ? "Product updated" : "Product created"}
      hideTrigger={editing}
      open={open}
      onOpenChange={onOpenChange}
      schema={schema}
      size="grid"
      onInvalid={(errors) => {
        const next = tabForErrors(errors as Record<string, unknown>);
        if (next) setTab(next);
      }}
      defaultValues={defaultsFor(product)}
      onSubmit={(values: ProductFormValues) => {
        // One shared row array in, three stored collections out. The products
        // list still reads the flat price / cost / reorderPoint / unitName /
        // barcode fields too, so those come off the first row rather than being
        // asked for twice; an empty value falls back to what is already stored,
        // so editing one tab cannot silently zero another.
        const rows = values.productUnits;
        const primaryRow = rows[0];

        // The base unit is a COUNT, not a label: every stock row and ledger
        // entry is "N of it". Re-basing a product that already holds stock
        // would re-label that history instead of converting it, so the Units
        // tab locks the row and this refuses the change if a future caller
        // ever writes a product through some other path.
        const nextBase = primaryRow?.unitName || product?.unitName || "Piece";
        const blocked = product
          ? baseUnitChangeError(product.unitName, nextBase, stockRowsOfProduct(product.id).length > 0)
          : null;
        if (blocked) {
          toast.error(blocked);
          // Rethrow so FormDialog keeps the dialog open — it only closes and
          // reports "Saved" when the submit returns normally.
          throw new Error(blocked);
        }

        const category = categories.find((c) => c.id === values.categoryId);
        const brand = brands.find((b) => b.id === values.brandId);

        const productUnits = rows.map((row) => ({
          unitName: row.unitName,
          unitCode: row.unitCode,
          barcode: row.barcode,
          // Trimmed, blanks dropped, repeats collapsed. Uniqueness *across the
          // catalog* is the schema's business; this only tidies what the editor
          // was handed — a reader can leave a trailing space, a paste can repeat.
          altBarcodes: [
            ...new Set(row.altBarcodes.map((code) => code.trim()).filter((code) => code !== "")),
          ],
          fraction: row.fraction,
          costPrice: row.costPrice,
        }));
        // One table per job, one stored array between them: the unit rows carry the
        // shelf price, and each unit's price-matrix cells fan back out into the flat
        // `priceChannels` array the till reads, tagged with their unit and list. A
        // cell with no price is not "free", it is "not priced on this list", so it
        // is not stored — the shelf price stands instead.
        const shelf = shelfCode();
        const shelfPrices = rows
          .filter((row) => row.unitName !== "" && row.price > 0)
          .map((row) => ({ unitName: row.unitName, channelCode: shelf, price: row.price, discount: 0 }));
        const listPrices = rows.flatMap((row) => {
          if (row.unitName === "") return [];
          return Object.entries(row.channels ?? {})
            // The shelf column edits `price`, never a cell, so this can only see
            // list cells — but the guard keeps a stale stored entry from doubling
            // the shelf price if one ever reaches the form.
            .filter(([code, cell]) => code !== "" && code !== shelf && Number(cell?.price) > 0)
            .map(([code, cell]) => ({
              unitName: row.unitName,
              channelCode: code,
              price: Number(cell.price),
              discount: Number(cell.discount) || 0,
            }));
        });
        const priceChannels = [...shelfPrices, ...listPrices];
        const thresholds = rows
          .filter((row) => row.min > 0 || row.max > 0 || row.reorderAlert > 0)
          .map((row) => ({
            unitName: row.unitName,
            min: row.min,
            max: row.max,
            reorderAlert: row.reorderAlert,
          }));

        const payload = {
          name: values.name,
          nameAlt: values.nameAlt,
          description: values.description,
          sku: values.sku,
          barcode: primaryRow?.barcode || product?.barcode || "",
          categoryId: values.categoryId,
          categoryName: category?.name ?? "No category",
          brandId: values.brandId,
          brandName: brand?.name ?? "Unbranded",
          unitName: primaryRow?.unitName || product?.unitName || "Piece",
          price: rows.find((row) => row.price > 0)?.price ?? product?.price ?? 0,
          cost: primaryRow?.costPrice ?? product?.cost ?? 0,
          reorderPoint: primaryRow?.reorderAlert ?? product?.reorderPoint ?? 0,
          saleable: values.saleable,
          purchasable: values.purchasable,
          // The Active toggle owns status, which the list renders as a badge.
          status: values.active ? "active" : "archived",
          // Never reset on edit: stock is owned by other screens.
          stock: product?.stock ?? 0,
          productUnits,
          priceChannels,
          thresholds,
          tax: {
            saleVatId: values.saleVatId,
            purchaseVatId: values.purchaseVatId,
            // Echoes of the sale type for paper and legacy readers: category
            // keeps its old lowercase name, rate the master's percentage. The
            // master is the source — these are refreshed whenever the product
            // is saved.
            category: vatNameOf(values.saleVatId).toLowerCase() || "standard",
            rate: vatRateOf(values.saleVatId),
            inclusive: values.taxInclusive,
            exempt: values.taxExempt,
          },
        } satisfies Omit<Product, "id">;

        if (product) productsStore.update(product.id, payload);
        else productsStore.add(payload);
      }}
    >
      {({ control, setValue }) => (
        <Tabs value={tab} onValueChange={(value) => setTab(value as FormTab)} className="min-w-0">
          <TabsList className="w-full justify-start gap-1 overflow-x-auto">
            {PRODUCT_TABS.map((t) => (
              <TabsTrigger key={t.value} value={t.value}>
                {t.label}
              </TabsTrigger>
            ))}
          </TabsList>

          <TabsContent value="description" className="grid gap-4 pt-4">
            <SectionIntro tab="description" />
            <div className="grid grid-cols-2 gap-4">
              <TextInput control={control} name="name" label="Product name" required placeholder="e.g. Arabica Coffee Beans 500g" />
              <TextInput control={control} name="nameAlt" label="Product name (second language)" placeholder="Optional" />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <SelectInput
                control={control}
                name="categoryId"
                label="Product category"
                required
                items={categories.map((c) => ({ value: c.id, label: c.name }))}
              />
              <SelectInput control={control} name="brandId" label="Brand" items={brands.map((b) => ({ value: b.id, label: b.name }))} />
            </div>
            <TextAreaInput
              control={control}
              name="description"
              label="Product description"
              placeholder="Shown on the product page and receipts"
            />
            <div className="grid grid-cols-2 gap-4">
              <TextInput control={control} name="sku" label="SKU" required placeholder="SKU-1042" />
            </div>
            <div className="grid gap-1 rounded-lg border p-3">
              <SwitchInput
                control={control}
                name="saleable"
                label="Saleable"
                description="Can be sold to customers"
              />
              <SwitchInput
                control={control}
                name="purchasable"
                label="Purchasable"
                description="Can be bought from suppliers"
              />
              <SwitchInput
                control={control}
                name="active"
                label="Active"
                description="Listed in the catalog. Turning this off archives the product."
              />
            </div>
          </TabsContent>

          <TabsContent value="units" className="grid gap-4 pt-4">
            <SectionIntro tab="units" />
            <UnitsTable
              control={control}
              setValue={setValue}
              unitList={unitList}
              product={product}
              savedNames={savedNames}
            />
          </TabsContent>

          <TabsContent value="price" className="grid gap-4 pt-4">
            <SectionIntro tab="price" />
            <PriceChannelTable control={control} channels={channelCols} />
          </TabsContent>

          <TabsContent value="tax" className="grid gap-4 pt-4">
            <SectionIntro tab="tax" />
            <div className="grid grid-cols-2 gap-4">
              {/* Rates live on the VAT types screen; this picks which one each
                  side of trade applies. */}
              <VatField control={control} scope="sale" name="saleVatId" label="VAT on sales" required />
              <VatField control={control} scope="purchase" name="purchaseVatId" label="VAT on purchases" required />
            </div>
            <div className="grid gap-1 rounded-lg border p-3">
              <SwitchInput control={control} name="taxInclusive" label="Prices include tax" />
              <SwitchInput control={control} name="taxExempt" label="Tax exempt" />
            </div>
          </TabsContent>

          <TabsContent value="threshold" className="grid gap-4 pt-4">
            <SectionIntro tab="threshold" />
            <RepeatingTableField
              control={control}
              name="productUnits"
              columns={thresholdColumns}
              emptyRow={EMPTY_ROW}
              addLabel="Add unit"
            />
          </TabsContent>
        </Tabs>
      )}
    </FormDialog>
  );
}
