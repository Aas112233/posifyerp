"use client"

// Stock adjustments: the list of corrections, and the decision a pending one is waiting for.
//
// WHICH STATES THIS SCREEN MAY OFFER
//   `adjustment_state` names four values (draft, pending, approved, declined) and
//   `GET /api/v1/inventory/adjustments` accepts any of them as `state`. But no code path ever writes
//   `draft`: `createAdjustment` chooses between `pending` and `approved` from the caller's grant, and
//   the decision routes only move `pending` to `approved` or `declined`. A Draft tab would therefore
//   be a filter that is permanently empty, which teaches an operator that draft adjustments exist and
//   then sends them looking. So the tabs are the three states this system can actually produce, plus
//   `all` — and `all` is the absence of the filter, not a fourth word for it.
//
// NO TOTAL, NO SEARCH BOX
//   The endpoint takes a state and a keyset cursor and nothing else. There is no reference search to
//   expose (`q` is not a parameter) and no count to show: a tab promises "these are the rows waiting",
//   and the page footer says "more available" because that is all a keyset page can honestly say.
//   Offering a search box that filtered only the loaded page would stop finding last month's
//   correction the moment the table outgrew one page.
//
// WHY THE DECISION LIVES IN THE SHEET AND NOT ON THE ROW
//   Approving is the moment stock moves: the service posts every stored line to `stock_levels` and
//   the ledger under the document's reference, in one transaction, and there is no undo — only a
//   second correction that says the first was wrong. A button on a list row would be signing a
//   reference number, so the row opens the document, the lines are read back in full, and the buttons
//   sit underneath what they are about to move. This mirrors `transfer-detail-dialog.tsx` for the
//   same reason; the difference is that a transfer's approval moves goods between two shelves while
//   this one restates this shelf against the book.
//
// WHY THERE IS NO "MAY I APPROVE?" CHECK IN THE BROWSER
//   The grant is `inventory.approve`, and the server answers a refusal with the permission name and
//   the roles that hold it. Predicting it here would be a second copy of a rule with one home, and a
//   stale copy hides a grant the operator has just been given. The buttons are shown; the server says.

import * as React from "react"
import { toast } from "sonner"
import { AlertCircleIcon, Loader2Icon } from "lucide-react"

import { ServerTable, type ServerColumn } from "@/components/shared/server-table"
import { StatusBadge } from "@/components/shared/status-badge"
import { AdjustmentForm } from "@/components/forms/adjustment-form"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { DIALOG_HEIGHTS, DIALOG_SIZES } from "@/components/shared/dialog-sizes"
import type { PageParams } from "@/lib/api/use-server-page"
import {
  decideAdjustment,
  getAdjustment,
  listAdjustments,
  type AdjustmentDetail,
  type AdjustmentState,
  type AdjustmentSummary,
} from "@/lib/api/inventory"
import { formatDayLabel, formatQuantityString } from "@/lib/utils"
import { useIdempotencyKey } from "@/lib/api/use-idempotency-key"

/** The states the write path can produce. `draft` is in the enum and unreachable — see the note above. */
const TABS: { value: string; label: string }[] = [
  { value: "pending", label: "Waiting" },
  { value: "approved", label: "Approved" },
  { value: "declined", label: "Declined" },
  { value: "all", label: "All" },
]

const columns: ServerColumn<AdjustmentSummary>[] = [
  {
    key: "reference",
    header: "Reference",
    cell: (row) => (
      <span className="flex min-w-0 flex-col">
        <span className="truncate font-mono text-sm">{row.reference}</span>
        <span className="text-xs text-muted-foreground">
          keyed {formatDayLabel(row.createdAt.slice(0, 10))}
        </span>
      </span>
    ),
  },
  {
    key: "adjustedOn",
    header: "Date",
    cell: (row) => (
      <span className="flex min-w-0 flex-col">
        <span className="truncate text-sm">{formatDayLabel(row.adjustedOn)}</span>
        {/* `backdated` is the server's own fact (a stored backdate_reason), not a date comparison. */}
        {row.backdated && <span className="text-xs text-muted-foreground">backdated</span>}
      </span>
    ),
  },
  {
    key: "reason",
    header: "Reason",
    cell: (row) => row.reason ?? <span className="text-muted-foreground">—</span>,
  },
  {
    key: "lines",
    header: "Lines",
    align: "right",
    // A count, never the lines: a page of twenty documents holding every line of each is a page that
    // grows with the shop's history. The sheet reads them when one document is opened.
    cell: (row) => <span className="tabular-nums">{row.lineCount}</span>,
  },
  {
    key: "staff",
    header: "Keyed by",
    cell: (row) => row.staffName ?? <span className="text-muted-foreground">—</span>,
  },
  {
    key: "approvedBy",
    header: "Answered by",
    // Blank on a pending row is meaningful: nobody has answered it yet.
    cell: (row) => row.approverName ?? <span className="text-muted-foreground">—</span>,
  },
  { key: "state", header: "State", align: "right", cell: (row) => <StatusBadge status={row.state} /> },
]

