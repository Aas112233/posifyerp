"use client"

// One gift card: what is on it, why, and the three moves the shop is allowed to make.
//
// WHY BOTH BALANCES ARE ON SCREEN
//   `gift_cards.balance` is what the till spends; `gift_card_entries` is the history it came from, and the
//   entries table cannot be updated or deleted at all (a trigger refuses both). When the two disagree the
//   ledger is the truth, so the disagreement is printed rather than reconciled away. It should never appear —
//   every write here updates the balance and records the resulting figure in one transaction — which is exactly
//   why it is worth showing: a silent bug in some future writer would otherwise surface first as a customer
//   complaint about a balance.
//
// WHY THERE IS NO "VOID" BUTTON
//   The value on a card is money the shop owes. Removing it has to say where it went — cash out of a drawer, a
//   write-off to income, a credit on the account — and each answer lands somewhere different, one of those
//   places being a ledger this app cannot post to yet. Freezing is offered because it is reversible and
//   destroys nothing.

import * as React from "react"
import { toast } from "sonner"
import { AlertCircleIcon, Loader2Icon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { DIALOG_HEIGHTS, DIALOG_SIZES } from "@/components/shared/dialog-sizes"
import { StatusBadge } from "@/components/shared/status-badge"
import { formatMoneyString } from "@/lib/utils"
import { newIdempotencyKey } from "@/lib/api/client"
import {
  adjustGiftCard,
  ENTRY_LABEL,
  getGiftCard,
  setGiftCardActive,
  topUpGiftCard,
  type GiftCard,
} from "@/lib/api/gift-cards"

export function GiftCardDetail({
  cardId,
  open,
  onOpenChange,
  onChanged,
}: {
  cardId: string | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onChanged?: () => void
}) {
  const [load, setLoad] = React.useState<{ id: string; card: GiftCard | null; error: string | null } | null>(null)
  const [amount, setAmount] = React.useState("")
  const [note, setNote] = React.useState("")
  const [busy, setBusy] = React.useState<string | null>(null)
  const [refusal, setRefusal] = React.useState<string | null>(null)

  React.useEffect(() => {
    if (!open || !cardId) return
    let cancelled = false
    getGiftCard(cardId)
      .then((card) => {
        if (!cancelled) setLoad({ id: cardId, card, error: null })
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          setLoad({ id: cardId, card: null, error: cause instanceof Error ? cause.message : "That card could not be read." })
        }
      })
    return () => {
      cancelled = true
    }
  }, [open, cardId])

  const card = load?.id === cardId ? load.card : null
  const loading = open && Boolean(cardId) && !card && !load?.error

  async function run(label: string, call: (key: string) => Promise<GiftCard>) {
    if (!card) return
    setBusy(label)
    setRefusal(null)
    try {
      await call(newIdempotencyKey("gift-card"))
    } catch (cause) {
      setRefusal(cause instanceof Error ? cause.message : "The card was not changed.")
      setBusy(null)
      return
    }
    setBusy(null)
    setAmount("")
    setNote("")
    toast.success("Card updated")
    onChanged?.()
    // The dialog is the balance, so it reloads rather than closing: the operator reads the new figure.
    const fresh = await getGiftCard(card.id)
    setLoad({ id: card.id, card: fresh, error: null })
  }

  const positive = /^\d{1,11}(\.\d{1,2})?$/.test(amount.trim()) && Number(amount) > 0
  const signed = /^[+-]?\d{1,11}(\.\d{1,2})?$/.test(amount.trim()) && Number(amount) !== 0

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={`overflow-y-auto ${DIALOG_HEIGHTS.document} ${DIALOG_SIZES.document}`}>
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">
            <span className="font-mono">{card?.code ?? "…"}</span>
            {card && <StatusBadge status={card.active ? "active" : "frozen"} />}
            {card?.drift && <StatusBadge status="error" />}
          </DialogTitle>
          <DialogDescription>
            {card
              ? `${formatMoneyString(card.balance)} outstanding · ${card.customerName ?? "no customer attached"} · issued ${card.openedOn}`
              : "Reading the card and its ledger."}
          </DialogDescription>
        </DialogHeader>

        {load?.error && (
          <p className="flex items-start gap-2 text-sm text-destructive">
            <AlertCircleIcon className="mt-0.5 size-4 shrink-0" /> {load.error}
          </p>
        )}
        {loading && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2Icon className="size-4 animate-spin" /> Reading this card…
          </p>
        )}

        {card?.drift && (
          <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
            The card holds {formatMoneyString(card.balance)} but its entries add up to{" "}
            {formatMoneyString(card.ledgerBalance)}. The ledger is the record — nothing here can change it — so
            this needs a correction, not a retype.
          </p>
        )}

        {card && (
          <>
            <div className="grid gap-2 rounded-lg border bg-muted/40 px-3 py-3">
              <p className="text-sm font-medium">Move value on this card</p>
              <div className="grid gap-2 sm:grid-cols-2">
                <Input
                  value={amount}
                  onChange={(event) => setAmount(event.target.value)}
                  placeholder="Amount, e.g. 25.00 or -10.00"
                   aria-label="Amount"
                />
                <Input
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                  placeholder="Reason (needed for a correction)"
                   aria-label="Reason"
                />
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  disabled={busy !== null || !positive}
                  onClick={() => void run("top-up", (key) => topUpGiftCard(card.id, amount.trim(), note.trim(), key))}
                >
                  {busy === "top-up" && <Loader2Icon className="size-4 animate-spin" />} Top up
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy !== null || !signed || note.trim().length < 3}
                  onClick={() => void run("adjust", (key) => adjustGiftCard(card.id, amount.trim(), note.trim(), key))}
                >
                  {busy === "adjust" && <Loader2Icon className="size-4 animate-spin" />} Correct with a reason
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy !== null}
                  onClick={() =>
                    void run("freeze", (key) => setGiftCardActive(card.id, !card.active, key))
                  }
                >
                  {busy === "freeze" && <Loader2Icon className="size-4 animate-spin" />}
                  {card.active ? "Freeze the card" : "Unfreeze the card"}
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                Freezing stops the card being spent at any till and keeps the balance; it is reversible. Writing
                the remaining value off is not offered, because that answer belongs to the ledger this app cannot
                post to yet.
              </p>
            </div>

            {refusal && (
              <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
                {refusal}
              </p>
            )}

            <div className="rounded-lg border">
              <div className="grid grid-cols-[7rem_minmax(0,1fr)_6rem_6rem] gap-2 border-b px-3 py-2 text-xs uppercase tracking-wide text-muted-foreground">
                <span>Movement</span>
                <span>Why</span>
                <span className="text-right">Amount</span>
                <span className="text-right">Balance</span>
              </div>
              {card.entries.map((entry) => (
                <div key={entry.id} className="grid grid-cols-[7rem_minmax(0,1fr)_6rem_6rem] gap-2 border-b px-3 py-2 last:border-b-0">
                  <span className="text-sm">{ENTRY_LABEL[entry.kind] ?? entry.kind}</span>
                  <span className="min-w-0 text-xs text-muted-foreground">
                    <span className="block truncate">{entry.reason ?? "—"}</span>
                    <span className="block truncate">
                      {new Date(entry.occurredAt).toLocaleString()} · {entry.actorName}
                    </span>
                  </span>
                  <span className={`text-right text-sm tabular-nums ${Number(entry.amount) < 0 ? "text-destructive" : ""}`}>
                    {formatMoneyString(entry.amount)}
                  </span>
                  <span className="text-right text-sm tabular-nums">{formatMoneyString(entry.balanceAfter)}</span>
                </div>
              ))}
              {card.entries.length === 0 && (
                <p className="px-3 py-4 text-sm text-muted-foreground">This card has no entries at all.</p>
              )}
              {card.entriesTruncated && (
                <p className="px-3 py-2 text-xs text-muted-foreground">
                  Showing the most recent {card.entries.length} movements; older ones are still in the ledger.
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
