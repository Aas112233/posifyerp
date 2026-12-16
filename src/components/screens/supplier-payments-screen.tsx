"use client"

// Money out to suppliers: recording a payment, and reading the payments a bill has taken.
//
// WHY THE LIST IS BILLS AND NOT PAYMENT ROWS
//   `/api/v1/purchases` exposes a payment history per bill — `GET /purchases/bills/:id/payments` —
//   and no module-wide payments endpoint. Rather than invent one in the browser (which would mean
//   reading every bill and stitching pages of history together), this screen lists the bills that
//   can still be paid and opens the real history for one of them. The gap is stated here because the
//   next reader should not assume a global payments feed exists.
//
// THE REMAINDER IS NEVER COMPUTED
//   `outstanding` and `status` are the server's, and an over-payment comes back as a 409 quoting
//   what the bill still owes. The dialog shows that sentence; it does not pre-empt it.

import * as React from "react"
import { BanknoteIcon, HistoryIcon, Loader2Icon } from "lucide-react"

import { RecordPaymentForm } from "@/components/forms/purchases-forms"
import { ServerTable, type ServerColumn } from "@/components/shared/server-table"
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
import type { PageParams } from "@/lib/api/use-server-page"
import {
  listBillPayments,
  listSupplierBills,
  type SupplierBill,
  type SupplierPayment,
} from "@/lib/api/purchases"
import { cn, formatMoneyString } from "@/lib/utils"

const columns: ServerColumn<SupplierBill>[] = [
  {
    key: "billNo",
    header: "Bill",
    cell: (row) => <span className="font-mono text-xs font-medium">{row.billNo}</span>,
  },
  {
    key: "supplier",
    header: "Supplier",
    cell: (row) => <span className="max-w-[200px] truncate">{row.supplierName}</span>,
  },
  {
    key: "dueOn",
    header: "Due",
    cell: (row) => (
      <span className="tabular-nums">
        {row.dueOn ?? "—"}
        {row.overdue && (
          <span className="ml-1 text-xs text-red-600 dark:text-red-400">
            {row.daysOverdue} day{row.daysOverdue === 1 ? "" : "s"} late
          </span>
        )}
      </span>
    ),
  },
  {
    key: "total",
    header: "Bill total",
    align: "right",
    cell: (row) => <span className="tabular-nums text-muted-foreground">{formatMoneyString(row.total)}</span>,
  },
  {
    key: "paid",
    header: "Paid",
    align: "right",
    cell: (row) => <span className="tabular-nums text-muted-foreground">{formatMoneyString(row.paid)}</span>,
  },
  {
    key: "outstanding",
    header: "Still owing",
    align: "right",
    cell: (row) => <span className="font-medium tabular-nums">{formatMoneyString(row.outstanding)}</span>,
  },
  {
    key: "status",
    header: "Status",
    align: "right",
    cell: (row) => (
      <span className="inline-flex items-center gap-1.5">
        <StatusBadge status={row.status} />
        {row.overdue && <StatusBadge status="overdue" />}
      </span>
    ),
  },
]

const TABS = [
  { value: "open", label: "Open" },
  { value: "part_paid", label: "Part paid" },
  { value: "paid", label: "Paid" },
  { value: "all", label: "All" },
]

export function SupplierPaymentsScreen() {
  const [tab, setTab] = React.useState("open")
  const [paying, setPaying] = React.useState<SupplierBill | null>(null)
  const [history, setHistory] = React.useState<SupplierBill | null>(null)
  const [reloadKey, setReloadKey] = React.useState(0)
  const reload = () => setReloadKey((key) => key + 1)

  const fetchBills = React.useCallback((params: PageParams) => {
    const status = params.filters?.status
    return listSupplierBills({
      q: params.q,
      cursor: params.cursor,
      limit: params.limit,
      status: status ? (status as "open" | "part_paid" | "paid") : undefined,
    })
  }, [])

  return (
    <>
      <ServerTable
        title="Supplier Payments"
        description="Money out. A payment is recorded against a bill and moves the supplier's balance in the same statement."
        searchPlaceholder="Search bill or supplier…"
        columns={columns}
        fetcher={fetchBills}
        reloadKey={reloadKey}
        emptyMessage="Nothing to pay here. A bill appears once a purchase invoice posts."
        action={<RecordPaymentForm onSaved={reload} />}
        tabs={TABS}
        activeTab={tab}
        onTabChange={setTab}
        filters={tab === "all" ? undefined : { status: tab }}
        rowLabel={(row) => row.billNo}
        rowActions={(row) => [
          {
            label: "Record payment",
            icon: BanknoteIcon,
            onSelect: () => setPaying(row),
          },
          {
            label: "Payment history",
            icon: HistoryIcon,
            onSelect: () => setHistory(row),
          },
        ]}
      />

      {paying && (
        <RecordPaymentForm
          key={paying.id}
          bill={paying}
          open
          onOpenChange={(open) => {
            if (!open) setPaying(null)
          }}
          onSaved={reload}
        />
      )}

      {history && (
        <BillPaymentsDialog
          key={history.id}
          bill={history}
          open
          onOpenChange={(open) => {
            if (!open) setHistory(null)
          }}
        />
      )}
    </>
  )
}

