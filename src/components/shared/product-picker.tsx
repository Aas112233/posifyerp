"use client";

// Product selection for forms. Two shapes over one search model:
//   ProductCombobox      inline quick pick — type a name, SKU or scanned barcode
//   ProductBrowserButton catalog dialog with a table, for picking several at once
//   ProductPickerInput   either of the two bound to a react-hook-form field
//
// Results come from lib/data/product-search, so every picker in the app matches
// the same fields and hides the same unavailable products.

import * as React from "react";
import { type Control, type FieldValues, type Path } from "react-hook-form";
import { ChevronsUpDownIcon, SearchIcon } from "lucide-react";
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
import { productsStore } from "@/lib/data/collections";
import {
  isAvailableFor,
  productKeywords,
  productSummary,
  searchProducts,
  type ProductPurpose,
} from "@/lib/data/product-search";
import { useCollection } from "@/lib/data/store";
import { cn, formatCurrency } from "@/lib/utils";
import type { Product } from "@/types";

type PurposeProp = { purpose?: ProductPurpose };

function ResultLine({ product, warnOnEmptyStock }: { product: Product; warnOnEmptyStock: boolean }) {
  return (
    <>
      <span className="w-full truncate text-sm">{product.name}</span>
      <span className="block w-full truncate text-xs text-muted-foreground">
        {productSummary(product)}
        {warnOnEmptyStock && product.stock <= 0 ? " · out of stock" : ""}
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
}: PurposeProp & {
  id?: string;
  value: string;
  onChange: (productId: string) => void;
  onBlur?: () => void;
  invalid?: boolean;
  className?: string;
}) {
  const products = useCollection(productsStore);
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");

  const available = React.useMemo(
    () => products.filter((product) => isAvailableFor(product, purpose)),
    [products, purpose],
  );
  const results = React.useMemo(() => searchProducts(available, query), [available, query]);
  const selected = available.find((product) => product.id === value);

  function choose(productId: string) {
    onChange(productId);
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
        {/* Filtering happens here, not in cmdk, so this stays the only search rule. */}
        <Command shouldFilter={false}>
          <CommandInput
            autoFocus
            placeholder="Name, SKU, barcode…"
            value={query}
            onValueChange={setQuery}
          />
          <CommandList>
            <CommandEmpty>No matching product.</CommandEmpty>
            <CommandGroup>
              {results.map((product) => (
                <CommandItem
                  key={product.id}
                  value={product.id}
                  keywords={productKeywords(product)}
                  data-checked={product.id === value}
                  onSelect={() => choose(product.id)}
                  className="flex-col items-start"
                >
                  <ResultLine product={product} warnOnEmptyStock={purpose !== "purchase" && purpose !== "material"} />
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
}: PurposeProp & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAdd: (productIds: string[]) => void;
}) {
  const products = useCollection(productsStore);
  const [query, setQuery] = React.useState("");
  const [picked, setPicked] = React.useState<string[]>([]);

  const results = React.useMemo(
    () =>
      searchProducts(
        products.filter((product) => isAvailableFor(product, purpose)),
        query,
      ),
    [products, purpose, query],
  );

  function close() {
    setQuery("");
    setPicked([]);
    onOpenChange(false);
  }

  function toggle(id: string) {
    setPicked((current) =>
      current.includes(id) ? current.filter((other) => other !== id) : [...current, id],
    );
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
                      checked={picked.includes(product.id)}
                      onCheckedChange={() => toggle(product.id)}
                      aria-label={`Select ${product.name}`}
                    />
                  </TableCell>
                  <TableCell>
                    <button
                      type="button"
                      className="block w-full text-left"
                      onClick={() => {
                        onAdd([product.id]);
                        close();
                      }}
                    >
                      <span className="block truncate text-sm">{product.name}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {productSummary(product)}
                      </span>
                    </button>
                  </TableCell>
                  <TableCell className="text-sm tabular-nums">
                    {product.stock} {product.unitName}
                  </TableCell>
                  <TableCell className="text-sm tabular-nums">{formatCurrency(product.price)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {results.length === 0 && (
            <p className="py-8 text-center text-sm text-muted-foreground">No matching product.</p>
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
              onAdd(picked);
              close();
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
  label = "Browse catalog",
  className,
}: PurposeProp & {
  onAdd: (productIds: string[]) => void;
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
      <ProductBrowseDialog open={open} onOpenChange={setOpen} purpose={purpose} onAdd={onAdd} />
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
}: {
  control: Control<T>;
  name: Name;
  label: string;
  description?: string;
  required?: boolean;
  className?: string;
  purpose?: ProductPurpose;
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
          />
        </div>
      )}
    />
  );
}
