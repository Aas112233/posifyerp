"use client";

// Create and edit one price channel. A channel is a name, a code the records will
// carry, and optionally the status of "shelf price" — the list whose per-product
// prices are the catalog price and what a customer without a channel pays.
//
// The form deliberately does not let anyone edit a code after the fact: products
// and customers name the channel by it, so changing it would silently move prices
// from one list to another. Retiring is a different job and lives on the table's
// status control, not here.

import { z } from "zod";
import { toast } from "sonner";
import { FormDialog, type EditableFormProps } from "@/components/shared/form-dialog";
import { TextInput, TextAreaInput, SwitchInput } from "@/components/shared/form-field";
import { priceChannelsStore } from "@/lib/data/collections";
import type { PriceChannelRow } from "@/types";

const CHANNEL_CODE = /^[A-Za-z0-9_-]+$/;

/**
 * `codeTaken` is supplied by the caller because uniqueness is about the other rows,
 * and the row being edited must not collide with itself.
 */
export function makeChannelSchema(codeTaken: (code: string) => boolean) {
  return z
    .object({
      code: z
        .string()
        .trim()
        .min(2, "Code is required")
        .max(16, "Keep the code short — it is stored on every product and customer")
        .regex(CHANNEL_CODE, "Letters, numbers, - and _ only"),
      name: z.string().trim().min(2, "Name is required").max(40, "Keep the name short"),
      note: z.string().trim().max(120, "Keep the note to a line").optional(),
      isDefault: z.boolean().optional(),
      live: z.boolean().optional(),
    })
    .superRefine((values, ctx) => {
      if (codeTaken(values.code.trim().toUpperCase())) {
        ctx.addIssue({
          code: "custom",
          message: "Another price channel already uses this code",
          path: ["code"],
        });
      }
    });
}

export function PriceChannelForm(props: EditableFormProps<PriceChannelRow> = {}) {
  const editing = props.record;
  const codeTaken = (code: string) =>
    priceChannelsStore.get().some((row) => row.code === code && row.id !== editing?.id);

  return (
    <FormDialog
      trigger="New price channel"
      title="New price channel"
      description="A list price you can sell at — wholesale, staff, a VIP list. Assign customers to it and their prices follow."
      submitLabel="Create channel"
      editTitle="Edit price channel"
      {...props}
      schema={makeChannelSchema(codeTaken)}
      defaultValues={{ isDefault: false, live: true }}
      // `status` is stored as a pair of words, the switch is one boolean.
      fromRecord={(record) => ({ live: record.status !== "archived" })}
      // Not wired to `collection` on purpose: making a channel the shelf price has
      // to take the flag off whichever channel held it, and that is two writes. The
      // shared dialog's create path runs this for both jobs when no collection is
      // passed, so the rule lives in exactly one place.
      onSubmit={(values) => {
        const code = values.code.trim().toUpperCase();
        const makeShelf = values.isDefault === true;

        if (values.live === false && (makeShelf || editing?.isDefault)) {
          toast.error("The base sale price cannot be retired. Make another channel the base sale price first.");
          return;
        }

        if (!makeShelf && editing?.isDefault) {
          const others = priceChannelsStore.get().filter((row) => row.isDefault && row.id !== editing.id);
          if (others.length === 0) {
            toast.error("One channel has to be the base sale price. Make another one the base sale price first.");
            return;
          }
        }

        if (makeShelf) {
          for (const row of priceChannelsStore.get()) {
            if (row.isDefault && row.id !== editing?.id) priceChannelsStore.update(row.id, { isDefault: false });
          }
        }

        const patch = {
          code,
          name: values.name.trim(),
          note: values.note?.trim() ?? "",
          isDefault: makeShelf,
          // Retiring keeps the row: products still hold their prices for this list,
          // past sales still name it, and switching it back on restores both.
          status: values.live === false ? ("archived" as const) : ("active" as const),
        };

        if (editing) {
          priceChannelsStore.update(editing.id, patch);
          return;
        }
        priceChannelsStore.add({
          ...patch,
          // The first list a shop ever creates is by definition what they sell at.
          isDefault: priceChannelsStore.get().length === 0,
        } as Omit<PriceChannelRow, "id">);
      }}
    >
      {({ control }) => (
        <>
          {editing ? (
            <div className="grid gap-1 rounded-md border border-border/70 bg-muted/30 px-3 py-2">
              <span className="text-[11px] uppercase tracking-wide text-muted-foreground">Code</span>
              <span className="font-mono text-sm">{editing.code}</span>
              <span className="text-xs text-muted-foreground">
                Fixed. Products and customers name the channel by this code, so renaming it
                would quietly move their prices to another list.
              </span>
            </div>
          ) : (
            <TextInput
              control={control}
              name="code"
              label="Code"
              required
              placeholder="WHOLESALE"
              description="Stored on products and customers. Uppercase, and it does not change afterwards."
            />
          )}
          <TextInput control={control} name="name" label="Name" required placeholder="e.g. Wholesale" />
          <TextAreaInput
            control={control}
            name="note"
            label="Note"
            placeholder="Who buys at this list, and what they expect from it"
          />
          <SwitchInput
            control={control}
            name="isDefault"
            label="This is the base sale price"
            description="Its product prices are the catalog price, and customers without a channel pay it. Only one channel can hold this."
          />
          <SwitchInput
            control={control}
            name="live"
            label="Live"
            description="Turn off to stop this list applying at the till. The prices and the customers on it stay, so it can be switched back on."
          />
        </>
      )}
    </FormDialog>
  );
}
