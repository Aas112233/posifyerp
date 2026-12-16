"use client"

// One receipt, read from `GET /api/v1/sales/:id` — the whole document, not the list row.
//
// WHY THIS EXISTS
//   The table row carries only what a list needs to be scannable. A customer standing at
//   the counter with a question needs the lines they bought, how each one was priced, the
//   tenders, any returns already made against it and — when it was reversed — who voided it
//   and why. Every one of those is the server's stored figure; nothing here recomputes a
//   total, a tax or a refund.
//
// WHY THE ACTION BUTTONS LIVE HERE TOO
//   Reading the receipt is where an operator notices the wrong customer, the wrong day or a
//   sale that has to be reversed, so the footer offers the two corrections the domain
//   allows (Edit details, Void sale) and a reprint. The same entries are on the row menu for
//   anyone who already knows what they want to do.

import * as React from "react"
import { AlertCircleIcon, BanIcon, Loader2Icon, PencilIcon, PrinterIcon } from "lucide-react"
import { toast } from "sonner"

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
import { StatusBadge } from "@/components/shared/status-badge"
import { formatDay, formatInstant } from "@/lib/dates"
import { getSale, type SaleDetail } from "@/lib/api/sales"
import { printReceipt } from "@/lib/pos/api"
import { printReceiptPaper } from "@/lib/print-receipt"
import { cn, formatMoneyString, formatQuantityString } from "@/lib/utils"

function methodLabel(method: string) {
  return method.replaceAll("_", " ")
}

function Detail({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="grid gap-0.5">
      <dt className="text-[11px] tracking-wide text-muted-foreground uppercase">{label}</dt>
      <dd className="min-w-0 text-sm">{value}</dd>
    </div>
  )
}

function Money({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="grid gap-0.5">
      <dt className="text-[11px] tracking-wide text-muted-foreground uppercase">{label}</dt>
      <dd className={cn("tabular-nums", strong && "text-base font-semibold")}>{formatMoneyString(value)}</dd>
    </div>
  )
}

