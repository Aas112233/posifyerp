"use client";

import { z } from "zod";
import { useWatch, type Control } from "react-hook-form";
import { FormDialog, type EditableFormProps } from "@/components/shared/form-dialog";
import { SwitchInput, TextInput, SelectInput } from "@/components/shared/form-field";
import { categoriesStore, brandsStore, unitsStore, optionTemplatesStore } from "@/lib/data/collections";
import type { Category, Brand, Unit, OptionTemplateRow } from "@/types";

export function CategoryForm(props: EditableFormProps<Category> = {}) {
  return (
    <FormDialog
      trigger="New category"
      title="New category"
      submitLabel="Create category"
      collection={categoriesStore}
      toRecord={(values) => ({ name: values.name, parentId: values.parentId || null })}
      {...props}
      schema={z.object({
        name: z.string().min(2, "Name is required"),
        parentId: z.string().optional(),
      })}
      defaultValues={{}}
      onSubmit={(values) => {
        categoriesStore.add({
          name: values.name,
          parentId: values.parentId || null,
          productCount: 0,
        } as Omit<Category, "id">);
      }}
    >
      {({ control }) => (
        <>
          <TextInput control={control} name="name" label="Category name" required />
          <SelectInput
            control={control}
            name="parentId"
            label="Parent (optional)"
            items={categoriesStore.get().map((c) => ({ value: c.id, label: c.name }))}
          />
        </>
      )}
    </FormDialog>
  );
}

export function BrandForm(props: EditableFormProps<Brand> = {}) {
  return (
    <FormDialog
      trigger="New brand"
      title="New brand"
      submitLabel="Create brand"
      collection={brandsStore}
      toRecord={(values) => ({ name: values.name })}
      {...props}
      schema={z.object({ name: z.string().min(1, "Name is required") })}
      defaultValues={{}}
      onSubmit={(values) => {
        brandsStore.add({ name: values.name, productCount: 0 } as Omit<Brand, "id">);
      }}
    >
      {({ control }) => <TextInput control={control} name="name" label="Brand name" required />}
    </FormDialog>
  );
}

export function UnitForm(props: EditableFormProps<Unit> = {}) {
  return (
    <FormDialog
      trigger="New unit"
      title="New unit of measure"
      submitLabel="Create unit"
      collection={unitsStore}
      toRecord={(values) => ({
        name: values.name,
        abbreviation: values.abbreviation,
        isBase: values.isBase,
        // A base unit is the yardstick stock is counted in: fraction 1, always.
        // Otherwise blank stays blank — a unit with no fixed size must not
        // autowrite a fraction onto products that trade in it.
        fraction: values.isBase ? 1 : values.fraction && values.fraction > 0 ? values.fraction : undefined,
      })}
      {...props}
      schema={z.object({
        name: z.string().min(1, "Name is required"),
        abbreviation: z.string().min(1, "Abbreviation required"),
        isBase: z.boolean(),
        fraction: z.coerce.number().min(0).optional(),
      })}
      defaultValues={{ isBase: false, fraction: 0 }}
      onSubmit={(values) => {
        unitsStore.add({
          name: values.name,
          abbreviation: values.abbreviation,
          isBase: values.isBase,
          fraction: values.isBase ? 1 : values.fraction && values.fraction > 0 ? values.fraction : undefined,
        } as Omit<Unit, "id">);
      }}
    >
      {(ctx) => <UnitFields control={ctx.control as never} />}
    </FormDialog>
  );
}

// A real component, not an inline callback: the isBase watch must be a hook
// call in a component body, and a base unit's fraction is 1 by definition —
// asking for one would invite a number the model forbids.
type UnitFormValues = { name: string; abbreviation: string; isBase: boolean; fraction?: number };

function UnitFields({ control }: { control: Control<UnitFormValues> }) {
  const isBase = useWatch({ control, name: "isBase" });
  return (
    <div className="grid gap-4">
      <div className="grid grid-cols-2 gap-4">
        <TextInput control={control} name="name" label="Name" required placeholder="Kilogram" />
        <TextInput
          control={control}
          name="abbreviation"
          label="Abbreviation"
          required
          placeholder="kg"
          description="This doubles as the unit code: product forms fill their unit code from it."
        />
      </div>
      <div className="grid gap-1 rounded-lg border p-3">
        <SwitchInput
          control={control}
          name="isBase"
          label="Base unit"
          description="Stock is counted in this unit (its fraction is 1). Only base units can be a product's first, locked unit row."
        />
      </div>
      {!isBase && (
        <TextInput
          control={control}
          name="fraction"
          label="Fixed unit fraction (optional)"
          type="number"
          step="0.001"
          description="How many base units one of these always holds, e.g. Carton = 24 pieces. Leave 0 when the size varies per product."
        />
      )}
    </div>
  );
}

export function OptionTemplateForm(props: EditableFormProps<OptionTemplateRow> = {}) {
  return (
    <FormDialog
      trigger="New template"
      title="New option template"
      description="Reusable variant options like size or color."
      submitLabel="Create template"
      collection={optionTemplatesStore}
      // The row keeps the options as a list; the form edits them as one line of
      // comma separated text, so the two need mapping in both directions.
      toRecord={(values) => ({
        name: values.name,
        options: values.optionsText.split(",").map((s: string) => s.trim()).filter(Boolean),
      })}
      fromRecord={(record) => ({ optionsText: ((record.options as string[]) ?? []).join(", ") })}
      {...props}
      schema={z.object({
        name: z.string().min(1, "Name is required"),
        optionsText: z.string().min(1, "Add at least one option"),
      })}
      defaultValues={{}}
      onSubmit={(values) => {
        optionTemplatesStore.add({
          name: values.name,
          options: values.optionsText.split(",").map((s: string) => s.trim()).filter(Boolean),
          products: 0,
        } as OptionTemplateRow);
      }}
    >
      {({ control }) => (
        <>
          <TextInput control={control} name="name" label="Template name" required placeholder="e.g. Size" />
          <TextInput
            control={control}
            name="optionsText"
            label="Options (comma separated)"
            required
            placeholder="S, M, L, XL"
          />
        </>
      )}
    </FormDialog>
  );
}
