"use client";

// The till form. One dialog for creating a counter and for editing it, grouped into
// tabs because a till carries two different kinds of decision: what it prints, and
// what the person behind it is allowed to do. Every control here is read by the till
// itself (components/pos/pos-screen.tsx) — nothing on this form is decorative.

import * as React from "react";
import { z } from "zod";
import { FormDialog, type EditableFormProps } from "@/components/shared/form-dialog";
import { SelectInput, SwitchInput, TextAreaInput, TextInput } from "@/components/shared/form-field";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { branchesStore, registersStore, staffStore } from "@/lib/data/collections";
import { NO_REGISTER, posTerminalsStore } from "@/lib/data/pos";
import type { PosTerminal } from "@/types";

const FORMATS: { value: PosTerminal["format"]; label: string }[] = [
  { value: "thermal-80", label: "Thermal 80 mm (standard receipt roll)" },
  { value: "thermal-58", label: "Thermal 58 mm (compact roll)" },
  { value: "a4", label: "A4 sheet (itemised invoice)" },
];

const branchItems = () => branchesStore.get().map((b) => ({ value: b.name, label: b.name }));

/** The drawer options, named by register and location so two branches never collide. */
const registerItems = () => [
  ...registersStore.get().map((r) => ({
    value: r.id,
    label: `${r.name} · ${r.branchName} (${r.status})`,
  })),
  { value: NO_REGISTER, label: "No drawer yet — open one at the till" },
];

const staffItems = () =>
  staffStore
    .get()
    .filter((s) => s.status !== "invited")
    .map((s) => ({ value: s.name, label: s.name, role: s.role }));

type FormTab = "counter" | "money" | "staff" | "rules" | "receipt";

const TABS: { value: FormTab; label: string }[] = [
  { value: "counter", label: "Counter" },
  { value: "money", label: "Money" },
  { value: "staff", label: "Cashiers" },
  { value: "rules", label: "Permissions" },
  { value: "receipt", label: "Receipt" },
];

// A failed save has to show the tab holding the offending field, otherwise the
// dialog looks like it did nothing.
const FIELD_TAB: Record<string, FormTab> = {
  name: "counter",
  active: "counter",
  branchName: "counter",
  registerId: "counter",
  openingCash: "counter",
  taxRate: "money",
  roundingIncrement: "money",
  receiptPrefix: "money",
  receiptNext: "money",
  quickAmountsText: "money",
  defaultCustomerName: "money",
  staffNames: "staff",
  cashierName: "staff",
  requireShift: "rules",
  requireCustomer: "rules",
  customerRequiredAbove: "rules",
  allowDiscount: "rules",
  maxDiscountPercent: "rules",
  allowPriceChange: "rules",
  allowNegativeStock: "rules",
  enterAddsFirst: "rules",
  clearSearchAfterAdd: "rules",
  format: "receipt",
  printOnSale: "receipt",
  header: "receipt",
  footer: "receipt",
  returnPolicy: "receipt",
};

function tabForErrors(errors: Record<string, unknown> | undefined): FormTab | null {
  if (!errors) return null;
  for (const key of Object.keys(errors)) {
    const tab = FIELD_TAB[key];
    if (tab) return tab;
  }
  return null;
}

type TerminalFormValues = {
  name: string;
  active: boolean;
  branchName: string;
  registerId: string;
  openingCash: number;
  taxRate: number;
  roundingIncrement: number;
  receiptPrefix: string;
  receiptNext: number;
  quickAmountsText: string;
  defaultCustomerName: string;
  staffNames: string[];
  cashierName: string;
  requireShift: boolean;
  requireCustomer: boolean;
  customerRequiredAbove: number;
  allowDiscount: boolean;
  maxDiscountPercent: number;
  allowPriceChange: boolean;
  allowNegativeStock: boolean;
  enterAddsFirst: boolean;
  clearSearchAfterAdd: boolean;
  format: PosTerminal["format"];
  printOnSale: boolean;
  header: string;
  footer: string;
  returnPolicy: string;
  showLogo: boolean;
  showTin: boolean;
  showTaxLines: boolean;
  showItemsCode: boolean;
  showCashier: boolean;
  showBarcode: boolean;
};

/**
 * Names are how a till is recognised on the till switcher and on a printed receipt,
 * so two counters cannot share one. Built with the live store, minus the row being
 * edited, so saving a till does not collide with itself.
 */
