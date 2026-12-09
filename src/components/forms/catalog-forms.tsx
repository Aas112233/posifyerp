"use client";

import { z } from "zod";
import { FormDialog, type EditableFormProps } from "@/components/shared/form-dialog";
import { TextInput, SelectInput } from "@/components/shared/form-field";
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
      toRecord={(values) => ({ name: values.name, abbreviation: values.abbreviation })}
      {...props}
      schema={z.object({
        name: z.string().min(1, "Name is required"),
        abbreviation: z.string().min(1, "Abbreviation required"),
      })}
      defaultValues={{}}
      onSubmit={(values) => {
        unitsStore.add({ name: values.name, abbreviation: values.abbreviation } as Omit<Unit, "id">);
      }}
    >
      {({ control }) => (
        <div className="grid grid-cols-2 gap-4">
          <TextInput control={control} name="name" label="Name" required placeholder="Kilogram" />
          <TextInput control={control} name="abbreviation" label="Abbreviation" required placeholder="kg" />
        </div>
      )}
    </FormDialog>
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
