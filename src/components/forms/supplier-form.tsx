"use client";

// The supplier master's one form, used for both creating and editing.
//
// WHY IT DOES NOT WRITE TO A COLLECTION
//   `suppliersStore` is demo data. A supplier added there vanishes on reload and has no
//   payable behind it. This form posts to /api/v1/suppliers instead, and the dialog stays
//   open on a refusal (FormDialog shows the server's own sentence) so nothing typed is lost.
//
// WHAT IT NEVER SENDS
//   `balance` and `overdueBalance`. They are moved by the bill, payment and credit-note
//   transactions, and the contract has no field for them: a form that could set a payable
//   would be a way to erase a debt without paying it.

import * as React from "react";
import { z } from "zod";
import { FormDialog, type EditableFormProps } from "@/components/shared/form-dialog";
import { TextInput, TextAreaInput, SwitchInput } from "@/components/shared/form-field";
import { useIdempotencyKey } from "@/lib/api/use-idempotency-key"
import {
  createSupplier,
  updateSupplier,
  type SupplierCreateBody,
  type SupplierSummary,
} from "@/lib/api/suppliers";

const supplierSchema = z.object({
  name: z.string().trim().min(2, "A supplier needs a name worth printing.").max(160),
  phone: z.string().trim().max(40).optional(),
  email: z
    .string()
    .trim()
    .max(254)
    .email("That does not look like an email address.")
    .optional()
    .or(z.literal("")),
  contactName: z.string().trim().max(120).optional(),
  taxNumber: z.string().trim().max(60).optional(),
  address: z.string().trim().max(300).optional(),
  termsDays: z.coerce.number().int("Days must be a whole number.").min(0).max(365),
  notes: z.string().trim().max(1000).optional(),
  active: z.boolean(),
});

type SupplierFormValues = z.infer<typeof supplierSchema>;

const DEFAULT_VALUES: SupplierFormValues = {
  name: "",
  phone: "",
  email: "",
  contactName: "",
  taxNumber: "",
  address: "",
  termsDays: 0,
  notes: "",
  active: true,
};

/** An untouched optional box is omitted, not sent as an empty string. */
function clean(value?: string): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

export function SupplierForm({
  onSaved,
  ...props
}: EditableFormProps<SupplierSummary> & { onSaved?: () => void } = {}) {
  // One key per intent. A retry after a dropped response reuses it; a successful create
  // mints a new one so the next supplier is a new intent.
  const idempotencyKey = useIdempotencyKey("supplier-create");

  return (
    <FormDialog
      trigger="New supplier"
      title="New supplier"
      description="Who you buy from."
      submitLabel="Create supplier"
      {...props}
      schema={supplierSchema}
      defaultValues={DEFAULT_VALUES}
      onSubmit={async (values) => {
        const body: SupplierCreateBody = {
          name: values.name.trim(),
          phone: clean(values.phone),
          email: clean(values.email),
          contactName: clean(values.contactName),
          taxNumber: clean(values.taxNumber),
          address: clean(values.address),
          termsDays: values.termsDays,
          notes: clean(values.notes),
          active: values.active,
        };
        if (props.record) {
          await updateSupplier(props.record.id, body);
        } else {
          await createSupplier(body, idempotencyKey.current);
          idempotencyKey.rotate();
        }
        onSaved?.();
      }}
    >
      {({ control }) => (
        <>
          <TextInput control={control} name="name" label="Supplier name" required placeholder="e.g. Green Valley Foods" />
          <div className="grid grid-cols-2 gap-4">
            <TextInput control={control} name="phone" label="Phone" placeholder="+251 …" />
            <TextInput control={control} name="email" label="Email" type="email" placeholder="orders@…" />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <TextInput control={control} name="contactName" label="Contact person" placeholder="Who answers" />
            <TextInput control={control} name="taxNumber" label="Tax / VAT number" placeholder="Printed on their paper" />
          </div>
          <TextInput control={control} name="address" label="Address" placeholder="Street, city" />
          <div className="grid grid-cols-2 gap-4">
            <TextInput
              control={control}
              name="termsDays"
              label="Payment terms (days)"
              type="number"
              step="1"
              description="Used when their bill has no due date of its own."
            />
            <SwitchInput
              control={control}
              name="active"
              label="Active"
              description="Retired suppliers stay readable; they cannot be ordered from."
            />
          </div>
          <TextAreaInput control={control} name="notes" label="Notes" placeholder="Delivery days, who to call…" />
        </>
      )}
    </FormDialog>
  );
}
