"use client";

// Repeating line-item editor used by purchase orders and quotations.
// `name` points at a FieldValues array of { productId, quantity, unitCost }.
// The product cell is the shared searchable picker, so a line can be added by
// typing a name, an SKU or a scanned barcode.

import * as React from "react";
import {
  Controller,
  useFieldArray,
  useWatch,
  type Control,
  type FieldValues,
  type Path,
  type UseFormSetValue,
} from "react-hook-form";
import { HistoryIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ProductBrowserButton, ProductCombobox } from "@/components/shared/product-picker";
import { lineTotal } from "@/lib/document-math";
import { formatQty, round3, toBase } from "@/lib/uom";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { cn, currencySymbol, roundMoney } from "@/lib/utils";
import { useProductLookup, useUnits, type ProductDetail, type ProductPurpose } from "@/lib/api/catalog";

// Column templates as arrays: the optional "last cost" column slots in right
// after the price, so the typist compares against history while typing. One
// composer means the header and the rows can never drift apart.
//
//   pricing        #, product, qty, cost, disc, total, remove
//   units          #, product, unit, qty, on-hand, remove
//   unitsPricing   #, product, unit, qty, cost, disc, total, on-hand, remove
// Every column except the product is fixed at its content width — a number is
// a number, growing the column does not make it more true. The product column
// is the one flexible cell and absorbs the leftover, the way a name column does
// in any real table: it is also the field that must stay readable — a picker
// showing "Alani Nu Cotton Candy, 12…" is how an operator knows they rang up
// the right item — so it is floored, and it is never capped, because a capped
// remainder becomes a dead empty column at the table's end.
const PRODUCT_COL = "minmax(10rem, 1fr)";
const GRID_TEMPLATES = {
  pricing: ["36px", PRODUCT_COL, "64px", "120px", "110px", "90px", "44px"],
  quantity: ["36px", PRODUCT_COL, "96px", "44px"],
  units: ["36px", PRODUCT_COL, "120px", "64px", "130px", "44px"],
  unitsPricing: ["36px", PRODUCT_COL, "120px", "64px", "120px", "110px", "90px", "130px", "44px"],
} satisfies Record<string, string[]>;

/** The slot in each template that holds the unit-cost input. */
const COST_SLOT: Record<keyof typeof GRID_TEMPLATES, number> = {
  pricing: 3,
  quantity: -1,
  units: -1,
  unitsPricing: 4,
};

/**
 * What the cost column becomes when the host asked for the untaxed/taxed pair:
 * two boxes and their captions side by side. Anything narrower and the pair
 * collapses into unreadable slivers.
 */
const PAIR_COST_WIDTH = "190px";

const LAST_COST_WIDTH = "100px";

/**
 * A control inside a table cell: the cell's own gridlines are its border, so
 * the input's rounded chip border goes transparent and its corners go square.
 * Focus still lights the real border and ring — the field announces itself when
 * it is being typed into, and reads as plain text in a grid the rest of the
 * time, the way a spreadsheet cell does.
 */
const CELL_CONTROL = "rounded-none border-transparent bg-transparent shadow-none";

/**
 * The column widths for one shape of line, as a `grid-template-columns` value.
 *
 * Returned as data and applied with an inline `style`, not composed into a
 * `grid-cols-[…]` class name: Tailwind can only emit a utility it can see written
 * out in the source, and a class string assembled at runtime is exactly the case it
 * cannot see. Composing the class here produced a form where every line stacked
 * vertically instead of lining up — the columns silently did not exist.
 */
function composeGrid(
  template: keyof typeof GRID_TEMPLATES,
  withLastCost: boolean,
  withPair: boolean,
  withRemove: boolean,
): string {
  const parts = [...GRID_TEMPLATES[template]];
  if (COST_SLOT[template] >= 0) {
    if (withPair) parts[COST_SLOT[template]] = PAIR_COST_WIDTH;
    if (withLastCost) parts.splice(COST_SLOT[template] + 1, 0, LAST_COST_WIDTH);
  }
  // The remove column exists only while there is something to remove. A
  // one-line document has no trash button (deleting the last line would leave
  // an empty document), and keeping its column anyway reads as a broken,
  // empty table end.
  if (!withRemove) parts.pop();
  return parts.join(" ");
}

