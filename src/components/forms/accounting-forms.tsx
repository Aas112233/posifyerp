"use client";

import { z } from "zod";
import { toast } from "sonner";
import { FormDialog } from "@/components/shared/form-dialog";
import { TextInput, SelectInput } from "@/components/shared/form-field";
import {
  journalEntriesStore,
  accountsStore,
  cashAccountsStore,
  ownerLoansStore,
  fixedAssetsStore,
  bankLinesStore,
  periodsStore,
  customerReceiptsStore,
} from "@/lib/data/collections";
import { defaultPaymentType, paymentTypeItems } from "@/lib/data/payment-types";
import { PostingDateField, postingDayDefault } from "@/components/shared/posting-date";
import { reviewPostingDay } from "@/lib/data/postings";
import type { JournalEntryRow, AccountRow, CashAccountRow, OwnerLoanRow, FixedAssetRow, BankLineRow, PeriodRow } from "@/types";

const accountItems = () => accountsStore.get().map((a) => ({ value: a.id, label: `${a.code} · ${a.name}` }));
const cashItems = () => cashAccountsStore.get().map((a) => ({ value: a.id, label: a.account }));

export function JournalEntryForm() {
  return (
    <FormDialog
      trigger="New journal entry"
      title="New journal entry"
      description="A balanced debit and credit."
      submitLabel="Post entry"
      schema={z
        .object({
          date: z.string().min(1, "Pick the date this entry belongs to"),
          entry: z.string().min(2, "Describe the entry"),
          debitId: z.string().min(1, "Pick debit account"),
          creditId: z.string().min(1, "Pick credit account"),
          amount: z.coerce.number().positive("Amount required"),
        })
        .refine((v) => v.debitId !== v.creditId, { message: "Accounts must differ", path: ["creditId"] })}
      defaultValues={{ date: postingDayDefault() }}
      onSubmit={(values) => {
        // The month may be closed and the date may be beyond what this person may
        // reach back to. Both are decided by the same rules the field quotes above,
        // so nothing can post into a period the shop has already signed off.
        const posting = reviewPostingDay({ day: values.date, module: "accounting" });
        if (!posting.ok) {
          toast.error(posting.error);
          return;
        }
        const debit = accountsStore.get().find((a) => a.id === values.debitId);
        const credit = accountsStore.get().find((a) => a.id === values.creditId);
        journalEntriesStore.add({
          date: values.date,
          entry: posting.ok && posting.note ? `${values.entry} (${posting.note})` : values.entry,
          debit: `${debit?.code} · ${debit?.name}`,
          credit: `${credit?.code} · ${credit?.name}`,
          amount: values.amount,
          status: "recorded",
        } as JournalEntryRow);
      }}
    >
      {({ control }) => (
        <>
          <PostingDateField control={control} name="date" module="accounting" label="Posting date" />
          <TextInput control={control} name="entry" label="Description" required placeholder="e.g. Utility payment" />
          <div className="grid grid-cols-2 gap-4">
            <SelectInput control={control} name="debitId" label="Debit" required items={accountItems()} />
            <SelectInput control={control} name="creditId" label="Credit" required items={accountItems()} />
          </div>
          <TextInput control={control} name="amount" label="Amount" type="number" step="0.01" required />
        </>
      )}
    </FormDialog>
  );
}

export function AccountForm() {
  return (
    <FormDialog
      trigger="New account"
      title="New ledger account"
      submitLabel="Create account"
      schema={z.object({
        code: z.string().min(1, "Code required"),
        name: z.string().min(2, "Name required"),
        type: z.enum(["asset", "liability", "equity", "income", "expense"]),
      })}
      defaultValues={{}}
      onSubmit={(values) => {
        accountsStore.add({
          code: values.code,
          name: values.name,
          type: values.type,
          balance: 0,
        } as AccountRow);
      }}
    >
      {({ control }) => (
        <>
          <div className="grid grid-cols-[120px_1fr] gap-4">
            <TextInput control={control} name="code" label="Code" required placeholder="1100" />
            <TextInput control={control} name="name" label="Account name" required placeholder="e.g. Petty cash" />
          </div>
          <SelectInput
            control={control}
            name="type"
            label="Type"
            items={[
              { value: "asset", label: "Asset" },
              { value: "liability", label: "Liability" },
              { value: "equity", label: "Equity" },
              { value: "income", label: "Income" },
              { value: "expense", label: "Expense" },
            ]}
          />
        </>
      )}
    </FormDialog>
  );
}

