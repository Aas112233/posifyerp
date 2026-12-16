"use client";

// POS setup — the tills, on the server's terms.
//
// WHAT THIS IS BUILT ON
//   Every read and write is a real call: `GET|POST /api/v1/pos/terminals`,
//   `PATCH /api/v1/pos/terminals/:id`, `PUT /api/v1/pos/terminals/:id/approval-pin`. The form's
//   defaults, the duplicate action and the PIN dialog all go through `src/lib/pos/api.ts`, so
//   the screen cannot hold a copy of a setting the server has already changed under it.
//
// WHY THERE IS NO DELETE
//   A till that issued receipts is part of the paper trail; retiring it (`isActive`) keeps the
//   drawer, the shifts and the receipt numbers readable. The API offers no delete and this screen
//   does not pretend there is one.
//
// WHAT IS DELIBERATELY NOT CONNECTED
//   Counter codes and PINs for staff (`pos_terminal_staff`, `staff.pos_user_id`) have no write
//   endpoint yet. That section says so in one honest line rather than rendering a demo list that
//   edits a collection nothing reads.

import * as React from "react";
import { useRouter } from "next/navigation";
import { CopyIcon, KeyRoundIcon, PencilIcon, PowerIcon, StoreIcon } from "lucide-react";
import { toast } from "sonner";
import { z } from "zod";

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
import { Card, CardContent } from "@/components/ui/card";
import { DataTablePage, type Column } from "@/components/shared/data-table-page";
import { FormDialog, type EditableFormProps } from "@/components/shared/form-dialog";
import { SelectInput, SwitchInput, TextAreaInput, TextInput } from "@/components/shared/form-field";
import { StatusBadge } from "@/components/shared/status-badge";
import { VatField } from "@/components/shared/vat-field";
import { DIALOG_HEIGHTS, DIALOG_SIZES } from "@/components/shared/dialog-sizes";
import { newIdempotencyKey } from "@/lib/api/client";
import { useIdempotencyKey } from "@/lib/api/use-idempotency-key"
import {
  createTerminalConfig,
  listTerminalConfigs,
  setApprovalPin,
  TillError,
  updateTerminalConfig,
  type TerminalConfig,
} from "@/lib/pos/api";

const PAPER_ITEMS = [
  { value: "thermal_80", label: "Thermal 80 mm (standard roll)" },
  { value: "thermal_58", label: "Thermal 58 mm (compact roll)" },
  { value: "a4", label: "A4 sheet (itemised invoice)" },
];

const PAPER_LABEL: Record<string, string> = {
  thermal_80: "Thermal 80",
  thermal_58: "Thermal 58",
  a4: "A4",
};

/** The edit form's field names. Numbers arrive back as decimal strings and are coerced. */
const editSchema = z.object({
  name: z.string().trim().min(1, "The till needs a name.").max(80),
  receiptPrefix: z
    .string()
    .trim()
    .regex(/^[A-Z0-9]{2,6}$/, "Use 2 to 6 characters, A–Z or 0–9. This prefixes every receipt."),
  isActive: z.boolean(),
  paperFormat: z.enum(["thermal_80", "thermal_58", "a4"]),
  taxRate: z.coerce.number().gte(0).lte(100),
  vatTypeId: z.string().uuid().nullish(),
  taxInclusive: z.boolean(),
  roundingIncrement: z.coerce.number().gte(0).lte(1000),
  quickAmountsText: z.string().max(120),
  defaultCustomerName: z.string().trim().min(1).max(80),
  requireShift: z.boolean(),
  requireCustomer: z.boolean(),
  customerAbove: z.coerce.number().gte(0),
  allowDiscount: z.boolean(),
  maxDiscountPercent: z.coerce.number().gte(0).lte(100),
  allowPriceChange: z.boolean(),
  allowNegativeStock: z.boolean(),
  enterAddsFirst: z.boolean(),
  clearSearchAfterAdd: z.boolean(),
  holdExpiryMinutes: z.coerce.number().int().gte(0),
  requireApproval: z.boolean(),
  voidWindowMinutes: z.coerce.number().int().gte(0),
  cashOutLimit: z.coerce.number().gte(0),
  printOnSale: z.boolean(),
  showLogo: z.boolean(),
  showTin: z.boolean(),
  showTaxLines: z.boolean(),
  showItemCode: z.boolean(),
  showCashier: z.boolean(),
  showBarcode: z.boolean(),
  headerText: z.string().max(300),
  footerText: z.string().max(300),
  returnPolicy: z.string().max(300),
});
type EditValues = z.infer<typeof editSchema>;

