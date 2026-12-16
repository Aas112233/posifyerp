"use client"

// Purchase invoices, reading and writing /api/v1/purchases/invoices.
//
// THERE IS NO "RECEIVE" ACTION ON THIS SCREEN
//   Posting a supplier invoice IS the goods receipt: `POST /purchases/invoices` moves the stock,
//   creates the payable and sets the order's received state in one server transaction. A second
//   button that "received" an existing invoice would describe a half-delivered document the service
//   refuses to create — which is why the header says "post delivery" and nothing else.
//
// AN INVOICE IS NOT EDITABLE
//   The row is a posted document with a stock movement and a payable behind it. There is no edit
//   and no delete on this table, by design rather than omission: a correction is a purchase return
//   or a credit, both of which leave the paper and the ledger intact.

import * as React from "react"

import { PurchaseInvoiceForm } from "@/components/forms/purchases-forms"
import { PurchaseInvoiceDetailDialog } from "@/components/screens/purchase-invoice-detail"
import { ServerTable, type ServerColumn } from "@/components/shared/server-table"
import { StatusBadge } from "@/components/shared/status-badge"
import type { PageParams } from "@/lib/api/use-server-page"
import { listPurchaseInvoices, type PurchaseInvoiceSummary } from "@/lib/api/purchases"
import { formatMoneyString } from "@/lib/utils"

const columns: ServerColumn<PurchaseInvoiceSummary>[] = [
  {
    key: "invoiceNo",
    header: "Invoice",
    cell: (row) => <span className="font-mono text-xs font-medium">{row.invoiceNo}</span>,
  },
  {
    key: "poNo",
    header: "Order",
    cell: (row) =>
      row.poNo ? (
        <span className="font-mono text-xs text-muted-foreground">{row.poNo}</span>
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
    key: "issuedOn",
    header: "Date",
    cell: (row) => (
      <span className="tabular-nums">
        {row.issuedOn}
        {row.backdated && <span className="ml-1 text-xs text-amber-600 dark:text-amber-400">backdated</span>}
      </span>
    ),
  },
  {
    key: "total",
    header: "Total",
    align: "right",
    cell: (row) => <span className="font-medium tabular-nums">{formatMoneyString(row.total)}</span>,
  },
  {
    key: "paid",
    header: "Paid",
    align: "right",
    cell: (row) => (
      <span className="tabular-nums text-muted-foreground">
        {row.bill ? formatMoneyString(row.bill.paid) : "—"}
      </span>
    ),
  },
  {
    key: "outstanding",
    header: "Outstanding",
    align: "right",
    // The payable's remainder as the server reports it. Not `total - paid`: a second opinion about
    // a debt is a second answer when the two disagree.
    cell: (row) => (
      <span className="tabular-nums">{row.bill ? formatMoneyString(row.bill.outstanding) : "—"}</span>
    ),
  },
  {
    key: "bill",
    header: "Payable",
    align: "right",
    cell: (row) =>
      row.bill ? (
        <span className="inline-flex items-center gap-1.5">
          <StatusBadge status={row.bill.status} />
          {row.bill.overdue && <StatusBadge status="overdue" />}
        </span>
      ) : (
        <span className="text-muted-foreground">—</span>
      ),
  },
]

const TABS = [
  { value: "all", label: "All" },
  { value: "outstanding", label: "Outstanding" },
]

export function PurchaseInvoicesScreen() {
  const [tab, setTab] = React.useState("all")
  const [viewing, setViewing] = React.useState<string | null>(null)
  const [reloadKey, setReloadKey] = React.useState(0)
  const reload = () => setReloadKey((key) => key + 1)

  const fetchInvoices = React.useCallback((params: PageParams) => {
    const outstanding = params.filters?.outstandingOnly
    return listPurchaseInvoices({
      q: params.q,
      cursor: params.cursor,
      limit: params.limit,
      outstandingOnly: outstanding === undefined ? undefined : outstanding === "true",
    })
  }, [])

  return (
    <>
      <ServerTable
        title="Purchase Invoices"
        description="Supplier deliveries. Posting one moves stock, writes the payable and closes the order's received state."
        searchPlaceholder="Search invoice, order or supplier…"
        columns={columns}
        fetcher={fetchInvoices}
        reloadKey={reloadKey}
        emptyMessage="No purchase invoices match. Post a delivery, or clear the search."
        action={<PurchaseInvoiceForm onSaved={reload} />}
        tabs={TABS}
        activeTab={tab}
        onTabChange={setTab}
        filters={tab === "outstanding" ? { outstandingOnly: "true" } : undefined}
        rowLabel={(row) => row.invoiceNo}
        onView={(row) => setViewing(row.id)}
        hideActions={false}
      />

      <PurchaseInvoiceDetailDialog
        invoiceId={viewing}
        open={Boolean(viewing)}
        onOpenChange={(open) => {
          if (!open) setViewing(null)
        }}
      />
    </>
  )
}
