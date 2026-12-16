"use client"

// One count sheet: the frozen expectation, the figure the counter found, and the two handovers.
//
// WHY THIS IS A PAGE AND NOT A DIALOG
//   A sheet holds one row per active product at the branch — that is a document, not a field. Squeezing
//   it into a dialog over the list means the operator counts into a scrolling box while the list behind
//   it holds a page of other sheets they are not looking at.
//
// WHY THE EXPECTED FIGURE NEVER MOVES
//   `expected_qty` was copied out of `stock_levels` when the sheet opened, and the variance is computed
//   against that copy. A sale in the middle of a count does not change the target; it changes the shelf
//   the next count will find. Showing the live figure here instead would quietly redefine "variance" as
//   "whatever happened since I started", which is not a number anybody can approve.
//
// WHY COUNTED QUANTITIES ARE NUMBERS AND NOT MONEY
//   `numeric(14,3)` counts of things: the contract coerces a number for exactly this reason, and the
//   distinction is the repo's own (AGENTS.md, Units). It does NOT mean the cell may be reshaped while
//   typing — it holds the operator's characters and `parseCounted` refuses what the column could not
//   hold. Zero is allowed and means "none found", which is a count; a blank means not counted yet.
//
// WHY A COUNTED ROW IS PATCHED LOCALLY INSTEAD OF RE-READ
//   The endpoint answers with the one line it wrote — counted, variance, the moment it was keyed. Re-GET
//   the whole sheet after every product would mean one extra full-sheet read per product counted, so a
//   count of 400 products would cost 400 reads of 400 rows. The header's counters are derived from the
//   rows this component already holds; the authoritative figures come back from the handover and the
//   approval, which is when the state really changes.
//
// NOTHING HERE DECIDES WHO MAY APPROVE
//   The buttons are shown for the state, and the server answers with its own sentence if the caller
//   lacks the grant. Mirroring the role table in the browser would be a second copy of a rule that
//   already has one home.

import * as React from "react"
import Link from "next/link"
import { Loader2Icon, ArrowLeftIcon } from "lucide-react"

import { Button, buttonVariants } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { StatusBadge } from "@/components/shared/status-badge"
import { PageHeader } from "@/components/layout/page-header"
import {
  approveCount,
  getCount,
  recordCountLine,
  submitCount,
  type CountLine,
  type StockCountDetail,
} from "@/lib/api/inventory"
import { cn, formatQuantityString } from "@/lib/utils"
import { useIdempotencyKey } from "@/lib/api/use-idempotency-key"

const QTY = /^\d{1,12}(\.\d{1,3})?$/

/** The one thing the counted cell has to survive: the column is `numeric(14,3)` and zero is a count. */
function parseCounted(value: string, name: string): number {
  const text = value.trim()
  if (text === "") throw new Error(`Leave ${name} blank if it has not been counted; type 0 if there is none left.`)
  if (!QTY.test(text)) throw new Error(`${name}: a count is digits with up to three decimals, like 12 or 0.25.`)
  const amount = Number(text)
  if (!Number.isFinite(amount)) throw new Error(`${name}: that is not a number.`)
  return amount
}

const FILTERS = [
  { value: "all", label: "Every line" },
  { value: "uncounted", label: "Not counted" },
  { value: "variance", label: "Off the book" },
  { value: "agreed", label: "Agrees" },
] as const

type Filter = (typeof FILTERS)[number]["value"]

