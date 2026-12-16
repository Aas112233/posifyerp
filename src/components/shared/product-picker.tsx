"use client";

// Product selection for forms. Two shapes over one search model:
//   ProductCombobox      inline quick pick — type a name, SKU or scanned barcode
//   ProductBrowserButton catalog dialog with a table, for picking several at once
//   ProductPickerInput   either of the two bound to a react-hook-form field
//
// WHY THE SEARCH GOES TO THE SERVER
//   It used to filter a client-side catalog array. That was correct only while the array held
//   every product; against the real catalogue it would have stopped finding anything past the
//   first page, and the "product not in the picker" report from a shop with 30,000 SKUs is
//   indistinguishable from a missing product. `searchProducts` sends the term to
//   `/api/v1/products`, where name, SKU and exact barcode all match in one indexed query, and
//   the purpose filter (saleable / purchasable / raw material) is applied by the server too.
//
// WHY EVERY KEYSTROKE ABORTS THE PREVIOUS REQUEST
//   A slow early answer landing after a fast later one shows results for a query the operator
//   has already replaced — they then pick a product that was not in their last search. The
//   abort makes the final keystroke the only one that can win.

import * as React from "react";
import { type Control, type FieldValues, type Path } from "react-hook-form";
import { ChevronsUpDownIcon, Loader2Icon, SearchIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { RhfField } from "@/components/shared/form-field";
import { DIALOG_SIZES } from "@/components/shared/dialog-sizes";
import {
  searchProducts,
  useProductLookup,
  type ProductPurpose,
  type ProductSummary,
} from "@/lib/api/catalog";
import { cn, formatMoneyString } from "@/lib/utils";

type PurposeProp = { purpose?: ProductPurpose };

/** "SKU · Category · per Unit" — the three facts that tell two similar products apart. */
export function productSummary(product: ProductSummary): string {
  return [product.sku, product.categoryName, product.unitName ? `per ${product.unitName}` : null]
    .filter(Boolean)
    .join(" · ");
}

/**
 * On-hand as a number, for the warning only.
 *
 * The figure itself is the server's decimal string and is never rewritten; this parse exists
 * to decide whether to colour the row "out of stock", so a rounding difference here changes a
 * colour, never a quantity.
 */
const outOfStock = (product: ProductSummary): boolean => Number(product.stock) <= 0;

/**
 * One debounced server search, shared by the combobox and the browse dialog.
 *
 * `enabled` is what makes the browse dialog cheap: a closed dialog issues no request, and the
 * combobox issues one only once the operator has typed something — an unfiltered read of the
 * whole catalogue from a search box is a full-table scan per mount.
 */
function useProductSearch(purpose: ProductPurpose, term: string, enabled: boolean) {
  const [rows, setRows] = React.useState<ProductSummary[]>([]);
  const [inflight, setInflight] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [debounced, setDebounced] = React.useState(term);

  // The debounce runs entirely inside the timer callback: a cleared box waits 0ms because an
  // operator who deleted their query wants the list back now, and 250ms of an empty screen
  // reads as a broken search. `inflight` is raised here rather than in the effect so the
  // spinner appears on the keystroke, not one render after it.
  React.useEffect(() => {
    const timer = setTimeout(
      () => {
        setDebounced(term);
        if (enabled) setInflight(true);
      },
      term === "" ? 0 : 250,
    );
    return () => clearTimeout(timer);
  }, [term, enabled]);

  React.useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    searchProducts({ q: debounced || undefined, purpose, limit: 20 }, { signal: controller.signal })
      .then((page) => {
        setRows(page.rows);
        setError(null);
        setInflight(false);
      })
      .catch((cause: unknown) => {
        // An aborted request is the operator's next keystroke, not a failure to report.
        if (controller.signal.aborted) return;
        setRows([]);
        setError(cause instanceof Error ? cause.message : "The catalog could not be searched.");
        setInflight(false);
      });
    return () => controller.abort();
  }, [debounced, purpose, enabled]);

  // A keystroke that has not been debounced yet IS a pending search; deriving it means the
  // spinner needs no state of its own.
  return { rows, loading: inflight || term !== debounced, error };
}

function ResultLine({ product, warnOnEmptyStock }: { product: ProductSummary; warnOnEmptyStock: boolean }) {
  return (
    <>
      <span className="w-full truncate text-sm">{product.name}</span>
      <span className="block w-full truncate text-xs text-muted-foreground">
        {productSummary(product)}
        {warnOnEmptyStock && outOfStock(product) ? " · out of stock" : ""}
      </span>
    </>
  );
}

