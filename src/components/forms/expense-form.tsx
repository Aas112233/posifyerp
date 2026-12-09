"use client";

import { z } from "zod";
import { toast } from "sonner";
import { FormDialog, type EditableFormProps } from "@/components/shared/form-dialog";
import { TextInput, SelectInput } from "@/components/shared/form-field";
import { PostingDateField, postingDayDefault } from "@/components/shared/posting-date";
import { reviewPostingDay } from "@/lib/data/postings";
import { expensesStore } from "@/lib/data/collections";
import type { Expense } from "@/types";

const expenseCategories = ["Rent", "Utilities", "Salaries", "Transport", "Supplies", "Marketing"];
const paySources = ["Main Cash Drawer", "Commercial Bank A/C", "Mobile Wallet"];

const expenseSchema = z.object({
  date: z.string().min(1, "Pick the day this was spent"),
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
      // The day it was spent, who recorded it and its state are set when it is
      // created and are deliberately left out of the update: re-dating an expense that
      // is already in the books is a reversal plus a new record, not an overwrite.
      toRecord={(values) => ({
        categoryName: values.categoryName,
        description: values.description,
        amount: values.amount,
        paidFrom: values.paidFrom,
      })}
      {...props}
      schema={expenseSchema}
      defaultValues={{ date: postingDayDefault() }}
      onSubmit={(values) => {
        // An expense carries input VAT, so the day decides which period it lands in —
        // a closed period has already been declared and cannot receive it.
        const posting = reviewPostingDay({ day: values.date, module: "accounting" });
        if (!posting.ok) {
          toast.error(posting.error);
          return;
        }
        expensesStore.add({
          // `Expense.at` holds a calendar day, not an instant — the naming is a known
          // inconsistency in the schema (see db/patches/0002_posting_dates.sql).
          at: values.date,
          categoryName: values.categoryName,
          // No field on the row records *why* an earlier day was chosen, so the reason
          // rides on the description until `backdate_reason` exists.
          description: posting.note ? `${values.description} (${posting.note})` : values.description,
          amount: values.amount,
          paidFrom: values.paidFrom,
          staffName: "Demo Owner",
          status: "recorded",
        } as Omit<Expense, "id">);
      }}
    >
      {({ control }) => (
        <>
          <PostingDateField control={control} name="date" module="accounting" label="Spent on" />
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
