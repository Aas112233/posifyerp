"use client";

import { z } from "zod";
import { FormDialog, type EditableFormProps } from "@/components/shared/form-dialog";
import { TextInput, SelectInput } from "@/components/shared/form-field";
import { suppliersStore } from "@/lib/data/collections";
import type { Supplier } from "@/types";

const supplierSchema = z.object({
  name: z.string().min(2, "Name is required"),
  phone: z.string().optional(),
  email: z.string().email("Not a valid email").optional().or(z.literal("")),
});

export function SupplierForm(props: EditableFormProps<Supplier> = {}) {
  return (
    <FormDialog
      trigger="New supplier"
      title="New supplier"
      description="Who you buy from."
      submitLabel="Create supplier"
      collection={suppliersStore}
      // Balance and product count come from the purchasing screens, so an edit
      // leaves them on the row.
      toRecord={(values) => ({
        name: values.name,
        phone: values.phone ?? "",
        email: values.email || "",
      })}
      {...props}
      schema={supplierSchema}
      defaultValues={{}}
      onSubmit={(values) => {
        suppliersStore.add({
          name: values.name,
          phone: values.phone ?? "",
          email: values.email || "",
          balance: 0,
          overdueBalance: 0,
          productCount: 0,
        } as Omit<Supplier, "id">);
      }}
    >
      {({ control }) => (
        <>
          <TextInput control={control} name="name" label="Supplier name" required placeholder="e.g. Green Valley Foods" />
          <div className="grid grid-cols-2 gap-4">
            <TextInput control={control} name="phone" label="Phone" placeholder="+251 …" />
            <TextInput control={control} name="email" label="Email" type="email" placeholder="orders@…" />
          </div>
        </>
      )}
    </FormDialog>
  );
}
