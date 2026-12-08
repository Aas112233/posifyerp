"use client";

// Repeating line-item editor used by purchase orders and quotations.
// `name` must point to a FieldValues array of { productId, quantity, unitCost }.

import * as React from "react";
import { Controller, useFieldArray, type Control, type FieldValues, type Path } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Trash2Icon, PlusIcon } from "lucide-react";

export function LineItemsField<T extends FieldValues>({
  control,
  name,
  productItems,
}: {
  control: Control<T>;
  name: Path<T>;
  productItems: { value: string; label: string }[];
}) {
  const { fields, append, remove } = useFieldArray({ control, name: name as never });

  return (
    <div className="space-y-2">
      {fields.map((f, i) => (
        <div key={f.id} className="grid grid-cols-[1fr_72px_96px_32px] items-center gap-2">
          <Controller
            control={control}
            name={`lines.${i}.productId` as never}
            render={({ field, fieldState }) => (
              <Select
                items={productItems}
                value={(field.value as string) || null}
                onValueChange={(v) => field.onChange(v)}
              >
                <SelectTrigger className={fieldState.invalid ? "border-destructive" : ""} size="sm">
                  <SelectValue placeholder="Product…" />
                </SelectTrigger>
                <SelectContent>
                  {productItems.map((p) => (
                    <SelectItem key={p.value} value={p.value}>
                      {p.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          />
          <Controller
            control={control}
            name={`lines.${i}.quantity` as never}
            render={({ field }) => (
              <Input
                type="number"
                min={1}
                className="h-8"
                value={(field.value as number) ?? 1}
                onChange={(e) => field.onChange(Number(e.target.value) || 1)}
              />
            )}
          />
          <Controller
            control={control}
            name={`lines.${i}.unitCost` as never}
            render={({ field }) => (
              <Input
                type="number"
                step="0.01"
                min={0}
                className="h-8"
                placeholder="0.00"
                value={(field.value as number) ?? ""}
                onChange={(e) => field.onChange(e.target.value === "" ? 0 : Number(e.target.value))}
              />
            )}
          />
          {fields.length > 1 ? (
            <Button type="button" variant="ghost" size="icon" className="size-8 text-muted-foreground" onClick={() => remove(i)}>
              <Trash2Icon className="size-3.5" />
            </Button>
          ) : (
            <span />
          )}
        </div>
      ))}
      <Button type="button" variant="outline" size="sm" onClick={() => append({ productId: "", quantity: 1, unitCost: 0 } as never)}>
        <PlusIcon className="size-3.5" />
        Add line
      </Button>
    </div>
  );
}
