"use client"

// The chart of accounts, on /api/v1/accounts.
//
// No balance column here, because the table has none: a balance is the sum of an account's journal
// lines and is only true as of a date, so it is read on /accounting/ledger. What this screen does show
// is `hasPostings`, which is why a code or a type can no longer be edited and why delete is refused.

import * as React from "react"
import { z } from "zod"

import { FormDialog, type EditableFormProps } from "@/components/shared/form-dialog"
import { MasterList, type MasterAction, type MasterColumn } from "@/components/shared/master-list"
import { FieldGrid } from "@/components/shared/form-section"
import { SelectInput, TextInput } from "@/components/shared/form-field"
import { useIdempotencyKey } from "@/lib/api/use-idempotency-key"
import {
  createAccount,
  deleteAccount,
  listAccounts,
  updateAccount,
  type AccountBody,
  type AccountRow,
  type AccountType,
} from "@/lib/api/accounting"

const TYPES: { value: AccountType; label: string }[] = [
  { value: "asset", label: "Asset — what the shop holds (cash, bank, stock, money owed to you)" },
  { value: "liability", label: "Liability — what the shop owes (suppliers, VAT, a loan)" },
  { value: "equity", label: "Equity — the owner's stake and what the owner takes out" },
  { value: "income", label: "Income — sales and anything else the shop earns" },
  { value: "expense", label: "Expense — cost of goods and the running costs" },
]

const TYPE_LABEL: Record<AccountType, string> = {
  asset: "Asset",
  liability: "Liability",
  equity: "Equity",
  income: "Income",
  expense: "Expense",
}

const accountSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^[0-9A-Za-z][0-9A-Za-z.\-]{0,19}$/u, "1–20 characters: letters, digits, dot or dash, starting with a letter or digit."),
  name: z.string().trim().min(2, "An account needs a name worth printing.").max(120),
  type: z.enum(["asset", "liability", "equity", "income", "expense"]),
  parentId: z.string().trim().optional(),
})

type AccountFormValues = z.infer<typeof accountSchema>

const DEFAULTS: AccountFormValues = { code: "", name: "", type: "expense", parentId: "" }

function AccountForm({ onSaved, accounts, ...props }: EditableFormProps<AccountRow> & { onSaved?: () => void; accounts: AccountRow[] }) {
  const idempotencyKey = useIdempotencyKey("account-create")
  const editing = props.record
  const parents = [
    { value: "", label: "Top level — no parent account" },
    ...accounts
      .filter((account) => account.id !== editing?.id)
      .map((account) => ({ value: account.id, label: `${account.code} · ${account.name} (${TYPE_LABEL[account.type]})` })),
  ]

  return (
    <FormDialog
      trigger="New account"
      hideTrigger
      title="New account"
      description="A line of the chart. Journal entries are posted against these, and a statement is grouped by their type."
      submitLabel="Create account"
      editTitle="Edit account"
      editSubmitLabel="Save account"
      {...props}
      schema={accountSchema}
      defaultValues={
        editing
          ? { code: editing.code, name: editing.name, type: editing.type, parentId: editing.parentId ?? "" }
          : DEFAULTS
      }
      onSubmit={async (values: AccountFormValues) => {
        const body: AccountBody = {
          code: values.code.trim(),
          name: values.name.trim(),
          type: values.type,
          parentId: values.parentId && values.parentId.length > 0 ? values.parentId : null,
        }
        if (editing) {
          await updateAccount(editing.id, body)
        } else {
          await createAccount(body, idempotencyKey.current)
          idempotencyKey.rotate()
        }
        onSaved?.()
      }}
    >
      {({ control }) => (
        <>
          <FieldGrid cols={2}>
            <TextInput
              control={control}
              name="code"
              label="Code"
              required
              placeholder="5200"
              description="What the statement prints. It cannot change once anything is posted here."
            />
            <SelectInput control={control} name="type" label="Type" required items={TYPES} description="Decides which statement this account appears on." />
          </FieldGrid>
          <TextInput control={control} name="name" label="Account name" required placeholder="e.g. Utilities" />
          <SelectInput
            control={control}
            name="parentId"
            label="Sits under"
            items={parents}
            description="Optional. A sub-account has to be the same type as its parent, because a statement groups by type."
          />
          {editing?.hasPostings ? (
            <p className="text-xs text-amber-700 dark:text-amber-400">
              {editing.code} already has journal lines posted against it, so its code and type are fixed — only the name can still be
              changed. A real correction is a journal entry.
            </p>
          ) : null}
        </>
      )}
    </FormDialog>
  )
}

