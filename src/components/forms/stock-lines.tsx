"use client";

// The line editor every stock document shares: transfers, requests and adjustments.
//
// WHY NOT `LineItemsField`
//   That component is the priced document's editor. Its line carries `unitCost`, `discount` and a
//   running total, and its unit picker stores the unit's NAME — fine for a purchase order that
//   re-prices from the catalogue, wrong here, where the contracts take a `unitId` and refuse money
//   outright (`contracts/inventory.ts`: "NO MONEY APPEARS HERE"). A stock line typed in a unit the
//   server cannot resolve is not a rounding difference: "2 Carton" arriving as 2 base units is a 24×
//   error, so this editor holds the unit's id from the moment the product is picked.
//
// WHY QUANTITIES ARE TYPED AS TEXT AND READ AS NUMBERS ONLY AT SUBMIT
//   A quantity is `numeric(14,3)` and the contract coerces a number, because a quantity is a count of
//   things rather than an amount of money (`AGENTS.md`, Units). That licence does not extend to
//   reshaping what the operator wrote: the cell keeps their own characters, and `parseStockLines`
//   refuses what the column could not hold — a non-number, a zero, a fourth decimal — naming the
//   product in the sentence.
//
// WHY THE ON-HAND FIGURE IS A HINT AND NOT A LIMIT
//   The shelf is shown while typing because a transfer that cannot be shipped wastes a form. It is
//   not enforced here: the origin check belongs to the transaction that moves the stock, which is the
//   only moment the number is true. Approving a request re-runs it against the shelf of the day, not
//   against the shelf as it looked when the request was raised the evening before.