export function CountSheet({ countId }: { countId: string }) {
  const [sheet, setSheet] = React.useState<StockCountDetail | null>(null)
  const [error, setError] = React.useState<string | null>(null)
  const [filter, setFilter] = React.useState<Filter>("all")
  const [term, setTerm] = React.useState("")
  const [drafts, setDrafts] = React.useState<Record<string, string>>({})
  const [savingId, setSavingId] = React.useState<string | null>(null)
  const [refusal, setRefusal] = React.useState<string | null>(null)
  const [busy, setBusy] = React.useState<"submit" | "approve" | null>(null)
  // One key for the approval, minted once for this sheet: the retry of a timed-out approval posts the
  // same variances, not a second set of them.
  const approveKey = useIdempotencyKey(`count-approve:${countId}`)

  React.useEffect(() => {
    let cancelled = false
    getCount(countId)
      .then((next) => {
        if (!cancelled) {
          setSheet(next)
          setError(null)
        }
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError(cause instanceof Error ? cause.message : "That sheet could not be read.")
      })
    return () => {
      cancelled = true
    }
  }, [countId])

  async function save(line: CountLine) {
    let counted: number
    try {
      counted = parseCounted(drafts[line.productId] ?? "", line.name)
    } catch (cause) {
      setRefusal(cause instanceof Error ? cause.message : "That count cannot be filed.")
      return
    }
    setRefusal(null)
    setSavingId(line.productId)
    try {
      const written = await recordCountLine(countId, { productId: line.productId, counted })
      setSheet((current) =>
        current
          ? {
              ...current,
              lines: current.lines.map((row) => (row.productId === written.productId ? written : row)),
            }
          : current,
      )
      setDrafts((current) => {
        const next = { ...current }
        delete next[line.productId]
        return next
      })
    } catch (cause) {
      // The sheet is left exactly as it was. A refusal like "that product is not on this sheet" or
      // "the sheet is already approved" is about the document, so the document stays on screen to be
      // read against the message.
      setRefusal(cause instanceof Error ? cause.message : "The count was not recorded.")
    } finally {
      setSavingId(null)
    }
  }

  async function handover(which: "submit" | "approve") {
    setBusy(which)
    setRefusal(null)
    try {
      if (which === "submit") await submitCount(countId)
      else await approveCount(countId, approveKey.current)
      const fresh = await getCount(countId)
      setSheet(fresh)
    } catch (cause) {
      setRefusal(cause instanceof Error ? cause.message : "The sheet did not change state.")
    } finally {
      setBusy(null)
    }
  }

  if (error) {
    return (
      <div className="grid gap-3">
        <PageHeader title="Stock count" description="This sheet could not be read." />
        <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
        <Link href="/inventory/counts" className={cn(buttonVariants({ variant: "outline", size: "sm" }), "w-fit")}>Back to the sheets</Link>
      </div>
    )
  }

  if (!sheet) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2Icon className="size-4 animate-spin" /> Reading the sheet…
      </p>
    )
  }

  const counted = sheet.lines.filter((line) => line.counted !== null)
  const variances = sheet.lines.filter((line) => line.variance !== null && line.variance !== "0.000")
  const rows = sheet.lines.filter((line) => {
    if (term) {
      const needle = term.trim().toLowerCase()
      if (!line.name.toLowerCase().includes(needle) && !line.sku.toLowerCase().includes(needle)) return false
    }
    if (filter === "uncounted") return line.counted === null
    if (filter === "variance") return line.variance !== null && line.variance !== "0.000"
    if (filter === "agreed") return line.variance === "0.000"
    return true
  })

  const open = sheet.state === "in_progress"
  const awaiting = sheet.state === "pending_approval"

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={sheet.reference}
        description={
          open
            ? "Count the shelf. Everything is counted in the product's base unit, which is the unit the variance will be posted in."
            : awaiting
              ? "Handed in. Approving posts every variance to the shelf as its own movement, under this sheet's reference."
              : "Approved. The shelf has been corrected and this sheet is a record."
        }
        actions={
          <div className="flex items-center gap-2">
            <StatusBadge status={sheet.state} />
            <Link href="/inventory/counts" className={cn(buttonVariants({ variant: "outline", size: "sm" }))}>All sheets</Link>
          </div>
        }
      />

      <div className="flex flex-wrap items-center gap-x-5 gap-y-1 rounded-lg border bg-muted/40 px-3 py-2 text-sm">
        <span className="tabular-nums">
          <span className="font-medium">{counted.length}</span> of {sheet.lines.length} counted
        </span>
        <span className="tabular-nums">
          {variances.length} line{variances.length === 1 ? "" : "s"} off the book
        </span>
        {sheet.uncounted > 0 && (
          <span className="text-muted-foreground">{sheet.uncounted} not counted — they will not be posted</span>
        )}
        {sheet.notes && <span className="text-muted-foreground">“{sheet.notes}”</span>}
        <span className="text-xs text-muted-foreground">
          opened by {sheet.startedByName ?? "—"}
          {sheet.approvedByName ? ` · approved by ${sheet.approvedByName}` : ""}
        </span>
      </div>

      {refusal && (
        <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
          {refusal}
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1">
          {FILTERS.map((entry) => (
            <Button
              key={entry.value}
              variant={filter === entry.value ? "secondary" : "ghost"}
              size="sm"
              onClick={() => setFilter(entry.value)}
            >
              {entry.label}
            </Button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <Input
            value={term}
            onChange={(event) => setTerm(event.target.value)}
            placeholder="Find a product on this sheet…"
            className="h-8 w-64"
            aria-label="Filter this sheet"
          />
          {open && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy !== null || counted.length === 0}
              onClick={() => void handover("submit")}
            >
              {busy === "submit" && <Loader2Icon className="size-4 animate-spin" />}
              Hand in for approval
            </Button>
          )}
          {awaiting && (
            <Button size="sm" disabled={busy !== null} onClick={() => void handover("approve")}>
              {busy === "approve" && <Loader2Icon className="size-4 animate-spin" />}
              Approve and post {variances.length} variance{variances.length === 1 ? "" : "s"}
            </Button>
          )}
        </div>
      </div>

      <div className="rounded-lg border">
        <div className="grid grid-cols-[minmax(0,1fr)_6rem_6rem_6rem_6rem] gap-2 border-b px-3 py-2 text-xs uppercase tracking-wide text-muted-foreground">
          <span>Product</span>
          <span className="text-right">On the book</span>
          <span className="text-right">Counted</span>
          <span className="text-right">Variance</span>
          <span className="text-right">Save</span>
        </div>
        {rows.length === 0 && (
          <p className="px-3 py-10 text-center text-sm text-muted-foreground">
            No line on this sheet matches that filter.
          </p>
        )}
        {rows.map((line) => {
          const dirty = drafts[line.productId] !== undefined
          const saving = savingId === line.productId
          return (
            <div
              key={line.productId}
              className="grid grid-cols-[minmax(0,1fr)_6rem_6rem_6rem_6rem] gap-2 border-b px-3 py-2 last:border-b-0 items-center"
            >
              <span className="min-w-0">
                <span className="block truncate text-sm">{line.name}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  {line.sku} · {line.baseUnitName ?? "base unit"}
                  {line.countedAt ? ` · counted ${line.countedAt.slice(0, 16).replace("T", " ")}` : ""}
                </span>
              </span>
              <span className="text-right text-sm tabular-nums">{formatQuantityString(line.expected)}</span>
              <Input
                value={dirty ? (drafts[line.productId] ?? "") : line.counted ?? ""}
                onChange={(event) => setDrafts((current) => ({ ...current, [line.productId]: event.target.value }))}
                inputMode="decimal"
                placeholder="—"
                aria-label={`Counted quantity for ${line.name}`}
                className="h-8 text-right tabular-nums"
                disabled={!open}
              />
              <span
                className={`text-right text-sm tabular-nums ${
                  line.variance === null || line.variance === "0.000" ? "text-muted-foreground" : "text-amber-700"
                }`}
              >
                {line.variance === null ? "—" : `${line.variance.startsWith("-") ? "" : "+"}${formatQuantityString(line.variance)}`}
              </span>
              <div className="flex justify-end">
                {open && (
                  <Button
                    size="sm"
                    variant={dirty ? "default" : "ghost"}
                    disabled={saving || !dirty}
                    onClick={() => void save(line)}
                  >
                    {saving && <Loader2Icon className="size-4 animate-spin" />}
                    Save
                  </Button>
                )}
              </div>
            </div>
          )
        })}
      </div>

      <p className="text-xs text-muted-foreground">
        Expected quantities were read when the sheet opened and do not follow the live shelf. A line left
        blank is not counted and is never posted; only the lines with a variance are moved on approval.
      </p>
    </div>
  )
}
