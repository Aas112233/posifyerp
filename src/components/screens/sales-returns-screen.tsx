"use client";

// Sales returns — the picker that turns a receipt into a refund the server agrees to.
//
// WHY THE SERVER OWNS EVERY FIGURE HERE
//   The request body carries sale-item ids and quantities, nothing else. `GET
//   /api/v1/sales/:id/returns` reports `returnable` per line — what has not already come back —
//   and the refund amount arrives only in the POST response, calculated from the stored line.
//   The per-line preview below is display arithmetic over the server's own strings; if it ever
//   disagrees with the settlement, the settlement is the truth and this screen is wrong.
//
// THE QUIET GUARD
//   Quantities cap at `returnable` while being typed, with both numbers named in the refusal
//   ("only N returnable"), because the moment to tell a cashier is before the customer argues,
//   not after the 422.
//
// IDEMPOTENCY
//   One key per intent: minted when the first quantity is touched, reused by every retry of
//   that submission, replaced only after a success. A return moves stock, the drawer and gift
//   balances — a doubled retry is the shop paying twice.

import * as React from "react";
import { useSearchParams } from "next/navigation";
import {
  AlertTriangleIcon,
  CheckCircle2Icon,
  HistoryIcon,
  ReceiptTextIcon,
  SearchIcon,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { StatusBadge } from "@/components/shared/status-badge";
import { ApiClientError, newIdempotencyKey } from "@/lib/api/client";
import {
  createReturn,
  getReturnable,
  listReturnableSales,
  type ReturnableLine,
  type ReturnableSale,
  type ReturnSettlement,
  type ReturnSummary,
  type SaleReturn,
} from "@/lib/api/returns";
import { formatMoneyString } from "@/lib/utils";
import { cn } from "@/lib/utils";

const SETTLEMENT_WHERE: Record<ReturnSettlement["where"], string> = {
  drawer: "back to the till drawer",
  gift_card: "back onto the gift card",
  outside_till: "outside the till — this shift never held that money",
};

/** A decimal string → whole units of the line's unit, for comparisons only. Not a money op. */
const qty = (decimal: string) => Number(decimal) || 0;

function message(error: unknown, fallback: string): string {
  return error instanceof ApiClientError ? error.message : fallback
}

export function SalesReturnsScreen() {
  // ---- Receipt lookup ------------------------------------------------------------------------
  // A receipt can arrive from the receipts screen's "Record return" action as `?receipt=…`, so
  // the operator lands on the paper in the customer's hand instead of retyping its number.
  // useSearchParams is client-only under `cacheComponents`, which is why page.tsx wraps this
  // screen in a Suspense boundary.
  const searchParams = useSearchParams()
  const [receiptQuery, setReceiptQuery] = React.useState(() => searchParams.get("receipt")?.trim() ?? "")
  const [statusFilter, setStatusFilter] = React.useState("")
  const [sales, setSales] = React.useState<ReturnableSale[]>([])
  const [nextCursor, setNextCursor] = React.useState<string | null>(null)
  const [listError, setListError] = React.useState<string | null>(null)
  const [listBusy, setListBusy] = React.useState(true)

  const load = React.useCallback(
    async (mode: "reset" | "more") => {
      setListBusy(true)
      setListError(null)
      try {
        const page = await listReturnableSales({
          status: statusFilter || undefined,
          receipt: receiptQuery.trim() ? receiptQuery.trim() : undefined,
          cursor: mode === "more" ? nextCursor : null,
          limit: 30,
        })
        setSales((current) => (mode === "more" ? [...current, ...page.rows] : page.rows))
        setNextCursor(page.nextCursor)
      } catch (error) {
        setListError(message(error, "The receipts could not be read."))
      } finally {
        setListBusy(false)
      }
    },
    [receiptQuery, statusFilter, nextCursor],
  )

  React.useEffect(() => {
    void load("reset")
    // The filter and the exact receipt are the only inputs; typing is debounced by Enter/search.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusFilter])

  // ---- The selected receipt -------------------------------------------------------------------
  const [selected, setSelected] = React.useState<ReturnableSale | null>(null)
  const [lines, setLines] = React.useState<ReturnableLine[]>([])
  const [history, setHistory] = React.useState<ReturnSummary[]>([])
  const [quantities, setQuantities] = React.useState<Record<string, string>>({})
  const [lineWarning, setLineWarning] = React.useState<string | null>(null)
  const [detailError, setDetailError] = React.useState<string | null>(null)

  // ---- The submission -------------------------------------------------------------------------
  const [reason, setReason] = React.useState("")
  const [restocked, setRestocked] = React.useState(true)
  const [intentKey, setIntentKey] = React.useState<string | null>(null)
  const [submitting, setSubmitting] = React.useState(false)
  const [submitError, setSubmitError] = React.useState<string | null>(null)
  const [done, setDone] = React.useState<SaleReturn | null>(null)

  async function openReceipt(sale: ReturnableSale) {
    setSelected(sale)
    setDone(null)
    setSubmitError(null)
    setQuantities({})
    setIntentKey(null)
    setReason("")
    setRestocked(true)
    await refreshDetail(sale.id)
  }

  async function refreshDetail(saleId: string) {
    setListBusy(false)
    setDetailError(null)
    try {
      const detail = await getReturnable(saleId)
      setLines(detail.lines)
      setHistory(detail.returns)
    } catch (error) {
      setDetailError(message(error, "That receipt could not be read."))
    }
  }

  function touchIntent() {
    // The first edit of an intent mints its key; a later retry reuses it.
    if (!intentKey) setIntentKey(newIdempotencyKey("return"))
  }

  function setQuantity(line: ReturnableLine, raw: string) {
    touchIntent()
    setLineWarning(null)
    const parsed = Number(raw)
    if (raw !== "" && (!Number.isFinite(parsed) || parsed < 0)) return
    const ceiling = qty(line.returnable)
    if (raw !== "" && parsed > ceiling) {
      // Both numbers, in words, while typing — not a 422 after the customer is watching.
      setLineWarning(
        `${line.name}: only ${ceiling} ${line.unitName} still returnable (${qty(line.quantity)} sold, ${qty(line.returned)} already back).`,
      )
      setQuantities((current) => ({ ...current, [line.saleItemId]: String(ceiling) }))
      return
    }
    setQuantities((current) => ({ ...current, [line.saleItemId]: raw }))
  }

  const chosen = lines
    .map((line) => ({ line, quantity: Number(quantities[line.saleItemId] ?? "0") }))
    .filter((entry) => entry.quantity > 0)
  const preview = chosen.reduce((sum, entry) => sum + entry.quantity * qty(entry.line.unitPrice), 0)

  async function submit() {
    if (!selected || chosen.length === 0 || submitting) return
    if (reason.trim().length < 3) {
      setSubmitError("Say why the goods are coming back — the return record needs it.")
      return
    }
    const key = intentKey ?? newIdempotencyKey("return")
    if (!intentKey) setIntentKey(key)
    setSubmitting(true)
    setSubmitError(null)
    try {
      const created = await createReturn(
        selected.id,
        {
          lines: chosen.map((entry) => ({ saleItemId: entry.line.saleItemId, quantity: entry.quantity })),
          reason: reason.trim(),
          restocked,
        },
        key,
      )
      setDone(created)
      setIntentKey(null)
      setQuantities({})
      setReason("")
      await refreshDetail(selected.id)
      void load("reset")
      toast.success(`${created.returnNo} recorded`)
    } catch (error) {
      // The basket stays: a 4xx wrote nothing, and the same key must be offered again rather
      // than minted fresh, so a dropped response cannot become two refunds.
      setSubmitError(message(error, "The return was refused. Nothing was moved."))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,26rem)_1fr]">
      {/* Receipt column */}
      <Card className="py-0">
        <CardHeader className="border-b py-3">
          <CardTitle className="text-base">Find the receipt</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-2 p-3">
          <div className="flex gap-2">
            <div className="relative flex-1">
              <SearchIcon className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={receiptQuery}
                onChange={(e) => setReceiptQuery(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && void load("reset")}
                placeholder="Receipt number, e.g. T1-50004"
                className="pl-8"
              />
            </div>
            <Button variant="outline" onClick={() => void load("reset")}>
              Search
            </Button>
          </div>
          <div className="flex flex-wrap gap-1.5 text-xs">
            {[
              ["", "All recent"],
              ["completed", "Completed"],
              ["part_returned", "Part-returned"],
              ["returned", "Fully returned"],
            ].map(([value, label]) => (
              <Button
                key={value || "all"}
                size="sm"
                variant={statusFilter === value ? "default" : "outline"}
                onClick={() => setStatusFilter(value)}
              >
                {label}
              </Button>
            ))}
          </div>

          {listError && <p className="text-xs text-destructive">{listError}</p>}
          {!listError && sales.length === 0 && !listBusy && (
            <p className="py-6 text-center text-sm text-muted-foreground">
              {receiptQuery ? `No receipt "${receiptQuery}" at this branch.` : "No sales to show."}
            </p>
          )}
          <ul className="grid max-h-[60vh] gap-1 overflow-y-auto">
            {sales.map((sale) => (
              <li key={sale.id}>
                <button
                  type="button"
                  onClick={() => void openReceipt(sale)}
                  className={cn(
                    "w-full rounded-lg border px-3 py-2 text-left text-sm hover:bg-muted/60",
                    selected?.id === sale.id && "border-primary bg-muted/60",
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-medium">{sale.receiptNo}</span>
                    <StatusBadge status={sale.status} />
                  </div>
                  <div className="mt-0.5 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span className="truncate">
                      {sale.saleOn} · {sale.customerName ?? "Walk-in"} · {sale.itemCount} line
                      {sale.itemCount === 1 ? "" : "s"}
                    </span>
                    <span className="tabular-nums font-medium">{formatMoneyString(sale.total)}</span>
                  </div>
                </button>
              </li>
            ))}
          </ul>
          {nextCursor && (
            <Button variant="outline" size="sm" onClick={() => void load("more")} disabled={listBusy}>
              {listBusy ? "Loading…" : "Earlier receipts"}
            </Button>
          )}
        </CardContent>
      </Card>

      {/* The picker */}
      {!selected ? (
        <Card className="grid place-items-center py-24 text-center">
          <CardContent className="flex flex-col items-center gap-2 text-muted-foreground">
            <ReceiptTextIcon className="size-8" />
            <p className="text-sm">Pick a receipt on the left. Its lines and what is still returnable load from the server.</p>
          </CardContent>
        </Card>
      ) : detailError ? (
        <Card className="py-8 text-center">
          <CardContent className="flex flex-col items-center gap-3">
            <AlertTriangleIcon className="size-8 text-destructive" />
            <p className="text-sm">{detailError}</p>
            <Button variant="outline" onClick={() => void refreshDetail(selected.id)}>
              Try again
            </Button>
          </CardContent>
        </Card>
      ) : (
        <Card className="py-0">
          <CardHeader className="flex flex-row items-center justify-between gap-2 border-b py-3">
            <CardTitle className="text-base">
              {selected.receiptNo}
              <span className="ml-2 text-xs font-normal text-muted-foreground">
                {selected.saleOn} · {selected.staffName ?? "—"}
              </span>
            </CardTitle>
            <Badge variant="secondary">{formatMoneyString(selected.total)} paid</Badge>
          </CardHeader>
          <CardContent className="p-0">
            {done ? (
              <div className="grid gap-2 p-4">
                <p className="flex items-center gap-2 text-sm font-medium text-green-600 dark:text-green-500">
                  <CheckCircle2Icon className="size-4" /> {done.returnNo} — refund {formatMoneyString(done.amount)} on {done.receiptNo}
                </p>
                <ul className="grid gap-1 text-xs text-muted-foreground">
                  {done.settlement.map((settlement, i) => (
                    <li key={i} className="flex justify-between gap-3">
                      <span>
                        {settlement.method} · {SETTLEMENT_WHERE[settlement.where]}
                      </span>
                      <span className="tabular-nums">{formatMoneyString(settlement.amount)}</span>
                    </li>
                  ))}
                  <li>
                    {done.restocked
                      ? "Stock went back on the shelf."
                      : "Stock was NOT restocked — the goods came back unusable."}
                  </li>
                </ul>
                <div>
                  <Button variant="outline" size="sm" onClick={() => setDone(null)}>
                    Return more from this receipt
                  </Button>
                </div>
              </div>
            ) : (
              <>
                <Table>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead>Item</TableHead>
                      <TableHead className="text-right">Sold</TableHead>
                      <TableHead className="text-right">Already back</TableHead>
                      <TableHead className="text-right">Returnable</TableHead>
                      <TableHead className="w-24 text-right">Qty back</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {lines.map((line) => (
                      <TableRow key={line.saleItemId}>
                        <TableCell className="max-w-[220px]">
                          <div className="truncate font-medium">{line.name}</div>
                          <div className="text-xs text-muted-foreground">
                            {line.sku ? `${line.sku} · ` : ""}
                            {formatMoneyString(line.unitPrice)} / {line.unitName}
                          </div>
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{qty(line.quantity)}</TableCell>
                        <TableCell className="text-right tabular-nums text-muted-foreground">{qty(line.returned)}</TableCell>
                        <TableCell className="text-right tabular-nums font-medium">
                          {qty(line.returnable) > 0 ? qty(line.returnable) : <span className="text-muted-foreground">—</span>}
                        </TableCell>
                        <TableCell className="text-right">
                          <Input
                            type="number"
                            min={0}
                            step="any"
                            className="h-8 w-20 text-right"
                            value={quantities[line.saleItemId] ?? ""}
                            disabled={qty(line.returnable) === 0}
                            onChange={(e) => setQuantity(line, e.target.value)}
                          />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>

                <div className="grid gap-3 border-t p-4">
                  {lineWarning && <p className="text-xs text-destructive">{lineWarning}</p>}
                  <div className="grid gap-3 sm:grid-cols-[1fr_auto_auto] sm:items-end">
                    <label className="grid gap-1.5">
                      <span className="text-sm font-medium">Reason</span>
                      <Input
                        value={reason}
                        onChange={(e) => {
                          touchIntent()
                          setReason(e.target.value)
                        }}
                        placeholder="Why the goods came back (goes on the record)"
                        maxLength={300}
                      />
                    </label>
                    <label className="flex items-center gap-2 pb-2 text-sm">
                      <Switch checked={restocked} onCheckedChange={(next) => { touchIntent(); setRestocked(next) }} />
                      Restock
                    </label>
                    <Button onClick={() => void submit()} disabled={chosen.length === 0 || submitting}>
                      {submitting
                        ? "Recording…"
                        : chosen.length === 0
                          ? "Select quantities"
                          : `Refund ${chosen.length} line${chosen.length === 1 ? "" : "s"} (~${preview.toFixed(2)})`}
                    </Button>
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    The (~) figure is a display preview from the stored line prices — the refund
                    itself is calculated by the server and named in the answer.
                  </p>
                  {submitError && <p className="text-xs text-destructive">{submitError}</p>}
                </div>
              </>
            )}

            {history.length > 0 && (
              <div className="border-t px-4 py-3">
                <p className="mb-1 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                  <HistoryIcon className="size-3.5" /> Returns on this receipt
                </p>
                <ul className="grid gap-1 text-xs">
                  {history.map((entry) => (
                    <li key={entry.id} className="flex flex-wrap justify-between gap-2">
                      <span className="font-mono">{entry.returnNo}</span>
                      <span className="min-w-0 flex-1 truncate px-2 text-muted-foreground">{entry.reason}</span>
                      <span className="tabular-nums">{formatMoneyString(entry.amount)}</span>
                      <span className={cn("ml-2", entry.restocked ? "text-muted-foreground" : "text-amber-600")}>
                        {entry.restocked ? "restocked" : "not restocked"}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  )
}