const terminalSchema = (nameTaken: (name: string) => boolean) =>
  z
    .object({
      name: z.string().min(2, "Name is required"),
      active: z.boolean(),
      branchName: z.string().min(2, "Pick a location"),
      registerId: z.string().min(1, "Pick a drawer or choose none"),
      openingCash: z.coerce.number().min(0, "Cannot be negative"),
      taxRate: z.coerce.number().min(0, "Cannot be negative").max(100, "Cannot exceed 100"),
      roundingIncrement: z.coerce.number().min(0, "Cannot be negative"),
      receiptPrefix: z.string().min(1, "Required"),
      receiptNext: z.coerce.number().int("Whole numbers only").min(1),
      quickAmountsText: z.string(),
      defaultCustomerName: z.string().min(2, "Required"),
      staffNames: z.array(z.string()),
      cashierName: z.string().min(2, "Pick an operator"),
      requireShift: z.boolean(),
      requireCustomer: z.boolean(),
      customerRequiredAbove: z.coerce.number().min(0, "Cannot be negative"),
      allowDiscount: z.boolean(),
      maxDiscountPercent: z.coerce.number().min(0, "Cannot be negative").max(100, "Cannot exceed 100"),
      allowPriceChange: z.boolean(),
      allowNegativeStock: z.boolean(),
      enterAddsFirst: z.boolean(),
      clearSearchAfterAdd: z.boolean(),
      format: z.enum(["thermal-80", "thermal-58", "a4"]),
      printOnSale: z.boolean(),
      header: z.string(),
      footer: z.string(),
      returnPolicy: z.string(),
      showLogo: z.boolean(),
      showTin: z.boolean(),
      showTaxLines: z.boolean(),
      showItemsCode: z.boolean(),
      showCashier: z.boolean(),
      showBarcode: z.boolean(),
    })
    .superRefine((values, ctx) => {
      if (nameTaken(values.name)) {
        ctx.addIssue({ code: "custom", path: ["name"], message: "Another till already has this name" });
      }
      // A discount permission without a ceiling would let a cashier take the whole
      // line off, so the two are only allowed to disagree in one direction.
      if (values.allowDiscount && values.maxDiscountPercent <= 0) {
        ctx.addIssue({
          code: "custom",
          path: ["maxDiscountPercent"],
          message: "Set a ceiling above 0% to allow discounts",
        });
      }
      // Preselecting someone who cannot work this counter would put a name on the
      // receipt that the till then refuses to offer.
      if (values.staffNames.length > 0 && !values.staffNames.includes(values.cashierName)) {
        ctx.addIssue({
          code: "custom",
          path: ["cashierName"],
          message: "The operator has to be one of the assigned cashiers",
        });
      }
    });

const NEW_TILL: Partial<TerminalFormValues> = {
  active: true,
  openingCash: 200,
  taxRate: 15,
  roundingIncrement: 0,
  receiptPrefix: "RCP",
  receiptNext: 1,
  quickAmountsText: "100, 200, 500",
  defaultCustomerName: "Walk-in Customer",
  staffNames: [],
  requireShift: true,
  requireCustomer: false,
  customerRequiredAbove: 0,
  allowDiscount: true,
  maxDiscountPercent: 10,
  allowPriceChange: false,
  allowNegativeStock: false,
  enterAddsFirst: true,
  clearSearchAfterAdd: true,
  format: "thermal-80",
  printOnSale: true,
  header: "Thank you for shopping with us",
  footer: "Please keep this receipt — it is required for any exchange.",
  returnPolicy: "Exchangeable within 7 days with this receipt.",
  showLogo: true,
  showTin: true,
  showTaxLines: true,
  showItemsCode: false,
  showCashier: true,
  showBarcode: true,
};

/**
 * Form values → the stored row. Shared by both jobs so a till created through this
 * dialog holds exactly the fields an edit would write; the two paths cannot drift.
 */
function payloadOf(values: TerminalFormValues) {
  return {
    name: values.name,
    active: values.active,
    branchName: values.branchName,
    registerId: values.registerId === NO_REGISTER ? "" : values.registerId,
    openingCash: values.openingCash,
    taxRate: values.taxRate,
    roundingIncrement: values.roundingIncrement,
    // Stored as numbers so the payment pad can loop over them; typed as one line.
    quickAmounts: values.quickAmountsText
      .split(/[,\s]+/)
      .map((part) => Number(part))
      .filter((n) => Number.isFinite(n) && n > 0)
      .sort((a, b) => a - b),
    receiptPrefix: values.receiptPrefix.toUpperCase(),
    receiptNext: values.receiptNext,
    defaultCustomerName: values.defaultCustomerName,
    staffNames: values.staffNames,
    cashierName: values.cashierName,
    requireShift: values.requireShift,
    requireCustomer: values.requireCustomer,
    // An always-customer counter does not also need an amount trigger, and a till
    // without discounts keeps a 0 ceiling rather than a stale percentage.
    customerRequiredAbove: values.requireCustomer ? 0 : values.customerRequiredAbove,
    allowDiscount: values.allowDiscount,
    maxDiscountPercent: values.allowDiscount ? values.maxDiscountPercent : 0,
    allowPriceChange: values.allowPriceChange,
    allowNegativeStock: values.allowNegativeStock,
    enterAddsFirst: values.enterAddsFirst,
    clearSearchAfterAdd: values.clearSearchAfterAdd,
    format: values.format,
    printOnSale: values.printOnSale,
    header: values.header,
    footer: values.footer,
    returnPolicy: values.returnPolicy,
    showLogo: values.showLogo,
    showTin: values.showTin,
    showTaxLines: values.showTaxLines,
    showItemsCode: values.showItemsCode,
    showCashier: values.showCashier,
    showBarcode: values.showBarcode,
  };
}