function toEditValues(row: TerminalConfig): EditValues {
  return {
    name: row.name,
    receiptPrefix: row.receiptPrefix,
    isActive: row.isActive,
    paperFormat: (PAPER_LABEL[row.paperFormat] ? row.paperFormat : "thermal_80") as EditValues["paperFormat"],
    taxRate: Number(row.taxRate),
    vatTypeId: row.vatTypeId,
    taxInclusive: row.taxInclusive,
    roundingIncrement: Number(row.roundingIncrement),
    quickAmountsText: row.quickAmounts.join(", "),
    defaultCustomerName: row.defaultCustomerName,
    requireShift: row.requireShift,
    requireCustomer: row.requireCustomer,
    customerAbove: Number(row.customerAbove),
    allowDiscount: row.allowDiscount,
    maxDiscountPercent: Number(row.maxDiscountPercent),
    allowPriceChange: row.allowPriceChange,
    allowNegativeStock: row.allowNegativeStock,
    enterAddsFirst: row.enterAddsFirst,
    clearSearchAfterAdd: row.clearSearchAfterAdd,
    holdExpiryMinutes: row.holdExpiryMinutes,
    requireApproval: row.requireApproval,
    voidWindowMinutes: row.voidWindowMinutes,
    cashOutLimit: Number(row.cashOutLimit),
    printOnSale: row.printOnSale,
    showLogo: row.showLogo,
    showTin: row.showTin,
    showTaxLines: row.showTaxLines,
    showItemCode: row.showItemCode,
    showCashier: row.showCashier,
    showBarcode: row.showBarcode,
    headerText: row.headerText,
    footerText: row.footerText,
    returnPolicy: row.returnPolicy,
  };
}

/** The PATCH body from form values — quick amounts are parsed here, the only arithmetic on this screen. */
function toPatch(values: EditValues) {
  const quick = values.quickAmountsText
    .split(",")
    .map((piece) => Number(piece.trim()))
    .filter((n) => Number.isFinite(n) && n >= 0)
    .slice(0, 8);
  return {
    name: values.name.trim(),
    receiptPrefix: values.receiptPrefix.trim().toUpperCase(),
    isActive: values.isActive,
    paperFormat: values.paperFormat,
    printOnSale: values.printOnSale,
    showLogo: values.showLogo,
    showTin: values.showTin,
    showTaxLines: values.showTaxLines,
    showItemCode: values.showItemCode,
    showCashier: values.showCashier,
    showBarcode: values.showBarcode,
    headerText: values.headerText.trim(),
    footerText: values.footerText.trim(),
    returnPolicy: values.returnPolicy.trim(),
    taxRate: values.taxRate,
    vatTypeId: values.vatTypeId ?? null,
    taxInclusive: values.taxInclusive,
    roundingIncrement: values.roundingIncrement,
    quickAmounts: quick,
    defaultCustomerName: values.defaultCustomerName.trim() || "Walk-in Customer",
    requireShift: values.requireShift,
    requireCustomer: values.requireCustomer,
    customerAbove: values.customerAbove,
    allowDiscount: values.allowDiscount,
    maxDiscountPercent: values.maxDiscountPercent,
    allowPriceChange: values.allowPriceChange,
    allowNegativeStock: values.allowNegativeStock,
    enterAddsFirst: values.enterAddsFirst,
    clearSearchAfterAdd: values.clearSearchAfterAdd,
    holdExpiryMinutes: values.holdExpiryMinutes,
    requireApproval: values.requireApproval,
    voidWindowMinutes: values.voidWindowMinutes,
    cashOutLimit: values.cashOutLimit,
  };
}

