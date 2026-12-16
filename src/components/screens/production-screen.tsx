"use client"

// /production — the production queue, on /api/v1/production/orders.
//
// Opens on `pending` rather than on everything: an order sitting unapproved is the only state in this table
// that is waiting for a person. A posted run is history, and the shelf already says what happened to it.
//
// WHY THERE IS NO EDIT
//   A pending order moved nothing, so refusing it and raising a better one is honest; an approved one *is*
//   the stock history, and the reversal for a run that should not have happened is a correction on
//   /inventory/adjustments — a document with its own approval trail — rather than an edit that quietly
//   rewrites why the shelf is what it is. docs/production-orders.md

import * as React from "react"

import { ServerTable, type ServerColumn } from "@/components/shared/server-table"
import { StatusBadge } from "@/components/shared/status-badge"
import { ProductionOrderForm } from "@/components/forms/production-order-form"
import { ProductionOrderDetail } from "@/components/screens/production-order-detail"
import type { PageParams } from "@/lib/api/use-server-page"
import { formatQuantityString } from "@/lib/utils"
import {
  listProductionOrders,
  type ProductionOrderState,
  type ProductionOrderSummary,
} from "@/lib/api/production"

const TABS: { value: string; label: string }[] = [
  { value: "pending", label: "Waiting" },
  { value: "approved", label: "Posted" },
  { value: "declined", label: "Refused" },
  { value: "all", label: "All" },
]

const columns: ServerColumn<ProductionOrderSummary>[] = [
  {
    key: "reference",
    header: "Order",
    cell: (row) => (
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="truncate font-mono text-sm">{row.reference}</span>
        <span className="text-xs text-muted-foreground">{row.producedOn}</span>
      </span>
    ),
  },
  {
    key: "productName",
    header: "Finished good",
    cell: (row) => (
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="truncate text-sm font-medium">{row.productName}</span>
        <span className="truncate font-mono text-xs text-muted-foreground">{row.sku}</span>
      </span>
    ),
  },
  {
    key: "quantity",
    header: "Making",
    align: "right",
    className: "font-medium",
    cell: (row) => (
      <span>
        {formatQuantityString(row.quantity)}
        {row.unitName ? <span className="text-xs text-muted-foreground"> {row.unitName}</span> : null}
      </span>
    ),
  },
  {
    key: "lineCount",
    header: "Materials",
    align: "right",
    // The count is the reason to open the order: a run with four lines is four chances to be short.
    cell: (row) => `${row.lineCount}`,
  },
  {
    key: "raisedBy",
    header: "Raised by",
    cell: (row) => row.raisedBy ?? <span className="text-muted-foreground">—</span>,
  },
  {
    key: "decidedBy",
    header: "Decided by",
    cell: (row) => row.decidedBy ?? <span className="text-muted-foreground">—</span>,
  },
  { key: "state", header: "State", align: "right", cell: (row) => <StatusBadge status={row.state} /> },
]

export function ProductionScreen() {
  const [tab, setTab] = React.useState<string>("pending")
  const [openId, setOpenId] = React.useState<string | null>(null)
  const [reloadKey, setReloadKey] = React.useState(0)
  const reload = () => setReloadKey((key) => key + 1)

  // `filters` already carries the tab, so "all" is sent as no filter rather than as a word the endpoint
  // does not know.
  const fetchOrders = React.useCallback(
    (params: PageParams) =>
      listProductionOrders({
        q: params.q,
        limit: params.limit,
        cursor: params.cursor,
        state: params.filters?.state as ProductionOrderState | undefined,
      }),
    [],
  )

  return (
    <>
      <ServerTable
        title="Production orders"
        description="What the shop is making: a finished good, how many, and the raw materials that pay for them, each carrying its own wastage. Filing an order moves nothing — approving it takes the materials off the shelf and puts the finished goods on it, in one step that either happens whole or not at all."
        searchPlaceholder="Order number, product or SKU…"
        columns={columns}
        fetcher={fetchOrders}
        pageSize={20}
        reloadKey={reloadKey}
        tabs={TABS}
        activeTab={tab}
        onTabChange={setTab}
        filters={tab === "all" ? undefined : { state: tab }}
        emptyMessage="No production orders here. Raise one to turn raw materials into finished goods."
        action={<ProductionOrderForm onSaved={reload} />}
        onView={(row) => setOpenId(row.id)}
        rowLabel={(row) => `${row.reference}: ${row.productName} × ${row.quantity}`}
      />
      <ProductionOrderDetail
        orderId={openId}
        open={openId !== null}
        onOpenChange={(next) => {
          if (!next) setOpenId(null)
        }}
        onChanged={reload}
      />
    </>
  )
}
