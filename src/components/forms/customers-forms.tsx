"use client";

import { z } from "zod";
import { FormDialog, type EditableFormProps } from "@/components/shared/form-dialog";
import { TextInput, SelectInput } from "@/components/shared/form-field";
import {
  customerGroupsStore,
  segmentsStore,
  followUpsStore,
  giftCardsStore,
  customersStore,
} from "@/lib/data/collections";
import type { CustomerGroupRow, SegmentRow, FollowUpRow, GiftCardRow } from "@/types";

const segmentFields = ["visits", "totalSpent", "due", "loyaltyPoints"] as const;
const segmentOps = [">=", ">", "=", "<", "<="] as const;

export function CustomerGroupForm(props: EditableFormProps<CustomerGroupRow> = {}) {
  return (
    <FormDialog
      trigger="New group"
      title="New customer group"
      submitLabel="Create group"
      collection={customerGroupsStore}
      // `count` stays out of the form: it is derived from the members, not typed.
      toRecord={(values) => ({ groupName: values.groupName, limit: values.limit ?? 0 })}
      {...props}
      schema={z.object({
        groupName: z.string().min(2, "Name is required"),
        limit: z.coerce.number().min(0).default(0),
      })}
      defaultValues={{ limit: 0 }}
      onSubmit={(values) => {
        customerGroupsStore.add({
          groupName: values.groupName,
          count: 0,
          limit: values.limit ?? 0,
        } as CustomerGroupRow);
      }}
    >
      {({ control }) => (
        <>
          <TextInput control={control} name="groupName" label="Group name" required placeholder="e.g. Wholesale" />
          <TextInput control={control} name="limit" label="Default credit limit" type="number" />
        </>
      )}
    </FormDialog>
  );
}

export function SegmentForm() {
  return (
    <FormDialog
      trigger="New segment"
      title="New customer segment"
      description="A dynamic list built from a rule."
      submitLabel="Create segment"
      schema={z.object({
        name: z.string().min(2, "Name is required"),
        field: z.enum(segmentFields),
        op: z.enum(segmentOps),
        value: z.coerce.number(),
      })}
      defaultValues={{}}
      onSubmit={(values) => {
        segmentsStore.add({
          name: values.name,
          rule: `${values.field} ${values.op} ${values.value}`,
          count: 0,
        } as SegmentRow);
      }}
    >
      {({ control }) => (
        <>
          <TextInput control={control} name="name" label="Segment name" required placeholder="e.g. High value" />
          <div className="grid grid-cols-3 gap-2">
            <SelectInput
              control={control}
              name="field"
              label="Field"
              items={segmentFields.map((f) => ({ value: f, label: f }))}
            />
            <SelectInput
              control={control}
              name="op"
              label="Operator"
              items={segmentOps.map((o) => ({ value: o, label: o }))}
            />
            <TextInput control={control} name="value" label="Value" type="number" />
          </div>
        </>
      )}
    </FormDialog>
  );
}

export function FollowUpForm() {
  return (
    <FormDialog
      trigger="New follow-up"
      title="New follow-up"
      description="A reminder to contact a customer."
      submitLabel="Create follow-up"
      schema={z.object({
        customerId: z.string().min(1, "Pick a customer"),
        note: z.string().min(2, "Write a note"),
        due: z.string().min(1, "Pick a date"),
      })}
      defaultValues={{}}
      onSubmit={(values) => {
        const c = customersStore.get().find((x) => x.id === values.customerId);
        followUpsStore.add({
          name: c?.name ?? "",
          note: values.note,
          due: values.due,
          status: "pending",
        } as FollowUpRow);
      }}
    >
      {({ control }) => (
        <>
          <SelectInput
            control={control}
            name="customerId"
            label="Customer"
            required
            items={customersStore.get().map((c) => ({ value: c.id, label: c.name }))}
          />
          <TextInput control={control} name="note" label="What to do" required placeholder="e.g. Call to remind about payment" />
          <TextInput control={control} name="due" label="Due on" type="date" required />
        </>
      )}
    </FormDialog>
  );
}

export function GiftCardForm(props: EditableFormProps<GiftCardRow> = {}) {
  return (
    <FormDialog
      trigger="Issue gift card"
      title="Issue a gift card"
      description="Stored-value card redeemable at the till."
      submitLabel="Issue card"
      collection={giftCardsStore}
      // The card number and its state are set when it is issued; editing changes
      // only the holder and the balance.
      toRecord={(values) => ({ issuedTo: values.issuedTo, balance: values.balance })}
      {...props}
      schema={z.object({
        issuedTo: z.string().min(2, "Name the holder"),
        balance: z.coerce.number().positive("Initial balance required"),
      })}
      defaultValues={{}}
      onSubmit={(values) => {
        giftCardsStore.add({
          code: `GC-8842-${String(1004 + giftCardsStore.get().length)}`,
          balance: values.balance,
          issuedTo: values.issuedTo,
          status: "active",
        } as GiftCardRow);
      }}
    >
      {({ control }) => (
        <>
          <SelectInput
            control={control}
            name="issuedTo"
            label="Issued to"
            required
            items={customersStore.get().map((c) => ({ value: c.name, label: c.name }))}
          />
          <TextInput control={control} name="balance" label="Initial balance" type="number" step="0.01" required />
        </>
      )}
    </FormDialog>
  );
}
