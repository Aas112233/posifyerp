"use client";

// Payment types: the tender list behind the POS keypad, customer receipts and
// supplier payments. Each type says which side of the money it belongs to, and
// the Payment types screen shows the two sides as tabs.
//
// Create and edit share this component — pass `paymentType` to edit, omit it to
// create — which is the same shape the product form uses.

import * as React from "react";
import { z } from "zod";
import { FormDialog } from "@/components/shared/form-dialog";
import { SelectInput, SwitchInput, TextInput } from "@/components/shared/form-field";
import { cashAccountsStore, paymentTypesStore } from "@/lib/data/collections";
import type { PaymentUsage } from "@/lib/data/payment-types";
import type { PaymentTypeRow } from "@/types";

const KINDS = ["Cash", "Card", "Wallet", "Bank", "Credit"] as const;
type PaymentTypeKind = (typeof KINDS)[number];

const kindOf = (value: string): PaymentTypeKind =>
  (KINDS as readonly string[]).includes(value) ? (value as PaymentTypeKind) : "Cash";

/** "Mobile money" -> "mobile_money", matching the codes in db/schema.sql. */
const codeFor = (name: string) =>
  name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");

// The account the money lands in is chosen from the Cash & Bank list, so the two
// screens never invent different names for the same drawer. A Select item cannot
// carry an empty value, so "no account" travels as NO_ACCOUNT and is stored as "".
const NO_ACCOUNT = "none";

const accountItems = () => [
  { value: NO_ACCOUNT, label: "Not tracked" },
  ...cashAccountsStore.get().map((a) => ({ value: a.account, label: `${a.account} · ${a.kind}` })),
];

// Both the name and the code have to stay unique: records store the name, so a
// duplicate would make a picker offer two indistinguishable options. The row
// being edited is excluded by id, otherwise saving would collide with itself.
function makePaymentTypeSchema(isTaken: (field: "name" | "code", value: string) => boolean) {
  return z
    .object({
      name: z.string().min(2, "Name is required"),
      code: z.string(),
      kind: z.enum(KINDS),
      accountName: z.string(),
      atTill: z.boolean(),
      atSale: z.boolean(),
      atPurchase: z.boolean(),
      active: z.boolean(),
      defaultSale: z.boolean(),
      defaultPurchase: z.boolean(),
    })
    .superRefine((values, ctx) => {
      const code = values.code.trim() === "" ? codeFor(values.name) : values.code.trim();
      if (isTaken("name", values.name.trim())) {
        ctx.addIssue({ code: "custom", path: ["name"], message: "Another payment type has this name" });
      }
      if (code !== "" && !/^[a-z][a-z0-9_]*$/.test(code)) {
        ctx.addIssue({ code: "custom", path: ["code"], message: "Lowercase letters, numbers and _ only" });
      } else if (isTaken("code", code)) {
        ctx.addIssue({ code: "custom", path: ["code"], message: "Another payment type has this code" });
      }
      // Usability is checked rather than rewritten: the switch that caused the
      // contradiction is the one that shows the message.
      if (values.atTill && !values.atSale) {
        ctx.addIssue({ code: "custom", path: ["atTill"], message: "The till only takes money in" });
      }
      if (values.defaultSale && !values.atSale) {
        ctx.addIssue({ code: "custom", path: ["defaultSale"], message: "Not offered on sales" });
      }
      if (values.defaultPurchase && !values.atPurchase) {
        ctx.addIssue({ code: "custom", path: ["defaultPurchase"], message: "Not offered on purchases" });
      }
    });
}

/** What a new type looks like when it was created from the Sale or Purchase tab. */
const defaultsForUsage = (usage: PaymentUsage) =>
  usage === "sale"
    ? { atTill: true, atSale: true, atPurchase: false }
    : { atTill: false, atSale: false, atPurchase: true };