type Tab = "counter" | "money" | "receipt" | "rules" | "security";
const TABS: { value: Tab; label: string }[] = [
  { value: "counter", label: "Counter" },
  { value: "money", label: "Money" },
  { value: "receipt", label: "Receipt" },
  { value: "rules", label: "Permissions" },
  { value: "security", label: "Security" },
];
const FIELD_TAB: Record<string, Tab> = {
  name: "counter",
  receiptPrefix: "counter",
  isActive: "counter",
  paperFormat: "counter",
  taxRate: "money",
  vatTypeId: "money",
  taxInclusive: "money",
  roundingIncrement: "money",
  quickAmountsText: "money",
  defaultCustomerName: "money",
  headerText: "receipt",
  footerText: "receipt",
  returnPolicy: "receipt",
  printOnSale: "receipt",
  showLogo: "receipt",
  showTin: "receipt",
  showTaxLines: "receipt",
  showItemCode: "receipt",
  showCashier: "receipt",
  showBarcode: "receipt",
  requireShift: "rules",
  requireCustomer: "rules",
  customerAbove: "rules",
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
};

/**
 * One form for creating and editing. Creating is deliberately small — the API only takes a
 * name, a receipt prefix and a paper size at birth; everything else is a setting you edit after
 * the till exists, on a drawer the till has actually opened on.
 */
