"use client";

// Raising a stock transfer, in the two shapes the endpoints offer.
//
// THE TWO MODES ARE THE TWO ENDPOINTS, NOT TWO DOCUMENTS
//   `POST /api/v1/inventory/transfers` files a move that has already happened: the service stores it
//   `received` and posts both legs in the same transaction, because goods and paperwork travelled
//   together. `POST /api/v1/inventory/transfers/requests` files an intention: it moves nothing, does
//   not even check the shelf, and waits for the origin to approve — which is when the stock is
//   verified and both legs post under the reference the request already carried. One form, because
//   the fields are the same four things; two submit paths, because the promises they make to the
//   ledger are different.
//
// WHY THE ORIGIN IS NOT ON THE FORM
//   It is the session's branch, and both contracts refuse a body that names it. A destination picker
//   is the only branch field a transfer has; the screen does not add a second way to say "from here".
//
// WHY THE DATE MAY BE BLANK
//   Both endpoints default it to their own idea of today. A form that seeded today from `new Date()`
//   while the page rendered would bake a build-time date into prerendered markup and then disagree
//   with a server whose "today" is computed in the shop's timezone, so blank stays blank and means
//   "today", which is what the operator meant nine times out of ten.
//
// NO MONEY, AND NO UNIT CONVERSION IN THE BROWSER
//   A line carries a product, a quantity and the id of the unit it was typed in. `resolveUnit` does
//   the multiplication once, on the way in, against the pack rows of THIS product.

import * as React from "react";
import { z } from "zod";

import { FormDialog } from "@/components/shared/form-dialog";
import { FieldGrid, FormSection } from "@/components/shared/form-section";
import { SelectInput, TextAreaInput, TextInput } from "@/components/shared/form-field";
import { StockLineEditor, parsePositiveStockLines, type StockDraftLine } from "@/components/forms/stock-lines";
import { newIdempotencyKey } from "@/lib/api/client";
import { createTransfer, createTransferRequest, listBranches, type BranchOption } from "@/lib/api/inventory";
import { useCatalogList } from "@/lib/api/catalog";
import { useIdempotencyKey } from "@/lib/api/use-idempotency-key"

const transferSchema = z.object({
  toBranchId: z.string().min(1, "Say which branch the goods are going to."),
  /** Blank means today, which is the server's own default. */
  date: z.string().regex(/^$|^\d{4}-\d{2}-\d{2}$/, "Use the date picker."),
  notes: z.string().trim().max(500),
});

type TransferFormValues = z.infer<typeof transferSchema>;

const DEFAULT_VALUES: TransferFormValues = { toBranchId: "", date: "", notes: "" };

/**
 * Files a transfer.
 *
 * `mode` chooses the endpoint and the words around it. It is deliberately not a checkbox inside one
 * dialog: "this has happened" and "please send this" are different promises to the shelf, and an
 * operator who ticks the wrong box either moves stock they meant to ask about or asks about stock
 * they meant to move.
 */
export function TransferForm({
  mode,
  onSaved,
}: {
  mode: "execute" | "request";
  onSaved?: () => void;
}) {
  // Branches are a bounded master (a chain's number of shops), so the whole list is read and no
  // search box is offered. A failure here is reported by the dialog's own banner below.
  const branches = useCatalogList(listBranches);
  const idempotencyKey = useIdempotencyKey("transfer");

  const [lines, setLines] = React.useState<StockDraftLine[]>([]);
  // Held in state rather than in the form: `StockLineEditor` is a grid of its own, and a
  // react-hook-form field array would buy nothing here — the lines are validated as a group at
  // submit, which is also where the contract validates them.
  const executing = mode === "execute";

  return (
    <FormDialog
      trigger={executing ? "Send stock" : "Request stock"}
      title={executing ? "Send stock to another branch" : "Raise a stock request"}
      description={
        executing
          ? "Stock leaves this branch and arrives at the destination in one step: both legs are written together, under one reference. Use this when the goods have actually gone."
          : "A request moves nothing and checks nothing against the shelf. The branch that holds the stock approves it, and the approval is what counts the units and posts both legs."
      }
      submitLabel={executing ? "Send the stock" : "Raise the request"}
      successMessage={executing ? "Stock sent" : "Request raised"}
      size="document"
      schema={transferSchema}
      defaultValues={DEFAULT_VALUES}
      onSubmit={async (values) => {
        const parsed = parsePositiveStockLines(lines);
        const notes = values.notes.trim() || undefined;
        if (executing) {
          await createTransfer(
            {
              toBranchId: values.toBranchId,
              transferredOn: values.date || undefined,
              notes,
              lines: parsed,
            },
            idempotencyKey.current,
          );
        } else {
          await createTransferRequest(
            {
              toBranchId: values.toBranchId,
              plannedFor: values.date || undefined,
              notes,
              lines: parsed,
            },
            idempotencyKey.current,
          );
        }
        // A new document is a new intent, so the next dialog open gets a fresh key. The dialog stays
        // open on a refusal, where the same key is replayed instead.
        idempotencyKey.current = newIdempotencyKey(executing ? "transfer" : "transfer-request");
        setLines([]);
        onSaved?.();
      }}
    >
      {({ control }) => (
        <>
          <FormSection title="Where it is going" hint="This branch is the origin; only the destination is chosen.">
            <FieldGrid cols={2}>
              <SelectInput
                control={control}
                name="toBranchId"
                label="Destination branch"
                required
                items={[
                  { value: "", label: branches.loading ? "Loading branches…" : "No branch chosen" },
                  ...branches.rows.map((branch: BranchOption) => ({
                    value: branch.id,
                    label: [branch.name, branch.city].filter(Boolean).join(" · "),
                  })),
                ]}
              />
              <TextInput
                control={control}
                name="date"
                type="date"
                label={executing ? "Day it moved" : "Planned for"}
                description={
                  executing
                    ? "Blank means today. An earlier day needs the backdate grant."
                    : "Blank means today. A request may be dated ahead, which is its whole point."
                }
              />
            </FieldGrid>
          </FormSection>

          <FormSection title="What is going with it" hint="Quantities are typed in the unit named on the line; the server converts once.">
            <StockLineEditor
              lines={lines}
              onChange={setLines}
              emptyHint={
                executing
                  ? "Nothing on this transfer yet. A transfer with no lines moves nothing and the server will refuse it."
                  : "Nothing on this request yet. Search for the products you need and how many of each."
              }
            />
          </FormSection>

          <FormSection title="Notes for the person receiving it">
            <TextAreaInput
              control={control}
              name="notes"
              label="Notes"
              placeholder="Vehicle, handler, delivery window — anything the receiving branch has to know"
            />
          </FormSection>

          {branches.error && (
            <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
              The branch list could not be read: {branches.error} Nothing can be sent until it can.
            </p>
          )}
        </>
      )}
    </FormDialog>
  );
}
