"use client"

// One journal entry and its lines, read from /api/v1/journal-entries/:id, with the only correction the
// schema can express: post its mirror. No edit, no delete — `journal_entries` has no column for either,
// and `reversed_entry_id` is the vocabulary it does have.

import * as React from "react"
import { AlertCircleIcon, Loader2Icon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { DIALOG_HEIGHTS, DIALOG_SIZES } from "@/components/shared/dialog-sizes"
import { StatusBadge } from "@/components/shared/status-badge"
import { FormDialog } from "@/components/shared/form-dialog"
import { TextAreaInput } from "@/components/shared/form-field"
import { getJournalEntry, reverseJournalEntry, type JournalEntryDetail } from "@/lib/api/accounting"
import { cn, formatMoneyString } from "@/lib/utils"
import { z } from "zod"
import { useIdempotencyKey } from "@/lib/api/use-idempotency-key"

const reasonSchema = z.object({ reason: z.string().trim().max(300) })

function Fact({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="grid gap-0.5">
      <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="text-sm">{value}</dd>
    </div>
  )
}

export function JournalDetailDialog({
  entryId,
  open,
  onOpenChange,
  onChanged,
}: {
  entryId: string | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onChanged?: () => void
}) {
  // One piece of state carries which entry these figures belong to, so a slow answer for the entry the
  // operator left cannot paint over the one they opened next.
  const [load, setLoad] = React.useState<{ id: string; detail: JournalEntryDetail | null; error: string | null } | null>(null)
  const reverseKey = useIdempotencyKey("journal-reverse")

  React.useEffect(() => {
    if (!open || !entryId) return
    let cancelled = false
    getJournalEntry(entryId)
      .then((detail) => {
        if (!cancelled) setLoad({ id: entryId, detail, error: null })
      })
      .catch((cause: unknown) => {
        if (!cancelled) setLoad({ id: entryId, detail: null, error: cause instanceof Error ? cause.message : "That entry could not be read." })
      })
    return () => {
      cancelled = true
    }
  }, [open, entryId])

  const settled = load && load.id === entryId ? load : null
  const entry = settled?.detail ?? null
  const error = settled?.error ?? null
  const loading = Boolean(open && entryId) && !settled

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={cn("overflow-y-auto", DIALOG_HEIGHTS.document, DIALOG_SIZES.document)}>
        <DialogHeader>
          <DialogTitle>{entry?.entryNo ?? "Journal entry"}</DialogTitle>
          <DialogDescription>
            The lines as posted. An entry is never edited or deleted: a wrong one is answered by a second entry that points back at it.
          </DialogDescription>
        </DialogHeader>

        {loading && (
          <div className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
            <Loader2Icon className="size-4 animate-spin" />
            Reading the entry…
          </div>
        )}

        {error && (
          <div className="flex items-start gap-3 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2">
            <AlertCircleIcon className="mt-0.5 size-4 shrink-0 text-destructive" />
            <p className="text-sm text-destructive">{error}</p>
          </div>
        )}

        {entry && (
          <div className="grid gap-4">
            <dl className="grid gap-x-6 gap-y-2 rounded-lg border bg-muted/30 px-3 py-2.5 text-sm sm:grid-cols-2">
              <Fact label="Posted on" value={entry.postedOn} />
              <Fact label="Keyed at" value={entry.postedAt.slice(0, 16).replace("T", " ")} />
              <Fact label="By" value={entry.postedByName ?? "—"} />
              <Fact label="Fiscal period" value={entry.periodName ?? "none — the shop has defined no fiscal years"} />
              <Fact label="Debits" value={formatMoneyString(entry.debitTotal)} />
              <Fact label="Credits" value={formatMoneyString(entry.creditTotal)} />
              {entry.reversesEntryNo && <Fact label="Reverses" value={entry.reversesEntryNo} />}
              {entry.reversedByEntryNo && <Fact label="Reversed by" value={entry.reversedByEntryNo} />}
              <div className="grid gap-0.5 sm:col-span-2">
                <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">Description</dt>
                <dd className="text-sm">{entry.description}</dd>
              </div>
            </dl>

            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Account</TableHead>
                  <TableHead className="text-right">Debit</TableHead>
                  <TableHead className="text-right">Credit</TableHead>
                  <TableHead className="text-right">Net</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {entry.lines.map((line) => (
                  <TableRow key={line.id}>
                    <TableCell>
                      <span className="font-mono tabular-nums text-xs text-muted-foreground">{line.accountCode}</span>{" "}
                      <span className="font-medium">{line.accountName}</span>
                    </TableCell>
                    <TableCell className="text-right font-mono tabular-nums">
                      {Number(line.debit) === 0 ? <span className="text-muted-foreground">—</span> : formatMoneyString(line.debit)}
                    </TableCell>
                    <TableCell className="text-right font-mono tabular-nums">
                      {Number(line.credit) === 0 ? <span className="text-muted-foreground">—</span> : formatMoneyString(line.credit)}
                    </TableCell>
                    <TableCell className="text-right font-mono tabular-nums text-muted-foreground">{formatMoneyString(line.net)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>

            {entry.reversed ? (
              <p className="text-sm text-muted-foreground">
                This entry has already been reversed by {entry.reversedByEntryNo}. Reversing it again would leave the book with two answers.
              </p>
            ) : null}
          </div>
        )}

        <DialogFooter className="gap-2 sm:justify-between">
          <p className="text-xs text-muted-foreground">
            <StatusBadge status={entry ? (entry.reversed ? "reversed" : entry.reversesEntryNo ? "reversal" : "open") : "loading"} />
          </p>
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Close
            </Button>
            {entry && !entry.reversed ? (
              <FormDialog
                trigger="Reverse this entry"
                title={`Reverse ${entry.entryNo}`}
                description="Posts a new entry with every line on the other side, dated today, pointing back at this one. Both stay on the record."
                submitLabel="Post the reversal"
                successMessage="Reversing entry posted"
                schema={reasonSchema}
                defaultValues={{ reason: "" }}
                onSubmit={async (values) => {
                  await reverseJournalEntry(entry.id, { reason: values.reason.trim() || undefined }, reverseKey.current)
                  reverseKey.rotate()
                  const fresh = await getJournalEntry(entry.id)
                  setLoad({ id: entry.id, detail: fresh, error: null })
                  onChanged?.()
                }}
              >
                {({ control }) => (
                  <TextAreaInput control={control} name="reason" label="Why it is being reversed" placeholder="Posted to the wrong account, corrected after the month-end review" />
                )}
              </FormDialog>
            ) : null}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
