"use client";

// Raising a stock adjustment: the document that says "the book was wrong, here is by how much".
//
// WHY THE DIRECTION IS ON EVERY LINE HERE AND MUST NEVER BE ON A TRANSFER
//   A transfer is one direction by construction — goods leave this branch and arrive at the named
//   one — which is why `parsePositiveStockLines` refuses a sign there and the editor offers no
//   control. An adjustment has no such document-level direction: one correction routinely takes
//   three cartons out because the shelf was short AND puts one back because a return was never
//   keyed. The sign on each line IS the direction (`contracts/inventory.ts` refuses a separate
//   field precisely so the two cannot contradict each other), so the operator chooses it per line
//   and `parseStockLines(..., { signed: true })` turns "take out" into a negative number. Which is
//   also why this form must not be reached from a transfer: a per-line switch there would be a
//   control that can send stock backwards under a document whose two legs already say where it went.
//
// WHY A PAST DATE ASKS FOR A SECOND SENTENCE, AND WHY THIS FORM NEVER WRITES ONE
//   `stock_adjustments.backdate_reason` is what an auditor reads when a correction is dated before
//   the day it was keyed — the difference between "we counted the shelf on Tuesday and keyed it on
//   Thursday" and a number quietly moved into an earlier period. The service refuses a past date
//   that carries no reason, so the field appears the moment a past date is typed and is the
//   operator's to fill. A default here would be a fabricated explanation of somebody else's
//   correction, which is worse than a refusal.
//
// WHY THE DATE MAY BE BLANK
//   Both the contract and the service default it to the server's own `localDay()` — the shop's
//   calendar day, not the browser's. Seeding today from `new Date()` while prerendering would bake
//   a build-time date into the markup and then disagree with the server for the rest of the day.
//   Blank stays blank and means today.
//
// WHY THE SAME FORM PRODUCES A PENDING OR AN APPROVED DOCUMENT
//   `createAdjustment` decides the state from the caller's grant, not from the body: a role with
//   `inventory.approve` files and posts in one transaction, everyone else files a proposal that
//   moves nothing until somebody else agrees. The form says so, and does not offer the operator a
//   checkbox that pretends to choose — the state is not theirs to send (the adjustments route lists
//   branch, staff, reference and state among the fields the body may not carry).

import * as React from "react";
import { useWatch, type Control } from "react-hook-form";
import { z } from "zod";

import { FormDialog } from "@/components/shared/form-dialog";
import { FormSection } from "@/components/shared/form-section";
import { TextAreaInput, TextInput } from "@/components/shared/form-field";
import { StockLineEditor, parseStockLines, type StockDraftLine } from "@/components/forms/stock-lines";
import { createAdjustment } from "@/lib/api/inventory";
import { useIdempotencyKey } from "@/lib/api/use-idempotency-key"

/**
 * Today as `YYYY-MM-DD` in this browser's own zone — the same arithmetic the server's `localDay()`
 * does. It reads the clock, so it is called from an effect and from the resolver, never from the
 * render path: a client page is prerendered too, and a "today" frozen at build time is a date
 * picker that is wrong by tomorrow.
 */
