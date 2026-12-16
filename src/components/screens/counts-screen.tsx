"use client"

// Stock counts: the sheets this branch has opened, and the one act of starting one.
//
// WHAT A SHEET IS, IN THE ENDPOINT'S OWN WORDS
//   Starting a count freezes what the book says into `stock_count_lines` — one row per active product
//   at this branch, `expected_qty` copied from `stock_levels.on_hand` at that moment. Everything after
//   that measures against the frozen figure, not against the live shelf: a sale in the middle of a count
//   must not move the target the counter is being measured against. Approving then posts EVERY non-zero
//   variance to the shelf as its own movement. So a count is not a report, it is a correction with a
//   paper trail, and the columns here are written to say that.
//
// WHY THE LIST IS THE ONLY VIEW HERE
//   `GET /api/v1/inventory/counts` answers the sheets and their three counters (lines, counted,
//   variances) and no line detail: a page of sheets holding every line of every sheet is a page that
//   grows with how often the shop counts. Counting happens on `/inventory/counts/[id]`, one sheet at a
//   time, which is where the line-level read belongs.
//
// WHY THE START DIALOG OFFERS CATEGORIES AND NOT "everything except…"
//   The contract takes `categoryIds` and nothing else — no product list, no aisle, no supplier. A shop
//   counts one section at a time; the service refuses a scope that matches nothing precisely because an
//   empty sheet that later approves is how a category filter silently becomes a chain-wide restock.

import * as React from "react"
import Link from "next/link"
import { z } from "zod"

import { ServerTable, type ServerColumn } from "@/components/shared/server-table"
import { StatusBadge } from "@/components/shared/status-badge"
import { FormDialog } from "@/components/shared/form-dialog"
import { FormSection } from "@/components/shared/form-section"
import { TextAreaInput } from "@/components/shared/form-field"
import { Checkbox } from "@/components/ui/checkbox"
import { Label } from "@/components/ui/label"
import type { PageParams } from "@/lib/api/use-server-page"
import { listCounts, startCount, type StockCountSummary } from "@/lib/api/inventory"
import { useCategories } from "@/lib/api/catalog"
import { useIdempotencyKey } from "@/lib/api/use-idempotency-key"

const TABS = [
  { value: "in_progress", label: "Being counted" },
  { value: "pending_approval", label: "Waiting for approval" },
  { value: "approved", label: "Approved" },
  { value: "all", label: "Every sheet" },
]

const columns: ServerColumn<StockCountSummary>[] = [
  {
    key: "reference",
    header: "Sheet",
    cell: (row) => (
      <span className="flex min-w-0 flex-col">
        <Link href={`/inventory/counts/${row.id}`} className="truncate font-mono text-sm hover:underline">
          {row.reference}
        </Link>
        <span className="text-xs text-muted-foreground">{row.startedByName ?? "someone without a staff record"}</span>
      </span>
    ),
  },
  {
    key: "progress",
    header: "Counted",
    align: "right",
    cell: (row) => (
      <span className="text-sm tabular-nums">
        {row.countedCount} / {row.lineCount}
        {row.countedCount === 0 && row.state === "in_progress" ? (
          <span className="block text-xs text-muted-foreground">nothing keyed yet</span>
        ) : null}
      </span>
    ),
  },
  {
    key: "variances",
    header: "Variance lines",
    align: "right",
    cell: (row) =>
      row.varianceCount > 0 ? (
        <span className="text-sm tabular-nums text-amber-700">{row.varianceCount}</span>
      ) : (
        <span className="text-sm tabular-nums text-muted-foreground">0</span>
      ),
  },
  { key: "state", header: "State", cell: (row) => <StatusBadge status={row.state} /> },
  {
    key: "decided",
    header: "Approved by",
    cell: (row) =>
      row.approvedByName ? (
        <span className="flex min-w-0 flex-col">
          <span className="truncate text-sm">{row.approvedByName}</span>
          <span className="text-xs text-muted-foreground">{row.approvedAt?.slice(0, 10)}</span>
        </span>
      ) : (
        <span className="text-muted-foreground">—</span>
      ),
  },
]

