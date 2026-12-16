"use client";

// Shared dialog-form pattern: "New X" buttons open a Dialog containing a
// react-hook-form form. Submit hands values to onSubmit, which is now an API call.
//
// WHY SUBMIT IS ASYNC AND WHY A REFUSAL KEEPS THE DIALOG OPEN
//   The form used to write into a client-side store and close immediately: the save could
//   not fail, so closing early cost nothing. A POST can fail — a duplicate name, a
//   permission the caller lacks, a connection that dropped — and closing the dialog first
//   loses everything the operator typed while telling them it worked. So the dialog stays
//   open, the server's own sentence is shown in place, and the button returns to its
//   normal label so the same submission can be corrected and sent again.
//
// WHAT IT DOES NOT DO
//   It does not turn a 422 into a field error by guessing which field the message is
//   about. `details` from the API is a tree, and mapping it onto the schema's field names
//   is the form's job; until a screen does that, the banner is the honest rendering.

import * as React from "react";
import { useForm, type Control, type DefaultValues, type FieldErrors, type FieldValues, type Resolver, type SubmitErrorHandler, type UseFormRegister, type UseFormSetValue } from "react-hook-form";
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
import { DIALOG_HEIGHTS, DIALOG_SIZES, type DialogSize } from "@/components/shared/dialog-sizes";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { ApiClientError } from "@/lib/api/client";

/**
 * What a screen passes down to reuse one form component for both creating and
 * updating. DataTablePage clones its own action form with these, so a page's
 * "New X" dialog is also the row's Update dialog — same fields, same labels,
 * same validation.
 */
export type EditableFormProps<R = Record<string, unknown>> = {
  record?: R & { id: string };
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
};

type FormDialogProps<T extends FieldValues> = {
  trigger: string;
  title: string;
  description?: string;
  submitLabel?: string;
  /** Toast shown after a successful submit. Defaults to a plain "Saved". */
  successMessage?: string;
  schema: z.ZodType<T>;
  defaultValues: NoInfer<DefaultValues<T>>;
  /** Create path. May be async: a thrown refusal keeps the dialog open and is shown. */
  onSubmit?: (values: T) => void | Promise<void>;
  /** Runs when validation fails; tabbed forms use it to reveal the offending tab. */
  onInvalid?: NoInfer<SubmitErrorHandler<T>>;
  /** Dialog width. Defaults to one column of fields; see shared/dialog-sizes. */
  size?: DialogSize;
  /** Overrides the dialog width for one-off shapes. */
  contentClassName?: string;
  /** The row being edited. Together with collection + toRecord this turns the
   *  create dialog into the update dialog — same fields, same validation. */
  record?: Record<string, unknown> & { id: string };
  /** Store the row came from; while editing, writes go through update(). */
  collection?: { update: (id: string, patch: Record<string, unknown>) => void };
  /** Form values → the fields to write. */
  toRecord?: (values: NoInfer<T>) => Record<string, unknown>;
  /** Row → form values, for rows that do not line up with the fields name for name. */
  fromRecord?: (record: Record<string, unknown>) => NoInfer<Partial<T>>;
  editTitle?: string;
  editSubmitLabel?: string;
  /** Controlled open state, so a table row can open this form as well as its own trigger. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Drops the built-in "New X" button when the parent drives opening instead. */
  hideTrigger?: boolean;
  /** Style of the built-in trigger button; outline for a secondary action. */
  triggerVariant?: "default" | "outline";
  children: NoInfer<React.ReactNode | ((ctx: { control: Control<T>; register: UseFormRegister<T>; setValue: UseFormSetValue<T>; /** Live validation errors: lets a line table surface its array-level message (e.g. a stock shortfall) where it belongs. */ errors: FieldErrors<T> }) => React.ReactNode)>;
};