export function PaymentTypeForm({
  paymentType,
  defaultUsage = "sale",
  open,
  onOpenChange,
}: {
  /** When set the form edits this type instead of creating one. */
  paymentType?: PaymentTypeRow;
  /** Which tab the create button sat on; seeds the new row's availability. */
  defaultUsage?: PaymentUsage;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
} = {}) {
  const editing = Boolean(paymentType);

  // Built with the live store so types created earlier in the session count too.
  const schema = React.useMemo(
    () =>
      makePaymentTypeSchema((field, value) =>
        paymentTypesStore
          .get()
          .some(
            (other) =>
              other.id !== paymentType?.id &&
              (field === "name" ? other.name : other.code).toLowerCase() === value.toLowerCase(),
          ),
      ),
    [paymentType?.id],
  );

  return (
    <FormDialog
      trigger="New payment type"
      title={editing ? "Edit payment type" : "New payment type"}
      description={
        editing
          ? `Update ${paymentType?.name}.`
          : defaultUsage === "sale"
            ? "A way customers pay you."
            : "A way you pay a supplier."
      }
      submitLabel={editing ? "Save changes" : "Create payment type"}
      successMessage={editing ? "Payment type updated" : "Payment type created"}
      hideTrigger={editing}
      open={open}
      onOpenChange={onOpenChange}
      schema={schema}
      defaultValues={
        paymentType
          ? {
              name: paymentType.name,
              code: paymentType.code,
              kind: kindOf(paymentType.kind),
              accountName: paymentType.accountName === "" ? NO_ACCOUNT : paymentType.accountName,
              atTill: paymentType.atTill,
              atSale: paymentType.atSale,
              atPurchase: paymentType.atPurchase,
              active: paymentType.active,
              defaultSale: paymentType.defaultSale,
              defaultPurchase: paymentType.defaultPurchase,
            }
          : {
              name: "",
              code: "",
              kind: "Cash",
              accountName: NO_ACCOUNT,
              active: true,
              defaultSale: false,
              defaultPurchase: false,
              ...defaultsForUsage(defaultUsage),
            }
      }
      onSubmit={(values) => {
        // One default per side: clear that flag on the others first. A type can be
        // both defaults at once, so the two sides are cleared independently.
        for (const other of paymentTypesStore.get()) {
          if (other.id === paymentType?.id) continue;
          const patch: Partial<PaymentTypeRow> = {};
          if (values.defaultSale && other.defaultSale) patch.defaultSale = false;
          if (values.defaultPurchase && other.defaultPurchase) patch.defaultPurchase = false;
          if (Object.keys(patch).length > 0) paymentTypesStore.update(other.id, patch);
        }
        const payload = {
          name: values.name.trim(),
          code: values.code.trim() === "" ? codeFor(values.name) : values.code.trim(),
          kind: values.kind,
          accountName: values.accountName === NO_ACCOUNT ? "" : values.accountName,
          atTill: values.atTill,
          atSale: values.atSale,
          atPurchase: values.atPurchase,
          active: values.active,
          defaultSale: values.defaultSale,
          defaultPurchase: values.defaultPurchase,
        } satisfies Omit<PaymentTypeRow, "id">;

        if (paymentType) paymentTypesStore.update(paymentType.id, payload);
        else paymentTypesStore.add(payload);
      }}
    >
      {({ control }) => (
        <>
          <div className="grid grid-cols-2 gap-4">
            <TextInput control={control} name="name" label="Name" required placeholder="e.g. Mobile money" />
            <TextInput
              control={control}
              name="code"
              label="Code"
              placeholder="derived from the name"
              description="Leave blank to derive it from the name."
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <SelectInput
              control={control}
              name="kind"
              label="Kind"
              required
              items={KINDS.map((k) => ({ value: k, label: k }))}
            />
            <SelectInput
              control={control}
              name="accountName"
              label="Settles into"
              items={accountItems()}
              description="Where the money lands in Cash & Bank."
            />
          </div>

          <GroupLabel>Money in — customers paying you</GroupLabel>
          <SwitchInput
            control={control}
            name="atSale"
            label="Offered on sales"
            description="Shows on customer receipts."
          />
          <SwitchInput
            control={control}
            name="atTill"
            label="Offered at the till"
            description="A button on the POS payment screen."
          />
          <SwitchInput
            control={control}
            name="defaultSale"
            label="Default for money in"
            description="Preselected on the POS and on new receipts."
          />

          <GroupLabel>Money out — paying suppliers</GroupLabel>
          <SwitchInput
            control={control}
            name="atPurchase"
            label="Offered on supplier payments"
            description="Shows when settling a supplier bill."
          />
          <SwitchInput
            control={control}
            name="defaultPurchase"
            label="Default for money out"
            description="Preselected on the supplier payment form."
          />

          <GroupLabel>Availability</GroupLabel>
          <SwitchInput
            control={control}
            name="active"
            label="Active"
            description="Hidden types stay on the records that already used them."
          />
        </>
      )}
    </FormDialog>
  );
}

/** Heads a run of switches without competing with their own labels. */
function GroupLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="pt-1 text-xs font-medium tracking-[0.08em] text-muted-foreground uppercase">
      {children}
    </p>
  );
}