type WatchedLine = {
  productId?: string;
  quantity?: number;
  unitCost?: number;
  discount?: number;
  discountMode?: "amount" | "percent";
  unitName?: string;
  unitCode?: string;
  fraction?: number;
};

/** A unit a line can be typed in: the base, or one of the product's alternates. */
type LineUnit = { unitName: string; unitCode: string; fraction: number; costPrice?: number };

export function LineItemsField<T extends FieldValues>({
  control,
  name,
  purpose = "purchase",
  unitLabel = "Unit",
  setValue,
  pricing = true,
  units = false,
  stockOf,
  lastPurchaseOf,
  onPurchaseHistory,
  taxRateName,
  inclusive,
}: {
  control: Control<T>;
  name: Path<T>;
  /** Sale hides non-saleable items, purchase non-purchasable ones. */
  purpose?: ProductPurpose;
  /** What the price column is called: "Unit" on a quote, "Cost" on an order. */
  unitLabel?: string;
  /** From the host form; lets picking a product auto-fill the price cell. */
  setValue?: UseFormSetValue<T>;
  /**
   * false drops the price, discount and total columns. A stock transfer moves
   * quantities, not money — showing a discount there invites a number that no
   * record will ever honour.
   */
  pricing?: boolean;
  /**
   * true adds a per-line unit picker (base unit plus the product's alternate
   * units with their fractions) and an on-hand readout converted to the
   * selected unit, so a line typed "5 box ×12" is checked and shown as boxes.
   */
  units?: boolean;
  /**
   * Where "on hand" is measured — e.g. the transfer's origin warehouse.
   * Defaults to the catalog total; the resolver must be an indexed lookup,
   * never a scan of the stock table.
   */
  stockOf?: (productId: string) => number | undefined;
  /**
   * Last purchased price for the line's product, from any supplier. Supplying it
   * adds the "last cost" column; omit it where history is meaningless.
   */
  lastPurchaseOf?: (
    productId: string | undefined,
  ) => { unitCost: number; supplierName: string; at: string; invoiceNo?: string } | undefined;
  /** Opens the price-history dialog for the line's product. */
  onPurchaseHistory?: (productId: string | undefined) => void;
  /**
   * Set on priced documents: the price cell becomes a PAIR — "without tax"
   * and "with tax" — and typing either fills the other through the document's
   * live VAT rate. The stored field stays the single canonical price; see
   * `inclusive`.
   */
  taxRateName?: Path<T>;
  /**
   * What the canonical unitCost MEANS, matching the document maths: true when
   * the shop prices tax-inclusive (unitCost is the gross), false when it is
   * the net. Defaults to false.
   */
  inclusive?: boolean;
}) {
  const template = units ? (pricing ? "unitsPricing" : "units") : pricing ? "pricing" : "quantity";
  // Read per render, not once at module load: the currency lives on Settings →
  // General, and a discount unit frozen to "$" would be a quiet lie for a shop
  // billing in another money.
  const money = currencySymbol();
  const { fields, append, remove } = useFieldArray({ control, name: name as never });
  // The remove column joins the grid only once a second line exists to remove.
  const grid = composeGrid(
    template,
    Boolean(lastPurchaseOf && pricing),
    Boolean(taxRateName),
    fields.length > 1,
  );
  // Live values so each line's total reads as you type, the way a paper document does.
  const watchedLines = (useWatch({ control, name: name as never }) ?? []) as WatchedLine[];
  // The document's VAT rate is the lens the price pair works through: both
  // cells are views of the one canonical number, and switching the VAT type
  // re-renders them instantly. Watched off the whole form (unconditional hook
  // call); unused when the host does not ask for a pair.
  const formValues = useWatch({ control }) as Record<string, unknown> | undefined;
  const docTaxRate = Number(taxRateName ? formValues?.[taxRateName as string] : 0) || 0;
  const taxFactor = 1 + docTaxRate / 100;
  const pricePair = Boolean(taxRateName);
  // Catalog costs are net. In a tax-inclusive shop the canonical cell is the
  // gross, so every auto-fill is grossed up before it is written.
  const toCanonical = (net: number) => (pricePair && inclusive ? roundMoney(net * taxFactor) : net);

  // A document line holds only a product id, so each unknown id is read once from
  // `/api/v1/products/:id` and remembered for the life of the editor. Fetching the whole
  // catalog to price one row is the "load a table to draw a form" cost AGENTS.md forbids.
  const { find: findProduct } = useProductLookup();
  /**
   * The catalog price to auto-fill into the price cell.
   *
   * `price` and `cost` arrive as decimal strings because the columns are numeric(14,2). The
   * parse happens at the display edge: it seeds an input the operator may overwrite, and the
   * body the form submits carries whatever they leave there. No total is ever rebuilt from
   * it — the server prices the document again from the costs it receives.
   */
  const priceOf = (product: ProductDetail | undefined) =>
    product ? Number(purpose === "purchase" ? product.cost : product.price) : undefined;

  // The master unit list backs the unit picker here exactly as it backs the product form:
  // abbreviation is the unit code, a fixed unit carries its fraction. Tens of rows, one read;
  // a product row names its unit, and only the master knows what that name prints as.
  const { rows: unitRows } = useUnits();
  const unitCodeByName = React.useMemo(() => new Map(unitRows.map((u) => [u.name, u])), [unitRows]);

  /** "Carton (ctn ×24)" / "Piece (pc)" — the typist sees what the qty means. */
  const lineUnitLabel = (u: LineUnit) => {
    const size = Number(u.fraction) !== 1 ? `×${u.fraction}` : "";
    const code = u.unitCode ? [u.unitCode, size].filter(Boolean).join(" ") : size;
    return code ? `${u.unitName} (${code})` : u.unitName;
  };

  /** The units a line may be typed in: always the base first, then alternates. */
  function unitsOf(productId?: string): LineUnit[] {
    const p = findProduct(productId);
    // No base unit means the product cannot be typed in anything: a line in "nothing" is
    // a quantity nobody can convert, so the picker offers no unit rather than inventing one.
    if (!p || !p.unitName) return [];
    const base: LineUnit = {
      unitName: p.unitName,
      unitCode: unitCodeByName.get(p.unitName)?.abbreviation ?? "",
      fraction: 1,
      costPrice: Number(p.cost),
    };
    const alt = (p.units ?? [])
      .map((u) => ({ ...u, fraction: Number(u.fraction) }))
      .filter((u) => u.unitName !== base.unitName && Number.isFinite(u.fraction) && u.fraction > 0)
      .map((u) => ({
        unitName: u.unitName,
        unitCode: u.unitCode || unitCodeByName.get(u.unitName)?.abbreviation || "",
        fraction: u.fraction,
        costPrice: Number(u.costPrice),
      }));
    return [base, ...alt];
  }

  /** The unit a line is currently in — the base when none was picked yet. */
  function unitOf(line: WatchedLine): LineUnit | undefined {
    const all = unitsOf(line.productId);
    if (!line.unitName) return all[0];
    return all.find((u) => u.unitName === line.unitName) ?? all[0];
  }

  // Bulk add from the catalog browser: one line per chosen product, priced from
  // the record so a PO line starts at cost and a quotation line at price.
  function addMany(productIds: string[]) {
    for (const id of productIds) {
      const base = unitsOf(id)[0];
      append({
        productId: id,
        quantity: 1,
        unitCost: toCanonical(priceOf(findProduct(id)) ?? 0),
        discount: 0,
        discountMode: "amount",
        unitName: base?.unitName ?? "",
        unitCode: base?.unitCode ?? "",
        fraction: base?.fraction ?? 1,
      } as never);
    }
  }

  /**
   * Picking a product fills the empty price cell with its catalog price/cost.
   * Re-picking a different product also updates a price that is still the
   * previous product's auto price — a hand-typed price is never overwritten.
   */
  function onProductChange(index: number, id: string) {
    const previous = watchedLines[index];
    const current = Number(previous?.unitCost) || 0;
    const prevNet = priceOf(findProduct(previous?.productId));
    const previousAuto = prevNet === undefined ? -1 : toCanonical(prevNet);
    const auto = priceOf(findProduct(id));
    const autoCanonical = auto === undefined ? undefined : toCanonical(auto);
    if (setValue && id && autoCanonical !== undefined && (current === 0 || current === previousAuto)) {
      setValue(`${name}.${index}.unitCost` as never, autoCanonical as never);
    }
    // A different product is a different base unit: the line resets to it so
    // the quantity and the on-hand readout keep meaning the same thing. The
    // code and fraction follow the base, the same fill the product form does.
    if (setValue && units) {
      const base = unitsOf(id)[0];
      setValue(`${name}.${index}.unitName` as never, (base?.unitName ?? "") as never);
      setValue(`${name}.${index}.unitCode` as never, (base?.unitCode ?? "") as never);
      setValue(`${name}.${index}.fraction` as never, (base?.fraction ?? 1) as never);
    }
  }

  /**
   * Switching a line's unit writes the unit's code and size onto the line —
   * the document then states in its own rows that it was typed "5 Carton ×24",
   * not just "5 Carton" — and re-prices an auto-filled cost cell the same way
   * a product pick does: the unit's own cost, or base cost × fraction. A price
   * that was typed by hand is never touched.
   */
  function onUnitChange(index: number, unitName: string) {
    const line = watchedLines[index];
    const p = findProduct(line?.productId);
    const u = unitsOf(line?.productId).find((x) => x.unitName === unitName);
    if (!setValue || !p || !u) return;
    setValue(`${name}.${index}.unitName` as never, unitName as never);
    setValue(`${name}.${index}.unitCode` as never, u.unitCode as never);
    setValue(`${name}.${index}.fraction` as never, u.fraction as never);
    const current = Number(line?.unitCost) || 0;
    const prevUnit = unitOf({ ...line, unitName: line?.unitName });
    // A pack's own cost when the supplier filed one, otherwise the base cost scaled by the
    // pack size — the same rule the picker uses, so switching units cannot change a price
    // that the operator did not touch by a second path.
    const baseCost = Number(p.cost)
    const basePrice = Number(p.price)
    const previousAuto = toCanonical(
      purpose === "purchase"
        ? (prevUnit?.costPrice ?? Math.round(baseCost * (prevUnit?.fraction ?? 1) * 100) / 100)
        : Math.round(basePrice * (prevUnit?.fraction ?? 1) * 100) / 100,
    );
    const auto = toCanonical(
      purpose === "purchase"
        ? (u.costPrice ?? Math.round(baseCost * u.fraction * 100) / 100)
        : Math.round(basePrice * u.fraction * 100) / 100,
    );
    if (current === 0 || current === previousAuto) {
      setValue(`${name}.${index}.unitCost` as never, auto as never);
    }
  }

  return (
    <div className="grid divide-y overflow-hidden rounded-lg border">
      <div
        className="grid items-center bg-muted/40 text-[11px] font-medium text-muted-foreground [&>*]:min-w-0 [&>*]:px-1.5 [&>*]:py-2 [&>*:not(:last-child)]:border-e"
        style={{ gridTemplateColumns: grid }}
      >
        <span>#</span>
        <span>Product</span>
        {units && <span>Unit</span>}
        <span>Qty</span>
        {pricing && (
          <>
            <span>{unitLabel}</span>
            {lastPurchaseOf && <span>Last cost</span>}
            <span>Disc.</span>
            <span className="text-right">Total</span>
          </>
        )}
        {units && <span className="text-right">On hand</span>}
        {fields.length > 1 && <span />}
      </div>
      {fields.map((field, index) => {
        const watched = watchedLines[index];
        const total = lineTotal({
          quantity: Number(watched?.quantity) || 1,
          unitCost: Number(watched?.unitCost) || 0,
          discount: Number(watched?.discount) || 0,
          discountMode: watched?.discountMode === "percent" ? "percent" : "amount",
        });
        return (
        <div
          key={field.id}
          className="grid items-center [&>*]:min-w-0 [&>*]:px-1.5 [&>*]:py-1.5 [&>*:not(:last-child)]:border-e"
          style={{ gridTemplateColumns: grid }}
        >
          {/* Numbered because a document line is what a customer or supplier
              quotes back when querying it — "line 3 is wrong", not "the second
              row". */}
          <span className="flex h-8 items-center text-xs tabular-nums text-muted-foreground">
            {index + 1}
          </span>
          <Controller
            control={control}
            name={`${name}.${index}.productId` as never}
            render={({ field: product, fieldState }) => (
              <ProductCombobox
                purpose={purpose}
                value={(product.value as string) ?? ""}
                invalid={fieldState.invalid}
                className={CELL_CONTROL}
                onChange={(id) => {
                  product.onChange(id);
                  onProductChange(index, id);
                  product.onBlur();
                }}
                onBlur={product.onBlur}
              />
            )}
          />
          {/* The line's unit: a select when the product trades in more than
              one, a quiet label otherwise. Fractions ride on the label so the
              typist sees what "5" actually means. */}
          {units && (
            <Controller
              control={control}
              name={`${name}.${index}.unitName` as never}
              render={({ field: unit }) => {
                const opts = unitsOf(watched?.productId);
                const value = (unit.value as string) || opts[0]?.unitName || "";
                if (opts.length <= 1)
                  return (
                    <span className="flex h-8 items-center truncate text-xs text-muted-foreground">
                      {opts[0] ? lineUnitLabel(opts[0]) : "—"}
                    </span>
                  );
                return (
                  <Select
                    items={opts.map((u) => ({ value: u.unitName, label: lineUnitLabel(u) }))}
                    value={value}
                    onValueChange={(v) => onUnitChange(index, String(v))}
                  >
                    <SelectTrigger id={`${name}.${index}.unitName`} className={cn("h-8 w-full text-xs", CELL_CONTROL)}>
                      <SelectValue placeholder="Unit…" />
                    </SelectTrigger>
                    <SelectContent>
                      {opts.map((u) => (
                        <SelectItem key={u.unitName} value={u.unitName}>
                          {lineUnitLabel(u)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                );
              }}
            />
          )}
          <Controller
            control={control}
            name={`${name}.${index}.quantity` as never}
            render={({ field: quantity }) => (
              <Input
                type="number"
                min={1}
                className={cn("h-8", CELL_CONTROL)}
                value={(quantity.value as number) ?? 1}
                onChange={(event) => quantity.onChange(Number(event.target.value) || 1)}
              />
            )}
          />
          {/* Price, discount and line total exist only on money documents. */}
          {pricing && (
            <>
          <Controller
            control={control}
            name={`${name}.${index}.unitCost` as never}
            render={({ field: cost }) => {
              const canonical = Number(cost.value) || 0;
              // One stored price, shown twice: the pair is the same number seen
              // without and with the document's VAT. Typing either rewrites the
              // canonical through the rate, so the two can never disagree and
              // the document maths keeps exactly one money field per line.
              const excl = inclusive ? canonical / taxFactor : canonical;
              const incl = inclusive ? canonical : canonical * taxFactor;
              if (!pricePair)
                return (
                  <Input
                    type="number"
                    step="0.01"
                    min={0}
                    className={cn("h-8", CELL_CONTROL)}
                    placeholder="0.00"
                    value={(cost.value as number) ?? ""}
                    onChange={(event) =>
                      cost.onChange(event.target.value === "" ? 0 : Number(event.target.value))
                    }
                  />
                );
              return (
                <div className="grid gap-0.5">
                  {/* Words, not codes: which box is which, right where the
                      buyer's finger is. */}
                  <div className="flex justify-between px-0.5 text-[10px] leading-none text-muted-foreground" aria-hidden>
                    <span>untaxed</span>
                    <span>taxed {docTaxRate}%</span>
                  </div>
                  <div className="grid grid-cols-2 gap-1" title={`${unitLabel} without and with ${docTaxRate}% VAT`}>
                  <Input
                    type="number"
                    step="0.01"
                    min={0}
                    className={cn("h-6 text-[11px]", CELL_CONTROL, "border-b-blue-400/60")}
                    placeholder="net"
                    aria-label={`Price without tax, line ${index + 1}`}
                    value={roundMoney(excl)}
                    onChange={(event) => {
                      const net = event.target.value === "" ? 0 : Number(event.target.value);
                      cost.onChange(inclusive ? roundMoney(net * taxFactor) : roundMoney(net));
                    }}
                  />
                  <Input
                    type="number"
                    step="0.01"
                    min={0}
                    className={cn("h-6 text-[11px]", CELL_CONTROL, "border-b-emerald-500/60")}
                    placeholder="incl"
                    aria-label={`Price with tax, line ${index + 1}`}
                    value={roundMoney(incl)}
                    onChange={(event) => {
                      const gross = event.target.value === "" ? 0 : Number(event.target.value);
                      cost.onChange(inclusive ? roundMoney(gross) : roundMoney(gross / taxFactor));
                    }}
                  />
                  </div>
                </div>
              );
            }}
          />
          {/* What this product last cost, from any supplier, with the door to
              its full price history. The comparison the buyer wants is right
              next to the field they are typing into, not a report away. */}
          {lastPurchaseOf &&
            (() => {
              const last = lastPurchaseOf(watched?.productId);
              const picked = Boolean(watched?.productId);
              return (
                <div className="flex h-8 items-center gap-0.5">
                  <span
                    className={cn(
                      "min-w-0 flex-1 truncate text-xs tabular-nums",
                      last ? "text-muted-foreground" : "text-muted-foreground/60",
                    )}
                    title={last ? `${last.supplierName} · ${last.invoiceNo} · ${last.at}` : "No purchases recorded yet"}
                  >
                    {last ? last.unitCost.toFixed(2) : "—"}
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    className="shrink-0 text-muted-foreground"
                    aria-label={`Purchase price history for line ${index + 1}`}
                    title="Price history — every supplier, every purchase"
                    disabled={!picked}
                    onClick={() => onPurchaseHistory?.(watched?.productId)}
                  >
                    <HistoryIcon className="size-3.5" />
                  </Button>
                </div>
              );
            })()}
          {/* Item-wise discount: a money amount off this line, or a percentage of
              it. The unit of the number belongs *inside* the field — the row reads
              "10%" or "13$", not a bare 10 with a mystery button beside it — and it
              is still the switch, so nothing is lost, while the column hands its
              freed width back to the product name. */}
          <Controller
            control={control}
            name={`${name}.${index}.discount` as never}
            render={({ field: discount }) => {
              const percent = watched?.discountMode === "percent";
              return (
                <InputGroup className={cn("h-8", CELL_CONTROL)}>
                  <InputGroupInput
                    type="number"
                    step="0.01"
                    min={0}
                    className="h-7 text-right"
                    placeholder="0"
                    aria-label={`Discount for line ${index + 1} — ${
                      percent ? "a percentage of the line" : `an amount (${money})`
                    }. Click the unit to switch.`}
                    value={(discount.value as number) ?? ""}
                    onChange={(event) =>
                      discount.onChange(event.target.value === "" ? 0 : Number(event.target.value))
                    }
                  />
                  {/* The addon's own `has-[>button]:mr-[-0.3rem]` pulls the pill half
                      outside the border — invisible on a wide form, a broken outline
                      in a 108px cell. Flattened here, not in the shared primitive,
                      because elsewhere that overhang is the intended tight look. */}
                  <InputGroupAddon align="inline-end" className="has-[>button]:mr-0">
                    <InputGroupButton
                      size="xs"
                      variant={percent ? "secondary" : "ghost"}
                      className="rounded-none text-[11px] font-medium"
                      title={
                        percent
                          ? "Percentage of this line — click to enter a money amount instead"
                          : `Amount off this line (${money}) — click to enter a percentage instead`
                      }
                      onClick={() =>
                        setValue?.(`${name}.${index}.discountMode` as never, (percent ? "amount" : "percent") as never)
                      }
                    >
                      {percent ? "%" : money}
                    </InputGroupButton>
                  </InputGroupAddon>
                </InputGroup>
              );
            }}
          />
          {/* Net of this line's own discount, before document-level discount and tax. */}
          <span className="flex h-8 items-center justify-end text-sm tabular-nums">
            {total.net.toFixed(2)}
          </span>
            </>
          )}
          {/* Stock counted in the line's own unit: 24 pieces read as "2 box"
              when the line is typed in boxes of 12. When the line needs more
              than the shelf holds, it says both numbers in the row itself —
              the typist learns "you asked 24, only 5 exist" while typing, not
              after a rejected submit. */}
          {units &&
            (() => {
              const p = findProduct(watched?.productId);
              const u = unitOf(watched ?? {});
              // `stock` is the server's decimal string for THIS branch, in base units. The
              // parse only picks the comparison; the figure shown is decomposed from the
              // string's value by `formatQty`, never re-rounded into a different quantity.
              const base = p ? (stockOf?.(p.id) ?? Number(p.stock)) : undefined;
              const need = toBase(Number(watched?.quantity) || 0, u?.fraction);
              // Only a host that names where the goods actually sit (a transfer's
              // origin) gets a hard shortfall flag. On purchase documents the
              // whole point is topping stock up — on-hand there is context, not
              // a limit, so a low number must not read as an error.
              const short =
                stockOf && base !== undefined && p && need > base ? round3(need - base) : 0;
              // Decomposed, never divided: 25 pieces of a 24 carton reads
              // "1 Carton + 1 Piece", a figure the shelf agrees with. A rounded
              // quotient ("1.042 Carton") is not a quantity anyone can pick up.
              const units = { unitName: u?.unitName, fraction: u?.fraction, baseUnitName: p?.unitName ?? undefined };
              return (
                <span
                  className={cn("flex h-8 flex-col justify-center text-xs tabular-nums", short ? "text-red-600 dark:text-red-400" : "text-muted-foreground")}
                  title={
                    short
                      ? `You requested ${formatQty(need, units)}, but only ${formatQty(base ?? 0, units)} are available here`
                      : undefined
                  }
                >
                  {base === undefined || !p
                    ? "—"
                    : short
                      ? `only ${formatQty(base, units)} · short ${formatQty(short, units)}`
                      : formatQty(base, units)}
                </span>
              );
            })()}
          {/* The remove cell exists exactly when the grid has its column:
              rendering an empty span anyway would push an implicit track onto
              the grid and re-create the dead end column this hides. */}
          {fields.length > 1 ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="h-8 text-muted-foreground"
              aria-label={`Remove line ${index + 1}`}
              onClick={() => remove(index)}
            >
              <Trash2Icon className="size-3.5" />
            </Button>
          ) : null}
        </div>
        );
      })}
      <div className="flex items-center gap-2 bg-muted/20 p-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() =>
            append(
              {
                productId: "",
                quantity: 1,
                unitCost: 0,
                discount: 0,
                discountMode: "amount",
                unitName: "",
              } as never,
            )
          }
        >
          <PlusIcon className="size-3.5" />
          Add line
        </Button>
        <ProductBrowserButton purpose={purpose} onAdd={addMany} />
      </div>
    </div>
  );
}