export function CashTransferForm() {
  return (
    <FormDialog
      trigger="New transfer"
      title="Move money"
      description="Between drawers, bank accounts and wallets."
      submitLabel="Transfer"
      schema={z.object({
        fromId: z.string().min(1, "Pick source"),
        toId: z.string().min(1, "Pick destination"),
        amount: z.coerce.number().positive("Amount required"),
      }).refine((v) => v.fromId !== v.toId, { message: "Accounts must differ", path: ["toId"] })}
      defaultValues={{}}
      onSubmit={(values) => {
        const from = cashAccountsStore.get().find((a) => a.id === values.fromId);
        const to = cashAccountsStore.get().find((a) => a.id === values.toId);
        if (!from || !to) return;
        cashAccountsStore.update(from.id, { balance: from.balance - values.amount });
        cashAccountsStore.update(to.id, { balance: to.balance + values.amount });
      }}
    >
      {({ control }) => (
        <>
          <SelectInput control={control} name="fromId" label="From" required items={cashItems()} />
          <SelectInput control={control} name="toId" label="To" required items={cashItems()} />
          <TextInput control={control} name="amount" label="Amount" type="number" step="0.01" required />
        </>
      )}
    </FormDialog>
  );
}

export function CustomerReceiptForm() {
  return (
    <FormDialog
      trigger="Take a payment"
      title="Customer receipt"
      description="Money received against customer dues."
      submitLabel="Save receipt"
      schema={z.object({
        date: z.string().min(1, "Pick the date the money was received"),
        customerName: z.string().min(2, "Pick a customer"),
        amount: z.coerce.number().positive("Amount required"),
        method: z.string().min(1, "Pick a method"),
      })}
      defaultValues={{ date: postingDayDefault(), method: defaultPaymentType({ usage: "sale" })?.value ?? "" }}
      onSubmit={(values) => {
        // A receipt dated into a closed month would change a filed VAT period, so the
        // day is checked before the row exists, not after.
        const posting = reviewPostingDay({ day: values.date, module: "accounting" });
        if (!posting.ok) {
          toast.error(posting.error);
          return;
        }
        customerReceiptsStore.add({
          ref: `RCP-${String(32 + customerReceiptsStore.get().length).padStart(4, "0")}`,
          date: values.date,
          customer: values.customerName,
          method: values.method,
          amount: values.amount,
          status: "paid",
        });
      }}
    >
      {({ control }) => (
        <>
          <PostingDateField control={control} name="date" module="accounting" label="Received on" />
          <SelectInput
            control={control}
            name="customerName"
            label="Customer"
            required
            items={[...new Set(["Amara Alemu", "Bekele Haile", "Chaltu Kebede", "Desta Gebre"])].map((n) => ({ value: n, label: n }))}
          />
          <div className="grid grid-cols-2 gap-4">
            <TextInput control={control} name="amount" label="Amount" type="number" step="0.01" required />
            <SelectInput
              control={control}
              name="method"
              label="Method"
              items={paymentTypeItems({ usage: "sale" })}
            />
          </div>
        </>
      )}
    </FormDialog>
  );
}

