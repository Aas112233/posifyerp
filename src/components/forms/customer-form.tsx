"use client";

import { z } from "zod";
import { FormDialog, type EditableFormProps } from "@/components/shared/form-dialog";
import { TextInput, SelectInput } from "@/components/shared/form-field";
import { PriceChannelField } from "@/components/shared/price-channel-field";
import { customersStore } from "@/lib/data/collections";
import { localDay } from "@/lib/dates";
import type { Customer } from "@/types";

const customerSchema = z.object({
  name: z.string().min(2, "Name is required"),
  phone: z.string().min(7, "Phone is required"),
  email: z.string().email("Not a valid email").optional().or(z.literal("")),
  groupName: z.string().min(1, "Pick a group"),
  /** A price channel code, or "" for "pays the shelf price". */
  priceChannel: z.string().optional(),
  creditLimit: z.coerce.number().min(0).default(0),
});

export function CustomerForm(props: EditableFormProps<Customer> = {}) {
  return (
    <FormDialog
      trigger="New customer"
      title="New customer"
      description="Add someone to your loyalty and credit book."
      submitLabel="Create customer"
      collection={customersStore}
      // Due, points, spend and visits belong to the sale screens; the join date is
      // set on creation. Editing changes only what this form asks for.
      toRecord={(values) => ({
        name: values.name,
        phone: values.phone,
        email: values.email || null,
        groupName: values.groupName,
        priceChannel: values.priceChannel?.trim() || undefined,
        creditLimit: values.creditLimit ?? 0,
      })}
      {...props}
      schema={customerSchema}
      defaultValues={{ groupName: "Walk-in", creditLimit: 0 }}
      onSubmit={(values) => {
        customersStore.add({
          name: values.name,
          phone: values.phone,
          email: values.email || null,
          groupName: values.groupName,
          priceChannel: values.priceChannel?.trim() || undefined,
          due: 0,
          creditLimit: values.creditLimit ?? 0,
          loyaltyPoints: 0,
          totalSpent: 0,
          visits: 0,
          // The day the shop took the customer on, in the shop's own calendar. The old
          // `toISOString().slice(0, 10)` converted to UTC first and dated it yesterday
          // for any hour before 03:00 local.
          createdAt: localDay(),
        } as Omit<Customer, "id">);
      }}
    >
      {({ control }) => (
        <>
          <TextInput control={control} name="name" label="Full name" required placeholder="e.g. Amara Alemu" />
          <div className="grid grid-cols-2 gap-4">
            <TextInput control={control} name="phone" label="Phone" required placeholder="+251 …" />
            <TextInput control={control} name="email" label="Email" type="email" placeholder="optional" />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <SelectInput
              control={control}
              name="groupName"
              label="Group"
              required
              items={["Walk-in", "Regular", "Wholesale", "VIP"].map((g) => ({ value: g, label: g }))}
            />
            <TextInput control={control} name="creditLimit" label="Credit limit" type="number" />
          </div>
          {/* The group is who they are on paper; this is what they pay. Kept apart on
              purpose: the till reads this field, nothing reads the group. */}
          <PriceChannelField
            control={control}
            current={props.record?.priceChannel}
            description="What they are charged for anything priced on that list. Left on the base sale price, they pay what the label says."
          />
        </>
      )}
    </FormDialog>
  );
}