/**
 * The payments one bill has taken.
 *
 * A plain newest-first keyset page straight from the endpoint. There is no running total row: the
 * bill's own `paid` figure is the server's answer to that question, and adding the rows here would
 * be a second one.
 */
export function BillPaymentsDialog({
  bill,
  open,
  onOpenChange,
}: {
  bill: SupplierBill
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  // One state for "this bill's page", so opening the dialog again starts empty without a synchronous
  // setState in the effect, and a slow answer for a previously opened bill cannot land here.
  const [load, setLoad] = React.useState<{
    billId: string
    rows: SupplierPayment[]
    hasMore: boolean
    error: string | null
  } | null>(null)

  React.useEffect(() => {
    if (!open) return
    let cancelled = false
    listBillPayments(bill.id, { limit: 50 })
      .then((page) => {
        if (!cancelled) setLoad({ billId: bill.id, rows: page.rows, hasMore: page.hasMore, error: null })
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          setLoad({
            billId: bill.id,
            rows: [],
            hasMore: false,
            error: cause instanceof Error ? cause.message : "The payments could not be read.",
          })
        }
      })
    return () => {
      cancelled = true
    }
  }, [open, bill.id])

  const settled = load && load.billId === bill.id ? load : null
  const rows = settled?.rows ?? []
  const hasMore = settled?.hasMore ?? false
  const error = settled?.error ?? null
  const loading = open && !settled

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={cn("overflow-y-auto", DIALOG_HEIGHTS.default, DIALOG_SIZES.default)}>
        <DialogHeader>
          <DialogTitle>Payments on {bill.billNo}</DialogTitle>
          <DialogDescription>
            {bill.supplierName} · {formatMoneyString(bill.paid)} paid of {formatMoneyString(bill.total)} ·{" "}
            {formatMoneyString(bill.outstanding)} still owing.
          </DialogDescription>
        </DialogHeader>

        {loading && (
          <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
            <Loader2Icon className="size-4 animate-spin" />
            Reading the payments…
          </div>
        )}

        {error && <p className="rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">{error}</p>}

        {!loading && !error && rows.length === 0 && (
          <p className="py-6 text-center text-sm text-muted-foreground">Nothing has been paid against this bill yet.</p>
        )}

        {rows.length > 0 && (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>Paid on</TableHead>
                <TableHead>Method</TableHead>
                <TableHead>Reference</TableHead>
                <TableHead>Recorded by</TableHead>
                <TableHead className="text-right">Amount</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((payment) => (
                <TableRow key={payment.id}>
                  <TableCell className="tabular-nums">
                    {payment.paidOn}
                    {payment.backdated && (
                      <span className="ml-1 text-xs text-amber-600 dark:text-amber-400">backdated</span>
                    )}
                  </TableCell>
                  <TableCell className="capitalize">{payment.method.replaceAll("_", " ")}</TableCell>
                  <TableCell className="max-w-[12rem] truncate text-muted-foreground">
                    {payment.reference ?? "—"}
                  </TableCell>
                  <TableCell className="text-muted-foreground">{payment.recorderName ?? "—"}</TableCell>
                  <TableCell className="text-right font-medium tabular-nums">
                    {formatMoneyString(payment.amount)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}

        {hasMore && <p className="text-xs text-muted-foreground">More payments than this page shows.</p>}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