import * as React from "react";
import { toast } from "sonner";
import { Loader2Icon, SearchIcon, Trash2Icon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { searchStockProducts, type StockProductRow } from "@/lib/api/inventory";
import { formatQuantityString } from "@/lib/utils";

/** One line while it is being typed. */
export type StockDraftLine = {
  key: string;
  productId: string;
  productName: string;
  sku: string;
  /** The product's base unit, for the label. An empty `unitId` means this one. */
  baseUnitName: string | null;
  /** This branch's shelf when the product was added, in base units. */
  onHand: string;
  /** The product's pack rows. The base unit is deliberately absent: it is the default. */
  units: { unitId: string; name: string; fraction: string }[];
  /** "" means the base unit, which is the contract's own default. */
  unitId: string;
  /** The magnitude as typed: digits and up to three decimals, never negative. */
  quantity: string;
  /** Only read when the direction comes from the operator rather than the document (`adjustments`). */
  direction?: "in" | "out";
  /**
   * Loss on this material, as a percentage — only meaningful on a document that consumes one product to make
   * another (`production orders`), and only rendered when the editor is opened with `withWastage`. It stays a
   * string for the same reason `quantity` does: the operator's own characters until somebody validates them,
   * and the gross figure is computed by the database, not here.
   */
  wastage?: string;
};

/** A line the server will accept: a product, a quantity in the unit named, and nothing else. */
export type ParsedStockLine = { productId: string; quantity: number; unitId: string | null } & {
  /** Present only when the editor was asked for a wastage column. Absent means the contract's own 0. */
  wastagePercent?: string;
};

/** A product chosen from the picker becomes a line, carrying the units and the shelf it came with. */
export function lineFromProduct(product: StockProductRow): StockDraftLine {
  return {
    key: `${product.id}-${Date.now()}`,
    productId: product.id,
    productName: product.name,
    sku: product.sku,
    baseUnitName: product.baseUnitName,
    onHand: product.onHand,
    units: product.units.map((unit) => ({ unitId: unit.unitId, name: unit.name, fraction: unit.fraction })),
    unitId: "",
    quantity: "1",
    direction: "out",
    wastage: "0",
  };
}

/**
 * A product, its pack rows and its shelf — the three things the document's line needs to be more
 * than an id. No request is issued for an empty box: an unfiltered read of the catalog from a search
 * field is a wide query per keystroke, and the picker's answer is to type more letters.
 */
export function StockProductSearch({
  onPick,
  placeholder = "Add a product by name, SKU or barcode…",
}: {
  onPick: (product: StockProductRow) => void;
  placeholder?: string;
}) {
  const [term, setTerm] = React.useState("");
  const [debounced, setDebounced] = React.useState("");
  const [rows, setRows] = React.useState<StockProductRow[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [truncated, setTruncated] = React.useState(false);

  // The debounce lives inside the timer rather than in a second effect: an emptied box must return to
  // nothing at once, and a keystroke that has not landed yet is itself the pending state (`waiting`
  // below), so the spinner appears on the key rather than one render after it.
  React.useEffect(() => {
    const timer = setTimeout(() => setDebounced(term.trim()), term.trim() === "" ? 0 : 250);
    return () => clearTimeout(timer);
  }, [term]);

  React.useEffect(() => {
    if (!debounced) {
      setRows([]);
      setError(null);
      setTruncated(false);
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    searchStockProducts({ q: debounced, limit: 20 }, { signal: controller.signal })
      .then((page) => {
        setRows(page.rows);
        setTruncated(page.hasMore);
        setError(null);
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        setRows([]);
        setError(cause instanceof Error ? cause.message : "The products could not be searched.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [debounced]);

  const waiting = term.trim() !== debounced;

  return (
    <div className="grid gap-1">
      <div className="relative">
        <SearchIcon className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={term}
          onChange={(event) => setTerm(event.target.value)}
          placeholder={placeholder}
          className="pl-8"
          aria-label="Search products for this document"
        />
        {(loading || waiting) && (
          <Loader2Icon className="absolute right-2.5 top-1/2 size-4 -translate-y-1/2 animate-spin text-muted-foreground" />
        )}
      </div>
      {error && <p className="text-xs text-destructive">{error}</p>}
      {truncated && (
        <p className="text-xs text-muted-foreground">More than 20 products match — type a few more letters.</p>
      )}
      {rows.length > 0 && (
        <ul className="max-h-56 overflow-y-auto rounded-lg border">
          {rows.map((product) => (
            <li key={product.id}>
              <button
                type="button"
                className="flex w-full flex-col items-start gap-0.5 px-3 py-2 text-left hover:bg-muted/60"
                onClick={() => {
                  onPick(product);
                  setTerm("");
                  setRows([]);
                  setTruncated(false);
                }}
              >
                <span className="text-sm font-medium">{product.name}</span>
                <span className="text-xs text-muted-foreground">
                  {[
                    product.sku,
                    product.baseUnitName ? `per ${product.baseUnitName}` : null,
                    product.status === "active" ? null : "archived",
                    `${formatQuantityString(product.onHand)} on hand`,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {debounced !== "" && !loading && !waiting && rows.length === 0 && !error && (
        <p className="text-xs text-muted-foreground">Nothing in the catalog matches “{debounced}”.</p>
      )}
    </div>
  );
}

/**
 * The line section of a stock document: a search that appends lines and a grid that edits them.
 *
 * Lines exist only once a product has been picked. An "add row" button that appends an empty line is
 * a row that validates as "pick a product", and a form whose first action is to create an error is a
 * form that teaches the operator to ignore its messages.
 */
export function StockLineEditor({
  lines,
  onChange,
  withDirection = false,
  withWastage = false,
  quantityHeader = "Quantity",
  emptyHint = "Nothing on this document yet. Search for a product above.",
  searchPlaceholder,
}: {
  lines: StockDraftLine[];
  onChange: (next: StockDraftLine[]) => void;
  /**
   * true adds a per-line "take out / put in" choice, which is what an adjustment needs and what a
   * transfer must NOT have: on a transfer the direction is the document (out of this branch, into
   * that one), so a second control claiming to decide it would be two answers to one question.
   */
  withDirection?: boolean;
  /**
   * true swaps the "On hand" column's neighbour for a per-material wastage box, which is what a production
   * order needs: each ingredient loses its own percentage in the pan, so one number on the order header would
   * misstate every line beneath it. Not offered on the documents that only move stock between branches,
   * where nothing is consumed and a waste column would be an invitation to book a loss that has not happened.
   */
  withWastage?: boolean;
  quantityHeader?: string;
  emptyHint?: string;
  searchPlaceholder?: string;
}) {
  function add(product: StockProductRow) {
    if (lines.some((line) => line.productId === product.id)) {
      // The contract refuses one product on two lines, because two lines of the same product would
      // each be checked against the same starting balance. Saying it here beats a 422 after typing.
      toast.error(`${product.name} is already on this document. Change its quantity instead.`);
      return;
    }
    onChange([...lines, lineFromProduct(product)]);
  }

  function update(key: string, patch: Partial<StockDraftLine>) {
    onChange(lines.map((line) => (line.key === key ? { ...line, ...patch } : line)));
  }

  // Widths as data applied through `style`, never as a composed Tailwind class: the framework can only
  // emit a utility it can see written in the source, and a class string assembled at runtime is
  // precisely what it cannot see (see the note in `line-items-field.tsx`).
  // Built as parallel lists rather than as one ternary per extra column: a third opt-in column would have
  // meant four combinations of the same string, which is how a header ends up over the wrong cell.
  const widths = ["2rem", "minmax(9rem,1fr)"];
  const headers = ["#", "Product"];
  if (withDirection) {
    widths.push("7rem");
    headers.push("Direction");
  }
  widths.push("8rem", "6.5rem");
  headers.push("Unit", quantityHeader);
  if (withWastage) {
    widths.push("5.5rem");
    headers.push("Waste %");
  }
  widths.push("5.5rem", "2.5rem");
  headers.push("On hand");
  const grid = widths.join(" ");

  return (
    <div className="grid gap-2">
      <StockProductSearch onPick={add} placeholder={searchPlaceholder} />
      {lines.length === 0 ? (
        <p className="rounded-lg border border-dashed px-3 py-6 text-center text-sm text-muted-foreground">{emptyHint}</p>
      ) : (
        <div className="rounded-lg border">
          <div
            className="grid items-center gap-2 border-b px-3 py-2 text-xs uppercase tracking-wide text-muted-foreground"
            style={{ gridTemplateColumns: `${grid}` }}
          >
            {headers.map((header) => (
              <span key={header}>{header}</span>
            ))}
            <span aria-hidden />
          </div>
          {lines.map((line, index) => (
            <div
              key={line.key}
              className="grid items-center gap-2 border-b px-3 py-2 last:border-b-0"
              style={{ gridTemplateColumns: `${grid}` }}
            >
              <span className="text-xs tabular-nums text-muted-foreground">{index + 1}</span>
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium">{line.productName || "No product"}</span>
                <span className="block truncate font-mono text-xs text-muted-foreground">{line.sku}</span>
              </span>
              {withDirection && (
                <Select
                  items={[
                    { value: "out", label: "Take out" },
                    { value: "in", label: "Put in" },
                  ]}
                  value={line.direction ?? "out"}
                  onValueChange={(value) => update(line.key, { direction: value === "in" ? "in" : "out" })}
                >
                  <SelectTrigger size="sm" className="w-full" aria-label={`Direction for ${line.productName}`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="out">Take out</SelectItem>
                    <SelectItem value="in">Put in</SelectItem>
                  </SelectContent>
                </Select>
              )}
              <Select
                items={[
                  { value: "", label: line.baseUnitName ?? "Base unit" },
                  ...line.units.map((unit) => ({ value: unit.unitId, label: `${unit.name} ×${unit.fraction}` })),
                ]}
                value={line.unitId || null}
                onValueChange={(value) => update(line.key, { unitId: String(value ?? "") })}
              >
                <SelectTrigger size="sm" className="w-full">
                  <SelectValue placeholder={line.baseUnitName ?? "Base unit"} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="">{line.baseUnitName ?? "Base unit"}</SelectItem>
                  {line.units.map((unit) => (
                    <SelectItem key={unit.unitId} value={unit.unitId}>
                      {`${unit.name} ×${unit.fraction}`}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Input
                value={line.quantity}
                onChange={(event) => update(line.key, { quantity: event.target.value })}
                inputMode="decimal"
                className="h-8 tabular-nums"
                aria-label={`Quantity of ${line.productName || `line ${index + 1}`}`}
              />
              {withWastage && (
                <Input
                  value={line.wastage ?? "0"}
                  onChange={(event) => update(line.key, { wastage: event.target.value })}
                  inputMode="decimal"
                  className="h-8 tabular-nums"
                  aria-label={`Wastage percent for ${line.productName || `line ${index + 1}`}`}
                />
              )}
              <span className="text-right text-xs tabular-nums text-muted-foreground">
                {formatQuantityString(line.onHand)}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="text-muted-foreground"
                aria-label={`Remove ${line.productName || "this line"}`}
                onClick={() => onChange(lines.filter((row) => row.key !== line.key))}
              >
                <Trash2Icon className="size-3.5" />
              </Button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * The lines as the document's contract wants them.
 *
 * Throws with a sentence rather than returning a partial answer: every caller is inside a submit path
 * that shows the message and keeps the dialog open, and a document that quietly dropped the line it
 * could not read would be a shipment with a hole in it.
 */
export function parseStockLines(lines: StockDraftLine[], input: { signed: boolean }): ParsedStockLine[] {
  if (lines.length === 0) throw new Error("Add at least one product to this document.");
  const seen = new Set<string>();
  return lines.map((line) => {
    if (!line.productId) throw new Error("Every line needs a product.");
    if (seen.has(line.productId)) {
      throw new Error(`${line.productName} is on two lines. Combine the quantities into one line.`);
    }
    seen.add(line.productId);

    const magnitude = Number(line.quantity);
    if (!Number.isFinite(magnitude) || magnitude <= 0) {
      throw new Error(`Enter a positive quantity for ${line.productName}.`);
    }
    // `numeric(14,3)`: a fourth decimal is not a finer measurement, it is a value the column will
    // round, and a document whose paper and database disagree by a thousandth is a reconciliation.
    if (Math.round(magnitude * 1000) !== magnitude * 1000) {
      throw new Error(`${line.productName}: a quantity can have at most three decimal places.`);
    }
    // Wastage travels with the line that carries it. The gross figure is not computed here — the column is
    // generated in Postgres — so the only job left for the form is to refuse a value the column cannot hold.
    const wastage = line.wastage?.trim() ?? "";
    if (wastage !== "" && wastage !== "0") {
      if (!/^\d{1,3}(\.\d{1,2})?$/.test(wastage)) {
        throw new Error(`${line.productName}: wastage is a percentage with up to two decimals.`);
      }
      if (Number(wastage) > 100) {
        throw new Error(`${line.productName}: wastage above 100% means the shelf pays more than twice the net need.`);
      }
    }

    return {
      productId: line.productId,
      quantity: input.signed && line.direction === "in" ? magnitude : -magnitude,
      unitId: line.unitId || null,
      ...(wastage === "" ? {} : { wastagePercent: wastage }),
    };
  });
}

/** The same lines for a document whose direction is the document itself: always positive. */
export function parsePositiveStockLines(lines: StockDraftLine[]): ParsedStockLine[] {
  return parseStockLines(lines, { signed: false });
}
