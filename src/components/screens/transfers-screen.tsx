"use client"

// Stock transfers and stock requests: one list of `stock_transfers`, two intents.
//
// WHY ONE COMPONENT FOR BOTH PAGES
//   Both screens list the same table with the same columns — a transfer belongs to two branches and
//   the row cannot tell those stories separately. What differs is the intent the page opens with:
//   `/inventory/transfers` files a move that has already happened, `/inventory/requests` files a wish
//   that waits for the origin to approve it. Writing two tables would be two places to fix when the
//   endpoint's vocabulary changes, and the vocabulary is exactly what these screens must not drift from.
//
// WHY THE ROUTE COLUMN SAYS "you"
//   The list holds transfers in both directions: goods this branch sent and goods it received. A
//   column reading "Depot → Main" means opposite things on those two rows unless the reader knows
//   which end they are on, and a transfer read from the wrong end is a shipment booked as a delivery.
//
// NO TOTAL, NO SEARCH BOX
//   `GET /api/v1/inventory/transfers` takes a state and a keyset cursor and nothing else: there is no
//   reference search to expose, and inventing one here would be a filter that silently stops finding
//   the transfer from last month.

import * as React from "react"
import { ServerTable, type ServerColumn } from "@/components/shared/server-table"
import { StatusBadge } from "@/components/shared/status-badge"
import { TransferForm } from "@/components/forms/transfer-form"
import { TransferDetailDialog } from "@/components/screens/transfer-detail-dialog"
import type { PageParams } from "@/lib/api/use-server-page"
import { listTransfers, type TransferState, type TransferSummary } from "@/lib/api/inventory"
import { formatDayLabel } from "@/lib/utils"

/** The tabs each page offers. A request page starts on the ones waiting for an answer. */
const TABS: Record<"execute" | "request", { value: string; label: string }[]> = {
  execute: [
    { value: "all", label: "All" },
    { value: "received", label: "Moved" },
    { value: "declined", label: "Declined" },
  ],
  request: [
    { value: "requested", label: "Waiting" },
    { value: "received", label: "Shipped" },
    { value: "declined", label: "Declined" },
    { value: "all", label: "Every request" },
  ],
}

function route(row: TransferSummary) {
  // "you" is the caller's branch, which is the only reason either arrow exists on this screen.
  const from = row.fromBranchName ?? "Origin"
  const to = row.toBranchName ?? "Destination"
  return (
    <span className="flex min-w-0 flex-col">
      <span className="truncate text-sm">
        {from} <span className="text-muted-foreground">→</span> {to}
      </span>
      <span className="text-xs text-muted-foreground">{row.lineCount} line{row.lineCount === 1 ? "" : "s"}</span>
    </span>
  )
}

const columns: ServerColumn<TransferSummary>[] = [
  {
    key: "reference",
    header: "Reference",
    cell: (row) => (
      <span className="flex min-w-0 flex-col">
        <span className="truncate font-mono text-sm">{row.reference}</span>
        <span className="text-xs text-muted-foreground">{row.transferredOn}</span>
      </span>
    ),
  },
  { key: "route", header: "Route", cell: route },
  { key: "state", header: "State", cell: (row) => <StatusBadge status={row.state} /> },
  {
    key: "notes",
    header: "Notes",
    cell: (row) => row.notes ?? <span className="text-muted-foreground">—</span>,
  },
  {
    key: "created",
    header: "Keyed by",
    cell: (row) => (
      <span className="flex min-w-0 flex-col">
        <span className="truncate text-sm">{row.creatorName ?? "—"}</span>
        <span className="text-xs text-muted-foreground">{`on ${formatDayLabel(row.createdAt.slice(0, 10))}`}</span>
      </span>
    ),
  },
]

export function TransfersScreen({ mode }: { mode: "execute" | "request" }) {
  const requesting = mode === "request"
  const [tab, setTab] = React.useState(requesting ? "requested" : "all")
  const [openId, setOpenId] = React.useState<string | null>(null)
  const [reloadKey, setReloadKey] = React.useState(0)
  const reload = () => setReloadKey((key) => key + 1)

  const fetchTransfers = React.useCallback(
    (params: PageParams) => {
      const state = params.filters?.state
      return listTransfers({
        cursor: params.cursor,
        limit: params.limit,
        state: TABS[mode].some((entry) => entry.value === state) ? (state as TransferState) : undefined,
      })
    },
    [mode],
  )

  /**
   * A row opens its own document, not a summary of it.
   *
   * Only the id is kept here: the sheet reads the transfer itself, because a page of transfers holding
   * every line of every transfer is a page that grows with the shop's history. Rendering the dialog
   * under this id as its `key` is what makes one open one intent — including the idempotency key the
   * approval is sent with, which must never be shared by two documents.
   */

  return (
    <>
      <ServerTable
        title={requesting ? "Stock requests" : "Transfers"}
        description={
          requesting
            ? "Stock this branch has asked for or agreed to send. A request moves nothing: the origin approves, and the approval posts both legs under the request's own reference."
            : "Stock that has physically moved between branches. Both legs are written together, under one reference — there is no such thing as half a transfer."
        }
        searchable={false}
        columns={columns}
        fetcher={fetchTransfers}
        pageSize={20}
        reloadKey={reloadKey}
        emptyMessage={
          requesting
            ? "Nothing is waiting for an answer. Raise a request when this branch needs stock from another."
            : "No transfers yet. Use this when goods have physically left or arrived; use Requests to ask first."
        }
        action={<TransferForm mode={mode} onSaved={reload} />}
        tabs={TABS[mode]}
        activeTab={tab}
        onTabChange={setTab}
        filters={tab === "all" ? undefined : { state: tab }}
        onView={(row) => setOpenId(row.id)}
      />
      {openId && (
        <TransferDetailDialog
          key={openId}
          transferId={openId}
          open
          onOpenChange={(open) => {
            if (!open) setOpenId(null)
          }}
          onChanged={reload}
        />
      )}
    </>
  )
}