export function PosTerminalForm({
  trigger = "New POS",
  ...props
}: EditableFormProps<PosTerminal> & { trigger?: string } = {}) {
  const editing = Boolean(props.record);
  const [tab, setTab] = React.useState<FormTab>("counter");

  const schema = React.useMemo(
    () =>
      terminalSchema(
        (name) =>
          posTerminalsStore
            .get()
            .some((other) => other.id !== props.record?.id && other.name.toLowerCase() === name.toLowerCase()),
      ),
    [props.record?.id],
  );

  return (
    <FormDialog
      trigger={trigger}
      title="New POS counter"
      description="A counter of its own: paper, tax, receipt numbers, drawer and the staff who may run it."
      submitLabel="Create till"
      successMessage="Till created"
      editSubmitLabel="Save till"
      size="grid"
      defaultValues={NEW_TILL as TerminalFormValues}
      schema={schema}
      record={props.record}
      open={props.open}
      onOpenChange={props.onOpenChange}
      collection={posTerminalsStore}
      onInvalid={(errors) => {
        const next = tabForErrors(errors as Record<string, unknown>);
        if (next) setTab(next);
      }}
      toRecord={payloadOf}
      // Arrays and the drawer sentinel do not line up with a field name for name, so
      // they come back through here; everything else is prefilled by FormDialog.
      fromRecord={(record) => ({
        quickAmountsText: ((record.quickAmounts as number[] | undefined) ?? []).join(", "),
        registerId: (record.registerId as string) || NO_REGISTER,
      })}
      onSubmit={(values) => {
        // Creating writes exactly the payload editing does, plus the id.
        posTerminalsStore.add({ id: `pos-${Date.now()}`, ...payloadOf(values) } as PosTerminal);
      }}
    >
      {({ control, register }) => (
        <Tabs value={tab} onValueChange={(value) => setTab(value as FormTab)} className="min-w-0">
          <TabsList className="w-full justify-start gap-1 overflow-x-auto">
            {TABS.map((t) => (
              <TabsTrigger key={t.value} value={t.value}>
                {t.label}
              </TabsTrigger>
            ))}
          </TabsList>

          <TabsContent value="counter" className="grid gap-4 pt-4">
            <div className="grid grid-cols-2 gap-4">
              <TextInput
                control={control}
                name="name"
                label="Till name"
                required
                placeholder="e.g. Main counter"
                description="What the cashier picks in the till switcher, and what a receipt names as its counter."
              />
              <SelectInput
                control={control}
                name="branchName"
                label="Location"
                required
                items={branchItems()}
                description="Sales, stock and reports are booked here."
              />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <SelectInput
                control={control}
                name="registerId"
                label="Drawer"
                items={registerItems()}
                description="The session this counter balances against. Opening a shift starts one if there is none."
              />
              <TextInput
                control={control}
                name="openingCash"
                label="Float laid in"
                type="number"
                step="0.01"
                description="Counted in when the shift opens, and what the close is checked against."
              />
            </div>
            <SwitchInput
              control={control}
              name="active"
              label="Enabled"
              description="A disabled till disappears from the POS but keeps every receipt it printed."
            />
          </TabsContent>

          <TabsContent value="money" className="grid gap-4 pt-4">
            <div className="grid grid-cols-3 gap-4">
              <TextInput control={control} name="taxRate" label="Tax rate (%)" type="number" step="0.01" required />
              <TextInput
                control={control}
                name="roundingIncrement"
                label="Round total to"
                type="number"
                step="0.01"
                description="0 means no rounding."
              />
              <TextInput control={control} name="receiptPrefix" label="Receipt prefix" required />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <TextInput
                control={control}
                name="receiptNext"
                label="Next receipt number"
                type="number"
                description="This till's own sequence; two registers never share one."
              />
              <TextInput
                control={control}
                name="quickAmountsText"
                label="Cash shortcut buttons"
                placeholder="100, 200, 500"
                description="Shown on the payment pad for quick tendering."
              />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <TextInput
                control={control}
                name="defaultCustomerName"
                label="Cash-sale customer"
                required
                description="Used unless a customer is attached to the sale."
              />
            </div>
          </TabsContent>

          <TabsContent value="staff" className="grid gap-4 pt-4">
            <div className="space-y-1.5">
              <span className="text-sm font-medium">Cashiers allowed on this till</span>
              <div className="grid max-h-56 grid-cols-2 gap-1.5 overflow-y-auto rounded-lg border p-3">
                {staffItems().map((s) => (
                  <label key={s.value} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      value={s.value}
                      {...register("staffNames")}
                      className="size-3.5 accent-[var(--color-primary)]"
                    />
                    <span>{s.label}</span>
                    <span className="text-xs text-muted-foreground">{s.role}</span>
                  </label>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">
                Nobody picked means any active staff member can be chosen at the counter. The list the till
                offers is exactly this selection.
              </p>
            </div>
            <SelectInput
              control={control}
              name="cashierName"
              label="Operator opened with"
              required
              items={staffItems().map((s) => ({ value: s.value, label: s.label }))}
              description="Preselected when the till opens, if that person is allowed here."
            />
          </TabsContent>

          <TabsContent value="rules" className="grid gap-4 pt-4">
            <SwitchInput
              control={control}
              name="requireShift"
              label="Refuse to sell before the shift is opened"
              description="The counter cannot take money until the drawer has been counted in."
            />
            <div className="grid grid-cols-2 gap-4">
              <div className="grid gap-2 rounded-lg border p-3">
                <SwitchInput
                  control={control}
                  name="allowDiscount"
                  label="Line discounts"
                  description="Off removes the discount box from the cart entirely."
                />
                <TextInput
                  control={control}
                  name="maxDiscountPercent"
                  label="Maximum per line (%)"
                  type="number"
                  step="0.01"
                  description="Anything past this is refused on the line it was typed on."
                />
              </div>
              <div className="grid gap-2 rounded-lg border p-3">
                <SwitchInput
                  control={control}
                  name="allowPriceChange"
                  label="Change a price at the counter"
                  description="For bargaining and damaged stock. Every edited line prints at the new price."
                />
                <SwitchInput
                  control={control}
                  name="allowNegativeStock"
                  label="Sell beyond the stock on hand"
                  description="Off stops the quantity at what the product list says is there."
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="grid gap-2 rounded-lg border p-3">
                <SwitchInput
                  control={control}
                  name="requireCustomer"
                  label="Always take a customer"
                  description="Blocks the sale until a customer is attached."
                />
                <TextInput
                  control={control}
                  name="customerRequiredAbove"
                  label="Require a customer above"
                  type="number"
                  step="0.01"
                  description="0 turns this off. Above this amount a sale cannot be anonymous."
                />
              </div>
              <div className="grid gap-2 rounded-lg border p-3">
                <SwitchInput
                  control={control}
                  name="enterAddsFirst"
                  label="Scanner: Enter adds the top match"
                  description="A barcode gun types the code and presses Enter, so this is what makes it scan."
                />
                <SwitchInput
                  control={control}
                  name="clearSearchAfterAdd"
                  label="Clear the search after adding"
                  description="Leaves the next scan a clean box."
                />
              </div>
            </div>
          </TabsContent>

          <TabsContent value="receipt" className="grid gap-4 pt-4">
            <div className="grid grid-cols-2 gap-4">
              <SelectInput
                control={control}
                name="format"
                label="Paper"
                items={FORMATS.map((f) => ({ value: f.value, label: f.label }))}
                description="Decides the layout and the page size sent to the printer."
              />
              <SwitchInput
                control={control}
                name="printOnSale"
                label="Print when a sale is completed"
                description="Off leaves printing to the reprint button."
              />
            </div>
            <p className="text-xs font-medium uppercase tracking-[0.08em] text-muted-foreground">
              What goes on the paper
            </p>
            <div className="grid grid-cols-2 gap-x-6">
              <SwitchInput control={control} name="showLogo" label="Business name header" />
              <SwitchInput control={control} name="showTin" label="TIN and VAT numbers" description="Required on a tax invoice." />
              <SwitchInput control={control} name="showTaxLines" label="Tax line" />
              <SwitchInput control={control} name="showItemsCode" label="Item code under each line" />
              <SwitchInput control={control} name="showCashier" label="Cashier name" />
              <SwitchInput control={control} name="showBarcode" label="Barcode strip" description="Visual only until a symbology encoder is added." />
            </div>
            <TextInput control={control} name="header" label="Line under the totals" />
            <TextAreaInput control={control} name="footer" label="Receipt footer" rows={2} />
            <TextAreaInput control={control} name="returnPolicy" label="Return policy" rows={2} />
          </TabsContent>
        </Tabs>
      )}
    </FormDialog>
  );
}