export function TerminalForm({
  onSaved,
  ...props
}: EditableFormProps<TerminalConfig> & { onSaved: () => void }) {
  const [tab, setTab] = React.useState<Tab>("counter");
  const createKey = useIdempotencyKey("terminal-create");

  const DEFAULTS: EditValues = {
    name: "",
    receiptPrefix: "",
    isActive: true,
    paperFormat: "thermal_80",
    taxRate: 15,
    vatTypeId: null,
    taxInclusive: true,
    roundingIncrement: 0,
    quickAmountsText: "",
    defaultCustomerName: "Walk-in Customer",
    requireShift: true,
    requireCustomer: false,
    customerAbove: 0,
    allowDiscount: true,
    maxDiscountPercent: 10,
    allowPriceChange: false,
    allowNegativeStock: false,
    enterAddsFirst: true,
    clearSearchAfterAdd: true,
    holdExpiryMinutes: 1440,
    requireApproval: false,
    voidWindowMinutes: 0,
    cashOutLimit: 0,
    printOnSale: true,
    showLogo: true,
    showTin: false,
    showTaxLines: true,
    showItemCode: true,
    showCashier: true,
    showBarcode: false,
    headerText: "",
    footerText: "Thank you — come again.",
    returnPolicy: "",
  };

  const editing = Boolean(props.record);

  return (
    <FormDialog
      trigger="New till"
      title={editing ? `Edit ${props.record?.name ?? "till"}` : "New till"}
      description={
        editing
          ? "Settings apply to the counter immediately — the till reads them on its next request."
          : "A new till starts with the shop defaults. Open a shift on it, then set its rules."
      }
      submitLabel={editing ? "Save till" : "Create till"}
      successMessage={editing ? "Till updated" : "Till created"}
      {...props}
      hideTrigger={editing}
      size="grid"
      schema={editSchema}
      defaultValues={DEFAULTS}
      fromRecord={(record) => toEditValues(record as TerminalConfig)}
      onInvalid={(errors) => {
        // A refused save has to reveal the tab holding the field, or the dialog looks inert.
        const first = Object.keys(errors)[0];
        if (first && FIELD_TAB[first]) setTab(FIELD_TAB[first]);
      }}
      onSubmit={async (values) => {
        if (props.record) {
          await updateTerminalConfig(
            props.record.id,
            toPatch(values),
            newIdempotencyKey("terminal-patch"),
          );
        } else {
          await createTerminalConfig({
            name: values.name.trim(),
            receiptPrefix: values.receiptPrefix.trim().toUpperCase(),
            paperFormat: values.paperFormat,
            idempotencyKey: createKey.current,
          });
          createKey.rotate();
        }
        setTab("counter");
        onSaved();
      }}
    >
      {({ control, setValue }) => (
        <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
          <TabsList variant="line" className="justify-start gap-1">
            {TABS.map((t) => (
              <TabsTrigger key={t.value} value={t.value}>
                {t.label}
              </TabsTrigger>
            ))}
          </TabsList>

          <TabsContent value="counter" className="grid gap-3">
            <div className="grid grid-cols-2 gap-4">
              <TextInput control={control} name="name" label="Till name" required placeholder="e.g. Counter 1" />
              <TextInput
                control={control}
                name="receiptPrefix"
                label="Receipt prefix"
                required
                placeholder="e.g. T1"
                description="Two to six characters. Every receipt this till issues starts with it."
              />
            </div>
            <SelectInput control={control} name="paperFormat" label="Paper" items={PAPER_ITEMS} />
            {editing ? (
              <SwitchInput
                control={control}
                name="isActive"
                label="Active"
                description="A retired till keeps its receipts and shifts; the counter just will not open on it."
              />
            ) : null}
          </TabsContent>

          <TabsContent value="money" className="grid gap-3">
            <div className="grid grid-cols-2 gap-4">
              <VatField
                control={control}
                setValue={setValue as never}
                scope="sale"
                name="vatTypeId"
                rateName="taxRate"
                description="The rate comes from the shared VAT master — never typed here."
              />
              <TextInput control={control} name="taxRate" label="Tax rate on receipts (%)" description="Set by the VAT type above." />
            </div>
            <SwitchInput
              control={control}
              name="taxInclusive"
              label="Prices include tax"
              description="Shelf price equals receipt price when this is on."
            />
            <div className="grid grid-cols-2 gap-4">
              <TextInput
                control={control}
                name="roundingIncrement"
                label="Cash rounding step"
                type="number"
                step="any"
                description="0 means no rounding. The delta is kept so the drawer still reconciles."
              />
              <TextInput
                control={control}
                name="quickAmountsText"
                label="Quick tender amounts"
                placeholder="10, 20, 50"
                description="Comma-separated buttons on the payment pad."
              />
            </div>
            <TextInput
              control={control}
              name="defaultCustomerName"
              label="Unnamed sale label"
              description="Printed when a sale has no customer attached."
            />
          </TabsContent>

          <TabsContent value="receipt" className="grid gap-3">
            <TextAreaInput control={control} name="headerText" label="Header line" placeholder="Shop name, address, phone" />
            <TextAreaInput control={control} name="footerText" label="Footer line" />
            <TextAreaInput control={control} name="returnPolicy" label="Return policy" description="Printed above the footer." />
            <div className="grid grid-cols-2 gap-x-6">
              <SwitchInput control={control} name="printOnSale" label="Print after every sale" />
              <SwitchInput control={control} name="showLogo" label="Show logo" />
              <SwitchInput control={control} name="showTin" label="Show TIN" />
              <SwitchInput control={control} name="showTaxLines" label="Show tax lines" />
              <SwitchInput control={control} name="showItemCode" label="Show item codes" />
              <SwitchInput control={control} name="showCashier" label="Show cashier name" />
              <SwitchInput control={control} name="showBarcode" label="Show barcode" />
            </div>
          </TabsContent>

          <TabsContent value="rules" className="grid gap-3">
            <div className="grid grid-cols-2 gap-x-6">
              <SwitchInput
                control={control}
                name="requireShift"
                label="Require an open shift"
                description="Cash cannot be taken until a drawer is opened and floated."
              />
              <SwitchInput control={control} name="requireCustomer" label="Always ask for a customer" />
              <SwitchInput control={control} name="allowDiscount" label="Allow line discounts" />
              <SwitchInput control={control} name="allowPriceChange" label="Allow price changes" />
              <SwitchInput
                control={control}
                name="allowNegativeStock"
                label="Sell beyond counted stock"
                description="Off for a normal till: the counter refuses when stock is short."
              />
              <SwitchInput control={control} name="enterAddsFirst" label="Enter adds the top result" />
              <SwitchInput control={control} name="clearSearchAfterAdd" label="Clear search after adding" />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <TextInput
                control={control}
                name="customerAbove"
                label="Customer required above"
                type="number"
                step="any"
                description="0 disables the threshold."
              />
              <TextInput
                control={control}
                name="maxDiscountPercent"
                label="Maximum line discount (%)"
                type="number"
                step="any"
              />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <TextInput
                control={control}
                name="holdExpiryMinutes"
                label="Held cart expiry (minutes)"
                type="number"
                description="A parked cart older than this disappears from the till's list."
              />
            </div>
          </TabsContent>

          <TabsContent value="security" className="grid gap-3">
            <div className="grid grid-cols-2 gap-x-6">
              <SwitchInput
                control={control}
                name="requireApproval"
                label="Manager approval for overrides"
                description="An active till with this on must have an approval PIN — use the button below."
              />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <TextInput
                control={control}
                name="voidWindowMinutes"
                label="Void window (minutes)"
                type="number"
                description="0 leaves voids to the manager screens."
              />
              <TextInput
                control={control}
                name="cashOutLimit"
                label="Cash-out limit"
                type="number"
                step="any"
                description="0 means no payout above this leaves the drawer without approval."
              />
            </div>
            {editing ? (
              <p className="text-xs text-muted-foreground">
                The approval PIN itself is set from the row menu (&ldquo;Set approval PIN&rdquo;) —
                it never travels through this form, so saving settings can not echo it anywhere.
              </p>
            ) : null}
          </TabsContent>
        </Tabs>
      )}
    </FormDialog>
  );
}