export function FormDialog<T extends FieldValues>({
  trigger,
  title,
  description,
  submitLabel = "Save",
  successMessage,
  schema,
  defaultValues,
  onSubmit,
  onInvalid,
  size = "default",
  contentClassName,
  record,
  collection,
  toRecord,
  fromRecord,
  editTitle,
  editSubmitLabel,
  open,
  onOpenChange,
  hideTrigger,
  triggerVariant = "default",
  children,
}: FormDialogProps<T>) {
  const [internalOpen, setInternalOpen] = React.useState(false);
  /** The server's refusal, kept until the next attempt. */
  const [refusal, setRefusal] = React.useState<string | null>(null);
  // Controlled when a parent passes `open`, so the same form can be opened from
  // a table row as well as from its own trigger button.
  const isOpen = open ?? internalOpen;
  const editing = Boolean(record);

  // Edit mode prefills from the row: every plain value on it, then fromRecord for
  // the fields whose shape differs (arrays, an id where the row keeps a name, …).
  // Callers do not have to list the fields they did not change.
  const seeds = React.useMemo<DefaultValues<T>>(() => {
    if (!record) return defaultValues as DefaultValues<T>;
    const flat: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(record)) {
      if (key === "id" || value === null || typeof value === "object") continue;
      flat[key] = value;
    }
    return { ...defaultValues, ...flat, ...(fromRecord?.(record) ?? {}) } as DefaultValues<T>;
  }, [record, defaultValues, fromRecord]);

  const form = useForm<T>({
    resolver: zodResolver(schema as never) as unknown as Resolver<T>,
    defaultValues: seeds,
  });

  function setIsOpen(next: boolean) {
    if (open === undefined) setInternalOpen(next);
    onOpenChange?.(next);
  }

  function handleSubmit(values: T) {
    return submit(values)
  }

  /**
   * The refusal is rendered here rather than only toasted, because a toast disappears and
   * the dialog is where the operator has to act on it.
   */
  async function submit(values: T) {
    setRefusal(null)
    try {
      if (record && collection && toRecord) {
        // Updating writes the same payload the create path builds.
        collection.update(record.id, toRecord(values))
      } else {
        await onSubmit?.(values)
      }
    } catch (error) {
      const message =
        error instanceof ApiClientError
          ? error.message
          : error instanceof Error
            ? error.message
            : "The save did not complete."
      setRefusal(message)
      // A toast as well: the dialog is tall, and the footer may be below the fold.
      toast.error(message)
      return
    }
    setIsOpen(false)
    form.reset(seeds)
    toast.success(successMessage ?? (editing ? "Changes saved" : "Saved"))
  }

  // One dialog, one set of fields: only the wording changes between the two jobs.
  const heading = editing ? editTitle ?? `Edit ${title.replace(/^(New|Add|Record|Issue) /, "")}` : title;
  const cta = editing ? editSubmitLabel ?? "Save changes" : submitLabel;

  return (
    <Dialog open={isOpen} onOpenChange={setIsOpen}>
      {!hideTrigger && !editing && (
        <DialogTrigger
          render={
            <Button variant={triggerVariant}>
              <PlusIcon />
              {trigger}
            </Button>
          }
        />
      )}
      <DialogContent
        className={cn("overflow-y-auto", DIALOG_HEIGHTS[size], DIALOG_SIZES[size], contentClassName)}
      >
        <DialogHeader>
          <DialogTitle>{heading}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <form onSubmit={form.handleSubmit(handleSubmit, onInvalid)} className="grid gap-4">
          {typeof children === "function" ? children({ control: form.control, register: form.register, setValue: form.setValue, errors: form.formState.errors }) : children}
          {refusal && (
            <p
              role="alert"
              className="rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive"
            >
              {refusal}
            </p>
          )}
          <DialogFooter className="mt-1">
            <Button type="button" variant="outline" onClick={() => setIsOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={form.formState.isSubmitting}>
              {form.formState.isSubmitting && <Loader2Icon className="animate-spin" />}
              {cta}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
