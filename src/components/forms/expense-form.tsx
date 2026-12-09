"use client";

import { z } from "zod";
import { FormDialog, type EditableFormProps } from "@/components/shared/form-dialog";
import { TextInput, SelectInput } from "@/components/shared/form-field";
import { expensesStore } from "@/lib/data/collections";
import type { Expense } from "@/types";

const expenseCategories = ["Rent", "Utilities", "Salaries", "Transport", "Supplies", "Marketing"];
const paySources = ["Main Cash Drawer", "Commercial Bank A/C", "Mobile Wallet"];

const expenseSchema = z.object({
  categoryName: z.string().min(1, "Pick a category"),
  description: z.string().min(2, "Describe the expense"),
  amount: z.coerce.number().positive("Amount must be greater than 0"),
  paidFrom: z.string().min(1, "Pick where it was paid from"),
});

export function ExpenseForm(props: EditableFormProps<Expense> = {}) {
  return (
    <FormDialog
      trigger="Record expense"
      title="Record expense"
      description="Money going out of the business."
      submitLabel="Save expense"
      collection={expensesStore}
      // Date, who recorded it and its state are set when it is created and are
      // not editable here, so the update leaves them on the row untouched.
      toRecord={(values) => ({
        categoryName: values.categoryName,
        description: values.description,
        amount: values.amount,
        paidFrom: values.paidFrom,
      })}
      {...props}
      schema={expenseSchema}
      defaultValues={{}}
      onSubmit={(values) => {
        expensesStore.add({
          at: new Date().toISOString().slice(0, 10),
          categoryName: values.categoryName,
          description: values.description,
          amount: values.amount,
          paidFrom: values.paidFrom,
          staffName: "Demo Owner",
          status: "recorded",
        } as Omit<Expense, "id">);
      }}
    >
      {({ control }) => (
        <>
          <div className="grid grid-cols-2 gap-4">
            <SelectInput
              control={control}
              name="categoryName"
              label="Category"
              required
              items={expenseCategories.map((c) => ({ value: c, label: c }))}
            />
            <SelectInput
              control={control}
              name="paidFrom"
              label="Paid from"
              required
              items={paySources.map((c) => ({ value: c, label: c }))}
            />
          </div>
          <TextInput control={control} name="description" label="Description" required placeholder="e.g. Electricity bill" />
          <TextInput control={control} name="amount" label="Amount" type="number" step="0.01" required />
        </>
      )}
    </FormDialog>
  );
}
