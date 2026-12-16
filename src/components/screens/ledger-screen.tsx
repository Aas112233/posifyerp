"use client"

// One account's ledger: what it was brought forward at, the movements in a window, and where it lands.
//
// The three figures above the table come from the server's own aggregates (`openingBalance`,
// `windowDebits`/`windowCredits`, `closingBalance`), and the running balance on each row is a window
// function over the whole window rather than over the page — so page two continues the first page's
// balance instead of starting again. Nothing on this screen adds money together in the browser.

import * as React from "react"

import { FilterSelect } from "@/components/shared/filter-select"
import { ServerTable, type ServerColumn } from "@/components/shared/server-table"
import { Input } from "@/components/ui/input"
import { getAccountLedger, listAccounts, type AccountLedger, type AccountRow, type LedgerLine } from "@/lib/api/accounting"
import { localDay } from "@/lib/dates"
import { formatMoneyString } from "@/lib/utils"

const columns: ServerColumn<LedgerLine>[] = [
  { key: "postedOn", header: "Date", cell: (row: LedgerLine) => <span className="whitespace-nowrap tabular-nums">{row.postedOn}</span> },
  { key: "entryNo", header: "Entry", cell: (row: LedgerLine) => <span className="font-mono text-xs tabular-nums">{row.entryNo}</span> },
  { key: "description", header: "Description", cell: (row: LedgerLine) => <span className="font-medium">{row.description}</span> },
  {
    key: "debit",
    header: "Debit",
    align: "right",
    cell: (row: LedgerLine) => (Number(row.debit) === 0 ? <span className="text-muted-foreground">—</span> : <span className="tabular-nums">{formatMoneyString(row.debit)}</span>),
  },
  {
    key: "credit",
    header: "Credit",
    align: "right",
    cell: (row: LedgerLine) => (Number(row.credit) === 0 ? <span className="text-muted-foreground">—</span> : <span className="tabular-nums">{formatMoneyString(row.credit)}</span>),
  },
  { key: "running", header: "Balance", align: "right", cell: (row: LedgerLine) => <span className="tabular-nums font-medium">{formatMoneyString(row.runningBalance)}</span> },
]

function Figure({ label, value, tone }: { label: string; value: string; tone?: "debit" | "credit" }) {
  return (
    <div className="grid gap-0.5">
      <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className={tone === "credit" ? "tabular-nums text-muted-foreground" : "tabular-nums"}>{formatMoneyString(value)}</dd>
    </div>
  )
}

export function LedgerScreen() {
  const [accounts, setAccounts] = React.useState<AccountRow[]>([])
  const [accountId, setAccountId] = React.useState("")
  const today = localDay()
  const [from, setFrom] = React.useState(`${today.slice(0, 8)}01`)
  const [to, setTo] = React.useState(today)
  const [statement, setStatement] = React.useState<AccountLedger | null>(null)

  React.useEffect(() => {
    listAccounts().then(setAccounts).catch(() => setAccounts([]))
  }, [])

  const fetcher = async (params: { limit: number; cursor?: string }) => {
    if (!accountId) return { rows: [] as LedgerLine[], hasMore: false, nextCursor: null }
    const ledger = await getAccountLedger(accountId, { from, to, limit: params.limit, cursor: params.cursor })
    setStatement(ledger)
    return ledger.page
  }

  const options = accounts.map((account) => ({ value: account.id, label: `${account.code} · ${account.name}` }))

  return (
    <ServerTable
      title="Account ledger"
      description="Brought forward, the movements inside the window, and the balance the window leaves. A journal entry belongs to the whole shop, so this is the shop's ledger for that account — not one branch's."
      searchable={false}
      columns={columns}
      fetcher={fetcher}
      enabled={Boolean(accountId)}
      filters={{ accountId, from, to }}
      toolbarExtra={
        <>
          <FilterSelect
            label="Account"
            value={accountId}
            options={options}
            allLabel={accounts.length ? "Choose an account…" : "No accounts in the chart"}
            onChange={setAccountId}
          />
          <div className="flex min-w-0 flex-col gap-1 text-[11px] font-medium text-muted-foreground">
            <label htmlFor="ledger-from">From</label>
            <Input id="ledger-from" type="date" value={from} max={to} className="h-8 w-auto rounded-lg bg-card px-2 text-[12.5px]" onChange={(event) => setFrom(event.target.value)} />
          </div>
          <div className="flex min-w-0 flex-col gap-1 text-[11px] font-medium text-muted-foreground">
            <label htmlFor="ledger-to">To</label>
            <Input id="ledger-to" type="date" value={to} min={from} max={today} className="h-8 w-auto rounded-lg bg-card px-2 text-[12.5px]" onChange={(event) => setTo(event.target.value)} />
          </div>
        </>
      }
      summary={
        statement ? (
          <dl className="flex flex-wrap items-center gap-x-8 gap-y-2 rounded-lg border bg-muted/30 px-3 py-2.5 text-sm">
            <Figure label={`Brought forward at ${statement.from}`} value={statement.openingBalance} />
            <Figure label="Debits in window" value={statement.windowDebits} />
            <Figure label="Credits in window" value={statement.windowCredits} tone="credit" />
            <Figure label={`Balance at ${statement.to}`} value={statement.closingBalance} />
            <div className="grid gap-0.5">
              <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">Movements</dt>
              <dd className="tabular-nums">{statement.windowCount}</dd>
            </div>
            <div className="grid gap-0.5">
              <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">Normal side</dt>
              <dd className="capitalize">{statement.account.normalSide}</dd>
            </div>
          </dl>
        ) : (
          <p className="rounded-lg border border-dashed px-3 py-2 text-sm text-muted-foreground">
            Choose an account and a window. The brought-forward figure is the sum of every line posted before the window opens, so it
            changes with the start date — that is why the window is asked for rather than assumed.
          </p>
        )
      }
      emptyMessage={accountId ? "Nothing posted to this account in that window." : "Pick an account to read its ledger."}
    />
  )
}
