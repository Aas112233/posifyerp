"use client"

// The product master, reading `/api/v1/products`.
//
// WHAT THIS SCREEN IS, AND WHAT IT DELIBERATELY IS NOT (YET)
//   Every figure on this page is one the server produced: the list is a keyset page, the search
//   happens in Postgres across name, SKU and barcode, and money and quantities arrive as the decimal
//   strings the database summed. Nothing here filters or sorts an array in the browser, which is what
//   the deleted demo screen did and why it could only ever have shown the rows it was seeded with.
//
//   Filing and editing go through the same dialog: the pack grid, the price-list rows and the stock
//   limits travel as decimal strings and unit ids, which is what the endpoint's contract asks for.
//   Retirement is a row action rather than a delete, because a product sits on past sale lines —
//   the shop's word for "stop selling this" is `archived`, and the server has no DELETE at all.
//
// THE STOCK COLUMN IS ONE BRANCH'S, NOT THE SHOP'S
//   `stock` is the session branch's `stock_levels.on_hand` in base units — the server scopes it, the
//   request cannot ask for another branch — so the header says so. "12" here is not the chain's
//   position, and a column that quietly means "this branch" is how a purchase order gets written
//   against stock that is sitting in another building.

import * as React from "react"
import { toast } from "sonner"

import { ProductForm } from "@/components/forms/product-form"
import { ServerTable, type ServerColumn } from "@/components/shared/server-table"
import { StatusBadge } from "@/components/shared/status-badge"
import type { PageParams } from "@/lib/api/use-server-page"
import { getProduct, listProducts, updateProduct, type ProductDetail, type ProductSummary } from "@/lib/api/catalog"
import { formatMoneyString, formatQuantityString } from "@/lib/utils"

const TABS = [
  { value: "all", label: "All" },
  { value: "active", label: "Active" },
  { value: "archived", label: "Archived" },
]

/** What the row may be used for, in the form's own words. These are the columns the server filters on. */
function PurposeChips({ row }: { row: ProductSummary }) {
  const purposes = [
    row.saleable ? "Sells" : null,
    row.purchasable ? "Buys" : null,
    row.rawMaterial ? "Material" : null,
  ].filter(Boolean)
  if (purposes.length === 0) return <span className="text-muted-foreground">—</span>
  return (
    <span className="flex flex-wrap gap-1">
      {purposes.map((purpose) => (
        <span key={purpose} className="rounded bg-muted px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
          {purpose}
        </span>
      ))}
    </span>
  )
}

// No column carries a `sortKey`: `GET /api/v1/products` accepts no order parameter, so a clickable
// header here would be a control that either does nothing or asks Postgres for an unindexed sort.
const columns: ServerColumn<ProductSummary>[] = [
  {
    key: "name",
    header: "Product",
    cell: (row) => (
      <span className="flex min-w-0 flex-col">
        <span className="truncate font-medium">{row.name}</span>
        <span className="font-mono text-xs text-muted-foreground">{row.sku}</span>
      </span>
    ),
  },
  {
    key: "category",
    header: "Category",
    cell: (row) => row.categoryName ?? <span className="text-muted-foreground">—</span>,
  },
  {
    key: "brand",
    header: "Brand",
    cell: (row) => row.brandName ?? <span className="text-muted-foreground">—</span>,
  },
  {
    key: "unit",
    header: "Base unit",
    cell: (row) => row.unitName ?? <span className="text-muted-foreground">—</span>,
  },
  {
    key: "price",
    header: "Price",
    align: "right",
    cell: (row) => <span className="font-medium tabular-nums">{formatMoneyString(row.price)}</span>,
  },
  {
    key: "cost",
    header: "Cost",
    align: "right",
    cell: (row) => <span className="tabular-nums text-muted-foreground">{formatMoneyString(row.cost)}</span>,
  },
  {
    key: "stock",
    header: "On hand · this branch",
    align: "right",
    cell: (row) => <span className="tabular-nums">{formatQuantityString(row.stock)}</span>,
  },
  {
    key: "reorder",
    header: "Reorder at",
    align: "right",
    cell: (row) => <span className="tabular-nums text-muted-foreground">{formatQuantityString(row.reorderPoint)}</span>,
  },
  { key: "purposes", header: "Used for", cell: (row) => <PurposeChips row={row} /> },
  {
    key: "status",
    header: "Status",
    align: "right",
    cell: (row) => <StatusBadge status={row.status === "active" ? "active" : "inactive"} />,
  },
]

export function ProductsScreen() {
  const [tab, setTab] = React.useState("all")
  const [editing, setEditing] = React.useState<ProductDetail | null>(null)
  // The list page is owned by `ServerTable`; a dialog save happens outside it. This key is how the
  // screen tells the table that the rows it is holding are now stale.
  const [reloadKey, setReloadKey] = React.useState(0)
  const reload = () => setReloadKey((key) => key + 1)

  const fetchProducts = React.useCallback((params: PageParams) => {
    const status = params.filters?.status
    return listProducts({
      q: params.q,
      cursor: params.cursor,
      limit: params.limit,
      // Absent means the schema's own default, which is `all` — the tab and the endpoint agree on
      // that word rather than the screen translating it into something only it understands.
      status: status === "active" || status === "archived" || status === "all" ? status : undefined,
    })
  }, [])

  /**
   * Edit needs the whole product, and the list row is not it.
   *
   * `GET /api/v1/products` is a keyset page of names, money and this branch's shelf — it carries no
   * pack rows, no price-list rows and no thresholds, because a page of twenty products each with
   * three nested grids is four round trips of work to draw a table. So the row's id is read back in
   * full when the operator asks to change it. If that read is refused, the row menu's own words are
   * what the operator sees; nothing opens on top of a form with no rows in it.
   */
  async function openEdit(row: ProductSummary) {
    try {
      setEditing(await getProduct(row.id))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "That product could not be read.")
    }
  }

  return (
    <>
      <ServerTable
        title="Products"
        description="What you sell and buy. Prices and costs are the catalogue's; stock is this branch's, in base units."
        searchPlaceholder="Search name, SKU or barcode…"
        columns={columns}
        fetcher={fetchProducts}
        pageSize={20}
        reloadKey={reloadKey}
        emptyMessage="No products match. Clear the search, or file one."
        action={<ProductForm onSaved={reload} />}
        tabs={TABS}
        activeTab={tab}
        onTabChange={setTab}
        filters={tab === "all" ? undefined : { status: tab }}
        onEdit={(row) => {
          void openEdit(row)
        }}
        rowActions={(row) => [
          {
            label: row.status === "active" ? "Archive" : "Bring back",
            onSelect: async () => {
              try {
                await updateProduct(row.id, { status: row.status === "active" ? "archived" : "active" })
                reload()
              } catch (error) {
                toast.error(error instanceof Error ? error.message : "The product was not changed.")
              }
            },
          },
        ]}
      />
      {editing && (
        <ProductForm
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
