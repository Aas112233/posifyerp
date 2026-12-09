"use client";

// The till form. One dialog for creating a counter and for editing it, grouped
// into tabs because a till carries three different kinds of decision: what it
// prints, what the person behind it is allowed to do, and what it takes to
// override those rules. Every control here is read by the till itself
// (components/pos/pos-screen.tsx) — nothing on this form is decorative.
//
// The drawer is deliberately not a field. A counter does not "pick" a drawer;
// it opens one when the first shift starts, and each shift is its own row. The
// old picker let two tills point at one session, which merged two cash counts
// into a single variance nobody could explain.

import * as React from "react";
import { z } from "zod";
import { AlertTriangleIcon, KeyRoundIcon, ShieldCheckIcon } from "lucide-react";
import { toast } from "sonner";
import { FormDialog, type EditableFormProps } from "@/components/shared/form-dialog";
import { SelectInput, SwitchInput, TextAreaInput, TextInput } from "@/components/shared/form-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { branchesStore, rolesStore, staffStore } from "@/lib/data/collections";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { createTerminal, posTerminalsStore, setApprovalPin, updateTerminal } from "@/lib/data/pos";
import { VatField } from "@/components/shared/vat-field";
import { defaultVatId, vatNameOf, vatRateOf, vatsFor } from "@/lib/data/vat";
import { documentSettings } from "@/lib/data/documents";
import {
  createPosUser,
  suggestPosUserId,
  updatePosUserCredentials,
} from "@/lib/data/pos-session";
import type { PosTerminal, StaffMember } from "@/types";

const FORMATS: { value: PosTerminal["format"]; label: string }[] = [
  { value: "thermal-80", label: "Thermal 80 mm (standard receipt roll)" },
  { value: "thermal-58", label: "Thermal 58 mm (compact roll)" },
  { value: "a4", label: "A4 sheet (itemised invoice)" },
];

const branchItems = () => branchesStore.get().map((b) => ({ value: b.name, label: b.name }));

const staffItems = () =>
  staffStore
    .get()
    .filter((s) => s.status !== "invited")
    .map((s) => ({ value: s.name, label: s.name, role: s.role }));

type FormTab = "counter" | "money" | "staff" | "rules" | "security" | "receipt";

const TABS: { value: FormTab; label: string }[] = [
  { value: "counter", label: "Counter" },
  { value: "money", label: "Money" },
  { value: "staff", label: "Cashiers" },
  { value: "rules", label: "Permissions" },
  { value: "security", label: "Security" },
  { value: "receipt", label: "Receipt" },
];

