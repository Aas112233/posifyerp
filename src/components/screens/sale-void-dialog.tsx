"use client"

// Voiding a receipt — the sanctioned undo, and why it is not a Delete button.
//
// WHY THERE IS NO DELETE ON A SALE
//   A sale is a legal document. Deleting the row would erase the record that the money was
//   ever taken: the drawer would hold cash no document accounts for and the shelf would be
//   missing units nobody moved. Voiding keeps the receipt number, records who reversed it
//   and why, puts stock back, takes cash back out of the register that took it and returns
//   gift-card value to the card. That reversal is why this dialog asks for a reason before
//   it sends anything.

import * as React from "react"
import { AlertTriangleIcon, Loader2Icon } from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { DIALOG_HEIGHTS, DIALOG_SIZES } from "@/components/shared/dialog-sizes"
import { useIdempotencyKey } from "@/lib/api/use-idempotency-key"
import { voidSale } from "@/lib/api/sales"
import { cn, formatMoneyString } from "@/lib/utils"

export function SaleVoidDialog({
  sale,
  open,
  onOpenChange,
  onVoided,
}: {
  sale: { id: string; receiptNo: string; total: string } | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onVoided?: () => void
}) {
  const [reason, setReason] = React.useState("")
  const [busy, setBusy] = React.useState(false)
  const [refusal, setRefusal] = React.useState<string | null>(null)
  // One key per void intent: every retry of this confirmation reuses it, so a lost response
  // cannot reverse the stock, drawer and gift card a second time.
  const key = useIdempotencyKey("sale-void")

  async function submit() {
    if (!sale || busy) return
    const trimmed = reason.trim()
    if (trimmed.length < 3) {
      setRefusal("Give a short reason — it is stored on the receipt for the auditor.")
      return
    }
    setBusy(true)
    setRefusal(null)
    try {
      const outcome = await voidSale(sale.id, trimmed, key.current)
      key.rotate()
      toast.success(`Receipt ${outcome.receiptNo} voided — ${formatMoneyString(outcome.total)} reversed.`)
      setReason("")
      onVoided?.()
    } catch (cause) {
      setRefusal(cause instanceof Error ? cause.message : "The sale was not voided.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={cn("overflow-y-auto", DIALOG_HEIGHTS.default, DIALOG_SIZES.default)}>
        <DialogHeader>
          <DialogTitle>Void receipt {sale?.receiptNo ?? ""}?</DialogTitle>
          <DialogDescription>
            {sale
              ? `${formatMoneyString(sale.total)} will be reversed. The receipt keeps its number and stays on record as voided.`
              : "Reverse this receipt."}
          </DialogDescription>
        </DialogHeader>

        <div className="flex items-start gap-3 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2.5 text-sm">
          <AlertTriangleIcon className="mt-0.5 size-4 shrink-0 text-destructive" />
          <div className="grid gap-1">
            <p className="font-medium text-destructive">Void is not delete, and it cannot be undone here.</p>
            <p className="text-muted-foreground">
              Stock goes back on the shelf, cash leaves the register that took it and gift-card value returns to
              the card. A wrong price is fixed by voiding and ringing a new sale; goods coming back are a return,
              not a void.
            </p>
          </div>
        </div>

        <label className="grid gap-1.5" htmlFor="sale-void-reason">
          <span className="text-sm font-medium">Reason for voiding</span>
          <Textarea
            id="sale-void-reason"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder="e.g. Customer cancelled before leaving the counter"
            rows={3}
            autoFocus
          />
          <span className="text-xs text-muted-foreground">
            Stored on the receipt with your name and the time — it is what an auditor reads.
          </span>
        </label>

        {refusal && (
          <p className="rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
            {refusal}
          </p>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            Cancel
          </Button>
          <Button variant="destructive" onClick={() => void submit()} disabled={busy || reason.trim().length < 3}>
            {busy && <Loader2Icon className="size-4 animate-spin" />}
            {busy ? "Voiding…" : "Void sale"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
