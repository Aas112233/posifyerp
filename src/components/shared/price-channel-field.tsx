"use client";

// A customer's price list, chosen on the customer form and read by the till.
//
// The value stored is the channel's *code*, because that is what products price
// themselves with too — the two halves of the rule meet on a string instead of on
// an id that only this form understands. A customer already on a retired list keeps
// seeing it here, so editing their name cannot silently move them onto the shelf
// price; changing the field is the decision, not a side effect of saving.

import * as React from "react";
import type { Control, FieldValues, Path } from "react-hook-form";
import { RhfField } from "@/components/shared/form-field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { priceChannelsStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import { channelItems } from "@/lib/data/pricing";

/** Stand-in for "this customer has no list" inside the select. */
const NONE = "__none__";

export function PriceChannelField<T extends FieldValues>({
  control,
  name = "priceChannel" as Path<T>,
  label = "Price list",
  description,
  current,
}: {
  control: Control<T>;
  name?: Path<T>;
  label?: string;
  description?: string;
  /** The code on the row being edited, so a retired list stays selectable. */
  current?: string;
}) {
  // Subscribe so a channel created on the Price channels screen shows up in a form
  // that is already open. A master of a handful of rows; the cost is that list.
  useCollection(priceChannelsStore);
  // A picker needs a real value for "nothing chosen"; the record stores "". The
  // sentinel never leaves this component.
  const items = [{ value: NONE, label: "Base sale price (no list)" }, ...channelItems({ keep: [current] })];
  return (
    <RhfField
      control={control}
      name={name}
      label={label}
      description={description}
      render={({ value, onChange, onBlur, invalid }) => (
        <Select
          items={items}
          value={(value as string) || NONE}
          onValueChange={(v) => {
            const next = String(v ?? "");
            onChange(next === NONE ? "" : next);
            onBlur();
          }}
        >
          <SelectTrigger
            id={name as string}
            className={cn("w-full", invalid && "border-destructive")}
            aria-invalid={invalid}
          >
            <SelectValue placeholder="Base sale price (no list)" />
          </SelectTrigger>
          <SelectContent>
            {items.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    />
  );
}
