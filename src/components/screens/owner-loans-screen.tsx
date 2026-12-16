"use client"

// Owner's money in and out, on /api/v1/owner-loans.
// Three totals, never a net: the schema gives 'loan' no direction. docs/accounting-owner-loans.md

import * as React from "react"
import { z } from "zod"

import { FormDialog } from "@/components/shared/form-dialog"
import { FieldGrid } from "@/components/shared/form-section"
import { SelectInput, TextInput } from "@/components/shared/form-field"
import { ServerTable, type ServerColumn } from "@/components/shared/server-table"
import { formatMoneyString } from "@/lib/utils"
import { newIdempotencyKey } from "@/lib/api/client"
import { useIdempotencyKey } from "@/lib/api/use-idempotency-key"
import {
  createOwnerLoan,
  deleteOwnerLoan,
  listOwnerLoans,
  type OwnerLoanKind,
  type OwnerLoanPage,
  type OwnerLoanRow,
} from "@/lib/api/owner-loans"

const KINDS: OwnerLoanKind[] = ["in", "out", "loan"]
const LABEL: Record<OwnerLoanKind, string> = { in: "Paid in", out: "Took out", loan: "Loan" }

function firstOfMonth(): string {
  return new Date().toISOString().slice(0, 8) + "01"
}

const schema = z.object({
  kind: z.enum(KINDS),
  amount: z.string().trim().regex(/^\d{1,12}(\.\d{1,2})?$/u, "Amounts are digits with up to two decimals."),
  onDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/u, "Pick a date."),
  note: z.string().trim().max(300),
})
type FormValues = z.infer<typeof schema>

const DEFAULTS: FormValues = { kind: "out", amount: "", onDate: "", note: "" }

function LoanForm({ onSaved }: { onSaved?: () => void }) {
  const key = useIdempotencyKey("owner-loan-create")
  return (
    <FormDialog
      trigger="Record owner money"
      title="Record money to or from the owner"
      description="One line of money. It does not touch the till record in cash_movements — this is the owner's side of it."
      submitLabel="Record it"
      successMessage="Recorded"
      schema={schema}
      defaultValues={DEFAULTS}
      onSubmit={async (values) => {
        await createOwnerLoan(
          { kind: values.kind, amount: values.amount.trim(), onDate: values.onDate, note: values.note.trim() || undefined },
          key.current,
        )
        key.rotate()
        onSaved?.()
      }}
    >
      {({ control }) => (
        <FieldGrid cols={2}>
          <SelectInput control={control} name="kind" label="What happened" items={KINDS.map((k) => ({ value: k, label: LABEL[k] }))} />
          <TextInput control={control} name="amount" label="Amount" placeholder="0.00" />
          <TextInput control={control} name="onDate" label="On which day" type="date" />
          <TextInput control={control} name="note" label="Note (optional)" className="md:col-span-2" />
        </FieldGrid>
      )}
    </FormDialog>
  )
}

export function OwnerLoansScreen() {
  const [from, setFrom] = React.useState(firstOfMonth)
  const [to, setTo] = React.useState(() => new Date().toISOString().slice(0, 10))
  const [win, setWin] = React.useState<OwnerLoanPage | null>(null)
  const [reloadKey, setReloadKey] = React.useState(0)

  const columns: ServerColumn<OwnerLoanRow>[] = [
    { key: "onDate", header: "Date", cell: (row) => row.onDate, className: "font-medium whitespace-nowrap" },
    { key: "kind", header: "What", cell: (row) => LABEL[row.kind] },
    { key: "note", header: "Note", cell: (row) => row.note ?? <span className="text-muted-foreground">—</span> },
    {
      key: "amount",
      header: "Amount",
      align: "right",
      className: "font-medium",
      cell: (row) => formatMoneyString(row.amount),
    },
  ]

  return (
    <>
      <ServerTable
        title="Owner's account"
        description="Money the owner put into the business, took out of it, or lent it."
        searchable={false}
        columns={columns}
        filters={{ from, to }}
        reloadKey={reloadKey}
        action={<LoanForm onSaved={() => setReloadKey((k) => k + 1)} />}
        toolbarExtra={
          <>
            <label className="grid gap-1 text-xs">
              <span className="text-muted-foreground">From</span>
              <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="h-9 rounded-md border border-input bg-transparent px-2 text-sm" />
            </label>
            <label className="grid gap-1 text-xs">
              <span className="text-muted-foreground">To</span>
              <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="h-9 rounded-md border border-input bg-transparent px-2 text-sm" />
            </label>
          </>
        }
        fetcher={async (params) => {
          const page = await listOwnerLoans({ from, to, limit: params.limit, cursor: params.cursor })
          setWin(page)
          return page
        }}
        summary={win ? <Totals win={win} /> : null}
        emptyMessage="No owner money recorded in this window."
        onDelete={async (row) => {
          await deleteOwnerLoan(row.id, newIdempotencyKey("owner-loan-delete"))
          setReloadKey((k) => k + 1)
        }}
        rowLabel={(row) => `${LABEL[row.kind]} ${row.amount} on ${row.onDate}`}
      />
    </>
  )
}

function Totals({ win }: { win: OwnerLoanPage }) {
  return (
    <div className="flex flex-wrap items-center gap-4 px-1 text-sm">
      {KINDS.map((kind) => (
        <span key={kind}>
          <span className="text-muted-foreground">{LABEL[kind]}: </span>
          <span className="font-medium">{formatMoneyString(win.totals[kind])}</span>
        </span>
      ))}
      <span className="text-xs text-muted-foreground">Totals of the window above, not all time.</span>
    </div>
  )
}
