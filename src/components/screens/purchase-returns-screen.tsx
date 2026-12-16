"use client"

// Purchase returns, reading and writing /api/v1/purchases/returns.
//
// A RETURN IS A STOCK MOVEMENT AND A CREDIT
//   Goods leave the branch and the value credits the supplier's balance, in one server transaction
//   priced from the delivery the goods came off. That is why the row is read-only here: there is no
//   edit and no delete on a document that has already moved stock, and the amount shown is the
//   server's (`sum` of the priced lines), never `quantity × cost` worked out in the browser.

import * as React from "react"
import { Loader2Icon } from "lucide-react"

import { PurchaseReturnForm } from "@/components/forms/purchases-forms"
import { ServerTable, type ServerColumn } from "@/components/shared/server-table"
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
import type { PageParams } from "@/lib/api/use-server-page"
import { getPurchaseReturn, listPurchaseReturns, type PurchaseReturnDetail, type PurchaseReturnSummary } from "@/lib/api/purchases"
import { cn, formatMoneyString, formatQuantity } from "@/lib/utils"

const columns: ServerColumn<PurchaseReturnSummary>[] = [
  {
    key: "returnNo",
    header: "Return",
    cell: (row) => <span className="font-mono text-xs font-medium">{row.returnNo}</span>,
  },
  {
    key: "invoiceNo",
    header: "Against",
    cell: (row) =>
      row.invoiceNo ? (
        <span className="font-mono text-xs text-muted-foreground">{row.invoiceNo}</span>
      ) : (
        <span className="text-muted-foreground">—</span>
      ),
  },
  {
    key: "supplier",
    header: "Supplier",
    cell: (row) => <span className="max-w-[200px] truncate">{row.supplierName}</span>,
  },
  {
    key: "lines",
    header: "Lines",
    align: "right",
    cell: (row) => <span className="tabular-nums text-muted-foreground">{row.lineCount}</span>,
  },
  {
    key: "quantity",
    header: "Base units back",
    align: "right",
    cell: (row) => <span className="tabular-nums text-muted-foreground">{formatQuantity(Number(row.baseQuantity))}</span>,
  },
  {
    key: "amount",
    header: "Credit",
    align: "right",
    // Shown as a minus because it reduces what the shop owes — the sign is display only; the figure
    // and its direction are the server's.
    cell: (row) => (
      <span className="font-medium tabular-nums text-red-600 dark:text-red-400">
        -{formatMoneyString(row.amount)}
      </span>
    ),
  },
  {
    key: "reason",
    header: "Reason",
    cell: (row) => <span className="max-w-[240px] truncate text-muted-foreground">{row.reason ?? "—"}</span>,
  },
  {
    key: "createdAt",
    header: "Date",
    align: "right",
    cell: (row) => <span className="tabular-nums text-muted-foreground">{row.createdAt.slice(0, 10)}</span>,
  },
]

export function PurchaseReturnsScreen() {
  const [viewing, setViewing] = React.useState<string | null>(null)
  const [reloadKey, setReloadKey] = React.useState(0)
  const reload = () => setReloadKey((key) => key + 1)

  const fetchReturns = React.useCallback((params: PageParams) => {
    return listPurchaseReturns({ q: params.q, cursor: params.cursor, limit: params.limit })
  }, [])

  return (
    <>
      <ServerTable
        title="Purchase Returns"
        description="Goods sent back to a supplier. Stock leaves the branch and the credit is priced from the delivery."
        searchPlaceholder="Search return, invoice or supplier…"
        columns={columns}
        fetcher={fetchReturns}
        reloadKey={reloadKey}
        emptyMessage="No purchase returns recorded. Send goods back from a posted delivery."
        action={<PurchaseReturnForm onSaved={reload} />}
        rowLabel={(row) => row.returnNo}
        onView={(row) => setViewing(row.id)}
      />

      <PurchaseReturnDetailDialog
        returnId={viewing}
        open={Boolean(viewing)}
        onOpenChange={(open) => {
          if (!open) setViewing(null)
        }}
      />
    </>
  )
}

/** One return with the lines the server priced. Read-only: the goods have already left the shelf. */
function PurchaseReturnDetailDialog({
  returnId,
  open,
  onOpenChange,
}: {
  returnId: string | null
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  // The id the loaded figures belong to; "loading" is the mismatch, not a second flag.
  const [load, setLoad] = React.useState<{
    id: string
    detail: PurchaseReturnDetail | null
    error: string | null
  } | null>(null)

  React.useEffect(() => {
    if (!open || !returnId) return
    let cancelled = false
    getPurchaseReturn(returnId)
      .then((returned) => {
        if (!cancelled) setLoad({ id: returnId, detail: returned, error: null })
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          setLoad({
            id: returnId,
            detail: null,
            error: cause instanceof Error ? cause.message : "That return could not be read.",
          })
        }
      })
    return () => {
      cancelled = true
    }
  }, [open, returnId])

  const settled = load && load.id === returnId ? load : null
  const detail = settled?.detail ?? null
  const error = settled?.error ?? null
  const loading = Boolean(open && returnId) && !settled

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={cn("overflow-y-auto", DIALOG_HEIGHTS.document, DIALOG_SIZES.document)}>
        <DialogHeader>
          <DialogTitle>{detail?.returnNo ?? "Purchase return"}</DialogTitle>
          <DialogDescription>What went back, the unit it was delivered in, and the credit it earned.</DialogDescription>
        </DialogHeader>

        {loading && (
          <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
            <Loader2Icon className="size-4 animate-spin" />
            Reading the return…
          </div>
        )}
        {error && <p className="rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">{error}</p>}

        {detail && (
          <div className="grid gap-4">
            <dl className="grid gap-x-6 gap-y-2 rounded-lg border bg-muted/30 px-3 py-2.5 text-sm sm:grid-cols-2">
              <div className="grid gap-0.5">
                <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">Supplier</dt>
                <dd>{detail.supplierName}</dd>
              </div>
              <div className="grid gap-0.5">
                <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">Delivery</dt>
                <dd className="font-mono text-xs">{detail.invoiceNo ?? "—"}</dd>
              </div>
              <div className="grid gap-0.5">
                <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">Credit</dt>
                <dd className="font-medium tabular-nums">{formatMoneyString(detail.amount)}</dd>
              </div>
              <div className="grid gap-0.5">
                <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">Reason</dt>
                <dd className="min-w-0 break-words">{detail.reason ?? "—"}</dd>
              </div>
            </dl>

            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Product</TableHead>
                  <TableHead>Branch</TableHead>
                  <TableHead className="text-right">Quantity</TableHead>
                  <TableHead className="text-right">Unit cost</TableHead>
                  <TableHead className="text-right">Line credit</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {detail.lines.map((line) => (
                  <TableRow key={`${line.productId}-${line.branchId}`}>
                    <TableCell>
                      <p className="font-medium">{line.productName}</p>
                      <p className="font-mono text-xs text-muted-foreground">{line.sku}</p>
                    </TableCell>
                    <TableCell className="text-muted-foreground">{line.branchName ?? "—"}</TableCell>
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
