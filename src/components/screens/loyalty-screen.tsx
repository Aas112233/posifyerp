"use client"

// /loyalty — the points register, on /api/v1/loyalty.
//
// A movement here is a person deciding, because nothing else can: the per-item lever exists on the product
// form (`loyalty_mode` + points per unit) but the shop-wide rate that would award points on a sale has never
// been set — the `settings` table that holds it is empty. Awarding on a guess, or reading "default" as zero,
// would both hand out or withhold value invisibly. docs/loyalty.md
//
// WHY EVERY FIELD IS EXPLICIT
//   The points box is signed and the operator types the sign. Deriving it from the chosen kind would hide a
//   subtraction behind a label, and the ledger row is the thing a shop argues about later: it should read the
//   way the decision was made.

import * as React from "react"
import { toast } from "sonner"
import { AlertCircleIcon, Loader2Icon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { DIALOG_HEIGHTS, DIALOG_SIZES } from "@/components/shared/dialog-sizes"
import { ServerTable, type ServerColumn } from "@/components/shared/server-table"
import { StatusBadge } from "@/components/shared/status-badge"
import type { PageParams } from "@/lib/api/use-server-page"
import { useIdempotencyKey } from "@/lib/api/use-idempotency-key"
import {
  ENTRY_LABEL,
  getLoyaltyMember,
  listLoyaltyMembers,
  recordLoyaltyMovement,
  type LoyaltyKind,
  type LoyaltyMember,
  type LoyaltyMemberDetail,
} from "@/lib/api/loyalty"

const TABS: { value: string; label: string }[] = [
  { value: "all", label: "Everyone" },
  { value: "holding", label: "Holding points" },
  { value: "empty", label: "Nothing yet" },
]

const KIND_LABEL: Record<LoyaltyKind, string> = {
  earn: "Award points",
  redeem: "Redeem points",
  adjustment: "Correct the balance",
}

const columns: ServerColumn<LoyaltyMember>[] = [
  {
    key: "name",
    header: "Member",
    cell: (row) => (
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="truncate text-sm font-medium">{row.name}</span>
        <span className="truncate text-xs text-muted-foreground">{row.phone ?? "no phone on file"}</span>
      </span>
    ),
  },
  {
    key: "points",
    header: "Points",
    align: "right",
    className: "font-medium tabular-nums",
    cell: (row) => `${row.points}`,
  },
  {
    key: "lastMovementAt",
    header: "Last movement",
    cell: (row) =>
      row.lastMovementAt ? (
        <span className="whitespace-nowrap text-sm">{new Date(row.lastMovementAt).toLocaleString()}</span>
      ) : (
        <span className="text-muted-foreground">never moved</span>
      ),
  },
  {
    key: "openedOn",
    header: "On the book since",
    cell: (row) => <span className="whitespace-nowrap text-sm">{row.openedOn}</span>,
  },
]

function MemberDetail({
  memberId,
  open,
  onOpenChange,
  onChanged,
}: {
  memberId: string | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onChanged?: () => void
}) {
  const [load, setLoad] = React.useState<{ id: string; member: LoyaltyMemberDetail | null; error: string | null } | null>(null)
  const [kind, setKind] = React.useState<LoyaltyKind>("earn")
  const [points, setPoints] = React.useState("")
  const [reason, setReason] = React.useState("")
  const [busy, setBusy] = React.useState(false)
  const [refusal, setRefusal] = React.useState<string | null>(null)

  React.useEffect(() => {
    if (!open || !memberId) return
    let cancelled = false
    getLoyaltyMember(memberId)
      .then((member) => {
        if (!cancelled) setLoad({ id: memberId, member, error: null })
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          setLoad({ id: memberId, member: null, error: cause instanceof Error ? cause.message : "That member could not be read." })
        }
      })
    return () => {
      cancelled = true
    }
  }, [open, memberId])

  const member = load?.id === memberId ? load.member : null
  const loading = open && Boolean(memberId) && !member && !load?.error

  // One key per dialog opening, so a retry of a movement that seemed to fail is the same movement rather than
  // a second one. The ledger cannot undo a duplicate; this can.
  const key = useIdempotencyKey("loyalty-movement")

  const whole = /^[+-]?\d{1,9}$/.test(points.trim()) && Number(points) !== 0
  const signMatches =
    (kind !== "earn" || Number(points) > 0) && (kind !== "redeem" || Number(points) < 0)
  const ready = whole && signMatches && reason.trim().length >= 3

  async function submit() {
    if (!member) return
    setBusy(true)
    setRefusal(null)
    try {
      const fresh = await recordLoyaltyMovement(
        { customerId: member.id, kind, points: points.trim(), reason: reason.trim() },
        key.current,
      )
      key.rotate()
      setPoints("")
      setReason("")
      setLoad({ id: member.id, member: fresh, error: null })
      toast.success("Points recorded")
      onChanged?.()
    } catch (cause) {
      setRefusal(cause instanceof Error ? cause.message : "The movement was not recorded.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={`overflow-y-auto ${DIALOG_HEIGHTS.document} ${DIALOG_SIZES.document}`}>
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">
            <span>{member?.name ?? "…"}</span>
            {member?.drift && <StatusBadge status="error" />}
          </DialogTitle>
          <DialogDescription>
            {member
              ? `${member.points} points · ${member.entries.length} movement${member.entries.length === 1 ? "" : "s"} on record · ${member.phone ?? "no phone"}`
              : "Reading the member and their ledger."}
          </DialogDescription>
        </DialogHeader>

        {load?.error && (
          <p className="flex items-start gap-2 text-sm text-destructive">
            <AlertCircleIcon className="mt-0.5 size-4 shrink-0" /> {load.error}
          </p>
        )}
        {loading && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2Icon className="size-4 animate-spin" /> Reading this member…
          </p>
        )}

        {member?.drift && (
          <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
            The member shows {member.points} points but their entries add up to {member.ledgerPoints}. The ledger
            is the record and nothing here can change it, so this needs a correction, not a retype.
          </p>
        )}

        {member && (
          <>
            <div className="grid gap-2 rounded-lg border bg-muted/40 px-3 py-3">
              <p className="text-sm font-medium">Record a movement</p>
              <Select value={kind} onValueChange={(next) => setKind(next as LoyaltyKind)}>
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="What is happening" />
                </SelectTrigger>
                <SelectContent>
                  {(Object.keys(KIND_LABEL) as LoyaltyKind[]).map((option) => (
                    <SelectItem key={option} value={option}>
                      {KIND_LABEL[option]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <div className="grid gap-2 sm:grid-cols-2">
                <Input
                  value={points}
                  onChange={(event) => setPoints(event.target.value)}
                  placeholder="Points, signed: 100 or -200"
                  aria-label="Points"
                />
                <Input
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  placeholder="What it was for"
                  aria-label="Reason"
                />
              </div>
              <p className="text-xs text-muted-foreground">
                Type the sign yourself: a redemption is <span className="font-medium">-200</span>, an award is{" "}
                <span className="font-medium">200</span>. The ledger row keeps whichever you wrote, and a
                movement that would take the balance below zero is refused with the figure the member holds.
              </p>
              <Button type="button" size="sm" disabled={busy || !ready} onClick={() => void submit()}>
                {busy && <Loader2Icon className="size-4 animate-spin" />}
                {KIND_LABEL[kind]}
              </Button>
            </div>

            {refusal && (
              <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
                {refusal}
              </p>
            )}

            <div className="rounded-lg border">
              <div className="grid grid-cols-[9rem_minmax(0,1fr)_5rem_5rem] gap-2 border-b px-3 py-2 text-xs uppercase tracking-wide text-muted-foreground">
                <span>Movement</span>
                <span>Why</span>
                <span className="text-right">Points</span>
                <span className="text-right">Balance</span>
              </div>
              {member.entries.map((entry) => (
                <div key={entry.id} className="grid grid-cols-[9rem_minmax(0,1fr)_5rem_5rem] gap-2 border-b px-3 py-2 last:border-b-0">
                  <span className="text-sm">{ENTRY_LABEL[entry.kind] ?? entry.kind}</span>
                  <span className="min-w-0 text-xs text-muted-foreground">
                    <span className="block truncate">{entry.reason ?? "—"}</span>
                    <span className="block truncate">
                      {new Date(entry.occurredAt).toLocaleString()} · {entry.actorName}
                      {entry.saleId ? " · from a sale" : ""}
                    </span>
                  </span>
                  <span className={`text-right text-sm tabular-nums ${entry.points < 0 ? "text-destructive" : ""}`}>
                    {entry.points > 0 ? `+${entry.points}` : `${entry.points}`}
                  </span>
                  <span className="text-right text-sm tabular-nums">{entry.pointsAfter}</span>
                </div>
              ))}
              {member.entries.length === 0 && (
                <p className="px-3 py-4 text-sm text-muted-foreground">
                  No movements yet. This programme has not given anybody a point — nothing on a sale does it
                  either, until the shop sets an earn rate.
                </p>
              )}
              {member.entriesTruncated && (
                <p className="px-3 py-2 text-xs text-muted-foreground">
                  Showing the most recent {member.entries.length} movements; the older ones are still in the ledger.
                </p>
              )}
            </div>
          </>
        )}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function LoyaltyScreen() {
  const [tab, setTab] = React.useState<string>("all")
  const [openId, setOpenId] = React.useState<string | null>(null)
  const [reloadKey, setReloadKey] = React.useState(0)
  const reload = () => setReloadKey((current) => current + 1)

  const fetchMembers = React.useCallback(
    (params: PageParams) =>
      listLoyaltyMembers({
        q: params.q,
        limit: params.limit,
        cursor: params.cursor,
        state: params.filters?.state as "holding" | "empty" | undefined,
      }),
    [],
  )

  return (
    <>
      <ServerTable
        title="Loyalty"
        description="Who is on the customer book and what the shop owes them in points. Every movement is written down with a reason, and the ledger behind a member cannot be edited — a correction is a second, opposite movement, never a fix to the first. Points are not awarded by the till yet: that needs the shop to state its rate, and until it does, giving points is a decision a person makes here."
        searchPlaceholder="Member name or phone…"
        columns={columns}
        fetcher={fetchMembers}
        pageSize={20}
        reloadKey={reloadKey}
        tabs={TABS}
        activeTab={tab}
        onTabChange={setTab}
        filters={tab === "all" ? undefined : { state: tab }}
        emptyMessage="No members in this bucket. The customer book is where members come from — /customers."
        onView={(row) => setOpenId(row.id)}
        rowLabel={(row) => `${row.name} holding ${row.points} points`}
      />
      <MemberDetail
        memberId={openId}
        open={openId !== null}
        onOpenChange={(next) => {
          if (!next) setOpenId(null)
        }}
        onChanged={reload}
      />
    </>
  )
}