type StartValues = { notes: string }

const START_DEFAULTS: StartValues = { notes: "" }

/**
 * Opening a sheet.
 *
 * The category set is chosen with checkboxes rather than a multi-select because the value is an array
 * the contract sends as `uuid[]`, and a picker that hides how many categories are ticked is how a
 * "count one aisle" becomes a count of the shop.
 */
function StartCountDialog({ onSaved }: { onSaved?: () => void }) {
  const categories = useCategories()
  const [picked, setPicked] = React.useState<string[]>([])
  const idempotencyKey = useIdempotencyKey("count-start")

  return (
    <FormDialog
      trigger="Start a count"
      title="Start a stock count"
      description="The shelf is read once, now, and every line is measured against that snapshot. Sales during the count do not move the target."
      submitLabel="Open the sheet"
      successMessage="Count sheet opened"
      schema={z.object({ notes: z.string().trim().max(500) })}
      defaultValues={START_DEFAULTS}
      onSubmit={async (values) => {
        await startCount(
          { categoryIds: picked.length ? picked : undefined, notes: values.notes.trim() || undefined },
          idempotencyKey.current,
        )
        // A second sheet is a second intent: it must not inherit the first sheet's key, and the dialog
        // closes on success, so a fresh one is minted here rather than on open.
        idempotencyKey.rotate() 
        onSaved?.()
      }}
    >
      {({ control }) => (
        <>
          <FormSection
            title="What is being counted"
            hint={
              picked.length === 0
                ? "Nothing ticked: the sheet will cover every active product at this branch."
                : `${picked.length} categor${picked.length === 1 ? "y" : "ies"} — the sheet will hold only their active products.`
            }
          >
            {categories.error ? (
              <p role="alert" className="text-sm text-destructive">
                {categories.error} Start the count after the category list reads again; without it you can
                only count everything.
              </p>
            ) : (
              <ul className="grid gap-1.5 md:grid-cols-2">
                {categories.rows.map((category) => (
                  <li key={category.id} className="flex items-center gap-2">
                    <Checkbox
                      id={`count-category-${category.id}`}
                      checked={picked.includes(category.id)}
                      onCheckedChange={(checked) =>
                        setPicked((current) =>
                          checked
                            ? [...current, category.id]
                            : current.filter((id) => id !== category.id),
                        )
                      }
                    />
                    <Label htmlFor={`count-category-${category.id}`} className="flex items-center gap-2 text-sm font-normal">
                      {category.name}
                      {category.productCount > 0 && (
                        <span className="text-xs text-muted-foreground tabular-nums">{category.productCount} products</span>
                      )}
                    </Label>
                  </li>
                ))}
                {categories.loading && <li className="text-sm text-muted-foreground">Loading categories…</li>}
              </ul>
            )}
          </FormSection>
          <FormSection title="Why this count is happening" hint="Written on the sheet the approver reads.">
            <TextAreaInput control={control} name="notes" label="Notes" placeholder="End of month, disputed aisle, spillage…" />
          </FormSection>
        </>
      )}
    </FormDialog>
  )
}

export function CountsScreen() {
  const [tab, setTab] = React.useState("in_progress")

  const fetchCounts = React.useCallback(
    (params: PageParams) => {
      const state = params.filters?.state
      return listCounts({
        cursor: params.cursor,
        limit: params.limit,
        state: TABS.some((entry) => entry.value === state) ? (state as StockCountSummary["state"]) : undefined,
      })
    },
    [],
  )

  return (
    <ServerTable
      title="Stock counts"
      description="Sheets opened at this branch. Approving one posts every variance to the shelf, so a count is how the books are corrected — and what got corrected stays on the paper."
      searchable={false}
      columns={columns}
      fetcher={fetchCounts}
      pageSize={20}
      emptyMessage="No sheets in this state. Start a count when the shelf is about to be checked against the books."
      action={<StartCountDialog />}
      tabs={TABS}
      activeTab={tab}
      onTabChange={setTab}
      filters={tab === "all" ? undefined : { state: tab }}
      hideActions
    />
  )
}