function localDay(): string {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

const adjustmentSchema = z
  .object({
    /** Blank means today, which is the server's own default. */
    date: z.string().regex(/^$|^\d{4}-\d{2}-\d{2}$/, "Use the date picker."),
    /** Required by `adjustmentCreateSchema`: an unattributed correction is indistinguishable from theft. */
    reason: z.string().trim().min(3, "Say why this adjustment was made.").max(200),
    /** Only meaningful with a past date; the contract ignores it otherwise. */
    backdateReason: z.string().trim().max(200),
  })
  .superRefine((values, context) => {
    // The contract's own sentence, quoted rather than paraphrased, so what the operator reads here
    // is what the server would have said. The grant check is deliberately NOT mirrored: the server
    // tests `inventory.backdate` before it tests the reason, and a copy of that rule in the browser
    // hides a grant the moment somebody is given it.
    if (values.date !== "" && values.date < localDay() && values.backdateReason.trim().length < 3) {
      context.addIssue({
        code: "custom",
        path: ["backdateReason"],
        message: "Say why this adjustment is dated earlier than today.",
      });
    }
  });

type AdjustmentFormValues = z.infer<typeof adjustmentSchema>;

const DEFAULT_VALUES: AdjustmentFormValues = { date: "", reason: "", backdateReason: "" };

/**
 * The fields, in their own component so the past-date rule can watch the date field properly.
 *
 * `useWatch` has to live in a component: reading it inside `FormDialog`'s render-prop would attach
 * the hook to the dialog's own component, which works until somebody reorders two children.
 */
function AdjustmentFields({
  control,
  lines,
  onLinesChange,
}: {
  control: Control<AdjustmentFormValues>;
  lines: StockDraftLine[];
  onLinesChange: (next: StockDraftLine[]) => void;
}) {
  const date = useWatch({ control, name: "date" });
  const [today, setToday] = React.useState("");
  React.useEffect(() => setToday(localDay()), []);
  const backdated = today !== "" && date !== "" && date < today;

  return (
    <>
      <FormSection
        title="The day it belongs to, and why"
        hint="The reason is stored on the document: it is what an auditor reads when a count does not reconcile."
      >
        <TextInput
          control={control}
          name="date"
          type="date"
          label="Business day"
          description="Blank means today. A day earlier than today is a backdate, and needs its own reason."
        />
        <TextAreaInput
          control={control}
          name="reason"
          label="Why the shelf is wrong"
          required
          placeholder="Count found three cartons short after the delivery was split across two pallets"
          description="One or two sentences. This is not a comment field — it is the explanation of a stock figure."
        />
        {backdated && (
          <TextAreaInput
            control={control}
            name="backdateReason"
            label="Why it is dated earlier than today"
            required
            rows={2}
            placeholder="Counted on the Tuesday, keyed on the Thursday while closing the week"
            description="Required for a past date. The server records who entered it and when, so an unexplained earlier day cannot be quietly created."
          />
        )}
        {backdated && (
          <p className="text-xs text-muted-foreground">
            A backdate also needs the <span className="font-mono">inventory.backdate</span> grant. If this role does
            not hold it, the server refuses and says which roles do — nothing is filed.
          </p>
        )}
      </FormSection>

      <FormSection
        title="What moves, and which way"
        hint="Each line carries its own direction: one correction can take a product out and put another back."
      >
        <StockLineEditor
          lines={lines}
          onChange={onLinesChange}
          withDirection
          searchPlaceholder="Add the product whose shelf is wrong…"
          emptyHint="Nothing on this adjustment yet. A correction with no lines moves nothing, and the server refuses it."
        />
      </FormSection>
    </>
  );
}

/**
 * Files an adjustment.
 *
 * The lines are held in state rather than in the form: `StockLineEditor` is a grid of its own and
 * the contract validates the lines as a group, which is where `parseStockLines` throws its sentence
 * from — inside the submit path, so the dialog stays open and the operator sees why.
 */
export function AdjustmentForm({ onSaved }: { onSaved?: () => void }) {
  // One key per document. The same key is replayed while the dialog stays open after a refusal;
  // a new one is minted once a document was actually filed, because the next save is a new intent.
  const idempotencyKey = useIdempotencyKey("adjustment");
  const [lines, setLines] = React.useState<StockDraftLine[]>([]);

  return (
    <FormDialog
      trigger="Raise a correction"
      title="Correct the shelf"
      description="A correction states what the shelf should have been relative to the book, product by product. If this role may approve adjustments the document posts to stock here and now; otherwise it is filed as pending and moves nothing until somebody who may approve agrees."
      submitLabel="File the correction"
      successMessage="Adjustment filed"
      size="document"
      schema={adjustmentSchema}
      defaultValues={DEFAULT_VALUES}
      onSubmit={async (values) => {
        // Throws a sentence naming the product when a line cannot be read — a document that
        // silently dropped it would be a correction with a hole in it.
        const parsed = parseStockLines(lines, { signed: true });
        const past = values.date !== "" && values.date < localDay();
        // `parseStockLines` speaks the transfer's vocabulary (`quantity`, positive, direction from
        // the document); an adjustment's contract calls the same figure `quantityChange` and reads
        // its direction from the sign. Renaming it here is the whole conversion — no arithmetic,
        // so a typed "2 Carton" is still 2 and the server applies the fraction once.
        await createAdjustment(
          {
            // Omitted rather than defaulted, so the server's own day wins.
            adjustedOn: values.date || undefined,
            reason: values.reason.trim(),
            // Sent only for a past date: the contract ignores it otherwise, and a stale reason
            // attached to a later date would read as an explanation of the wrong day.
            backdateReason: past ? values.backdateReason.trim() : undefined,
            lines: parsed.map((line) => ({
              productId: line.productId,
              quantityChange: line.quantity,
              unitId: line.unitId,
            })),
          },
          idempotencyKey.current,
        );
        idempotencyKey.rotate();
        setLines([]);
        onSaved?.();
      }}
    >
      {({ control }) => <AdjustmentFields control={control} lines={lines} onLinesChange={setLines} />}
    </FormDialog>
  );
}