// A failed save has to show the tab holding the offending field, otherwise the
// dialog looks like it did nothing.
const FIELD_TAB: Record<string, FormTab> = {
  name: "counter",
  active: "counter",
  branchName: "counter",
  openingCash: "counter",
  taxRate: "money",
  vatId: "money",
  taxInclusive: "money",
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
  holdExpiryMinutes: "rules",
  requireApproval: "security",
  voidWindowMinutes: "security",
  cashOutLimit: "security",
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
  /** Carried through unchanged: the drawer is opened by the till, not chosen here. */
  registerId: string;
  openingCash: number;
  taxRate: number;
  /** The till's sale VAT type from the shared master; taxRate is its echo. */
  vatId: string;
  taxInclusive: boolean;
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
  holdExpiryMinutes: number;
  requireApproval: boolean;
  voidWindowMinutes: number;
  cashOutLimit: number;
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
 * Names and prefixes are how a till is recognised — on the switcher, on a
 * receipt, and in the numbering sequence. Two counters cannot share either, so
 * both are checked against the live store minus the row being edited.
 */
const terminalSchema = (
  nameTaken: (name: string) => boolean,
  prefixTaken: (prefix: string) => boolean,
  hasPin: boolean,
) =>
  z
    .object({
      name: z.string().min(2, "Name is required"),
      active: z.boolean(),
      branchName: z.string().min(2, "Pick a location"),
      registerId: z.string(),
      openingCash: z.coerce.number().min(0, "Cannot be negative"),
      taxRate: z.coerce.number().min(0, "Cannot be negative").max(100, "Cannot exceed 100"),
      vatId: z.string(),
      taxInclusive: z.boolean(),
      roundingIncrement: z.coerce.number().min(0, "Cannot be negative").max(10, "Too large to be a rounding step"),
      receiptPrefix: z
        .string()
        .min(2, "At least 2 characters")
        .max(6, "At most 6 characters")
        .regex(/^[A-Za-z0-9]+$/, "Letters and digits only"),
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
      holdExpiryMinutes: z.coerce.number().int("Whole minutes only").min(0, "Cannot be negative").max(1440, "A day is the maximum"),
      requireApproval: z.boolean(),
      voidWindowMinutes: z.coerce.number().int("Whole minutes only").min(0, "Cannot be negative").max(1440, "A day is the maximum"),
      cashOutLimit: z.coerce.number().min(0, "Cannot be negative"),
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
      // Two tills sharing a prefix hand out the same receipt number, and the
      // paper can no longer be traced back to one drawer.
      if (prefixTaken(values.receiptPrefix.toUpperCase())) {
        ctx.addIssue({
          code: "custom",
          path: ["receiptPrefix"],
          message: "Another till prints this prefix — receipt numbers would collide",
        });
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
      // A live till whose approval switch has no PIN behind it refuses the very
      // voids it was configured to protect.
      if (values.active && values.requireApproval && !hasPin) {
        ctx.addIssue({
          code: "custom",
          path: ["requireApproval"],
          message: "Set the approval PIN from the till's row menu before enabling this counter",
        });
      }
    });

const NEW_TILL: Partial<TerminalFormValues> = {
  active: true,
  registerId: "",
  openingCash: 200,
  taxRate: 15,
  taxInclusive: false,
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
  holdExpiryMinutes: 240,
  // Off by default: a counter that asks for a PIN nobody has set cannot be
  // enabled, and a fresh till should be usable before it is hardened.
  requireApproval: false,
  voidWindowMinutes: 15,
  cashOutLimit: 100,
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
    // Untouched: only opening a shift points a till at a drawer.
    registerId: values.registerId,
    openingCash: values.openingCash,
    taxRate: values.taxRate,
    // Which sale VAT type this counter charges; taxRate above is its echo for
    // the till maths and for receipts printed before the master existed.
    vatTypeId: values.vatId,
    vatType: vatNameOf(values.vatId),
    taxInclusive: values.taxInclusive,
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
    holdExpiryMinutes: values.holdExpiryMinutes,
    requireApproval: values.requireApproval,
    // A switched-off approval keeps the window and limit for when it is turned
    // back on, but a zero window would mean "always approve", so it is kept.
    voidWindowMinutes: values.voidWindowMinutes,
    cashOutLimit: values.cashOutLimit,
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
  const [tab, setTab] = React.useState<FormTab>("counter");
  const record = props.record;
  // A new till opens on the configured default sale VAT type (VAT screen →
  // Defaults), with that type's rate, so the first receipt is taxed with the
  // percentage the shop actually chose.
  const seed = React.useMemo<Partial<TerminalFormValues>>(() => {
    const vatId = defaultVatId("sale", documentSettings().defaultSaleVatId);
    return { ...NEW_TILL, vatId, taxRate: vatRateOf(vatId) };
  }, []);

  const schema = React.useMemo(
    () =>
      terminalSchema(
        (name) =>
          posTerminalsStore
            .get()
            .some((other) => other.id !== record?.id && other.name.toLowerCase() === name.toLowerCase()),
        (prefix) =>
          posTerminalsStore
            .get()
            .some((other) => other.id !== record?.id && other.receiptPrefix.toUpperCase() === prefix.toUpperCase()),
        Boolean(record?.approvalPinHash),
      ),
    [record?.id, record?.approvalPinHash],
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
      defaultValues={seed as TerminalFormValues}
      schema={schema}
      record={record}
      open={props.open}
      onOpenChange={props.onOpenChange}
      // Edits go through updateTerminal rather than the raw store so a changed
      // tax rate or discount ceiling lands in the counter's audit trail.
      collection={{ update: (id, patch) => updateTerminal(id, patch as Partial<PosTerminal>) }}
      onInvalid={(errors) => {
        const next = tabForErrors(errors as Record<string, unknown>);
        if (next) setTab(next);
      }}
      toRecord={payloadOf}
      // Arrays do not line up with a field name for name, so they come back
      // through here. `staffNames` matters most: FormDialog skips object values
      // when it flattens a row, so without this line editing a till would quietly
      // hand it back to every active staff member.
      fromRecord={(row) => ({
        quickAmountsText: ((row.quickAmounts as number[] | undefined) ?? []).join(", "),
        registerId: (row.registerId as string) ?? "",
        staffNames: (row.staffNames as string[] | undefined) ?? [],
        // Till rows predate the master: show the sale type that already matches
        // this till's number, else the default. The rate on the till stays
        // untouched until the shop actually picks another type.
        vatId:
          (row.vatTypeId as string) ||
          vatsFor("sale").find((v) => v.rate === Number(row.taxRate))?.id ||
          defaultVatId("sale", documentSettings().defaultSaleVatId),
      })}
      onSubmit={(values) => {
        // Creating writes exactly the payload editing does, plus the id.
        createTerminal({ id: `pos-${Date.now()}`, ...payloadOf(values) } as PosTerminal);
      }}
    >
      {({ control, register, setValue }) => (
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
            <TextInput
              control={control}
              name="openingCash"
              label="Float laid in"
              type="number"
              step="0.01"
              description="Suggested at the start of a shift. The cashier types what was actually counted, and the close is checked against that."
            />
            <SwitchInput
              control={control}
              name="active"
              label="Enabled"
              description="A disabled till disappears from the POS but keeps every receipt it printed and every shift it ran."
            />
          </TabsContent>

          <TabsContent value="money" className="grid gap-4 pt-4">
            <div className="grid grid-cols-3 gap-4">
              <VatField
                control={control}
                setValue={setValue}
                scope="sale"
                label="Sale VAT type"
                required
                description="Sets this till's tax percentage from the shared list."
              />
              <TextInput
                control={control}
                name="roundingIncrement"
                label="Round total to"
                type="number"
                step="0.01"
                description="0 means no rounding."
              />
              <TextInput control={control} name="receiptPrefix" label="Receipt prefix" required description="Unique to this till." />
            </div>
            <SwitchInput
              control={control}
              name="taxInclusive"
              label="Prices already include the tax"
              description="On: the tax is carved out of the base sale price and the total stays as marked. Off: tax is added on top."
            />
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
            <TextInput
              control={control}
              name="holdExpiryMinutes"
              label="Held sales expire after (minutes)"
              type="number"
              description="A parked basket that is never recalled stops holding stock after this. 0 keeps it until it is discarded."
            />
          </TabsContent>

          <TabsContent value="security" className="grid gap-4 pt-4">
            <div className="rounded-lg border p-3">
              <SwitchInput
                control={control}
                name="requireApproval"
                label="Ask for the counter PIN on sensitive actions"
                description="Voids outside the window, cash out above the limit, and an operator change while a shift is open."
              />
              <p className="mt-2 flex items-start gap-1.5 text-xs text-muted-foreground">
                <ShieldCheckIcon className="mt-0.5 size-3.5 shrink-0" />
                The PIN itself is set from the till&apos;s row menu on POS setup, so it is never typed into a
                form that stays open on a shop floor screen.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <TextInput
                control={control}
                name="voidWindowMinutes"
                label="Void allowed unaided for (minutes)"
                type="number"
                description="A mis-ring seconds after the sale is a correction, not a fraud. 0 means every void needs the PIN."
              />
              <TextInput
                control={control}
                name="cashOutLimit"
                label="Cash out without approval up to"
                type="number"
                step="0.01"
                description="Anything above this needs the PIN. 0 means every cash-out does."
              />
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

/**
 * The approval PIN. Separate from the till form on purpose: a counter's override
 * credential should be entered by a manager, not typed into a dialog that may be
 * left open behind the till.
 */
export function ApprovalPinDialog({
  terminal,
  open,
  onOpenChange,
}: {
  terminal: PosTerminal;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [pin, setPin] = React.useState("");
  const [again, setAgain] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const valid = /^\d{4,8}$/.test(pin) && pin === again;

  async function save() {
    if (!valid) return;
    setBusy(true);
    const done = await setApprovalPin(terminal, pin);
    setBusy(false);
    if (!done) {
      toast.error("That PIN was not accepted. Use 4 to 8 digits.");
      return;
    }
    onOpenChange(false);
    setPin("");
    setAgain("");
    toast.success(`Approval PIN set on ${terminal.name}.`);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <KeyRoundIcon className="size-4" />
            Approval PIN · {terminal.name}
          </DialogTitle>
          <DialogDescription>
            Used to authorise a void outside its window, a cash-out above the limit, and an operator change
            mid-shift. Stored as a salted hash, never as the digits.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <label className="grid gap-1.5">
            <span className="text-sm font-medium">New PIN (4–8 digits)</span>
            <Input
              type="password"
              inputMode="numeric"
              autoComplete="new-password"
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 8))}
              className="tabular-nums tracking-[0.3em]"
            />
          </label>
          <label className="grid gap-1.5">
            <span className="text-sm font-medium">Repeat it</span>
            <Input
              type="password"
              inputMode="numeric"
              autoComplete="new-password"
              value={again}
              onChange={(e) => setAgain(e.target.value.replace(/\D/g, "").slice(0, 8))}
              className="tabular-nums tracking-[0.3em]"
            />
          </label>
          {again.length > 0 && pin !== again && (
            <p className="text-xs text-destructive">The two entries do not match.</p>
          )}
          {terminal.approvalPinHash ? (
            <p className="text-xs text-muted-foreground">
              A PIN is already set. Saving replaces it — the old one stops working immediately.
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">No PIN is set on this counter yet.</p>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={save} disabled={!valid || busy}>
            {busy ? "Saving…" : "Set PIN"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Mint a counter user, or grant counter access to a member who never had it.
 *
 * Lives on POS setup because that is where the operator is standing when they
 * discover nobody can sign in: the keypad is up, the roster is empty, and the
 * fix has to be one dialog away — not a trip to the Staff module.
 *
 * The PIN is stored as a salted hash; the digits exist only in this dialog.
 */
export function PosUserDialog({
  staff,
  open,
  onOpenChange,
}: {
  /** Undefined mints a new member; set grants access to an existing one. */
  staff?: StaffMember;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const roles = rolesStore.get().map((r) => ({ value: r.name, label: r.name }));
  const branches = branchesStore.get().map((b) => ({ value: b.id, label: b.name }));

  // State is seeded at mount: the parent unmounts this dialog on close, so every
  // open starts fresh, and the suggested ID reflects who exists *now* rather
  // than who existed when the page loaded.
  const [name, setName] = React.useState(staff?.name ?? "");
  const [email, setEmail] = React.useState(staff?.email ?? "");
  const [role, setRole] = React.useState(staff?.role ?? roles[0]?.value ?? "");
  const [branchId, setBranchId] = React.useState(staff?.branchId ?? branches[0]?.value ?? "");
  const [posUserId, setPosUserId] = React.useState(staff?.posUserId ?? suggestPosUserId());
  const [pin, setPin] = React.useState("");
  const [pinAgain, setPinAgain] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  const digits = /^\d{4,8}$/;
  const pinsMatch = pin === pinAgain;
  const canSubmit =
    !busy &&
    digits.test(posUserId) &&
    digits.test(pin) &&
    pinsMatch &&
    (staff || name.trim().length >= 2) &&
    Boolean(role) &&
    Boolean(branchId);

  async function save() {
    if (!canSubmit) return;
    setBusy(true);
    const result = staff
      ? await updatePosUserCredentials({
          staffId: staff.id,
          posUserId: posUserId.trim(),
          pin,
        })
      : await createPosUser({
          name,
          email,
          role,
          branchId,
          posUserId: posUserId.trim(),
          pin,
        });
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    onOpenChange(false);
    toast.success(
      staff
        ? `Counter access saved for ${result.staff.name} (ID ${result.staff.posUserId}).`
        : `${result.staff.name} can now sign in at the keypad with ID ${result.staff.posUserId}.`,
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <KeyRoundIcon className="size-4" />
            {staff ? `Counter access · ${staff.name}` : "New counter user"}
          </DialogTitle>
          <DialogDescription>
            {staff
              ? "Their numeric ID and PIN are what the keypad asks for. Changing either takes effect immediately."
              : "Creates an active staff member who can sign in at the counter keypad. Their warehouse decides which counters they can open."}
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-3">
          {!staff && (
            <>
              <label className="grid gap-1.5">
                <span className="text-sm font-medium">Name</span>
                <Input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Amina Yusuf"
                  autoComplete="off"
                />
              </label>
              <label className="grid gap-1.5">
                <span className="text-sm font-medium">Email (optional)</span>
                <Input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@store.com"
                  autoComplete="off"
                />
              </label>
              <label className="grid gap-1.5">
                <span className="text-sm font-medium">Role</span>
                <Select items={roles} value={role || null} onValueChange={(v) => setRole(String(v))}>
                  <SelectTrigger id="pos-user-role" className="w-full">
                    <SelectValue placeholder="Pick a role…" />
                  </SelectTrigger>
                  <SelectContent>
                    {roles.map((r) => (
                      <SelectItem key={r.value} value={r.value}>
                        {r.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </label>
              <label className="grid gap-1.5">
                <span className="text-sm font-medium">Warehouse</span>
                <Select items={branches} value={branchId || null} onValueChange={(v) => setBranchId(String(v))}>
                  <SelectTrigger id="pos-user-branch" className="w-full">
                    <SelectValue placeholder="Pick a warehouse…" />
                  </SelectTrigger>
                  <SelectContent>
                    {branches.map((b) => (
                      <SelectItem key={b.value} value={b.value}>
                        {b.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </label>
            </>
          )}

          <label className="grid gap-1.5">
            <span className="text-sm font-medium">User ID (4–8 digits)</span>
            <Input
              inputMode="numeric"
              value={posUserId}
              onChange={(e) => {
                setPosUserId(e.target.value.replace(/\D/g, "").slice(0, 8));
                setError(null);
              }}
              className="tabular-nums tracking-[0.2em]"
              autoComplete="off"
            />
          </label>
          <label className="grid gap-1.5">
            <span className="text-sm font-medium">PIN (4–8 digits)</span>
            <Input
              type="password"
              inputMode="numeric"
              autoComplete="new-password"
              value={pin}
              onChange={(e) => {
                setPin(e.target.value.replace(/\D/g, "").slice(0, 8));
                setError(null);
              }}
              className="tabular-nums tracking-[0.3em]"
            />
          </label>
          <label className="grid gap-1.5">
            <span className="text-sm font-medium">Repeat the PIN</span>
            <Input
              type="password"
              inputMode="numeric"
              autoComplete="new-password"
              value={pinAgain}
              onChange={(e) => {
                setPinAgain(e.target.value.replace(/\D/g, "").slice(0, 8));
                setError(null);
              }}
              className="tabular-nums tracking-[0.3em]"
            />
          </label>
          {pinAgain.length > 0 && pin !== pinAgain && (
            <p className="text-xs text-destructive">The two PIN entries do not match.</p>
          )}
          {error && (
            <p className="flex items-start gap-1.5 rounded-lg bg-destructive/10 px-3 py-2 text-xs text-destructive">
              <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0" />
              {error}
            </p>
          )}
          {staff?.posPinHash && (
            <p className="text-xs text-muted-foreground">
              A PIN is already set for this member. Saving replaces it — the old one stops working
              immediately.
            </p>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={save} disabled={!canSubmit}>
            {busy ? "Saving…" : staff ? "Save access" : "Create user"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
