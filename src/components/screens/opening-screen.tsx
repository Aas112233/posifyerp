"use client"

// Opening stock: the first quantity this branch ever records for ONE product.
//
// WHY THIS SCREEN IS AS MUCH A SENTENCE AS A FORM
//   `POST /api/v1/inventory/opening` refuses the moment `stock_levels` holds a row for that
//   product here, and a branch that has been trading holds plenty. The refusal is the point: after
//   the first entry every quantity change is an adjustment, and an adjustment carries a reason and
//   an approver because "we found forty more" is a claim somebody signs. An "opening" typed over a
//   trading shelf is the same change with no paper behind it, so the screen keeps the route's own
//   sentence on screen instead of dissolving it into a toast — and it never writes a movement
//   directly, and never loops the route over a sheet, to make a refusal look like a batch result.
//
// WHY ONE PRODUCT PER SAVE
//   The route is one product per call. A loop over twenty products would report twenty refusals the
//   operator cannot act on, and a partial "done" for a sheet the server refused line by line.
//
// WHY THE QUANTITY STAYS THE OPERATOR'S OWN TEXT
//   `numeric(14,3)` counts, and the shared `parsePositiveStockLines` reads the characters only at
//   submit: it refuses a fourth decimal here, before the column can round it, and names the product
//   in the sentence. Reusing the stock-line parser means the opening cannot accept a quantity the
//   transfer and adjustment forms would reject.
//
// WHY THE LIST BELOW IS THE LEDGER, NOT A TABLE OF ITS OWN
//   `stock_movements` is where an opening actually lives: type `opening`, one reference, the actor
//   on the row. Listing the movement is the only read that proves the entry happened, and
//   `GET /api/v1/inventory/movements?type=opening` answers it as a keyset page scoped to the
//   session's branch — so nothing here loads a table.

import * as React from "react"
import { AlertCircleIcon, CheckCircle2Icon, Loader2Icon } from "lucide-react"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { ServerTable, type ServerColumn } from "@/components/shared/server-table"
import {
  StockProductSearch,
  lineFromProduct,
  parsePositiveStockLines,
  type StockDraftLine,
} from "@/components/forms/stock-lines"
import { ApiClientError, newIdempotencyKey } from "@/lib/api/client"
import { listMovements, setOpeningStock, type MovementRow } from "@/lib/api/inventory"
import type { PageParams } from "@/lib/api/use-server-page"
import { formatDayLabel, formatQuantityString } from "@/lib/utils"

/** What the route answered, kept until the operator records the next product. */
type Recorded = {
  productName: string
  quantity: string
  unitLabel: string
  /** Base units, as the route's decimal string. */
  onHand: string
  reference: string
}

/** A refusal in the server's own words, with the two facts that make it actionable. */
type Refusal = { message: string; code: string; status: number }

