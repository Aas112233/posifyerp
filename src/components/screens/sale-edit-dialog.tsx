"use client"

// Editing a posted receipt — what is still correctable, and what is deliberately locked.
//
// WHY MONEY IS NOT ON THIS FORM
//   Lines, prices, discounts, tax and tenders are the legal document the customer is holding.
//   Editing them in place would leave the paper and the book disagreeing with no stock
//   movement, no drawer entry and no reversal trail. A wrong amount is corrected by voiding
//   the receipt and ringing a new one; goods coming back are a return. So this dialog edits
//   only attribution: who the sale belongs to and which trading day it lands on.
//
// WHY THE DAY IS GATED
//   Moving the trading day changes which day's books the sale sits in. The server requires
//   `sales.backdate` and an open accounting period for that move; `canBackdate` only hides
//   the control before the call — the server's refusal is the rule.

import * as React from "react"
import { AlertCircleIcon, Loader2Icon, SearchIcon, XIcon } from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { DIALOG_HEIGHTS, DIALOG_SIZES } from "@/components/shared/dialog-sizes"
import { localDay } from "@/lib/dates"
import { searchCustomers, type CustomerSummary } from "@/lib/api/customers"
import { getSale, updateSale, type SaleDetail } from "@/lib/api/sales"
import { cn, formatMoneyString } from "@/lib/utils"

type PickedCustomer = { id: string; name: string; phone: string | null }