/**
 * One adjustment read in full, with the two answers a pending one can still take.
 *
 * The sheet reads the document itself rather than trusting the row: the list carries a line COUNT,
 * so the lines only exist here — and the id is kept beside the answer so a slow reply for the first
 * document cannot paint itself over the second one the operator clicked.
 */
function AdjustmentDetailDialog({
  adjustmentId,
  open,
  onOpenChange,
  onChanged,
}: {
  adjustmentId: string | null
  open: boolean
  onOpenChange: (open: boolean) => void
  /** After a decision, so the list behind the sheet stops showing the state it had. */
  onChanged?: () => void
}) {
  const [load, setLoad] = React.useState<{ id: string; detail: AdjustmentDetail | null; error: string | null } | null>(
    null,
  )
  const [busy, setBusy] = React.useState<"approve" | "decline" | null>(null)
  const [refusal, setRefusal] = React.useState<string | null>(null)
  const [reason, setReason] = React.useState("")

  React.useEffect(() => {
    if (!open || !adjustmentId) return
    let cancelled = false
    getAdjustment(adjustmentId)
      .then((detail) => {
        if (!cancelled) setLoad({ id: adjustmentId, detail, error: null })
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          setLoad({
            id: adjustmentId,
            detail: null,
            error: cause instanceof Error ? cause.message : "That adjustment could not be read.",
          })
        }
      })
    return () => {
      cancelled = true
    }
  }, [open, adjustmentId])

  const adjustment = load?.id === adjustmentId ? load.detail : null
  const error = load?.id === adjustmentId ? load.error : null
  const loading = open && Boolean(adjustmentId) && !adjustment && !error

  // One key per answer, not per click: a retried approval is the same approval, and a second key
  // would let the quantities post twice under one reference. A 4xx releases the server's claim, so
  // correcting a refused decline and sending again reuses the key safely.
  const approveKey = useIdempotencyKey("adjustment-approve")
  const declineKey = useIdempotencyKey("adjustment-decline")

  async function decide(which: "approve" | "decline") {
    if (!adjustment) return
    setBusy(which)
    setRefusal(null)
    try {
      if (which === "approve") await decideAdjustment(adjustment.id, "approve", undefined, approveKey.current)
      else await decideAdjustment(adjustment.id, "decline", reason.trim(), declineKey.current)
    } catch (cause) {
      // The sheet stays open: a 409 saying the document is already `approved` is something the
      // operator has to read, not a reason to close what they are looking at.
      setRefusal(cause instanceof Error ? cause.message : "The decision was not recorded.")
      setBusy(null)
      return
    }
    setBusy(null)
    toast.success(which === "approve" ? "Adjustment approved — stock moved" : "Adjustment declined")
    onChanged?.()
    onOpenChange(false)
  }

  const pending = adjustment?.state === "pending"

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={`overflow-y-auto ${DIALOG_HEIGHTS.document} ${DIALOG_SIZES.document}`}>
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">
            <span className="font-mono">{adjustment?.reference ?? "…"}</span>
            {adjustment && <StatusBadge status={adjustment.state} />}
          </DialogTitle>
          <DialogDescription>
            {adjustment
              ? `${formatDayLabel(adjustment.adjustedOn)} · ${adjustment.lineCount} line${adjustment.lineCount === 1 ? "" : "s"} · keyed by ${adjustment.staffName ?? "unknown"} on ${formatDayLabel(adjustment.createdAt.slice(0, 10))}`
              : "Reading the document before anything can be signed."}
          </DialogDescription>
        </DialogHeader>

        {error && (
          <div className="flex items-start gap-3">
            <AlertCircleIcon className="mt-0.5 size-4 shrink-0 text-destructive" />
            <p className="text-sm">{error}</p>
          </div>
        )}
        {loading && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2Icon className="size-4 animate-spin" /> Reading this adjustment…
          </p>
        )}

        {adjustment && (
          <>
            {adjustment.reason && <p className="text-sm text-muted-foreground">{adjustment.reason}</p>}
            {adjustment.backdateReason && (
              <p className="text-sm text-muted-foreground">
                Dated earlier than it was keyed: <span className="text-foreground">{adjustment.backdateReason}</span>
              </p>
            )}

            <div className="rounded-lg border">
              <div className="grid grid-cols-[minmax(0,1fr)_12rem] gap-2 border-b px-3 py-2 text-xs uppercase tracking-wide text-muted-foreground">
                <span>Product</span>
                <span className="text-right">Change · base units</span>
              </div>
              {adjustment.lines.map((line) => (
                <div
                  key={line.productId}
                  className="grid grid-cols-[minmax(0,1fr)_12rem] gap-2 border-b px-3 py-2 last:border-b-0"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-sm">{line.productName}</span>
                    <span className="block truncate font-mono text-xs text-muted-foreground">{line.sku}</span>
                  </span>
                  {/* The stored figure is signed base units and is printed, never re-converted or
                      re-signed: the line was converted once, on the way in. Minus is stock leaving. */}
                  <span
                    className={`text-right text-sm tabular-nums ${
                      line.quantityChange.trimStart().startsWith("-") ? "text-destructive" : ""
                    }`}
                  >
                    {formatQuantityString(line.quantityChange)}
                  </span>
                </div>
              ))}
            </div>

            {refusal && (
              <p
                role="alert"
                className="rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive"
              >
                {refusal}
              </p>
            )}

            {pending && (
              <div className="grid gap-2 rounded-lg border bg-muted/40 px-3 py-3">
                <p className="text-sm font-medium">Approving moves these units on this branch&apos;s shelf now</p>
                <p className="text-xs text-muted-foreground">
                  Every line above is posted to stock under <span className="font-mono">{adjustment.reference}</span>,
                  in one transaction, and cannot be undone — a mistake is a second correction. A refusal needs a
                  reason, because a proposal that dies without one leaves the same correction to be asked for again.
                </p>
                <Input
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  placeholder="Why the correction is refused (needed to decline)"
                  aria-label="Reason for declining"
                />
              </div>
            )}
          </>
        )}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          {pending && (
            <Button
              type="button"
              variant="outline"
              disabled={busy !== null || reason.trim().length < 3}
              onClick={() => void decide("decline")}
            >
              {busy === "decline" && <Loader2Icon className="size-4 animate-spin" />}
              Decline
            </Button>
          )}
          {pending && (
            <Button type="button" disabled={busy !== null} onClick={() => void decide("approve")}>
              {busy === "approve" && <Loader2Icon className="size-4 animate-spin" />}
              Approve and post
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function AdjustmentsScreen() {
  // Opens on the queue: a pending correction is the only kind that needs somebody.
  const [tab, setTab] = React.useState("pending")
  const [openId, setOpenId] = React.useState<string | null>(null)
  // The list page belongs to `ServerTable`; a dialog save happens outside it, so this key is how the
  // screen tells the table that the rows it holds are stale.
  const [reloadKey, setReloadKey] = React.useState(0)
  const reload = () => setReloadKey((key) => key + 1)

  const fetchAdjustments = React.useCallback((params: PageParams) => {
    const state = params.filters?.state
    return listAdjustments({
      cursor: params.cursor,
      limit: params.limit,
      // `all` is sent as no filter at all, not as a word the endpoint does not know.
      state: TABS.some((entry) => entry.value === state) && state !== "all" ? (state as AdjustmentState) : undefined,
    })
  }, [])

  return (
    <>
      <ServerTable
        title="Adjustments"
        description="Corrections to this branch's shelf, each with the reason it was made and the person who answered it. A correction raised by someone who cannot approve waits here until someone who can reads its lines and decides."
        searchable={false}
        columns={columns}
        fetcher={fetchAdjustments}
        pageSize={20}
        reloadKey={reloadKey}
        emptyMessage="Nothing here. A correction is filed when a shelf count disagrees with the book — use Raise a correction."
        action={<AdjustmentForm onSaved={reload} />}
        tabs={TABS}
        activeTab={tab}
        onTabChange={setTab}
        filters={tab === "all" ? undefined : { state: tab }}
        onView={(row) => setOpenId(row.id)}
      />
      {openId && (
        <AdjustmentDetailDialog
          key={openId}
          adjustmentId={openId}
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
