"use client"

// /gift-cards — the stored-value register, on /api/v1/gift-cards.
//
// Until this screen existed a card could only be *spent*: `services/sales.ts` redeems them, `returns.ts`
// credits them back, and the database has allowed an `issue` entry since 0004 — but nothing in the app could
// hand a customer a card. The three cards in the dev database exist only because a test fixture wrote ledger
// rows by hand.
//
// WHY CARDS ARE NOT FILTERED BY BRANCH
//   Stored value is not stock. A card bought in one shop is spendable in any of them, which is what the sale
//   path already assumes when it redeems one, so a branch filter here would show the shop a partial list of
//   money it owes.

import * as React from "react"
import { z } from "zod"

import { ServerTable, type ServerColumn } from "@/components/shared/server-table"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import { FormDialog } from "@/components/shared/form-dialog"
import { FieldGrid } from "@/components/shared/form-section"
import { SelectInput, TextInput } from "@/components/shared/form-field"
import { StatusBadge } from "@/components/shared/status-badge"
import { formatMoneyString } from "@/lib/utils"
import type { PageParams } from "@/lib/api/use-server-page"
import { searchCustomers, type CustomerSummary } from "@/lib/api/customers"
import { issueGiftCard, listGiftCards, type GiftCardRow } from "@/lib/api/gift-cards"
import { GiftCardDetail } from "@/components/screens/gift-card-detail"
import { useIdempotencyKey } from "@/lib/api/use-idempotency-key"

const TABS: { value: string; label: string }[] = [
  { value: "active", label: "Live" },
  { value: "frozen", label: "Frozen" },
  { value: "all", label: "All" },
]

const columns: ServerColumn<GiftCardRow>[] = [
  {
    key: "code",
    header: "Card",
    cell: (row) => (
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="truncate font-mono text-sm">{row.code}</span>
        <span className="truncate text-xs text-muted-foreground">issued {row.openedOn}</span>
      </span>
    ),
  },
  {
    key: "balance",
    header: "Outstanding",
    align: "right",
    className: "font-medium",
    // Money, so the string goes straight to the formatter: no arithmetic on the way through the browser.
    cell: (row) => formatMoneyString(row.balance),
  },
  {
    key: "customerName",
    header: "Held by",
    cell: (row) =>
      row.customerName ?? <span className="text-muted-foreground">no customer attached</span>,
  },
  {
    key: "lastActivityAt",
    header: "Last movement",
    cell: (row) =>
      row.lastActivityAt ? (
        <span className="whitespace-nowrap text-sm">{new Date(row.lastActivityAt).toLocaleString()}</span>
      ) : (
        <span className="text-muted-foreground">never used</span>
      ),
  },
  {
    key: "active",
    header: "State",
    align: "right",
    cell: (row) => <StatusBadge status={row.active ? "active" : "frozen"} />,
  },
]

const schema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^[0-9A-Za-z][0-9A-Za-z-]{3,31}$/u, "4–32 characters: digits, letters and dashes, starting with a letter or digit."),
  amount: z
    .string()
    .trim()
    .regex(/^\d{1,11}(\.\d{1,2})?$/u, "An amount with up to two decimals."),
  note: z.string().trim().max(300),
})
type FormValues = z.infer<typeof schema>

const DEFAULTS: FormValues = { code: "", amount: "", note: "" }

/**
 * The holder is optional and searched rather than typed: `gift_cards.customer_id` is a real foreign key, so a
 * name typed into a box would be a fact with no row behind it. Leaving it empty is legitimate — a card sold
 * over the counter to somebody who never gave their name — and the row says so plainly.
 */
