"use client"

// The trial balance on /api/v1/trial-balance: one line per account with a balance as of a day, and the
// two columns that have to agree.
//
// Every figure is the server's. `debits`, `credits`, `balance` and the two grand totals arrive as decimal
// strings from one statement's aggregate, and `balanced` is that same statement's own answer — so the
// verdict cannot disagree with the rows printed beside it. This screen is deliberately not a list page:
// a trial balance is a whole-of-history sum by definition, and it is opened on purpose.

import * as React from "react"
import { AlertCircleIcon, Loader2Icon } from "lucide-react"

import { FilterSelect } from "@/components/shared/filter-select"
import { StatusBadge } from "@/components/shared/status-badge"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { getTrialBalance, type AccountType, type TrialBalance, type TrialBalanceRow } from "@/lib/api/accounting"
import { localDay } from "@/lib/dates"
import { formatMoneyString } from "@/lib/utils"

const TYPES: { value: string; label: string }[] = [
  { value: "asset", label: "Assets" },
  { value: "liability", label: "Liabilities" },
  { value: "equity", label: "Equity" },
  { value: "income", label: "Income" },
  { value: "expense", label: "Expenses" },
]

export function TrialBalanceScreen() {
  const today = localDay()
  const [asOf, setAsOf] = React.useState(today)
  const [type, setType] = React.useState("")
  const [statement, setStatement] = React.useState<TrialBalance | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState("")
  const [nonce, setNonce] = React.useState(0)

  React.useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    getTrialBalance({ asOf, type: (type || undefined) as AccountType | undefined }, { signal: controller.signal })
      .then((next) => {
        setStatement(next)
        setError("")
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return
        setStatement(null)
        setError(cause instanceof Error ? cause.message : "The trial balance could not be read.")
      })
      .finally(() => setLoading(false))
    return () => controller.abort()
  }, [asOf, type, nonce])

  const rows = statement?.rows ?? []

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="grid gap-1">
          <h1 className="text-lg font-semibold">Trial balance</h1>
          <p className="text-sm text-muted-foreground">
            Every account with a balance as of one day, and the two columns that must agree. Derived from the journal lines — the
            database stores no balance.
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex min-w-0 flex-col gap-1 text-[11px] font-medium text-muted-foreground">
            <label htmlFor="tb-asof">As of</label>
            <Input
              id="tb-asof"
              type="date"
              value={asOf}
              max={today}
              className="h-8 w-auto rounded-lg bg-card px-2 text-[12.5px]"
              onChange={(event) => setAsOf(event.target.value)}
            />
          </div>
          <FilterSelect label="Type" value={type} options={TYPES} allLabel="All types" onChange={setType} />
          <Button type="button" variant="outline" size="sm" onClick={() => setNonce((value) => value + 1)}>
            Recalculate
          </Button>
        </div>
      </div>

      {loading ? (
        <div className="flex items-center gap-2 py-10 text-sm text-muted-foreground">
          <Loader2Icon className="size-4 animate-spin" />
          Adding up every journal line up to {asOf}…
        </div>
      ) : null}

      {error ? (
        <div className="flex items-start gap-3 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2">
          <AlertCircleIcon className="mt-0.5 size-4 shrink-0 text-destructive" />
          <p className="text-sm text-destructive">{error}</p>
        </div>
      ) : null}

      {!loading && !error && statement ? (
        <div className="rounded-xl border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Code</TableHead>
                <TableHead>Account</TableHead>
                <TableHead className="text-right">Debits</TableHead>
                <TableHead className="text-right">Credits</TableHead>
                <TableHead className="text-right">Debit balance</TableHead>
                <TableHead className="text-right">Credit balance</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row: TrialBalanceRow) => (
                <TableRow key={row.accountId}>
                  <TableCell className="font-mono text-xs tabular-nums">{row.code}</TableCell>
                  <TableCell>
                    <span className="font-medium">{row.name}</span>
                    <span className="ml-2 text-xs capitalize text-muted-foreground">{row.type}</span>
                    {row.abnormal ? (
                      <span className="ml-2 text-xs text-amber-700 dark:text-amber-400">
                        {row.debitSide ? "debit" : "credit"} balance on a {row.type} account, which normally carries a {row.normalSide} balance
                      </span>
                    ) : null}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{formatMoneyString(row.debits)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatMoneyString(row.credits)}</TableCell>
                  <TableCell className="text-right font-medium tabular-nums">{row.debitSide ? formatMoneyString(row.debitSide) : "—"}</TableCell>
                  <TableCell className="text-right font-medium tabular-nums">{row.creditSide ? formatMoneyString(row.creditSide) : "—"}</TableCell>
                </TableRow>
              ))}
              {rows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="py-10 text-center text-sm text-muted-foreground">
                    Nothing has been posted to any account up to {statement.asOf}, so there is no balance to try.
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
            <tfoot>
              <TableRow className="border-t-2 font-medium">
                <TableCell colSpan={2}>
                  {statement.totals.accounts} account{statement.totals.accounts === 1 ? "" : "s"} with a balance
                  <span className="ml-2">
                    <StatusBadge status={statement.totals.balanced ? "balanced" : "out of balance"} />
                  </span>
                </TableCell>
                <TableCell className="text-right tabular-nums">{formatMoneyString(statement.totals.debits)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatMoneyString(statement.totals.credits)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatMoneyString(statement.totals.debits)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatMoneyString(statement.totals.credits)}</TableCell>
              </TableRow>
            </tfoot>
          </Table>
        </div>
      ) : null}

      {statement?.truncated ? (
        <p className="text-xs text-amber-700 dark:text-amber-400">
          This statement holds {statement.totals.accounts} accounts and the read carries {rows.length}. Narrow it by type to see the rest
          — the totals above are over all of them, not only the rows shown.
        </p>
      ) : null}

      <p className="text-xs text-muted-foreground">
        Read from /api/v1/trial-balance?asOf={asOf}. An earlier day shows what the book said then, because a line is part of the period
        its posted-on date falls in, not the day somebody keyed it.
      </p>
    </div>
  )
}