export function SaleDetailDialog({
  saleId,
  open,
  onOpenChange,
  canEdit = false,
  canVoid = false,
  onEdit,
  onVoid,
}: {
  saleId: string | null
  open: boolean
  onOpenChange: (open: boolean) => void
  canEdit?: boolean
  canVoid?: boolean
  onEdit?: () => void
  onVoid?: () => void
}) {
  // Keyed by the sale id so a late answer for a previously opened receipt cannot land in
  // the one now on screen, and "loading" is a mismatch rather than a second state update.
  const [load, setLoad] = React.useState<{
    id: string
    detail: SaleDetail | null
    error: string | null
  } | null>(null)
  const [printing, setPrinting] = React.useState(false)

  React.useEffect(() => {
    if (!open || !saleId) return
    let cancelled = false
    getSale(saleId)
      .then((detail) => {
        if (!cancelled) setLoad({ id: saleId, detail, error: null })
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          setLoad({
            id: saleId,
            detail: null,
            error: cause instanceof Error ? cause.message : "That receipt could not be read.",
          })
        }
      })
    return () => {
      cancelled = true
    }
  }, [open, saleId])

  const settled = load && load.id === saleId ? load : null
  const sale = settled?.detail ?? null
  const error = settled?.error ?? null
  const loading = Boolean(open && saleId) && !settled

  async function reprint() {
    if (!sale) return
    setPrinting(true)
    try {
      // POST, not GET: the server records who reprinted the receipt and when. A receipt
      // that reaches a customer twice has to be on the record.
      const paper = await printReceipt(sale.id)
      printReceiptPaper(paper)
      toast.success(`${paper.receiptNo} sent to the printer.`)
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "The receipt could not be printed.")
    } finally {
      setPrinting(false)
    }
  }

  const editable = canEdit && Boolean(onEdit) && sale !== null && sale.status !== "voided"
  const voidable = canVoid && Boolean(onVoid) && sale !== null && sale.status === "completed"

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={cn("overflow-y-auto", DIALOG_HEIGHTS.document, DIALOG_SIZES.document)}>
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">
            <span className="font-mono">{sale?.receiptNo ?? "Receipt"}</span>
            {sale && <StatusBadge status={sale.status} />}
          </DialogTitle>
          <DialogDescription>
            {sale
              ? `${formatDay(sale.saleOn)} · ${sale.branchName}${sale.terminalName ? ` · ${sale.terminalName}` : ""}`
              : "Reading the receipt, its lines, tenders and return history."}
          </DialogDescription>
        </DialogHeader>

        {loading && (
          <div className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
            <Loader2Icon className="size-4 animate-spin" />
            Reading the receipt…
          </div>
        )}

        {error && (
          <div className="flex items-start gap-3 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2">
            <AlertCircleIcon className="mt-0.5 size-4 shrink-0 text-destructive" />
            <p className="text-sm text-destructive">{error}</p>
          </div>
        )}

        {sale && (
          <div className="grid gap-4">
            {sale.status === "voided" && (
              <div className="flex items-start gap-3 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2">
                <BanIcon className="mt-0.5 size-4 shrink-0 text-destructive" />
                <div className="grid gap-0.5 text-sm">
                  <p className="font-medium text-destructive">
                    Voided {formatInstant(sale.voidedAt, { withTime: true })}
                    {sale.voidedByName ? ` by ${sale.voidedByName}` : ""}
                  </p>
                  <p className="text-muted-foreground">
                    Reason: {sale.voidReason ?? "not recorded"}. Stock, drawer cash and gift-card value were
                    reversed; the receipt number stays on record.
                  </p>
                </div>
              </div>
            )}

            <dl className="grid gap-x-6 gap-y-2 rounded-lg border bg-muted/30 px-3 py-2.5 text-sm sm:grid-cols-3">
              <Detail label="Customer" value={sale.customerName ?? <span className="text-muted-foreground">Walk-in</span>} />
              <Detail label="Cashier" value={sale.staffName ?? "—"} />
              <Detail label="Channel" value={sale.channel.replaceAll("_", " ")} />
              <Detail label="Trading day" value={formatDay(sale.saleOn)} />
              <Detail label="Keyed at" value={formatInstant(sale.createdAt, { withTime: true })} />
              <Detail label="Terminal" value={sale.terminalName ?? "—"} />
              {sale.customerPhone && <Detail label="Customer phone" value={sale.customerPhone} />}
              {sale.backdated && (
                <Detail
                  label="Backdated"
                  value={`${sale.backdatedByName ?? "—"}${sale.backdateReason ? ` — ${sale.backdateReason}` : ""}`}
                />
              )}
            </dl>

            <div className="overflow-hidden rounded-lg border">
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>Item</TableHead>
                    <TableHead className="text-right">Quantity</TableHead>
                    <TableHead className="text-right">Unit price</TableHead>
                    <TableHead className="text-right">Discount</TableHead>
                    <TableHead className="text-right">Line total</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {sale.lines.map((line) => (
                    <TableRow key={line.id}>
                      <TableCell>
                        <div className="grid gap-0.5">
                          <span className="font-medium">{line.name}</span>
                          {line.sku && <span className="font-mono text-xs text-muted-foreground">{line.sku}</span>}
                        </div>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatQuantityString(line.quantity)} {line.unitName ?? ""}
                        {line.baseUnitName && Number(line.fraction) !== 1 && (
                          <span className="block text-xs text-muted-foreground">
                            {formatQuantityString(line.quantityBase)} {line.baseUnitName}
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{formatMoneyString(line.unitPrice)}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatMoneyString(line.discount)}</TableCell>
                      <TableCell className="text-right font-medium tabular-nums">
                        {formatMoneyString(line.lineTotal)}
                      </TableCell>
                    </TableRow>
                  ))}
                  {sale.lines.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={5} className="py-6 text-center text-sm text-muted-foreground">
                        No lines are stored on this receipt.
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="grid gap-2 rounded-lg border px-3 py-2.5 text-sm">
                <p className="text-xs tracking-wide text-muted-foreground uppercase">Totals</p>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5">
                  <Money label="Subtotal" value={sale.subtotal} />
                  <Money label="Discount" value={sale.discount} />
                  <Money
                    label={`Tax ${sale.taxRate}% ${sale.taxInclusive ? "incl." : "excl."}`}
                    value={sale.tax}
                  />
                  <Money label="Rounding" value={sale.rounding} />
                  <div className="col-span-2 border-t pt-1.5">
                    <Money label="Total" value={sale.total} strong />
                  </div>
                </dl>
              </div>

              <div className="grid gap-2 rounded-lg border px-3 py-2.5 text-sm">
                <p className="text-xs tracking-wide text-muted-foreground uppercase">Tenders</p>
                {sale.payments.length === 0 ? (
                  <p className="text-muted-foreground">No tenders recorded against this receipt.</p>
                ) : (
                  <ul className="grid gap-1.5">
                    {sale.payments.map((payment) => (
                      <li key={payment.id} className="flex items-baseline justify-between gap-3">
                        <span className="min-w-0">
                          <span className="capitalize">{methodLabel(payment.method)}</span>
                          {payment.reference && (
                            <span className="ml-2 font-mono text-xs text-muted-foreground">{payment.reference}</span>
                          )}
                        </span>
                        <span className="tabular-nums">{formatMoneyString(payment.amount)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>

            {sale.returns.length > 0 && (
              <div className="grid gap-2 rounded-lg border px-3 py-2.5 text-sm">
                <p className="text-xs tracking-wide text-muted-foreground uppercase">
                  Returns against this receipt
                </p>
                <ul className="grid gap-2">
                  {sale.returns.map((entry) => (
                    <li key={entry.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                      <span className="min-w-0">
                        <span className="font-mono text-xs">{entry.returnNo}</span>
                        <span className="ml-2 text-muted-foreground">{formatDay(entry.returnedOn)}</span>
                        {entry.reason && <span className="ml-2">— {entry.reason}</span>}
                        <span className="ml-2 text-xs text-muted-foreground">
                          {entry.restocked ? "restocked" : "not restocked"}
                          {entry.staffName ? ` · ${entry.staffName}` : ""}
                        </span>
                      </span>
                      <span className="tabular-nums">{formatMoneyString(entry.amount)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        <DialogFooter className="flex-wrap gap-2 sm:justify-between">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" onClick={() => void reprint()} disabled={!sale || printing}>
              {printing ? <Loader2Icon className="size-4 animate-spin" /> : <PrinterIcon className="size-4" />}
              {printing ? "Printing…" : "Print receipt"}
            </Button>
            {editable && (
              <Button variant="outline" onClick={onEdit}>
                <PencilIcon className="size-4" />
                Edit details
              </Button>
            )}
            {voidable && (
              <Button variant="destructive" onClick={onVoid}>
                <BanIcon className="size-4" />
                Void sale
              </Button>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
