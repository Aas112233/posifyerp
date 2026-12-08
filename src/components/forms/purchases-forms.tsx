"use client";

import { z } from "zod";
import { FormDialog } from "@/components/shared/form-dialog";
import { TextInput, SelectInput } from "@/components/shared/form-field";
import { LineItemsField } from "@/components/shared/line-items-field";
import {
  purchaseOrdersStore,
  goodsReceiptsStore,
  supplierBillsStore,
  supplierPaymentsStore,
  purchaseReturnsStore,
  suppliersStore,
} from "@/lib/data/collections";
import { branches, products } from "@/lib/data/mock";
import type { PurchaseOrder, SupplierBill } from "@/types";

const productItems = products.map((p) => ({ value: p.id, label: p.name }));
const branchItems = branches.map((b) => ({ value: b.id, label: b.name }));
const supplierItems = () => suppliersStore.get().map((s) => ({ value: s.id, label: s.name }));

export function PurchaseOrderForm() {
  return (
    <FormDialog
      trigger="New purchase order"
      title="New purchase order"
      description="Order stock from a supplier."
      submitLabel="Create order"
      schema={z.object({
        supplierId: z.string().min(1, "Pick a supplier"),
        branchId: z.string().min(1, "Pick a branch"),
        expectedAt: z.string().min(1, "Expected date required"),
        lines: z.array(z.object({
          productId: z.string().min(1, "Pick a product"),
          quantity: z.coerce.number().positive(),
          unitCost: z.coerce.number().min(0),
        })).min(1, "Add at least one line"),
      })}
      defaultValues={{ lines: [{ productId: "", quantity: 1, unitCost: 0 }] }}
      onSubmit={(values) => {
        const supplier = suppliersStore.get().find((s) => s.id === values.supplierId);
        const branch = branches.find((b) => b.id === values.branchId);
        const total = values.lines.reduce((s, l) => s + l.quantity * l.unitCost, 0);
        purchaseOrdersStore.add({
          orderNo: `PO-2026-${String(3120 + purchaseOrdersStore.get().length)}`,
          supplierName: supplier?.name ?? "",
          branchName: branch?.name ?? "",
          at: new Date().toISOString().slice(0, 10),
          expectedAt: values.expectedAt,
          lines: values.lines.length,
          total,
          status: "draft",
        } as Omit<PurchaseOrder, "id">);
      }}
    >
      {({ control }) => (
        <>
          <div className="grid grid-cols-2 gap-4">
            <SelectInput control={control} name="supplierId" label="Supplier" required items={supplierItems()} />
            <SelectInput control={control} name="branchId" label="Deliver to" required items={branchItems} />
          </div>
          <TextInput control={control} name="expectedAt" label="Expected delivery" type="date" required />
          <div className="space-y-1">
            <span className="text-sm font-medium">Lines</span>
            <div className="grid grid-cols-[1fr_72px_96px_32px] gap-2 px-1 text-[11px] text-muted-foreground">
              <span>Product</span><span>Qty</span><span>Cost</span><span />
            </div>
            <LineItemsField control={control} name="lines" productItems={productItems} />
          </div>
        </>
      )}
    </FormDialog>
  );
}

export function GoodsReceiptForm() {
  return (
    <FormDialog
      trigger="Receive goods"
      title="Receive goods"
      description="Record a delivery against a purchase order."
      submitLabel="Record receipt"
      schema={z.object({
        poId: z.string().min(1, "Pick a purchase order"),
        receivedAt: z.string().min(1, "Date required"),
      })}
      defaultValues={{}}
      onSubmit={(values) => {
        const po = purchaseOrdersStore.get().find((p) => p.id === values.poId);
        if (!po) return;
        goodsReceiptsStore.add({ ...po, status: "received", at: values.receivedAt });
        purchaseOrdersStore.update(po.id, { status: "received" });
      }}
    >
      {({ control }) => (
        <>
          <SelectInput
            control={control}
            name="poId"
            label="Purchase order"
            required
            items={purchaseOrdersStore.get().filter((p) => p.status !== "received").map((p) => ({ value: p.id, label: `${p.orderNo} · ${p.supplierName}` }))}
          />
          <TextInput control={control} name="receivedAt" label="Received on" type="date" required />
        </>
      )}
    </FormDialog>
  );
}

