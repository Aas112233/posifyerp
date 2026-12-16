"use client"

// The supplier master, reading and writing /api/v1/suppliers.
//
// WHY `ServerTable` AND NOT `DataTablePage`
//   The old table held every supplier in the browser and searched that array. Once the rows
//   live in the database a search box that only sees the loaded page is broken, not slow, so
//   the search, the ordering and the page itself are parameters the server answers. This
//   screen supplies one fetcher and the columns; the table owns the request cycle.
//
// RETIRE, DON'T DELETE
//   `DELETE` is refused by the service as soon as a purchase document names the supplier, and
//   that refusal is the point: a bill on paper still has to say who it came from. The row menu
//   therefore offers Retire/Reactivate (`active`), and Delete stays available for the row that
//   was a typing mistake. Both outcomes are reported by the server, never guessed here.

import * as React from "react"
import { toast } from "sonner"

import { SupplierForm } from "@/components/forms/supplier-form"
import { ServerTable, type ServerColumn } from "@/components/shared/server-table"
import { StatusBadge } from "@/components/shared/status-badge"
import type { PageParams } from "@/lib/api/use-server-page"
import { deleteSupplier, listSuppliers, updateSupplier, type SupplierSummary } from "@/lib/api/suppliers"
import { formatMoneyString } from "@/lib/utils"

const columns: ServerColumn<SupplierSummary>[] = [
  {
    key: "name",
    header: "Supplier",
    cell: (row) => <span className="font-medium">{row.name}</span>,
  },
  {
    key: "contact",
    header: "Contact",
    cell: (row) => row.contactName ?? <span className="text-muted-foreground">—</span>,
  },
  {
    key: "phone",
    header: "Phone",
    cell: (row) => <span className="font-mono text-xs">{row.phone ?? "—"}</span>,
  },
  {
    key: "email",
    header: "Email",
    cell: (row) => <span className="max-w-[200px] truncate text-muted-foreground">{row.email ?? "—"}</span>,
  },
  {
    key: "balance",
    header: "Balance",
    align: "right",
    cell: (row) => <span className="font-medium tabular-nums">{formatMoneyString(row.balance)}</span>,
  },
  {
    key: "overdue",
    header: "Overdue",
    align: "right",
    // `Number` here decides a colour, never the figure: the amount is formatted from the
    // decimal string. Parsing for a comparison is not arithmetic on the money.
    cell: (row) => (
      <span
        className={
          Number(row.overdueBalance) > 0
            ? "font-medium tabular-nums text-red-600 dark:text-red-400"
            : "tabular-nums text-muted-foreground"
        }
      >
        {formatMoneyString(row.overdueBalance)}
      </span>
    ),
  },
  {
    key: "terms",
    header: "Terms",
    align: "right",
    cell: (row) => <span className="tabular-nums text-muted-foreground">{row.termsDays} d</span>,
  },
  {
    key: "status",
    header: "Status",
    align: "right",
    cell: (row) => <StatusBadge status={row.active ? "active" : "inactive"} />,
  },
]

const TABS = [
  { value: "all", label: "All" },
  { value: "active", label: "Active" },
  { value: "retired", label: "Retired" },
]

export function SuppliersScreen() {
  const [tab, setTab] = React.useState("all")
  const [editing, setEditing] = React.useState<SupplierSummary | null>(null)
  // A create or edit saves in a dialog that the table does not own, so it cannot call the
  // page's own reload. Bumping this key is the signal that the current page is stale.
  const [reloadKey, setReloadKey] = React.useState(0)
  const reload = () => setReloadKey((key) => key + 1)

  const fetchSuppliers = React.useCallback((params: PageParams) => {
    const active = params.filters?.active
    return listSuppliers({
      q: params.q,
      cursor: params.cursor,
      limit: params.limit,
      active: active === undefined ? undefined : active === "true",
    })
  }, [])

  return (
    <>
      <ServerTable
        title="Suppliers"
        description="Who you buy from and what you owe them."
        searchPlaceholder="Search name, phone or tax number…"
        columns={columns}
        fetcher={fetchSuppliers}
        reloadKey={reloadKey}
        emptyMessage="No suppliers match. Add one, or clear the search."
        action={<SupplierForm onSaved={reload} />}
        tabs={TABS}
        activeTab={tab}
        onTabChange={setTab}
        filters={tab === "all" ? undefined : { active: tab === "active" ? "true" : "false" }}
        onEdit={(row) => setEditing(row)}
        onDelete={async (row) => {
          await deleteSupplier(row.id)
        }}
        rowActions={(row) => [
          {
            label: row.active ? "Retire" : "Reactivate",
            onSelect: async () => {
              try {
                await updateSupplier(row.id, { active: !row.active })
                reload()
              } catch (error) {
                toast.error(error instanceof Error ? error.message : "The supplier was not changed.")
              }
            },
          },
        ]}
      />
      {editing && (
        <SupplierForm
          key={editing.id}
          record={editing}
          open
          onOpenChange={(open) => {
            if (!open) setEditing(null)
          }}
          onSaved={reload}
        />
      )}
    </>
  )
}
