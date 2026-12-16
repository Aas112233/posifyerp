"use client"

// Supplier bills — the payables — reading /api/v1/purchases/bills.
//
// A BILL IS NOT CREATED HERE
//   The payable is the supplier invoice's other half: `POST /purchases/invoices` writes the bill in
//   the same transaction that posts the stock. So this screen has no "new bill" dialog on purpose; a
//   bill with no delivery behind it would be a debt nobody can evidence. What it does is read the
//   payables and record payments against them.
//
// STATUS AND OVERDUE ARE THE SERVER'S
//   `supplier_bills.status` is GENERATED from `paid` against `total`, and overdue-ness is computed
//   against the clock at read time from the due date. Both arrive on the row and are rendered as
//   they are — recomputing either here would be a second, staler answer about what the shop owes.

import * as React from "react"
import { BanknoteIcon, HistoryIcon } from "lucide-react"

import { RecordPaymentForm } from "@/components/forms/purchases-forms"
import { BillPaymentsDialog } from "@/components/screens/supplier-payments-screen"
import { ServerTable, type ServerColumn } from "@/components/shared/server-table"
import { StatusBadge } from "@/components/shared/status-badge"
import type { PageParams } from "@/lib/api/use-server-page"
import { listSupplierBills, type SupplierBill, type SupplierBillListParams } from "@/lib/api/purchases"
import { formatMoneyString } from "@/lib/utils"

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
    key: "billedOn",
    header: "Billed",
    cell: (row) => <span className="tabular-nums">{row.billedOn ?? row.createdAt.slice(0, 10)}</span>,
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
    header: "Total",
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
    header: "Outstanding",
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
  { value: "all", label: "All" },
  { value: "open", label: "Open" },
  { value: "part_paid", label: "Part paid" },
  { value: "paid", label: "Paid" },
  { value: "overdue", label: "Overdue" },
]

export function SupplierBillsScreen() {
  const [tab, setTab] = React.useState("all")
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
      status: status ? (status as SupplierBillListParams["status"]) : undefined,
    })
  }, [])

  return (
    <>
      <ServerTable
        title="Supplier Bills"
        description="What the shop owes. A bill is created by the supplier invoice that delivered the goods."
        searchPlaceholder="Search bill, supplier or their reference…"
        columns={columns}
        fetcher={fetchBills}
        reloadKey={reloadKey}
        emptyMessage="No supplier bills match. Post a purchase invoice, or clear the search."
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