/** Inline quick pick: type a name, SKU or a scanned barcode, Enter to choose. */
export function ProductCombobox({
  id,
  value,
  onChange,
  onBlur,
  purpose = "sale",
  invalid = false,
  className,
  onPickProduct,
}: PurposeProp & {
  id?: string;
  value: string;
  onChange: (productId: string) => void;
  onBlur?: () => void;
  invalid?: boolean;
  className?: string;
  /**
   * The whole row, for callers that build more than an id — a document line needs the
   * product's name and SKU, and taking them from the row the operator just picked
   * spares a second read. Supplementary to `onChange`, which stays the primary contract.
   */
  onPickProduct?: (product: ProductSummary) => void;
}) {
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const { rows: results, loading, error } = useProductSearch(purpose, query, open);

  // The chosen row is already known to the line editor, but a form re-opened on an existing
  // document only has the id. One id-keyed read names it, instead of a second search.
  const { find } = useProductLookup();
  const selected = results.find((product) => product.id === value) ?? find(value);

  function choose(product: ProductSummary) {
    onChange(product.id);
    onPickProduct?.(product);
    onBlur?.();
    setQuery("");
    setOpen(false);
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setQuery("");
      }}
    >
      <PopoverTrigger
        render={
          <Button
            id={id}
            type="button"
            variant="outline"
            role="combobox"
            aria-expanded={open}
            className={cn(
              "h-8 min-w-0 flex-1 justify-between px-2 font-normal",
              invalid && "border-destructive",
              className,
            )}
          />
        }
      >
        <span className={cn("truncate text-sm", !selected && "text-muted-foreground")}>
          {selected ? selected.name : "Search product…"}
        </span>
        <ChevronsUpDownIcon className="size-3.5 shrink-0 opacity-60" />
      </PopoverTrigger>

      <PopoverContent className="w-96 max-w-[calc(100vw-2rem)] p-1">
        {/* Filtering is the server's job, so cmdk must not filter again on the same string:
            a second pass would hide rows the database matched by barcode but not by name. */}
        <Command shouldFilter={false}>
          <CommandInput
            autoFocus
            placeholder="Name, SKU, barcode…"
            value={query}
            onValueChange={setQuery}
          />
          <CommandList>
            {loading ? (
              <div className="flex items-center gap-2 px-3 py-4 text-xs text-muted-foreground">
                <Loader2Icon className="size-3.5 animate-spin" /> Searching…
              </div>
            ) : error ? (
              <div className="px-3 py-4 text-xs text-destructive">{error}</div>
            ) : (
              <CommandEmpty>
                {query ? "No matching product." : "Type a name, SKU or barcode."}
              </CommandEmpty>
            )}
            <CommandGroup>
              {results.map((product) => (
                <CommandItem
                  key={product.id}
                  value={product.id}
                  data-checked={product.id === value}
                  onSelect={() => choose(product)}
                  className="flex-col items-start"
                >
                  <ResultLine
                    product={product}
                    warnOnEmptyStock={purpose !== "purchase" && purpose !== "material"}
                  />
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

/** Catalog table. Tick several rows; `onAdd` receives their ids. */
export function ProductBrowseDialog({
  open,
  onOpenChange,
  purpose = "sale",
  onAdd,
  onPickProducts,
}: PurposeProp & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAdd: (productIds: string[]) => void;
  /** The full rows behind `onAdd`, for callers that keep name/SKU on the line. */
  onPickProducts?: (products: ProductSummary[]) => void;
}) {
  const [query, setQuery] = React.useState("");
  // Ticked ROWS, not ids: the list re-searches under the operator, and an id that has
  // left the current page could not be resolved back into its row at deliver time —
  // a tick from an earlier search would be silently dropped from the delivery.
  const [picked, setPicked] = React.useState<ProductSummary[]>([]);
  const { rows: results, loading, error } = useProductSearch(purpose, query, open);

  function close() {
    setQuery("");
    setPicked([]);
    onOpenChange(false);
  }

  function toggle(row: ProductSummary) {
    setPicked((current) =>
      current.some((candidate) => candidate.id === row.id)
        ? current.filter((candidate) => candidate.id !== row.id)
        : [...current, row],
    );
  }

  function deliver(rows: ProductSummary[]) {
    onAdd(rows.map((row) => row.id));
    onPickProducts?.(rows);
    close();
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={DIALOG_SIZES.grid}>
        <DialogHeader>
          <DialogTitle>Browse products</DialogTitle>
          <DialogDescription>
            Tick several to add them in one go, or pick one from the list.
          </DialogDescription>
        </DialogHeader>

        <Input
          autoFocus
          placeholder="Search name, SKU or barcode…"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />

        <div className="max-h-[64svh] overflow-y-auto rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="w-8" />
                <TableHead>Product</TableHead>
                <TableHead className="w-32">Stock</TableHead>
                <TableHead className="w-28">Price</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {results.map((product) => (
                <TableRow key={product.id}>
                  <TableCell>
                    <Checkbox
                      checked={picked.some((candidate) => candidate.id === product.id)}
                      onCheckedChange={() => toggle(product)}
                      aria-label={`Select ${product.name}`}
                    />
                  </TableCell>
                  <TableCell>
                    <button
                      type="button"
                      className="block w-full text-left"
                      onClick={() => {
                        deliver([product]);
                      }}
                    >
                      <span className="block truncate text-sm">{product.name}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {productSummary(product)}
                      </span>
                    </button>
                  </TableCell>
                  {/* The server's decimal strings, printed as they arrived: a stock figure
                      that has been through a float disagrees with the shelf. */}
                  <TableCell className="text-sm tabular-nums">
                    {product.stock} {product.unitName ?? ""}
                  </TableCell>
                  <TableCell className="text-sm tabular-nums">{formatMoneyString(product.price)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {loading && (
            <p className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground">
              <Loader2Icon className="size-4 animate-spin" /> Searching…
            </p>
          )}
          {!loading && error && <p className="py-8 text-center text-sm text-destructive">{error}</p>}
          {!loading && !error && results.length === 0 && (
            <p className="py-8 text-center text-sm text-muted-foreground">
              {query ? "No matching product." : "Type a name, SKU or barcode to search the catalog."}
            </p>
          )}
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={close}>
            Cancel
          </Button>
          <Button
            type="button"
            disabled={picked.length === 0}
            onClick={() => {
              deliver(picked);
            }}
          >
            Add {picked.length > 0 ? picked.length : ""}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Opens {@link ProductBrowseDialog} from a button. */
export function ProductBrowserButton({
  purpose = "sale",
  onAdd,
  onPickProducts,
  label = "Browse catalog",
  className,
}: PurposeProp & {
  onAdd: (productIds: string[]) => void;
  onPickProducts?: (products: ProductSummary[]) => void;
  label?: string;
  className?: string;
}) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className={className}
        onClick={() => setOpen(true)}
      >
        <SearchIcon className="size-3.5" />
        {label}
      </Button>
      <ProductBrowseDialog
        open={open}
        onOpenChange={setOpen}
        purpose={purpose}
        onAdd={onAdd}
        onPickProducts={onPickProducts}
      />
    </>
  );
}

/** Form-bound picker: same shape as SelectInput, so a form swaps in one line. */
export function ProductPickerInput<T extends FieldValues, Name extends Path<T>>({
  control,
  name,
  label,
  description,
  required,
  className,
  purpose = "stock",
  onPickProduct,
}: {
  control: Control<T>;
  name: Name;
  label: string;
  description?: string;
  required?: boolean;
  className?: string;
  purpose?: ProductPurpose;
  onPickProduct?: (product: ProductSummary) => void;
}) {
  return (
    <RhfField
      control={control}
      name={name}
      label={label}
      description={description}
      required={required}
      className={className}
      render={({ value, onChange, onBlur, invalid }) => (
        <div className="flex gap-1">
          <ProductCombobox
            id={name}
            purpose={purpose}
            value={(value as string) ?? ""}
            onChange={onChange}
            onBlur={onBlur}
            invalid={invalid}
            onPickProduct={onPickProduct}
          />
          <ProductBrowserButton
            purpose={purpose}
            className="h-8 shrink-0"
            label="Browse"
            onAdd={(ids) => {
              if (ids[0]) {
                onChange(ids[0]);
                onBlur();
              }
            }}
            onPickProducts={(products) => {
              if (products[0]) onPickProduct?.(products[0]);
            }}
          />
        </div>
      )}
    />
  );
}
