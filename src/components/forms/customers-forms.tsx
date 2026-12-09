"use client";

import { z } from "zod";
import { toast } from "sonner";
import { FormDialog, type EditableFormProps } from "@/components/shared/form-dialog";
import { TextInput, SelectInput } from "@/components/shared/form-field";
import {
  customerGroupsStore,
  segmentsStore,
  followUpsStore,
  customersStore,
} from "@/lib/data/collections";
import {
  adjustGiftCard,
  balanceOf,
  giftCardStore,
  issueGiftCard,
  reloadGiftCard,
  transferGiftCard,
  voidGiftCard,
} from "@/lib/data/gift-cards";
import type { CustomerGroupRow, SegmentRow, FollowUpRow, GiftCard } from "@/types";

/**
 * The card picker every money movement shares. A code is what a cashier has in front
 * of them, so the label leads with it, and the balance follows because choosing the
 * wrong card spends somebody else's money.
 *
 * Deliberately clock-free. Expiry would be worth showing here, but judging it needs
 * `new Date()`, this runs while a Client Component renders, and the build refuses a
 * clock in the render path (blocking-prerender-current-time-client). So the label
 * carries only what the stored row already knows — voided, frozen or empty — and an
 * expired card stays selectable until the command itself refuses it, which
 * `redeemGiftCard` and `assertTenders` do with the real date and a message that says
 * when it expired. A picker that hides a card the shop can still legally refund is the
 * worse trade.
 */
function cardChoices(includeFrozen = false) {
  const tagOf = (card: GiftCard) =>
    card.status === "voided" ? " (voided)" : card.status === "frozen" ? " (frozen)" : balanceOf(card.id) <= 0 ? " (empty)" : "";

  return giftCardStore
    .get()
    .filter((c) => (includeFrozen ? c.status !== "voided" : c.status === "active"))
    .map((c) => ({ value: c.id, label: `${c.code} · ${c.customerName} · ${balanceOf(c.id).toFixed(2)}${tagOf(c)}` }));
}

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

/**
 * Everything a card can be made to do, as a form per movement rather than one
 * editable row. There is deliberately no "edit balance" anywhere below: the only
 * way a balance changes is an entry that says who moved it, by how much and why.
 */
export function GiftCardForm() {
  return (
    <FormDialog
      trigger="Issue gift card"
      title="Issue a gift card"
      description="Money comes in today; the shop earns it when the card is spent."
      submitLabel="Issue card"
      schema={z.object({
        customerId: z.string().default(""),
        amount: z.coerce.number().positive("Enter the amount loaded onto the card"),
        validForDays: z.coerce.number().min(0).default(0),
        canReload: z.enum(["yes", "no"]).default("yes"),
        note: z.string().default(""),
      })}
      defaultValues={{ customerId: "", amount: 0, validForDays: 0, canReload: "yes", note: "" }}
      onSubmit={(values) => {
        const result = issueGiftCard({
          amount: values.amount,
          actor: "Back office",
          customerId: values.customerId || null,
          validForDays: values.validForDays || null,
          canReload: values.canReload === "yes",
          note: values.note.trim() || undefined,
        });
        if (!result.ok) {
          toast.error(result.error);
          return;
        }
        toast.success(`${result.card.code} issued with ${values.amount.toFixed(2)} on it.`);
      }}
    >
      {({ control }) => (
        <>
          <SelectInput
            control={control}
            name="customerId"
            label="Holder"
            items={[{ value: "", label: "Walk-in (no customer)" }, ...customersStore.get().map((c) => ({ value: c.id, label: c.name }))]}
          />
          <TextInput control={control} name="amount" label="Amount loaded" type="number" step="0.01" required />
          <TextInput control={control} name="validForDays" label="Valid for (days)" type="number" description="0 means the card never expires." />
          <SelectInput
            control={control}
            name="canReload"
            label="Can be topped up later"
            items={[{ value: "yes", label: "Yes" }, { value: "no", label: "No — one use only" }]}
          />
          <TextInput control={control} name="note" label="Note" placeholder="e.g. Corporate gift, invoice 1180" />
        </>
      )}
    </FormDialog>
  );
}

