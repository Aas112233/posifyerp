"use client";

// Shared dialog-form pattern: "New X" buttons open a Dialog containing a
// react-hook-form form. Submit hands values to onSubmit (which later becomes
// an API call — the swap point is the store in `src/lib/data/store.ts`).

import * as React from "react";
import { useForm, type Control, type DefaultValues, type FieldValues, type Resolver, type SubmitHandler, type UseFormRegister } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import type { z } from "zod";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Loader2Icon, PlusIcon } from "lucide-react";

type FormDialogProps<T extends FieldValues> = {
  trigger: string;
  title: string;
  description?: string;
  submitLabel?: string;
  schema: z.ZodType<T>;
  defaultValues: NoInfer<DefaultValues<T>>;
  onSubmit: NoInfer<SubmitHandler<T>>;
  children: NoInfer<React.ReactNode | ((ctx: { control: Control<T>; register: UseFormRegister<T> }) => React.ReactNode)>;
};

export function FormDialog<T extends FieldValues>({
  trigger,
  title,
  description,
  submitLabel = "Save",
  schema,
  defaultValues,
  onSubmit,
  children,
}: FormDialogProps<T>) {
  const [open, setOpen] = React.useState(false);
  const form = useForm<T>({
    resolver: zodResolver(schema as never) as unknown as Resolver<T>,
    defaultValues,
  });

  function handleSubmit(values: T) {
    onSubmit(values);
    setOpen(false);
    form.reset(defaultValues);
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <Button>
            <PlusIcon />
            {trigger}
          </Button>
        }
      />
      <DialogContent className="max-h-[85svh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <form onSubmit={form.handleSubmit(handleSubmit)} className="grid gap-4">
          {typeof children === "function" ? children({ control: form.control, register: form.register }) : children}
          <DialogFooter className="mt-1">
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={form.formState.isSubmitting}>
              {form.formState.isSubmitting && <Loader2Icon className="animate-spin" />}
              {submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
