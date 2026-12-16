"use client"

// One transfer, read in full, and the two decisions a pending request can still take.
//
// WHY THE DIALOG READS THE DOCUMENT ITSELF
//   The list carries a line COUNT, not the lines: a page of transfers with every line of every transfer
//   is a page that grows with the shop's history. So the row hands this dialog an id and the sheet is
//   read when it is opened — and the id is kept alongside the answer, so a slow reply to the first
//   transfer cannot paint itself over the second one the operator clicked.
//
// WHY THE LINES ARE SHOWN BEFORE ANY APPROVAL IS POSSIBLE
//   `inventory.approve` on a request posts both legs: this branch's shelf drops and another rises,
//   under a reference that cannot be unwound. Approving from a list row would be signing a reference
//   number. The buttons therefore live inside the sheet that lists what is about to move.
//
// WHY THERE IS NO "AM I THE ORIGIN?" CHECK HERE
//   Only the branch holding the stock may approve, and the service says so in its own sentence. The
//   client could read the session to predict that refusal, but a prediction is a second copy of a rule
//   that has one home, and the first thing a stale copy does is hide a grant the operator has just been
//   given. The button is shown; the server answers.
//
// THE QUANTITY PAIR IS TWO STORED FACTS, NOT A CONVERSION
//   `quantity` is base units, and `unitName`/`fraction` are the snapshot of the packaging on the day it
//   was keyed. This prints both and never multiplies them: the line was converted once, on the way in,
//   and converting again here is the 24× error this document exists to prevent.

import * as React from "react"
import { toast } from "sonner"
import { AlertCircleIcon, Loader2Icon } from "lucide-react"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { StatusBadge } from "@/components/shared/status-badge"
import { DIALOG_HEIGHTS, DIALOG_SIZES } from "@/components/shared/dialog-sizes"
import { approveTransferRequest, declineTransferRequest, getTransfer, type TransferDetail } from "@/lib/api/inventory"
import { formatQuantityString } from "@/lib/utils"
import { useIdempotencyKey } from "@/lib/api/use-idempotency-key"

export function TransferDetailDialog({
  transferId,
  open,
  onOpenChange,
  onChanged,
}: {
  transferId: string | null
  open: boolean
  onOpenChange: (open: boolean) => void
  /** After a decision, so the list behind the sheet stops showing the state it had. */
  onChanged?: () => void
}) {
  const [load, setLoad] = React.useState<{ id: string; detail: TransferDetail | null; error: string | null } | null>(
    null,
  )
  const [busy, setBusy] = React.useState<"approve" | "decline" | null>(null)
  const [refusal, setRefusal] = React.useState<string | null>(null)
  const [reason, setReason] = React.useState("")

  React.useEffect(() => {
    if (!open || !transferId) return
    let cancelled = false
    getTransfer(transferId)
      .then((detail) => {
        if (!cancelled) setLoad({ id: transferId, detail, error: null })
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          setLoad({
            id: transferId,
            detail: null,
            error: cause instanceof Error ? cause.message : "That transfer could not be read.",
          })
        }
      })
    return () => {
      cancelled = true
    }
  }, [open, transferId])

  const transfer = load?.id === transferId ? load.detail : null
  const error = load?.id === transferId ? load.error : null
  const loading = open && Boolean(transferId) && !transfer && !error

  // Minted per intent, not per click: the retry of a timed-out approval is the same shipment, and a
  // second key would let the goods move twice under two references.
  const approveKey = useIdempotencyKey("transfer-approve")

  async function decide(which: "approve" | "decline") {
    if (!transfer) return
    setBusy(which)
    setRefusal(null)
    try {
      if (which === "approve") await approveTransferRequest(transfer.id, approveKey.current)
      else await declineTransferRequest(transfer.id, reason.trim())
    } catch (cause) {
      // The sheet stays open: a 409 saying the request is already `received` is information the
      // operator has to read, not a reason to close the thing they are looking at.
      setRefusal(cause instanceof Error ? cause.message : "The decision was not recorded.")
      setBusy(null)
      return
    }
    setBusy(null)
    toast.success?.(which === "approve" ? "Stock shipped" : "Request declined")
    onChanged?.()
    onOpenChange(false)
  }

  const pending = transfer?.state === "requested"

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={`overflow-y-auto ${DIALOG_HEIGHTS.document} ${DIALOG_SIZES.document}`}>
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">
            <span className="font-mono">{transfer?.reference ?? "…"}</span>
            {transfer && <StatusBadge status={transfer.state} />}
          </DialogTitle>
          <DialogDescription>
            {transfer
              ? `${transfer.fromBranchName ?? "Origin"} → ${transfer.toBranchName ?? "destination"} · moved on ${transfer.transferredOn} · ${transfer.lineCount} line${transfer.lineCount === 1 ? "" : "s"}`
              : "Reading the document before anything can be signed."}
          </DialogDescription>
        </DialogHeader>

        {error && (
          <div className="flex items-start gap-3">
            <AlertCircleIcon className="mt-0.5 size-4 shrink-0 text-destructive" />
            <p className="text-sm">{error}</p>
          </div>
        )}
        {loading && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2Icon className="size-4 animate-spin" /> Reading this transfer…
          </p>
        )}

        {transfer && (
          <>
            {transfer.notes && <p className="text-sm text-muted-foreground">{transfer.notes}</p>}

            <div className="rounded-lg border">
              <div className="grid grid-cols-[minmax(0,1fr)_12rem] gap-2 border-b px-3 py-2 text-xs uppercase tracking-wide text-muted-foreground">
                <span>Product</span>
                <span className="text-right">Quantity</span>
              </div>
              {transfer.lines.map((line) => (
                <div
                  key={line.productId}
                  className="grid grid-cols-[minmax(0,1fr)_12rem] gap-2 border-b px-3 py-2 last:border-b-0"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-sm">{line.productName}</span>
                    <span className="block truncate font-mono text-xs text-muted-foreground">{line.sku}</span>
                  </span>
                  <span className="text-right text-sm tabular-nums">
                    {formatQuantityString(line.quantity)} {line.baseUnitName ?? "units"}
                    {line.unitName && line.fraction && line.fraction !== "1"
                      ? ` (${line.unitName} ×${line.fraction})`
                      : ""}
                  </span>
                </div>
              ))}
            </div>

            {refusal && (
              <p
                role="alert"
                className="rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive"
              >
                {refusal}
              </p>
            )}

            {pending && (
              <div className="grid gap-2 rounded-lg border bg-muted/40 px-3 py-3">
                <p className="text-sm font-medium">Approving ships these goods now</p>
                <p className="text-xs text-muted-foreground">
                  The units are checked against this branch&apos;s shelf, then both legs post under{" "}
                  <span className="font-mono">{transfer.reference}</span>. A refusal needs a reason — a
                  request that dies without one leaves both shops chasing paper.
                </p>
                <Input
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  placeholder="Why the request is refused (needed to decline)"
                  aria-label="Reason for declining"
                />
              </div>
            )}
          </>
        )}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          {pending && (
            <Button
              type="button"
              variant="outline"
              disabled={busy !== null || reason.trim().length < 3}
              onClick={() => void decide("decline")}
            >
              Decline
            </Button>
          )}
          {pending && (
            <Button type="button" disabled={busy !== null} onClick={() => void decide("approve")}>
              {busy === "approve" && <Loader2Icon className="size-4 animate-spin" />}
              Approve and ship
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