export function ReloadGiftCardForm() {
  return (
    <FormDialog
      trigger="Top up card"
      title="Add money to a gift card"
      description="A reload is a new entry, not an edit of the old one."
      submitLabel="Add money"
      schema={z.object({
        cardId: z.string().min(1, "Pick a card"),
        amount: z.coerce.number().positive("Enter the amount to add"),
      })}
      defaultValues={{ cardId: "", amount: 0 }}
      onSubmit={(values) => {
        const result = reloadGiftCard({ cardId: values.cardId, amount: values.amount, actor: "Back office" });
        if (!result.ok) {
          toast.error(result.error);
          return;
        }
        toast.success(`Balance is now ${result.balance.toFixed(2)}.`);
      }}
    >
      {({ control }) => (
        <>
          <SelectInput control={control} name="cardId" label="Card" required items={cardChoices()} />
          <TextInput control={control} name="amount" label="Amount to add" type="number" step="0.01" required />
        </>
      )}
    </FormDialog>
  );
}

export function AdjustGiftCardForm() {
  return (
    <FormDialog
      trigger="Adjust balance"
      title="Adjust a card balance"
      description="For a correction only the ledger cannot make. The reason is required."
      submitLabel="Apply adjustment"
      schema={z.object({
        cardId: z.string().min(1, "Pick a card"),
        amount: z.coerce.number().refine((v) => v !== 0, "Enter a plus or minus amount"),
        note: z.string().min(3, "Say why"),
      })}
      defaultValues={{ cardId: "", amount: 0, note: "" }}
      onSubmit={(values) => {
        const result = adjustGiftCard({ cardId: values.cardId, amount: values.amount, actor: "Back office", note: values.note });
        if (!result.ok) {
          toast.error(result.error);
          return;
        }
        toast.success(`Balance adjusted to ${result.balance.toFixed(2)}.`);
      }}
    >
      {({ control }) => (
        <>
          <SelectInput control={control} name="cardId" label="Card" required items={cardChoices(true)} />
          <TextInput control={control} name="amount" label="Amount (+/-)" type="number" step="0.01" required />
          <TextInput control={control} name="note" label="Reason" required placeholder="e.g. Till took the money twice" />
        </>
      )}
    </FormDialog>
  );
}

export function TransferGiftCardForm() {
  return (
    <FormDialog
      trigger="Transfer card"
      title="Move a balance to another card"
      description="For cracked plastic, or one customer holding two half-used cards."
      submitLabel="Transfer balance"
      schema={z.object({
        fromId: z.string().min(1, "Pick the card to empty"),
        toId: z.string().min(1, "Pick the card to fill"),
      })}
      defaultValues={{ fromId: "", toId: "" }}
      onSubmit={(values) => {
        const result = transferGiftCard({ fromId: values.fromId, toId: values.toId, actor: "Back office" });
        if (!result.ok) {
          toast.error(result.error);
          return;
        }
        toast.success(`${result.amount.toFixed(2)} moved. The source card is now voided.`);
      }}
    >
      {({ control }) => (
        <>
          <SelectInput control={control} name="fromId" label="From card" required items={cardChoices()} />
          <SelectInput control={control} name="toId" label="To card" required items={cardChoices()} />
        </>
      )}
    </FormDialog>
  );
}

export function VoidGiftCardForm() {
  return (
    <FormDialog
      trigger="Void card"
      title="Void a gift card"
      description="Permanent. The ledger stays, so the money that bought it is still accounted for."
      submitLabel="Void card"
      schema={z.object({
        cardId: z.string().min(1, "Pick a card"),
        reason: z.string().min(3, "A void needs a reason"),
      })}
      defaultValues={{ cardId: "", reason: "" }}
      onSubmit={(values) => {
        const result = voidGiftCard({ cardId: values.cardId, actor: "Back office", reason: values.reason });
        if (!result.ok) {
          toast.error(result.error);
          return;
        }
        toast.success(`${result.card.code} is voided.`);
      }}
    >
      {({ control }) => (
        <>
          <SelectInput control={control} name="cardId" label="Card" required items={cardChoices(true)} />
          <TextInput control={control} name="reason" label="Reason" required placeholder="e.g. Reported stolen" />
        </>
      )}
    </FormDialog>
  );
}
