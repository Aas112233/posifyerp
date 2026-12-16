"use client"

// Purchase orders, reading and writing /api/v1/purchases/orders.
//
// ONE FETCHER, ONE PAGE AT A TIME
//   `ServerTable` owns the request cycle: the search box, the tab and the cursor are parameters the
//   server answers. Nothing on this screen holds every order, and nothing filters a loaded page.
//
// WHAT THE SCREEN DECIDES, AND WHAT IT ONLY REPORTS
//   Ordering, sending, cancelling and closing are all server rules. The screen does not pre-check
//   "is this still a draft?" — a PATCH or a send against a document the supplier already has comes
//   back 409 with the server's own sentence, and that sentence is what the toast shows. Hiding a
//   button would put a second copy of the rule here, and the second copy is the one that goes stale.
//
// WHERE THE NUMBERS COME FROM
//   `total` is the order's goods value and `baseOrdered` / `baseReceived` are base units, all as
//   decimal strings computed by the server. They are formatted, never re-added: a browser total
//   beside a paper total is two answers to one question.

import * as React from "react"
import { BanIcon, CircleSlashIcon, SendIcon } from "lucide-react"
import { toast } from "sonner"

import { OrderReasonForm, PurchaseOrderForm } from "@/components/forms/purchases-forms"
import { PurchaseOrderDetailDialog } from "@/components/screens/purchase-order-detail"
import { ServerTable, type ServerColumn } from "@/components/shared/server-table"
import { StatusBadge } from "@/components/shared/status-badge"
import type { PageParams } from "@/lib/api/use-server-page"
import {
  getPurchaseOrder,
  listPurchaseOrders,
  sendPurchaseOrder,
  type PurchaseOrderDetail,
  type PurchaseOrderSummary,
} from "@/lib/api/purchases"
import { formatMoneyString, formatQuantity } from "@/lib/utils"

const columns: ServerColumn<PurchaseOrderSummary>[] = [
  {
    key: "orderNo",
    header: "Order",
    cell: (row) => <span className="font-mono text-xs font-medium">{row.orderNo}</span>,
  },
  {
    key: "supplier",
    header: "Supplier",
    cell: (row) => <span className="max-w-[220px] truncate">{row.supplierName}</span>,
  },
  {
    key: "orderedOn",
    header: "Ordered",
    cell: (row) => <span className="tabular-nums">{row.orderedOn ?? row.createdAt.slice(0, 10)}</span>,
  },
  {
    key: "expectedOn",
    header: "Expected",
    cell: (row) => (
      <span className="tabular-nums text-muted-foreground">{row.expectedOn ?? "—"}</span>
    ),
  },
  {
    key: "lines",
    header: "Lines",
    align: "right",
    cell: (row) => <span className="tabular-nums text-muted-foreground">{row.lineCount}</span>,
  },
  {
    key: "progress",
    header: "Invoiced",
    align: "right",
    // A comparison of two server figures for display. Nothing here is summed.
    cell: (row) => (
      <span className="tabular-nums text-muted-foreground">
        {formatQuantity(Number(row.baseReceived))} / {formatQuantity(Number(row.baseOrdered))}
      </span>
    ),
  },
  {
    key: "total",
    header: "Goods value",
    align: "right",
    cell: (row) => <span className="font-medium tabular-nums">{formatMoneyString(row.total)}</span>,
  },
  {
    key: "status",
    header: "Status",
    align: "right",
    cell: (row) => <StatusBadge status={row.status} />,
  },
]

const TABS = [
  { value: "all", label: "All" },
  { value: "draft", label: "Draft" },
  { value: "sent", label: "Sent" },
  { value: "partially_received", label: "Part received" },
  { value: "received", label: "Received" },
  { value: "cancelled", label: "Cancelled" },
]

export function PurchaseOrdersScreen() {
  const [tab, setTab] = React.useState("all")
  const [viewing, setViewing] = React.useState<string | null>(null)
  const [editing, setEditing] = React.useState<PurchaseOrderDetail | null>(null)
  const [openingEdit, setOpeningEdit] = React.useState(false)
  const [reason, setReason] = React.useState<{ order: PurchaseOrderSummary; mode: "cancel" | "close" } | null>(null)
  const [reloadKey, setReloadKey] = React.useState(0)
  const reload = () => setReloadKey((key) => key + 1)

  const fetchOrders = React.useCallback((params: PageParams) => {
    const status = params.filters?.status
    return listPurchaseOrders({
      q: params.q,
      cursor: params.cursor,
      limit: params.limit,
      status: status ? (status as PurchaseOrderSummary["status"]) : undefined,
    })
  }, [])

  // The edit dialog needs the order's lines, and the list only carries headers — so the row is
  // read from its own endpoint first. Its refusal (404 for another branch, 403 without the grant)
  // is shown as it arrives.
  async function openEdit(row: PurchaseOrderSummary) {
    setOpeningEdit(true)
    try {
      const detail = await getPurchaseOrder(row.id)
      setEditing(detail)
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "That order could not be read.")
    } finally {
      setOpeningEdit(false)
    }
  }

  return (
    <>
      <ServerTable
        title="Purchase Orders"
        description="What you have ordered. An order moves no stock — the supplier's invoice is the delivery."
        searchPlaceholder="Search order number or supplier…"
        columns={columns}
        fetcher={fetchOrders}
        reloadKey={reloadKey}
        emptyMessage="No purchase orders match. Raise one, or clear the search."
        action={<PurchaseOrderForm onSaved={reload} />}
        tabs={TABS}
        activeTab={tab}
        onTabChange={setTab}
        filters={tab === "all" ? undefined : { status: tab }}
        rowLabel={(row) => row.orderNo}
        onView={(row) => setViewing(row.id)}
        onEdit={(row) => void openEdit(row)}
        rowActions={(row) => [
          {
            label: "Send to supplier",
            icon: SendIcon,
            onSelect: async () => {
              try {
                await sendPurchaseOrder(row.id)
                toast.success(`${row.orderNo} sent`)
                reload()
              } catch (cause) {
                toast.error(cause instanceof Error ? cause.message : "The order was not sent.")
              }
            },
          },
          {
            label: "Cancel…",
            icon: BanIcon,
            destructive: true,
            onSelect: () => setReason({ order: row, mode: "cancel" }),
          },
          {
            label: "Close short…",
            icon: CircleSlashIcon,
            onSelect: () => setReason({ order: row, mode: "close" }),
          },
        ]}
      />

      {openingEdit && <p className="text-xs text-muted-foreground">Reading the order…</p>}

      <PurchaseOrderDetailDialog
        orderId={viewing}
        open={Boolean(viewing)}
        onOpenChange={(open) => {
          if (!open) setViewing(null)
        }}
      />

      {editing && (
        <PurchaseOrderForm
          key={editing.id}
          record={editing}
          open
          onOpenChange={(open) => {
            if (!open) setEditing(null)
          }}
          onSaved={reload}
        />
      )}

      <OrderReasonForm
        order={reason?.order ?? null}
        mode={reason?.mode ?? "cancel"}
        open={Boolean(reason)}
        onOpenChange={(open) => {
          if (!open) setReason(null)
        }}
        onDone={reload}
      />
    </>
  )
}