function OpeningForm({ onRecorded }: { onRecorded: () => void }) {
  const [line, setLine] = React.useState<StockDraftLine | null>(null)
  const [problem, setProblem] = React.useState<string | null>(null)
  const [refusal, setRefusal] = React.useState<Refusal | null>(null)
  const [recorded, setRecorded] = React.useState<Recorded | null>(null)
  const [busy, setBusy] = React.useState(false)

  // One key per distinct intent. A submit that failed on the network may be retried, and the route
  // claims the key in a primary key — reusing it makes the retry a no-op instead of a second opening.
  // Changing the product, the unit or the quantity is a different intent, so it mints a new key.
  const intent = React.useRef<{ signature: string; key: string } | null>(null)

  const unitLabel = line
    ? line.unitId
      ? `${line.units.find((unit) => unit.unitId === line.unitId)?.name ?? "Pack"} ×${
          line.units.find((unit) => unit.unitId === line.unitId)?.fraction ?? "?"
        }`
      : (line.baseUnitName ?? "base unit")
    : ""

  function pick(product: Parameters<typeof lineFromProduct>[0]) {
    setLine(lineFromProduct(product))
    setProblem(null)
    setRefusal(null)
    setRecorded(null)
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!line || busy) return

    setProblem(null)
    setRefusal(null)
    setRecorded(null)

    let parsed
    try {
      parsed = parsePositiveStockLines([line])[0]
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "That quantity cannot be read.")
      return
    }

    const signature = `${line.productId}|${line.unitId}|${line.quantity}`
    if (intent.current?.signature !== signature) {
      intent.current = { signature, key: newIdempotencyKey("opening") }
    }

    setBusy(true)
    try {
      const answer = await setOpeningStock(
        { productId: parsed.productId, quantity: parsed.quantity, unitId: parsed.unitId },
        intent.current.key,
      )
      setRecorded({
        productName: line.productName,
        quantity: line.quantity,
        unitLabel,
        onHand: answer.onHand,
        reference: answer.reference,
      })
      // The product now has a stock row, so a second submit for it could only be refused. Clearing
      // the line makes the next entry start at the picker rather than at a repeat of this one.
      setLine(null)
      intent.current = null
      onRecorded()
    } catch (error) {
      if (error instanceof ApiClientError) {
        setRefusal({ message: error.message, code: error.code, status: error.status })
      } else {
        setRefusal({
          message: error instanceof Error ? error.message : "The opening was not recorded.",
          code: "UNKNOWN",
          status: 0,
        })
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Record one product&rsquo;s opening</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-4">
        <p className="max-w-3xl text-sm leading-relaxed text-muted-foreground">
          This writes the first quantity this branch has ever held of one product. The route accepts
          it only while no stock record exists for that product here: once a shelf trades, a change
          in quantity is an adjustment, which needs a reason and an approver so the correction can be
          read back later. So a refusal below is the rule working, not a form failing — the same
          number entered as an opening after trading would be an unexplained change wearing the word
          &ldquo;opening&rdquo;.
        </p>

        {!line ? (
          <StockProductSearch
            onPick={pick}
            placeholder="Find the product — name, SKU or barcode…"
          />
        ) : (
          <form onSubmit={submit} className="grid gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2">
              <span className="flex min-w-0 flex-col">
                <span className="truncate text-sm font-medium">{line.productName}</span>
                <span className="truncate font-mono text-xs text-muted-foreground">{line.sku}</span>
              </span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setLine(null)
                  setProblem(null)
                }}
              >
                Choose another
              </Button>
            </div>

            <div className="grid max-w-2xl gap-3 sm:grid-cols-[minmax(0,1fr)_10rem_auto]">
              <label className="grid gap-1">
                <span className="text-xs uppercase tracking-wide text-muted-foreground">Unit</span>
                <Select
                  items={[
                    { value: "", label: line.baseUnitName ?? "Base unit" },
                    ...line.units.map((unit) => ({ value: unit.unitId, label: `${unit.name} ×${unit.fraction}` })),
                  ]}
                  value={line.unitId || null}
                  onValueChange={(value) => setLine({ ...line, unitId: String(value ?? "") })}
                >
                  <SelectTrigger size="sm" className="w-full" aria-label={`Unit for ${line.productName}`}>
                    <SelectValue placeholder={line.baseUnitName ?? "Base unit"} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="">{line.baseUnitName ?? "Base unit"}</SelectItem>
                    {line.units.map((unit) => (
                      <SelectItem key={unit.unitId} value={unit.unitId}>
                        {`${unit.name} ×${unit.fraction}`}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </label>

              <label className="grid gap-1">
                <span className="text-xs uppercase tracking-wide text-muted-foreground">Quantity</span>
                <Input
                  value={line.quantity}
                  onChange={(event) => setLine({ ...line, quantity: event.target.value })}
                  inputMode="decimal"
                  className="h-8 tabular-nums"
                  aria-label={`Opening quantity of ${line.productName}`}
                />
              </label>

              <div className="flex items-end">
                <Button type="submit" disabled={busy}>
                  {busy && <Loader2Icon className="animate-spin" />}
                  Record opening
                </Button>
              </div>
            </div>

            <p className="text-xs leading-relaxed text-muted-foreground">
              {`The picker saw ${formatQuantityString(line.onHand)} ${
                line.baseUnitName ?? "base units"
              } on hand at this branch. `}
              {Number(line.onHand) !== 0
                ? "That means a stock record already exists here, so expect the route to refuse — an adjustment is the correction."
                : "Zero does not prove no record exists; only the route can answer that."}
            </p>

            {problem && <p className="text-sm text-destructive">{problem}</p>}
          </form>
        )}

        {recorded && (
          <Alert>
            <CheckCircle2Icon />
            <AlertTitle>Recorded</AlertTitle>
            <AlertDescription>
              <span className="block">
                {`${recorded.productName} — ${recorded.quantity} ${recorded.unitLabel}. The route answered on hand `}
                <span className="font-medium tabular-nums">{formatQuantityString(recorded.onHand)}</span>
                {` base units under reference `}
                <span className="font-mono">{recorded.reference}</span>.
              </span>
              <span className="mt-1 block text-xs text-muted-foreground">
                That reference is the ledger row this entry wrote; it is the first row of the list below.
              </span>
            </AlertDescription>
          </Alert>
        )}

        {refusal && (
          <Alert variant="destructive">
            <AlertCircleIcon />
            <AlertTitle>The server refused this opening</AlertTitle>
            <AlertDescription>
              <span className="block">{refusal.message}</span>
              <span className="mt-1 block text-xs">
                {refusal.code}
                {refusal.status ? ` · HTTP ${refusal.status}` : ""}
              </span>
            </AlertDescription>
          </Alert>
        )}
      </CardContent>
    </Card>
  )
}

const columns: ServerColumn<MovementRow>[] = [
  {
    key: "product",
    header: "Product",
    cell: (row) => (
      <span className="flex min-w-0 flex-col">
        <span className="truncate font-medium">{row.productName}</span>
        <span className="truncate font-mono text-xs text-muted-foreground">{row.sku}</span>
      </span>
    ),
  },
  {
    key: "quantity",
    header: "Base units",
    align: "right",
    // The ledger's quantity is SIGNED base units and arrives as a decimal string; the screen reads
    // it rather than applying a sign of its own, so a negative row would show as one.
    cell: (row) => <span className="font-medium tabular-nums">{formatQuantityString(row.quantity)}</span>,
  },
  {
    key: "reference",
    header: "Reference",
    cell: (row) => (
      <span className="flex min-w-0 flex-col">
        <span className="truncate font-mono text-sm">{row.reference ?? "—"}</span>
        {row.note && <span className="truncate text-xs text-muted-foreground">{row.note}</span>}
      </span>
    ),
  },
  {
    key: "actor",
    header: "Recorded by",
    cell: (row) => (
      <span className="flex min-w-0 flex-col">
        <span className="truncate text-sm">{row.staffName ?? "—"}</span>
        <span className="text-xs text-muted-foreground">{`on ${formatDayLabel(row.occurredAt.slice(0, 10))}`}</span>
      </span>
    ),
  },
]

export function OpeningScreen() {
  const [reloadKey, setReloadKey] = React.useState(0)

  // `type: "opening"` is a real `movement_type` value in the contract, so the list is the ledger's
  // own answer rather than a second record of what this screen believes it wrote.
  const fetchOpenings = React.useCallback(
    (params: PageParams) => listMovements({ type: "opening", cursor: params.cursor, limit: params.limit }),
    [],
  )

  return (
    <ServerTable<MovementRow>
      title="Opening stock"
      description="The first quantity this branch recorded for a product, as the stock ledger carries it — one product per entry, each under its own reference."
      searchable={false}
      hideActions
      columns={columns}
      fetcher={fetchOpenings}
      pageSize={20}
      reloadKey={reloadKey}
      summary={<OpeningForm onRecorded={() => setReloadKey((key) => key + 1)} />}
      emptyMessage="No opening entries at this branch yet. The form above writes the first one; nothing else may."
    />
  )
}
