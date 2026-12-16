"use client"

// The journals list on /api/v1/journal-entries: one page of entries, newest paper first.
//
// The list carries each entry's own debit and credit totals because the server computes them from that
// entry's lines; nothing here adds anything up. Reversing happens in the detail dialog, which re-reads
// the entry afterwards so what the operator sees is the row the database settled on.

import * as React from "react"

import { ServerTable, type ServerColumn } from "@/components/shared/server-table"
import { StatusBadge } from "@/components/shared/status-badge"
import { JournalForm } from "@/components/forms/journal-form"
import { JournalDetailDialog } from "@/components/screens/journal-detail-dialog"
import { listAccounts, listJournalEntries, type AccountRow, type JournalEntry } from "@/lib/api/accounting"
import type { PageParams } from "@/lib/api/use-server-page"
import { formatMoneyString } from "@/lib/utils"

const TABS = [
  { value: "all", label: "All" },
  { value: "open", label: "Not reversed" },
  { value: "reversed", label: "Reversed" },
  { value: "reversal", label: "Reversals" },
]

function entryStatus(row: JournalEntry): string {
  if (row.reversed) return "reversed"
  if (row.reversesEntryNo) return "reversal"
  return "open"
}

const columns: ServerColumn<JournalEntry>[] = [
  { key: "entryNo", header: "Entry", cell: (row: JournalEntry) => <span className="font-mono text-xs tabular-nums">{row.entryNo}</span> },
  { key: "postedOn", header: "Posted on", cell: (row: JournalEntry) => <span className="whitespace-nowrap tabular-nums">{row.postedOn}</span> },
  {
    key: "description",
    header: "Description",
    cell: (row: JournalEntry) => (
      <div className="grid">
        <span className="font-medium">{row.description}</span>
        <span className="text-xs text-muted-foreground">
          {row.lineCount} line{row.lineCount === 1 ? "" : "s"} · {row.postedByName ?? "unknown"}
          {row.reversesEntryNo ? ` · reverses ${row.reversesEntryNo}` : ""}
          {row.reversedByEntryNo ? ` · reversed by ${row.reversedByEntryNo}` : ""}
        </span>
      </div>
    ),
  },
  { key: "debit", header: "Debits", align: "right", cell: (row: JournalEntry) => <span className="tabular-nums">{formatMoneyString(row.debitTotal)}</span> },
  { key: "credit", header: "Credits", align: "right", cell: (row: JournalEntry) => <span className="tabular-nums">{formatMoneyString(row.creditTotal)}</span> },
  { key: "status", header: "Status", cell: (row: JournalEntry) => <StatusBadge status={entryStatus(row)} /> },
]

export function JournalsScreen() {
  const [tab, setTab] = React.useState("all")
  const [reloadKey, setReloadKey] = React.useState(0)
  const [accounts, setAccounts] = React.useState<AccountRow[]>([])
  const [openId, setOpenId] = React.useState<string | null>(null)

  React.useEffect(() => {
    listAccounts().then(setAccounts).catch(() => setAccounts([]))
  }, [])

  const fetcher = React.useCallback(
    (params: PageParams) =>
      listJournalEntries(
        { q: params.q, state: tab === "all" ? undefined : tab, limit: params.limit, cursor: params.cursor },
      ),
    [tab],
  )

  return (
    <>
      <ServerTable
        title="Journal entries"
        description="Every manual posting in the book, newest first. An entry is the shop's, not one branch's — the table records no branch."
        searchPlaceholder="Search entry number or description…"
        columns={columns}
        fetcher={fetcher}
        tabs={TABS}
        activeTab={tab}
        onTabChange={setTab}
        reloadKey={reloadKey}
        action={<JournalForm accounts={accounts} onSaved={() => setReloadKey((value) => value + 1)} />}
        onView={(row: JournalEntry) => setOpenId(row.id)}
        emptyMessage="No journal entries yet. A posting needs a chart of accounts first — this shop starts with the seeded one."
        rowLabel={(row: JournalEntry) => row.entryNo}
      />
      <JournalDetailDialog
        key={openId ?? "closed"}
        entryId={openId}
        open={Boolean(openId)}
        onOpenChange={(next: boolean) => {
          if (!next) setOpenId(null)
        }}
        onChanged={() => setReloadKey((value) => value + 1)}
      />
    </>
  )
}