function CustomerPicker({ value, onChange }: { value: CustomerSummary | null; onChange: (next: CustomerSummary | null) => void }) {
  const [term, setTerm] = React.useState("")
  const [results, setResults] = React.useState<CustomerSummary[]>([])

  React.useEffect(() => {
    if (term.trim().length < 2) {
      setResults([])
      return
    }
    let cancelled = false
    searchCustomers(term.trim())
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

  if (value) {
    return (
      <div className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2">
        <span className="grid min-w-0">
          <span className="truncate text-sm font-medium">{value.name}</span>
          <span className="truncate text-xs text-muted-foreground">{value.phone ?? "no phone on file"}</span>
        </span>
        <button type="button" className="text-xs underline underline-offset-4" onClick={() => onChange(null)}>
          change
        </button>
      </div>
    )
  }

  return (
    <div className="grid gap-1">
      <span className="text-sm font-medium">Attach to a customer (optional)</span>
      <Input
        value={term}
        onChange={(event) => setTerm(event.target.value)}
        placeholder="Name or phone…"
        aria-label="Search the customer book"
      />
      {results.length > 0 && (
        <div className="grid max-h-40 gap-1 overflow-y-auto rounded-lg border p-1">
          {results.map((customer) => (
            <button
              type="button"
              key={customer.id}
              className="rounded-lg px-2 py-1 text-left text-sm hover:bg-muted"
              onClick={() => {
                onChange(customer)
                setTerm("")
              }}
            >
              {customer.name}
              {customer.phone ? <span className="text-xs text-muted-foreground"> · {customer.phone}</span> : null}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function IssueForm({ onSaved }: { onSaved?: () => void }) {
  const [customer, setCustomer] = React.useState<CustomerSummary | null>(null)
  const key = useIdempotencyKey("gift-card-issue")

  return (
    <FormDialog
      trigger="Issue a card"
      title="Issue a card"
      description="Type the code printed on the card — the shop's number is the one that has to be stored, because it is what comes back to the counter. The opening amount is money the customer is handing over now, so the card starts owing it to them."
      submitLabel="Issue the card"
      successMessage="Card issued"
      schema={schema}
      defaultValues={DEFAULTS}
      onSubmit={async (values) => {
        await issueGiftCard(
          {
            code: values.code.trim(),
            amount: values.amount.trim(),
            customerId: customer?.id,
            note: values.note.trim() || undefined,
          },
          key.current,
        )
        key.rotate()
        setCustomer(null)
        onSaved?.()
      }}
    >
      {({ control }) => (
        <div className="grid gap-4">
          <FieldGrid cols={2}>
            <TextInput control={control} name="code" label="Card code" placeholder="GC-2026-0001" required />
            <TextInput control={control} name="amount" label="Opening amount" placeholder="0.00" required />
          </FieldGrid>
          <CustomerPicker value={customer} onChange={setCustomer} />
          <TextInput control={control} name="note" label="Note (optional)" placeholder="Bought at the counter for a birthday" />
        </div>
      )}
    </FormDialog>
  )
}

export function GiftCardsScreen() {
  const [tab, setTab] = React.useState<string>("active")
  const [openId, setOpenId] = React.useState<string | null>(null)
  const [reloadKey, setReloadKey] = React.useState(0)
  const reload = () => setReloadKey((current) => current + 1)

  const fetchCards = React.useCallback(
    (params: PageParams) =>
      listGiftCards({
        q: params.q,
        limit: params.limit,
        cursor: params.cursor,
        state: params.filters?.state as "active" | "frozen" | undefined,
      }),
    [],
  )

  return (
    <>
      <ServerTable
        title="Gift cards"
        description="Every card the shop has issued and what it still owes on each. A card is money a customer has already paid, so the balance is a liability, not revenue — and the ledger behind it cannot be edited: a correction is a second, opposite movement with a reason, never a fix to the first."
        searchPlaceholder="Card code or the holder's name…"
        columns={columns}
        fetcher={fetchCards}
        pageSize={20}
        reloadKey={reloadKey}
        tabs={TABS}
        activeTab={tab}
        onTabChange={setTab}
        filters={tab === "all" ? undefined : { state: tab }}
        emptyMessage="No cards in this bucket. Issue one to start a card the customer can hand to the till."
        action={<IssueForm onSaved={reload} />}
        onView={(row) => setOpenId(row.id)}
        rowLabel={(row) => `${row.code} holding ${formatMoneyString(row.balance)}`}
      />
      <GiftCardDetail
        cardId={openId}
        open={openId !== null}
        onOpenChange={(next) => {
          if (!next) setOpenId(null)
        }}
        onChanged={reload}
      />
    </>
  )
}