export function SupplierBillForm() {
  return (
    <FormDialog
      trigger="Record bill"
      title="Record supplier bill"
      description="What a supplier is charging you."
      submitLabel="Save bill"
      schema={z.object({
        supplierId: z.string().min(1, "Pick a supplier"),
        total: z.coerce.number().positive("Total required"),
        billedOn: z.string().min(1, "Bill date required"),
        dueOn: z.string().min(1, "Due date required"),
      })}
      defaultValues={{}}
      onSubmit={(values) => {
        const supplier = suppliersStore.get().find((s) => s.id === values.supplierId);
        supplierBillsStore.add({
          billNo: `BILL-2026-${String(1190 + supplierBillsStore.get().length)}`,
          supplierName: supplier?.name ?? "",
          at: values.billedOn,
          dueAt: values.dueOn,
          total: values.total,
          paid: 0,
          status: "open",
        } as Omit<SupplierBill, "id">);
      }}
    >
      {({ control }) => (
        <>
          <SelectInput control={control} name="supplierId" label="Supplier" required items={supplierItems()} />
          <TextInput control={control} name="total" label="Total" type="number" step="0.01" required />
          <div className="grid grid-cols-2 gap-4">
            <TextInput control={control} name="billedOn" label="Bill date" type="date" required />
            <TextInput control={control} name="dueOn" label="Due date" type="date" required />
          </div>
        </>
      )}
    </FormDialog>
  );
}

export function SupplierPaymentForm() {
  return (
    <FormDialog
      trigger="Record payment"
      title="Pay a supplier bill"
      description="Record money leaving for a supplier."
      submitLabel="Save payment"
      schema={z.object({
        billId: z.string().min(1, "Pick a bill"),
        amount: z.coerce.number().positive("Amount required"),
        method: z.enum(["cash", "card", "mobile_money", "bank_transfer"]),
        paidAt: z.string().min(1, "Date required"),
      })}
      defaultValues={{ method: "bank_transfer" }}
      onSubmit={(values) => {
        const bill = supplierBillsStore.get().find((b) => b.id === values.billId);
        if (!bill) return;
        const paid = bill.paid + values.amount;
        supplierPaymentsStore.add({
          billNo: bill.billNo,
          supplierName: bill.supplierName,
          amount: values.amount,
          method: values.method.replaceAll("_", " "),
          paidAt: values.paidAt,
        });
        supplierBillsStore.update(bill.id, {
          paid,
          status: paid >= bill.total ? "paid" : "part_paid",
        });
      }}
    >
      {({ control }) => (
        <>
          <SelectInput
            control={control}
            name="billId"
            label="Bill"
            required
            items={supplierBillsStore.get().filter((b) => b.status !== "paid").map((b) => ({ value: b.id, label: `${b.billNo} · ${b.supplierName}` }))}
          />
          <TextInput control={control} name="amount" label="Amount" type="number" step="0.01" required />
          <div className="grid grid-cols-2 gap-4">
            <SelectInput
              control={control}
              name="method"
              label="Method"
              items={[
                { value: "cash", label: "Cash" },
                { value: "card", label: "Card" },
                { value: "mobile_money", label: "Mobile money" },
                { value: "bank_transfer", label: "Bank transfer" },
              ]}
            />
            <TextInput control={control} name="paidAt" label="Paid on" type="date" required />
          </div>
        </>
      )}
    </FormDialog>
  );
}

export function PurchaseReturnForm() {
  return (
    <FormDialog
      trigger="New return"
      title="Return goods to supplier"
      description="Send defective or excess stock back."
      submitLabel="Record return"
      schema={z.object({
        supplierId: z.string().min(1, "Pick a supplier"),
        amount: z.coerce.number().positive("Value required"),
        reason: z.string().min(2, "Give a short reason"),
      })}
      defaultValues={{}}
      onSubmit={(values) => {
        const supplier = suppliersStore.get().find((s) => s.id === values.supplierId);
        purchaseReturnsStore.add({
          orderNo: `RTN-2026-${String(210 + purchaseReturnsStore.get().length)}`,
          supplierName: supplier?.name ?? "",
          lines: 1,
          total: values.amount,
          at: new Date().toISOString().slice(0, 10),
          expectedAt: "",
          status: "sent",
        } as Omit<PurchaseOrder, "id">);
      }}
    >
      {({ control }) => (
        <>
          <SelectInput control={control} name="supplierId" label="Supplier" required items={supplierItems()} />
          <TextInput control={control} name="amount" label="Return value" type="number" step="0.01" required />
          <TextInput control={control} name="reason" label="Reason" required placeholder="e.g. Damaged in transit" />
        </>
      )}
    </FormDialog>
  );
}
