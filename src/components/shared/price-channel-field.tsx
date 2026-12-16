"use client";

// A customer's price list, chosen on the customer form and read by the till.
//
// The value stored is the channel's *code*, because that is what products price themselves
// with too — the two halves of the rule meet on a string instead of on an id that only this
// form understands. A customer already on a retired list keeps seeing it here, so editing
// their name cannot silently move them onto the shelf price; changing the field is the
// decision, not a side effect of saving.
//
// WHY THE LIST IS FETCHED AND THE RETIRED ONES KEPT: the master endpoint returns active and
// archived channels because past sales reference both. Offering only the active ones would
// make an edit form drop a customer's existing list on save, which is a silent re-pricing of
// every future sale to that customer.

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
import { usePriceChannels, type PriceChannelOption } from "@/lib/api/catalog";

/** Stand-in for "this customer has no list" inside the select. */
const NONE = "__none__";

type ChannelItem = { value: string; label: string };

/**
 * The channels a form may offer, as select items.
 *
 * `keep` is the code already on the row being edited: an archived list is normally hidden,
 * but hiding the one this customer is on would look like a data loss and invite the operator
 * to "fix" it by choosing something else.
 */
export function channelItems(channels: PriceChannelOption[], keep?: string): ChannelItem[] {
  return channels
    .filter((channel) => channel.status === "active" || channel.code === keep)
    .map((channel) => ({
      value: channel.code,
      label:
        channel.status === "archived"
          ? `${channel.name} (retired)`
          : channel.isDefault
            ? `${channel.name} (default)`
            : channel.name,
    }));
}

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
  const { rows: channels, loading, error } = usePriceChannels();
  // A picker needs a real value for "nothing chosen"; the record stores "". The sentinel
  // never leaves this component.
  const items: ChannelItem[] = [
    { value: NONE, label: "Base sale price (no list)" },
    ...channelItems(channels, current),
  ];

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
          disabled={loading || Boolean(error)}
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
            <SelectValue placeholder={loading ? "Loading price lists…" : "Base sale price (no list)"} />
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
