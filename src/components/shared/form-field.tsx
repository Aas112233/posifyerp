"use client";

// Shared form layer: binds react-hook-form to the shadcn Field primitives.
// Every app form uses these so validation + layout stay consistent.

import * as React from "react";
import { Controller, type Control, type FieldValues, type Path } from "react-hook-form";
import { Field, FieldContent, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { DatePicker } from "@/components/shared/date-picker";
import { cn } from "@/lib/utils";

type RhfFieldProps<T extends FieldValues, Name extends Path<T>> = {
  control: Control<T>;
  name: Name;
  label: string;
  description?: string;
  className?: string;
  required?: boolean;
};

function RhfField<T extends FieldValues, Name extends Path<T>>({
  control,
  name,
  label,
  description,
  className,
  required,
  render,
}: RhfFieldProps<T, Name> & { render: (field: { value: unknown; onChange: (v: unknown) => void; onBlur: () => void; invalid: boolean }) => React.ReactNode }) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => (
        <Field data-invalid={fieldState.invalid || undefined} className={className}>
          <FieldLabel htmlFor={name}>
            {label}
            {required && <span className="text-destructive"> *</span>}
          </FieldLabel>
          {render({
            value: field.value,
            onChange: field.onChange,
            onBlur: field.onBlur,
            invalid: fieldState.invalid,
          })}
          {description && !fieldState.error && <FieldDescription>{description}</FieldDescription>}
          {fieldState.error && <FieldError>{fieldState.error.message}</FieldError>}
        </Field>
      )}
    />
  );
}

function TextInput<T extends FieldValues, Name extends Path<T>>({
  control,
  name,
  label,
  description,
  required,
  type = "text",
  placeholder,
  className,
  step,
}: RhfFieldProps<T, Name> & { type?: string; placeholder?: string; step?: string }) {
  return (
    <RhfField
      control={control}
      name={name}
      label={label}
      description={description}
      required={required}
      className={className}
      render={({ value, onChange, onBlur, invalid }) =>
        type === "date" ? (
          <DatePicker
            id={name}
            value={(value as string) ?? ""}
            onChange={(v) => {
              onChange(v);
              onBlur();
            }}
            invalid={invalid}
            placeholder={placeholder}
          />
        ) : (
          <Input
            id={name}
            type={type}
            step={step}
            placeholder={placeholder}
            value={(value as string | number | undefined) ?? ""}
            onChange={(e) => onChange(type === "number" ? (e.target.value === "" ? undefined : Number(e.target.value)) : e.target.value)}
            onBlur={onBlur}
            aria-invalid={invalid}
          />
        )
      }
    />
  );
}

function TextAreaInput<T extends FieldValues, Name extends Path<T>>({
  control,
  name,
  label,
  description,
  required,
  placeholder,
  className,
  rows = 3,
}: RhfFieldProps<T, Name> & { placeholder?: string; rows?: number }) {
  return (
    <RhfField
      control={control}
      name={name}
      label={label}
      description={description}
      required={required}
      className={className}
      render={({ value, onChange, onBlur, invalid }) => (
        <Textarea
          id={name}
          rows={rows}
          placeholder={placeholder}
          value={(value as string) ?? ""}
          onChange={(e) => onChange(e.target.value)}
          onBlur={onBlur}
          aria-invalid={invalid}
        />
      )}
    />
  );
}

function SelectInput<T extends FieldValues, Name extends Path<T>>({
  control,
  name,
  label,
  description,
  required,
  items,
  className,
}: RhfFieldProps<T, Name> & { items: { value: string; label: string }[] }) {
  return (
    <RhfField
      control={control}
      name={name}
      label={label}
      description={description}
      required={required}
      className={className}
      render={({ value, onChange, onBlur, invalid }) => (
        <Select
          items={items}
          value={(value as string) ?? null}
          onValueChange={(v) => {
            onChange(v);
            onBlur();
          }}
        >
          <SelectTrigger id={name} className={cn("w-full", invalid && "border-destructive")} aria-invalid={invalid}>
            <SelectValue placeholder={`Select ${label.toLowerCase()}…`} />
          </SelectTrigger>
          <SelectContent>
            {items.map((i) => (
              <SelectItem key={i.value} value={i.value}>
                {i.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    />
  );
}

function SwitchInput<T extends FieldValues, Name extends Path<T>>({
  control,
  name,
  label,
  description,
}: Omit<RhfFieldProps<T, Name>, "className" | "required">) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field }) => (
        <Field orientation="horizontal">
          <FieldContent>
            <FieldLabel htmlFor={name}>{label}</FieldLabel>
            {description && <FieldDescription>{description}</FieldDescription>}
          </FieldContent>
          <Switch checked={Boolean(field.value)} onCheckedChange={field.onChange} id={name} />
        </Field>
      )}
    />
  );
}

export { RhfField, TextInput, TextAreaInput, SelectInput, SwitchInput };