export function OwnerLoanForm() {
  return (
    <FormDialog
      trigger="Record entry"
      title="Owner's money"
      description="Money the owner put in or took out."
      submitLabel="Save entry"
      schema={z.object({
        date: z.string().min(1, "Pick the date the money moved"),
        kind: z.enum(["Owner put money in", "Owner took money out", "Owner loan"]),
        amount: z.coerce.number().positive("Amount required"),
        note: z.string().optional(),
      })}
      defaultValues={{ date: postingDayDefault() }}
      onSubmit={(values) => {
        const posting = reviewPostingDay({ day: values.date, module: "accounting" });
        if (!posting.ok) {
          toast.error(posting.error);
          return;
        }
        // Beyond the back-date window the note stops being optional: it is the record
        // of why an owner's money was booked into an earlier day.
        if (posting.needsReason && !values.note?.trim()) {
          toast.error("Say why this is being posted so far back.");
          return;
        }
        ownerLoansStore.add({
          date: values.date,
          kind: values.kind,
          amount: values.amount,
          note: values.note ?? "",
        } as OwnerLoanRow);
      }}
    >
      {({ control }) => (
        <>
          <PostingDateField control={control} name="date" module="accounting" label="Moved on" />
          <SelectInput
            control={control}
            name="kind"
            label="Type"
            items={[
              { value: "Owner put money in", label: "Owner put money in" },
              { value: "Owner took money out", label: "Owner took money out" },
              { value: "Owner loan", label: "Owner loan" },
            ]}
          />
          <TextInput control={control} name="amount" label="Amount" type="number" step="0.01" required />
          <TextInput control={control} name="note" label="Note" placeholder="optional" />
        </>
      )}
    </FormDialog>
  );
}

export function FixedAssetForm() {
  return (
    <FormDialog
      trigger="New asset"
      title="New fixed asset"
      submitLabel="Create asset"
      schema={z.object({
        name: z.string().min(2, "Name required"),
        category: z.string().min(1, "Category required"),
        cost: z.coerce.number().positive("Cost required"),
        purchaseDate: z.string().min(1, "Purchase date required"),
        depreciationRate: z.coerce.number().min(0).max(100).default(15),
      })}
      defaultValues={{ depreciationRate: 15 }}
      onSubmit={(values) => {
        fixedAssetsStore.add({
          name: values.name,
          category: values.category,
          purchaseDate: values.purchaseDate,
          cost: values.cost,
          depreciation: `${values.depreciationRate}% / year`,
          value: Math.round(values.cost * (1 - (values.depreciationRate ?? 15) / 100)),
        } as FixedAssetRow);
      }}
    >
      {({ control }) => (
        <>
          <div className="grid grid-cols-2 gap-4">
            <TextInput control={control} name="name" label="Asset name" required />
            <TextInput control={control} name="category" label="Category" required placeholder="e.g. Vehicles" />
          </div>
          <div className="grid grid-cols-3 gap-4">
            <TextInput control={control} name="cost" label="Cost" type="number" required />
            <TextInput control={control} name="purchaseDate" label="Purchased" type="date" required />
            <TextInput control={control} name="depreciationRate" label="Deprec. %/yr" type="number" />
          </div>
        </>
      )}
    </FormDialog>
  );
}

export function BankLineForm() {
  return (
    <FormDialog
      trigger="Add statement line"
      title="Bank statement line"
      description="Enter a line from your bank statement."
      submitLabel="Add line"
      schema={z.object({
        date: z.string().min(1, "Date required"),
        description: z.string().min(2, "Description required"),
        bank: z.coerce.number(),
        book: z.coerce.number().default(0),
      })}
      defaultValues={{}}
      onSubmit={(values) => {
        bankLinesStore.add({
          date: values.date,
          description: values.description,
          bank: values.bank ?? 0,
          book: values.book ?? 0,
          status: values.bank === values.book ? "approved" : "pending",
        } as BankLineRow);
      }}
    >
      {({ control }) => (
        <>
          <div className="grid grid-cols-2 gap-4">
            <TextInput control={control} name="date" label="Date" type="date" required />
            <TextInput control={control} name="description" label="Description" required placeholder="e.g. Deposit #4472" />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <TextInput control={control} name="bank" label="Bank amount" type="number" step="0.01" />
            <TextInput control={control} name="book" label="Books amount" type="number" step="0.01" />
          </div>
        </>
      )}
    </FormDialog>
  );
}

export function ClosePeriodDialog({ period }: { period: PeriodRow }) {
  return (
    <FormDialog
      trigger="Close period"
      title={`Close ${period.period}?`}
      description="Closed months cannot accept new postings. This cannot be undone."
      submitLabel="Close period"
      schema={z.object({ note: z.string().optional() })}
      defaultValues={{}}
      onSubmit={() => {
        periodsStore.update(period.id, { status: "approved" });
      }}
    >
      {({ control }) => <TextInput control={control} name="note" label="Closing note" placeholder="optional" />}
    </FormDialog>
  );
}
