"use client";

// Create and edit one VAT type in the app-wide master. A type is a name, a
// percentage, and which side of trade may use it — every tax picker in the
// purchase, sale, product, till and settings screens lists exactly these rows.

import { z } from "zod";
import { toast } from "sonner";
import { FormDialog, type EditableFormProps } from "@/components/shared/form-dialog";
import { SelectInput, TextAreaInput, TextInput } from "@/components/shared/form-field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { documentSettings, documentSettingsStore } from "@/lib/data/documents";
import { vatTypesStore } from "@/lib/data/collections";
import { defaultVatId, vatItems, vatNameOf } from "@/lib/data/vat";
import { useCollection } from "@/lib/data/store";
import type { VatType } from "@/types";

// `z.infer` reads a schema off a *value*, so the shape gets a name here instead of
// being wrapped in `typeof` inline — that form does not parse. This is also the
// dialog schema's base: the rules exist once.
const vatFormShape = z.object({
  name: z.string().min(2, "Name is required"),
  rate: z.coerce.number().min(0, "A VAT rate cannot be negative").max(100, "A rate is a percentage"),
  kind: z.enum(["sale", "purchase", "both"]),
  note: z.string(),
});

type VatFormValues = z.infer<typeof vatFormShape>;

export const VAT_KIND_ITEMS = [
  { value: "sale", label: "Sale VAT — charged on what you sell" },
  { value: "purchase", label: "Purchase VAT — paid on what you buy" },
  { value: "both", label: "Both — usable on either side" },
];

export function VatForm(props: EditableFormProps<VatType> = {}) {
  return (
    <FormDialog
      trigger="New VAT type"
      title="New VAT type"
      description="One rate the whole app can pick from."
      submitLabel="Create VAT type"
      collection={vatTypesStore}
      toRecord={(values) => ({
        name: values.name,
        rate: values.rate,
        kind: values.kind,
        note: values.note || undefined,
      })}
      {...props}
      schema={vatFormShape.superRefine((values, ctx) => {
          // A duplicated name turns pickers into a guessing game: "Standard"
          // must mean one percentage. Live store read, minus the row being
          // edited, so saving an edit does not collide with itself.
          const clash = vatTypesStore
            .get()
            .some((v) => v.id !== props.record?.id && v.name.toLowerCase() === values.name.trim().toLowerCase());
          if (clash) ctx.addIssue({ code: "custom", message: "A VAT type with this name already exists", path: ["name"] });
        })}
      defaultValues={{ kind: "both", rate: 0, name: "", note: "" }}
      onSubmit={(values: VatFormValues) => {
        vatTypesStore.add({
          name: values.name,
          rate: values.rate,
          kind: values.kind,
          note: values.note || undefined,
        } as Omit<VatType, "id">);
      }}
    >
      {({ control }) => (
        <>
          <div className="grid grid-cols-2 gap-4">
            <TextInput control={control} name="name" label="Name" required placeholder="Standard" />
            <TextInput
              control={control}
              name="rate"
              label="Rate (%)"
              type="number"
              step="0.01"
              required
              description="The one place this percentage is written. Screens show it, they do not type it."
            />
          </div>
          <SelectInput
            control={control}
            name="kind"
            label="Applies to"
            required
            items={VAT_KIND_ITEMS}
            description="Sale forms list sale and both types; purchase forms list purchase and both."
          />
          <TextAreaInput control={control} name="note" label="Note (optional)" rows={2} placeholder="What this rate covers." />
        </>
      )}
    </FormDialog>
  );
}

/**
 * The default VAT selections, on the VAT screen itself: which type a new
 * purchase document and a new sale document preselect. This writes the same
 * document-settings row the settings form edits — one source of truth, two
 * doors. The change lands on the next form opened, not on paper already
 * issued, because documents capture the type at issue time.
 */
export function VatDefaultsControls() {
  useCollection(vatTypesStore);
  useCollection(documentSettingsStore);
  const settings = documentSettings();
  const saleId = defaultVatId("sale", settings.defaultSaleVatId);
  const purchaseId = defaultVatId("purchase", settings.defaultPurchaseVatId);

  function setDefault(key: "defaultSaleVatId" | "defaultPurchaseVatId", id: string, scope: string) {
    documentSettingsStore.update(settings.id, { [key]: id });
    toast.success(`Default ${scope} VAT set to ${vatNameOf(id)}`);
  }

  const trigger = "h-8 w-44 text-xs";
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <span className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
        Defaults
      </span>
      <label className="flex items-center gap-2 text-xs text-muted-foreground">
        On purchases
        <Select
          items={vatItems("purchase")}
          value={purchaseId || null}
          onValueChange={(v) => setDefault("defaultPurchaseVatId", String(v), "purchase")}
        >
          <SelectTrigger size="sm" className={trigger} aria-label="Default purchase VAT type">
            <SelectValue placeholder="None" />
          </SelectTrigger>
          <SelectContent>
            {vatItems("purchase").map((i) => (
              <SelectItem key={i.value} value={i.value}>
                {i.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </label>
      <label className="flex items-center gap-2 text-xs text-muted-foreground">
        On sales
        <Select
          items={vatItems("sale")}
          value={saleId || null}
          onValueChange={(v) => setDefault("defaultSaleVatId", String(v), "sale")}
        >
          <SelectTrigger size="sm" className={trigger} aria-label="Default sale VAT type">
            <SelectValue placeholder="None" />
          </SelectTrigger>
          <SelectContent>
            {vatItems("sale").map((i) => (
              <SelectItem key={i.value} value={i.value}>
                {i.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </label>
    </div>
  );
}
