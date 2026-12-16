"use client"

// One purchase order, read from /api/v1/purchases/orders/:id.
//
// WHY A DIALOG AND NOT A ROW EXPANSION
//   A single order's lines are the money: the quantity, the unit it was typed in, the cost and the
//   line total. The list endpoint answers one page of headers, so the detail is a second read —
//   `getPurchaseOrder` — and this component owns exactly that read. Nothing on it is derived here:
//   the status, the cancelled reason, the received progress and every total are the server's, shown
//   as they arrive.

import * as React from "react"
import { AlertCircleIcon, Loader2Icon } from "lucide-react"

import { StatusBadge } from "@/components/shared/status-badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { DIALOG_HEIGHTS, DIALOG_SIZES } from "@/components/shared/dialog-sizes"
import { getPurchaseOrder, type PurchaseOrderDetail } from "@/lib/api/purchases"
import { cn, formatMoneyString, formatQuantity } from "@/lib/utils"

export function PurchaseOrderDetailDialog({
  orderId,
  open,
  onOpenChange,
}: {
  orderId: string | null
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  // One piece of state carries "which order these figures belong to", so the loading flag is derived
  // from a mismatch rather than set twice per open. It is also what stops a slow earlier answer from
  // painting over the order the operator opened next.
  const [load, setLoad] = React.useState<{ id: string; detail: PurchaseOrderDetail | null; error: string | null } | null>(
    null,
  )

  React.useEffect(() => {
    if (!open || !orderId) return
    let cancelled = false
    getPurchaseOrder(orderId)
      .then((detail) => {
        if (!cancelled) setLoad({ id: orderId, detail, error: null })
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          setLoad({
            id: orderId,
            detail: null,
            error: cause instanceof Error ? cause.message : "That order could not be read.",
          })
        }
      })
    return () => {
      cancelled = true
    }
  }, [open, orderId])

  const settled = load && load.id === orderId ? load : null
  const order = settled?.detail ?? null
  const error = settled?.error ?? null
  const loading = Boolean(open && orderId) && !settled

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={cn("overflow-y-auto", DIALOG_HEIGHTS.document, DIALOG_SIZES.document)}>
        <DialogHeader>
          <DialogTitle>{order?.orderNo ?? "Purchase order"}</DialogTitle>
          <DialogDescription>
            What was ordered and how much of it has been invoiced. An order moves no stock; the supplier&apos;s
            invoice is the delivery.
          </DialogDescription>
        </DialogHeader>

        {loading && (
          <div className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
            <Loader2Icon className="size-4 animate-spin" />
            Reading the order…
          </div>
        )}

        {error && (
          <div className="flex items-start gap-3 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2">
            <AlertCircleIcon className="mt-0.5 size-4 shrink-0 text-destructive" />
            <p className="text-sm text-destructive">{error}</p>
          </div>
        )}

        {order && (
          <div className="grid gap-4">
            <dl className="grid gap-x-6 gap-y-2 rounded-lg border bg-muted/30 px-3 py-2.5 text-sm sm:grid-cols-2">
              <Detail label="Supplier" value={order.supplierName} />
              <Detail label="Branch" value={order.branchName ?? "—"} />
              <Detail label="Ordered on" value={order.orderedOn ?? "—"} />
              <Detail label="Expected" value={order.expectedOn ?? "—"} />
              <Detail label="Raised by" value={order.creatorName ?? "—"} />
              <Detail
                label="Received"
                // Base units, both from the server: the progress bar is a comparison, not a sum.
                value={`${formatQuantity(Number(order.baseReceived))} of ${formatQuantity(Number(order.baseOrdered))} base units invoiced`}
              />
              <div className="grid gap-0.5">
                <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">Status</dt>
                <dd>
                  <StatusBadge status={order.status} />
                </dd>
              </div>
              <Detail label="Goods value" value={formatMoneyString(order.total)} />
              {order.vatName && <Detail label="VAT type" value={`${order.vatName} (${order.vatRate ?? "—"}%)`} />}
              {order.cancelReason && <Detail label="Cancelled reason" value={order.cancelReason} />}
              {order.closedAt && <Detail label="Closed" value={order.closedAt.slice(0, 10)} />}
              {order.notes && <Detail label="Notes" value={order.notes} />}
            </dl>

            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Product</TableHead>
                  <TableHead className="text-right">Quantity</TableHead>
                  <TableHead className="text-right">Unit cost</TableHead>
                  <TableHead className="text-right">Line total</TableHead>
                  <TableHead className="text-right">Invoiced</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {order.lines.map((line) => (
                  <TableRow key={line.id}>
                    <TableCell>
                      <p className="font-medium">{line.productName}</p>
                      <p className="font-mono text-xs text-muted-foreground">{line.sku}</p>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatQuantity(Number(line.quantity))} {line.unitName ?? ""}
                    </TableCell>
                    <TableCell className="text-right tabular-nums text-muted-foreground">
                      {formatMoneyString(line.unitCost)}
                    </TableCell>
                    <TableCell className="text-right font-medium tabular-nums">
                      {formatMoneyString(line.lineTotal)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums text-muted-foreground">
                      {formatQuantity(Number(line.invoicedBase))} {line.baseUnitName ?? ""}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid gap-0.5">
      <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{value}</dd>
    </div>
  )
}
