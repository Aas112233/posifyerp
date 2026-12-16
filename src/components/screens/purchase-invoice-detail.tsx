"use client"

// One purchase invoice, read from /api/v1/purchases/invoices/:id.
//
// THE DOCUMENT IS THE DELIVERY AND THE PAYABLE
//   So this view shows both halves of it: the lines that moved stock (`stockPosted`, `postedAt`) and
//   the payable the same transaction created (`bill.paid`, `bill.outstanding`, `bill.status`,
//   `bill.overdue`). Every one of those is the server's figure. The screen never recomputes a
//   remainder or decides what "overdue" means — the bill crosses into overdue when the date passes,
//   in the database, and arrives here as a flag.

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
import { getPurchaseInvoice, type PurchaseInvoiceDetail } from "@/lib/api/purchases"
import { cn, formatMoneyString, formatQuantity } from "@/lib/utils"

export function PurchaseInvoiceDetailDialog({
  invoiceId,
  open,
  onOpenChange,
}: {
  invoiceId: string | null
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  // Which invoice these figures belong to, so "loading" is a mismatch rather than a second state
  // update per open — and a late answer for a previously opened invoice cannot land in this one.
  const [load, setLoad] = React.useState<{
    id: string
    detail: PurchaseInvoiceDetail | null
    error: string | null
  } | null>(null)

  React.useEffect(() => {
    if (!open || !invoiceId) return
    let cancelled = false
    getPurchaseInvoice(invoiceId)
      .then((detail) => {
        if (!cancelled) setLoad({ id: invoiceId, detail, error: null })
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          setLoad({
            id: invoiceId,
            detail: null,
            error: cause instanceof Error ? cause.message : "That invoice could not be read.",
          })
        }
      })
    return () => {
      cancelled = true
    }
  }, [open, invoiceId])

  const settled = load && load.id === invoiceId ? load : null
  const invoice = settled?.detail ?? null
  const error = settled?.error ?? null
  const loading = Boolean(open && invoiceId) && !settled

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={cn("overflow-y-auto", DIALOG_HEIGHTS.document, DIALOG_SIZES.document)}>
        <DialogHeader>
          <DialogTitle>{invoice?.invoiceNo ?? "Purchase invoice"}</DialogTitle>
          <DialogDescription>
            The supplier&apos;s paper, the stock it posted and the payable it created — one transaction, one
            document.
          </DialogDescription>
        </DialogHeader>

        {loading && (
          <div className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
            <Loader2Icon className="size-4 animate-spin" />
            Reading the invoice…
          </div>
        )}

        {error && (
          <div className="flex items-start gap-3 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2">
            <AlertCircleIcon className="mt-0.5 size-4 shrink-0 text-destructive" />
            <p className="text-sm text-destructive">{error}</p>
          </div>
        )}

        {invoice && (
          <div className="grid gap-4">
            <dl className="grid gap-x-6 gap-y-2 rounded-lg border bg-muted/30 px-3 py-2.5 text-sm sm:grid-cols-2">
              <Detail label="Supplier" value={invoice.supplierName} />
              <Detail label="Supplier's reference" value={invoice.supplierRef ?? "—"} />
              <Detail label="Issued on" value={invoice.issuedOn} />
              <Detail label="Purchase order" value={invoice.poNo ?? "—"} />
              <Detail label="Branch" value={invoice.branchName ?? "—"} />
              <Detail label="Posted by" value={invoice.creatorName ?? "—"} />
              <div className="grid gap-0.5">
                <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">Stock</dt>
                <dd>
                  <StatusBadge status={invoice.stockPosted ? "received" : "pending"} />
                  {invoice.postedAt && (
                    <span className="ml-2 text-xs text-muted-foreground">{invoice.postedAt.slice(0, 16).replace("T", " ")}</span>
                  )}
                </dd>
              </div>
              {invoice.backdated && <Detail label="Backdate reason" value={invoice.backdateReason ?? "—"} />}
              {invoice.notes && <Detail label="Notes" value={invoice.notes} />}
            </dl>

            <div className="grid gap-1 rounded-lg border px-3 py-2.5 text-sm">
              <p className="text-xs uppercase tracking-wide text-muted-foreground">Money</p>
              <div className="grid grid-cols-2 gap-x-6 gap-y-1 sm:grid-cols-5">
                <Money label="Subtotal" value={invoice.subtotal} />
                <Money label="Discount" value={invoice.discount} />
                <Money label="Tax" value={invoice.tax} />
                <Money label="Freight" value={invoice.freight} />
                <Money label="Total" value={invoice.total} strong />
              </div>
            </div>

            {invoice.bill && (
              <div className="grid gap-1 rounded-lg border px-3 py-2.5 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-xs uppercase tracking-wide text-muted-foreground">Payable {invoice.bill.billNo}</p>
                  <StatusBadge status={invoice.bill.status} />
                  {invoice.bill.overdue && <StatusBadge status="overdue" />}
                  {invoice.bill.dueOn && (
                    <span className="text-xs text-muted-foreground">due {invoice.bill.dueOn}</span>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-x-6 gap-y-1 sm:grid-cols-3">
                  <Money label="Paid" value={invoice.bill.paid} />
                  <Money label="Outstanding" value={invoice.bill.outstanding} strong />
                </div>
              </div>
            )}

            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Product</TableHead>
                  <TableHead className="text-right">Quantity</TableHead>
                  <TableHead className="text-right">Unit cost</TableHead>
                  <TableHead className="text-right">Line total</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {invoice.lines.map((line) => (
                  <TableRow key={`${line.productId}-${line.poLineId ?? "none"}`}>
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

function Money({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="grid gap-0.5">
      <span className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</span>
      <span className={strong ? "font-medium tabular-nums" : "tabular-nums text-muted-foreground"}>
        {formatMoneyString(value)}
      </span>
    </div>
  )
}