const columns: MasterColumn<AccountRow>[] = [
  { key: "code", header: "Code", cell: (row: AccountRow) => <span className="font-mono tabular-nums">{row.code}</span> },
  { key: "name", header: "Account", cell: (row: AccountRow) => <span className="font-medium">{row.name}</span> },
  { key: "type", header: "Type", cell: (row: AccountRow) => TYPE_LABEL[row.type] },
  {
    key: "parent",
    header: "Under",
    cell: (row: AccountRow) => row.parentCode ?? <span className="text-muted-foreground">top level</span>,
  },
  {
    key: "side",
    header: "Normal side",
    cell: (row: AccountRow) => <span className="text-muted-foreground capitalize">{row.normalSide}</span>,
  },
  {
    key: "used",
    header: "Posted to",
    cell: (row: AccountRow) =>
      row.hasPostings ? <span className="text-foreground">yes</span> : <span className="text-muted-foreground">not yet</span>,
  },
]

export function AccountsScreen() {
  const [rows, setRows] = React.useState<AccountRow[]>([])
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState("")
  const [nonce, setNonce] = React.useState(0)
  const [formOpen, setFormOpen] = React.useState(false)
  const [editing, setEditing] = React.useState<AccountRow | null>(null)

  React.useEffect(() => {
    listAccounts()
      .then((next) => {
        setRows(next)
        setError("")
      })
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : "The chart of accounts could not be read."))
      .finally(() => setLoading(false))
  }, [nonce])

  const reload = () => setNonce((value) => value + 1)

  const actions = (row: AccountRow): MasterAction<AccountRow>[] => [
    {
      label: "Edit",
      run: async () => {
        setEditing(row)
        setFormOpen(true)
      },
    },
    {
      label: "Delete",
      danger: true,
      confirm: row.hasPostings
        ? `${row.code} ${row.name} has journal lines posted against it. The server will refuse: an account the accounting record points at stays where the record can reach it.`
        : `Remove ${row.code} ${row.name} from the chart. Nothing has been posted to it.`,
      run: async () => {
        await deleteAccount(row.id)
        reload()
      },
    },
  ]

  return (
    <>
      <MasterList
        title="Chart of accounts"
        description="The accounts a journal entry can be posted to, and the cash and bank accounts an expense can be paid from. Balances are not stored here — read them on the ledger."
        columns={columns}
        rows={rows}
        matches={(row: AccountRow, needle: string) =>
          row.code.toLowerCase().includes(needle) || row.name.toLowerCase().includes(needle) || (row.parentName ?? "").toLowerCase().includes(needle)
        }
        emptyMessage="No accounts yet. The seeded chart arrives with the database; this list is empty only if every row was deleted."
        loading={loading}
        error={error}
        onRetry={reload}
        searchLabel="Search accounts by code, name or parent"
        createLabel="New account"
        onCreate={() => {
          setEditing(null)
          setFormOpen(true)
        }}
        actions={actions}
        rowLabel={(row: AccountRow) => `${row.code} ${row.name}`}
        note="whole chart, read from /api/v1/accounts"
      />
      <AccountForm
        accounts={rows}
        record={editing ?? undefined}
        open={formOpen}
        onOpenChange={(open: boolean) => {
          setFormOpen(open)
          if (!open) setEditing(null)
        }}
        onSaved={() => {
          setFormOpen(false)
          setEditing(null)
          reload()
        }}
      />
    </>
  )
}