export function SaleEditDialog({
  saleId,
  open,
  onOpenChange,
  canBackdate,
  onSaved,
}: {
  saleId: string | null
  open: boolean
  onOpenChange: (open: boolean) => void
  canBackdate: boolean
  onSaved?: () => void
}) {
  const [load, setLoad] = React.useState<{
    id: string
    detail: SaleDetail | null
    error: string | null
  } | null>(null)
  const [customer, setCustomer] = React.useState<PickedCustomer | null>(null)
  const [term, setTerm] = React.useState("")
  const [results, setResults] = React.useState<CustomerSummary[]>([])
  const [saleOn, setSaleOn] = React.useState("")
  const [reason, setReason] = React.useState("")
  // This dialog is only mounted after a click on Edit (never during prerender), so reading the
  // shop's clock in the initializer cannot become a value baked into a static page.
  const [today] = React.useState(() => localDay())
  const [busy, setBusy] = React.useState(false)
  const [refusal, setRefusal] = React.useState<string | null>(null)

  // The parent keys this dialog by sale id, so state starts fresh for each receipt and the
  // effect only has to load the stored values (asynchronously, never as synchronous resets).
  React.useEffect(() => {
    if (!open || !saleId) return
    let cancelled = false
    getSale(saleId)
      .then((detail) => {
        if (cancelled) return
        setLoad({ id: saleId, detail, error: null })
        setCustomer(
          detail.customerId
            ? { id: detail.customerId, name: detail.customerName ?? "Customer", phone: detail.customerPhone }
            : null,
        )
        setSaleOn(detail.saleOn)
        setReason(detail.backdateReason ?? "")
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          setLoad({
            id: saleId,
            detail: null,
            error: cause instanceof Error ? cause.message : "That receipt could not be read.",
          })
        }
      })
    return () => {
      cancelled = true
    }
  }, [open, saleId])

  // Customer search is the shared counter-style lookup: the register is the only source of
  // a customer id, so a name typed freehand can never be attached to a sale.
  React.useEffect(() => {
    const query = term.trim()
    if (query.length < 2) return
    let cancelled = false
    searchCustomers(query, 8)
      .then((rows) => {
        if (!cancelled) setResults(rows)
      })
      .catch(() => {
        if (!cancelled) setResults([])
      })
    return () => {
      cancelled = true
    }
  }, [term])

  const settled = load && load.id === saleId ? load : null
  const detail = settled?.detail ?? null
  const error = settled?.error ?? null
  const loading = Boolean(open && saleId) && !settled

  const customerChanged = detail !== null && (customer?.id ?? null) !== (detail.customerId ?? null)
  const dateChanged = detail !== null && saleOn !== detail.saleOn
  const stillBackdated = dateChanged && saleOn !== today
  const needsBackdateGrant = dateChanged && !canBackdate
  const needsReason = stillBackdated && reason.trim().length < 3
  const dirty = customerChanged || dateChanged
  const blocked = !detail || busy || !dirty || needsBackdateGrant || needsReason

  function pick(next: CustomerSummary) {
    setCustomer({ id: next.id, name: next.name, phone: next.phone })
    setTerm("")
    setResults([])
  }

  function clearCustomer() {
    setCustomer(null)
    setTerm("")
    setResults([])
  }

  async function submit() {
    if (!detail || blocked) return
    setBusy(true)
    setRefusal(null)
    const patch: { customerId?: string | null; saleOn?: string; backdateReason?: string } = {}
    if (customerChanged) patch.customerId = customer?.id ?? null
    if (dateChanged) {
      patch.saleOn = saleOn
      if (stillBackdated) patch.backdateReason = reason.trim()
    }
    try {
      await updateSale(detail.id, patch)
      toast.success(`Receipt ${detail.receiptNo} updated`)
      onSaved?.()
    } catch (cause) {
      // The server's sentence names what is missing (the back-date grant, the closed
      // period, the vanished customer) — keep it on screen rather than replacing it.
      setRefusal(cause instanceof Error ? cause.message : "The receipt was not changed.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={cn("overflow-y-auto", DIALOG_HEIGHTS.default, DIALOG_SIZES.default)}>
        <DialogHeader>
          <DialogTitle>Edit {detail ? `receipt ${detail.receiptNo}` : "receipt"}</DialogTitle>
          <DialogDescription>
            Correct who the sale belongs to or which trading day it lands on. Amounts, lines and tenders on a
            posted receipt stay as the customer&apos;s paper shows them.
          </DialogDescription>
        </DialogHeader>

        {loading && (
          <div className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
            <Loader2Icon className="size-4 animate-spin" />
            Reading the receipt…
          </div>
        )}

        {error && (
          <div className="flex items-start gap-3 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2">
            <AlertCircleIcon className="mt-0.5 size-4 shrink-0 text-destructive" />
            <p className="text-sm text-destructive">{error}</p>
          </div>
        )}

        {detail && (
          <div className="grid gap-4">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/30 px-3 py-2 text-sm">
              <span className="text-muted-foreground">
                Posted total <span className="font-medium text-foreground tabular-nums">{formatMoneyString(detail.total)}</span>{" "}
                — locked
              </span>
              <span className="text-xs text-muted-foreground">
                Wrong amount? Void the sale. Goods back? Record a return.
              </span>
            </div>

            <div className="grid gap-1.5">
              <span className="text-sm font-medium">Customer</span>
              {customer ? (
                <div className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2">
                  <span className="grid min-w-0">
                    <span className="truncate text-sm font-medium">{customer.name}</span>
                    <span className="truncate text-xs text-muted-foreground">
                      {customer.phone ?? "no phone on file"}
                    </span>
                  </span>
                  <Button type="button" variant="ghost" size="sm" onClick={clearCustomer}>
                    <XIcon className="size-4" />
                    Make walk-in
                  </Button>
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">
                  Walk-in sale — no customer attached. Search below to attach one.
                </p>
              )}

              <div className="relative mt-1">
                <SearchIcon className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={term}
                  onChange={(event) => {
                    const next = event.target.value
                    setTerm(next)
                    if (next.trim().length < 2) setResults([])
                  }}
                  placeholder="Search customer by name or phone…"
                  className="pl-8"
                  aria-label="Search the customer register"
                />
              </div>
              {results.length > 0 && (
                <div className="grid max-h-40 gap-1 overflow-y-auto rounded-lg border p-1">
                  {results.map((row) => (
                    <button
                      type="button"
                      key={row.id}
                      className="rounded-lg px-2 py-1 text-left text-sm hover:bg-muted"
                      onClick={() => pick(row)}
                    >
                      {row.name}
                      {row.phone ? <span className="text-xs text-muted-foreground"> · {row.phone}</span> : null}
                    </button>
                  ))}
                </div>
              )}
              {term.trim().length >= 2 && results.length === 0 && (
                <p className="text-xs text-muted-foreground">No customer matches that name or phone.</p>
              )}
            </div>

            <div className="grid gap-1.5">
              <label className="grid gap-1.5" htmlFor="sale-edit-day">
                <span className="text-sm font-medium">Trading day</span>
                <Input
                  id="sale-edit-day"
                  type="date"
                  value={saleOn}
                  max={today || undefined}
                  onChange={(event) => setSaleOn(event.target.value)}
                />
              </label>
              <p className="text-xs text-muted-foreground">
                Currently {detail.saleOn}. This decides which day&apos;s takings the receipt is counted in.
              </p>
              {dateChanged && (
                <p
                  className={cn(
                    "rounded-lg border px-3 py-2 text-xs",
                    needsBackdateGrant
                      ? "border-destructive/40 bg-destructive/5 text-destructive"
                      : "border-amber-500/40 bg-amber-500/5 text-amber-700 dark:text-amber-400",
                  )}
                >
                  {needsBackdateGrant
                    ? "Changing the trading day needs the back-date grant (sales.backdate). Ask a manager."
                    : stillBackdated
                      ? "This moves the receipt off today. The server checks that the target day sits in an open accounting period."
                      : "This moves the receipt to today, which clears the back-date stamp."}
                </p>
              )}
              {stillBackdated && (
                <label className="grid gap-1.5" htmlFor="sale-edit-reason">
                  <span className="text-sm font-medium">Why is it dated {saleOn}?</span>
                  <Textarea
                    id="sale-edit-reason"
                    value={reason}
                    onChange={(event) => setReason(event.target.value)}
                    placeholder="e.g. Rang on the 12th, keyed after midnight"
                    rows={2}
                  />
                </label>
              )}
            </div>

            {refusal && (
              <p className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
                <AlertCircleIcon className="mt-0.5 size-4 shrink-0" />
                {refusal}
              </p>
            )}
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} disabled={blocked}>
            {busy && <Loader2Icon className="size-4 animate-spin" />}
            {busy ? "Saving…" : "Save changes"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
