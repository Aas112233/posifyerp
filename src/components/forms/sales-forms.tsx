"use client";

import { z } from "zod";
import { FormDialog } from "@/components/shared/form-dialog";
import { TextInput, SelectInput } from "@/components/shared/form-field";
import { LineItemsField } from "@/components/shared/line-items-field";
import { quotationsStore, returnsStore, registersStore, salesStore } from "@/lib/data/collections";
import { branches, products } from "@/lib/data/mock";
import type { Sale } from "@/types";

const productItems = products.map((p) => ({ value: p.id, label: p.name }));
const branchItems = branches.map((b) => ({ value: b.id, label: b.name }));

function stamp(n: number) {
  return `QTN-2026-${String(410 + n).padStart(4, "0")}`;
}

export function QuotationForm() {
  return (
    <FormDialog
      trigger="New quotation"
      title="New quotation"
      description="Draft a quote you can convert into a sale."
      submitLabel="Create quotation"
      schema={z.object({
        customerName: z.string().min(2, "Customer is required"),
        channel: z.enum(["in-store", "back-office"]),
        validUntil: z.string().min(1, "Pick a validity date"),
        lines: z.array(z.object({
          productId: z.string().min(1, "Pick a product"),
          quantity: z.coerce.number().positive(),
          unitCost: z.coerce.number().min(0),
        })).min(1, "Add at least one line"),
      })}
      defaultValues={{ channel: "back-office", lines: [{ productId: "", quantity: 1, unitCost: 0 }] }}
      onSubmit={(values) => {
        const total = values.lines.reduce((s, l) => {
          const p = products.find((x) => x.id === l.productId);
          return s + (p?.price ?? l.unitCost) * l.quantity;
        }, 0);
        quotationsStore.add({
          receiptNo: stamp(quotationsStore.get().length),
          at: new Date().toISOString(),
          customerName: values.customerName,
          staffName: "Demo Owner",
          branchName: branches[0].name,
          channel: values.channel,
          items: values.lines.length,
          total,
          method: "—",
          status: "due",
        } as Omit<Sale, "id">);
      }}
    >
      {({ control }) => (
        <>
          <TextInput control={control} name="customerName" label="Customer" required placeholder="Customer name" />
          <div className="grid grid-cols-2 gap-4">
            <SelectInput
              control={control}
              name="channel"
              label="Channel"
              items={[{ value: "in-store", label: "In-store" }, { value: "back-office", label: "Back office" }]}
            />
            <TextInput control={control} name="validUntil" label="Valid until" type="date" required />
          </div>
          <div className="space-y-1">
            <span className="text-sm font-medium">Lines</span>
            <div className="grid grid-cols-[1fr_72px_96px_32px] gap-2 px-1 text-[11px] text-muted-foreground">
              <span>Product</span><span>Qty</span><span>Unit</span><span />
            </div>
            <LineItemsField control={control} name="lines" productItems={productItems} />
          </div>
        </>
      )}
    </FormDialog>
  );
}

export function ReturnForm() {
  return (
    <FormDialog
      trigger="New return"
      title="New return"
      description="Refund a completed sale."
      submitLabel="Record return"
      schema={z.object({
        saleId: z.string().min(1, "Pick a receipt"),
        amount: z.coerce.number().positive("Refund amount required"),
        reason: z.string().min(2, "Give a short reason"),
      })}
      defaultValues={{}}
      onSubmit={(values) => {
        const sale = salesStore.get().find((s) => s.id === values.saleId);
        returnsStore.add({
          receiptNo: sale?.receiptNo ?? "RCP-000000",
          at: new Date().toISOString(),
          customerName: sale?.customerName ?? "Walk-in Customer",
          staffName: "Demo Owner",
          branchName: sale?.branchName ?? branches[0].name,
          channel: sale?.channel ?? "in-store",
          items: sale?.items ?? 1,
          total: values.amount,
          method: sale?.method ?? "Cash",
          status: "returned",
        } as Omit<Sale, "id">);
      }}
    >
      {({ control }) => (
        <>
          <SelectInput
            control={control}
            name="saleId"
            label="Receipt"
            required
            items={salesStore.get().filter((s) => s.status === "completed").map((s) => ({ value: s.id, label: `${s.receiptNo} · ${s.customerName}` }))}
          />
          <TextInput control={control} name="amount" label="Refund amount" type="number" step="0.01" required />
          <TextInput control={control} name="reason" label="Reason" required placeholder="e.g. Damaged item" />
        </>
      )}
    </FormDialog>
  );
}

export function OpenRegisterForm() {
  return (
    <FormDialog
      trigger="Open register"
      title="Open a register"
      description="Count the drawer to start a shift."
      submitLabel="Open drawer"
      schema={z.object({
        branchId: z.string().min(1, "Pick a branch"),
        name: z.string().min(1, "Register name required"),
        float: z.coerce.number().min(0),
      })}
      defaultValues={{ name: "Register 1", float: 200 }}
      onSubmit={(values) => {
        const branch = branches.find((b) => b.id === values.branchId);
        registersStore.add({
          name: values.name,
          branchId: values.branchId,
          branchName: branch?.name ?? "",
          status: "open",
          openedBy: "Demo Owner",
          openedAt: new Date().toISOString(),
          float: values.float ?? 0,
          cashSales: 0,
          expectedCash: values.float ?? 0,
        });
      }}
    >
      {({ control }) => (
        <>
          <SelectInput control={control} name="branchId" label="Branch" required items={branchItems} />
          <TextInput control={control} name="name" label="Register name" required />
          <TextInput control={control} name="float" label="Opening float" type="number" step="0.01" />
        </>
      )}
    </FormDialog>
  );
}