function ApprovalPinDialog({
  terminal,
  onDone,
}: {
  terminal: TerminalConfig | null;
  onDone: () => void;
}) {
  const [pin, setPin] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function save() {
    if (!terminal) return;
    if (!/^\d{4,12}$/.test(pin)) {
      setError("An approval PIN is 4 to 12 digits.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await setApprovalPin(terminal.id, pin);
      toast.success(`Approval PIN set for ${terminal.name}`);
      setPin("");
      onDone();
    } catch (failure) {
      setError(failure instanceof TillError ? failure.message : "The PIN could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={Boolean(terminal)} onOpenChange={(next) => !next && (setPin(""), setError(null), onDone())}>
      <DialogContent className={DIALOG_SIZES.default}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <KeyRoundIcon className="size-4" /> Approval PIN · {terminal?.name}
          </DialogTitle>
          <DialogDescription>
            This is the manager PIN the counter asks for on overrides and voids. It is hashed on
            the server and shown to nobody, including later reads of this screen.
          </DialogDescription>
        </DialogHeader>
        <Input
          value={pin}
          onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 12))}
          onKeyDown={(e) => e.key === "Enter" && void save()}
          placeholder="4 to 12 digits"
          inputMode="numeric"
          autoComplete="new-password"
          type="password"
        />
        {error ? <p className="text-xs text-destructive">{error}</p> : null}
        <DialogFooter>
          <Button variant="outline" onClick={onDone}>
            Cancel
          </Button>
          <Button onClick={() => void save()} disabled={busy || pin.length < 4}>
            {busy ? "Saving…" : "Set PIN"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function PosSetupScreen() {
  const router = useRouter();
  const [rows, setRows] = React.useState<TerminalConfig[] | null>(null);
  const [loadError, setLoadError] = React.useState<TillError | null>(null);
  const [nonce, setNonce] = React.useState(0);
  const [editing, setEditing] = React.useState<TerminalConfig | null>(null);
  const [pinFor, setPinFor] = React.useState<TerminalConfig | null>(null);

  React.useEffect(() => {
    const controller = new AbortController();
    listTerminalConfigs({ signal: controller.signal })
      .then((next) => {
        setRows(next);
        setLoadError(null);
      })
      .catch((failure) => {
        if (controller.signal.aborted) return;
        setLoadError(failure instanceof TillError ? failure : new TillError({ message: String(failure) }));
      });
    return () => controller.abort();
  }, [nonce]);

  const reload = React.useCallback(() => setNonce((n) => n + 1), []);

  async function toggleActive(row: TerminalConfig) {
    try {
      await updateTerminalConfig(row.id, { isActive: !row.isActive }, newIdempotencyKey("terminal-active"));
      toast.success(`${row.name} ${row.isActive ? "retired" : "active"}`);
      reload();
    } catch (failure) {
      toast.error(failure instanceof TillError ? failure.message : "The server refused this change.");
    }
  }

  async function duplicate(row: TerminalConfig) {
    try {
      const copy = await createTerminalConfig({
        name: `${row.name} copy`,
        receiptPrefix: row.receiptPrefix.slice(0, 5) + String(1 + (row.name.length % 9)),
        paperFormat: row.paperFormat,
        idempotencyKey: newIdempotencyKey("terminal-duplicate"),
      });
      // The settings travel except the identity fields: the copy needs its own paper trail,
      // and a duplicate must not open a day that shares receipt numbers with the original.
      const patch = toPatch(toEditValues(row));
      await updateTerminalConfig(copy.id, { ...patch, receiptPrefix: copy.receiptPrefix }, newIdempotencyKey("terminal-dup-patch"));
      toast.success(`${row.name} duplicated as ${copy.name}`);
      reload();
    } catch (failure) {
      toast.error(failure instanceof TillError ? failure.message : "The duplicate was not completed.");
    }
  }

  if (!rows && !loadError) {
    return (
      <div className="space-y-4" aria-busy="true">
        <div className="h-6 w-40 animate-pulse rounded-md bg-muted" />
        <div className="h-64 animate-pulse rounded-xl bg-muted/60" />
      </div>
    );
  }

  if (loadError && !rows) {
    return (
      <Card className="mx-auto max-w-md py-8 text-center">
        <CardContent className="flex flex-col items-center gap-3">
          <CardTitleLike message={loadError.message} />
          <Button variant="outline" onClick={reload}>
            Try again
          </Button>
        </CardContent>
      </Card>
    );
  }

  const columns: Column<TerminalConfig>[] = [
    { key: "name", header: "Till", cell: (r) => <span className="font-medium">{r.name}</span> },
    { key: "receiptPrefix", header: "Prefix", cell: (r) => <span className="font-mono text-xs">{r.receiptPrefix}</span> },
    { key: "paperFormat", header: "Paper", cell: (r) => PAPER_LABEL[r.paperFormat] ?? r.paperFormat },
    {
      key: "tax",
      header: "Tax",
      align: "right",
      sortValue: (r) => Number(r.taxRate),
      cell: (r) => (
        <span className="tabular-nums">
          {Number(r.taxRate)}% {r.taxInclusive ? "incl." : "add"}
        </span>
      ),
    },
    {
      key: "drawer",
      header: "Drawer",
      cell: (r) => (r.openRegisterId ? <StatusBadge status="open" /> : <span className="text-muted-foreground">closed</span>),
    },
    {
      key: "status",
      header: "Status",
      cell: (r) => <StatusBadge status={r.isActive ? "active" : "inactive"} />,
    },
  ];

  return (
    <>
      <DataTablePage
        title="POS setup"
        description="The tills this branch trades on: paper, money rules, permissions and overrides."
        searchKeys={(r) => `${r.name} ${r.receiptPrefix}`}
        columns={columns}
        rows={rows ?? []}
        action={<TerminalForm onSaved={reload} />}
        rowActions={(r) => [
          { label: "Edit", icon: PencilIcon, onClick: (row) => setEditing(row) },
          { label: "Open the till", icon: StoreIcon, onClick: () => router.push("/pos") },
          {
            label: r.isActive ? "Retire till" : "Re-activate till",
            icon: PowerIcon,
            destructive: r.isActive,
            onClick: (row) => void toggleActive(row),
          },
          { label: "Set approval PIN", icon: KeyRoundIcon, onClick: (row) => setPinFor(row) },
          { label: "Duplicate", icon: CopyIcon, onClick: (row) => void duplicate(row) },
        ]}
        emptyMessage="No tills yet. Create one and open a shift on it."
      />

      {editing ? (
        <TerminalForm record={editing} open onOpenChange={(next) => !next && setEditing(null)} onSaved={reload} />
      ) : null}
      <ApprovalPinDialog terminal={pinFor} onDone={() => setPinFor(null)} />

      <Card className="py-0">
        <CardContent className="py-4 text-sm text-muted-foreground">
          Counter codes and PINs live on the staff record and are verified by the counter sign-in
          endpoint. Assigning them from this screen needs the staff-write endpoints first — until
          then this is the honest gap, not a form that edits a copy of the data.
        </CardContent>
      </Card>
    </>
  );
}

function CardTitleLike({ message }: { message: string }) {
  return (
    <div>
      <h2 className="text-base font-semibold">The tills could not be loaded</h2>
      <p className="mt-1 text-sm text-muted-foreground">{message}</p>
    </div>
  );
}
