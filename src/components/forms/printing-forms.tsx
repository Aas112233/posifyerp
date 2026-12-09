"use client";

// The company block every document is headed with. The till's own rules moved to
// pos-forms.tsx, because they are now per counter rather than one app-wide row.

import { z } from "zod";
import { FormDialog, type EditableFormProps } from "@/components/shared/form-dialog";
import { TextAreaInput, TextInput } from "@/components/shared/form-field";
import { companyStore } from "@/lib/data/printing";
import type { CompanyProfile } from "@/types";

export function CompanyProfileForm({
  trigger = "Edit company details",
  ...props
}: EditableFormProps<CompanyProfile> & { trigger?: string } = {}) {
  const row = companyStore.get()[0];
  return (
    <FormDialog
      trigger={trigger}
      title="Company details"
      description="The block printed at the head of every document."
      submitLabel="Save company details"
      successMessage="Company details saved"
      size="document"
      record={row}
      defaultValues={{}}
      collection={companyStore}
      schema={z.object({
        name: z.string().min(2, "Name is required"),
        legalName: z.string(),
        address: z.string().min(2, "Address is required"),
        phone: z.string().min(3, "Phone is required"),
        email: z.string(),
        tin: z.string().min(4, "TIN is required for a tax invoice"),
        vatNumber: z.string(),
        bankDetails: z.string(),
        logoUrl: z.string(),
      })}
      toRecord={(values) => ({ ...values })}
      {...props}
    >
      {({ control }) => (
        <>
          <div className="grid grid-cols-2 gap-4">
            <TextInput control={control} name="name" label="Trading name" required />
            <TextInput control={control} name="legalName" label="Legal name" />
          </div>
          <TextInput control={control} name="address" label="Address" required />
          <div className="grid grid-cols-2 gap-4">
            <TextInput control={control} name="phone" label="Phone" required />
            <TextInput control={control} name="email" label="Email" type="email" />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <TextInput control={control} name="tin" label="TIN" required description="Taxpayer identification number." />
            <TextInput control={control} name="vatNumber" label="VAT registration" />
          </div>
          <TextAreaInput control={control} name="bankDetails" label="Bank details for payments" rows={2} />
          <TextInput control={control} name="logoUrl" label="Logo URL" placeholder="/logo.png" description="Optional; receipts fall back to the name." />
        </>
      )}
    </FormDialog>
  );
}
