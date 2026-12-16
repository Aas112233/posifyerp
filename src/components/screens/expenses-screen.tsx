"use client"

// The expense ledger, reading and writing `/api/v1/expenses`.
//
// WHAT THIS SCREEN IS NOT
//   It is not a per-branch list. `expenses` has no branch column, so every row here is the shop's own
//   spending wherever it happened, and the description says so. A screen that quietly showed one
//   branch's expenses would be read as "this branch spent it", which the data cannot tell anyone.
//
// WHY THE PERIOD TOTALS ARE A SEPARATE READ
//   A keyset page has no total, and adding the twenty rows on screen would produce a figure that
//   changes when the operator scrolls. So the strip below the header asks the server for the window's
//   aggregate — one grouped query, the same `WHERE` the rows use, and only when both ends of the
//   window are named. It states its own filters, because a number that does not say what it counts is
//   the number people argue about.
//
// WHY CATEGORY IS A TEXT BOX WITH SUGGESTIONS
//   `expenses.category` is free text; there is no category table. A select limited to the values
//   already filed cannot record a genuinely new kind of expense, and a bare text box eventually holds
//   "Fuel", "fuel" and "Fuel." as three groups the report will not join. A datalist over the existing
//   values, most-used first, keeps spelling stable without inventing a master the schema does not have.

import * as React from "react"

import { ServerTable, type ServerColumn } from "@/components/shared/server-table"
import { FormDialog, type EditableFormProps } from "@/components/shared/form-dialog"
import { FieldGrid } from "@/components/shared/form-section"
import { SelectInput, TextAreaInput, TextInput } from "@/components/shared/form-field"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import type { PageParams } from "@/lib/api/use-server-page"
import {
  createExpense,
  listExpenseOptions,
  listExpenses,
  updateExpense,
  type ExpenseRow,
  type ExpenseTotals,
} from "@/lib/api/expenses"
import { formatMoneyString } from "@/lib/utils"
import { z } from "zod"
import { useIdempotencyKey } from "@/lib/api/use-idempotency-key"

const MONEY = /^\d{1,12}(\.\d{1,2})?$/;

const MONEY_MSG = 'Money is an amount like "250.00" — digits and up to two decimals.'

const expenseSchema = z.object({
  category: z
    .string()
    .trim()
    .min(1, "Every expense needs a category — it is the only grouping the ledger can do.")
    .max(80),
  description: z.string().trim().max(300),
  amount: z
    .string()
    .trim()
    .min(1, "The amount is required.")
    .regex(MONEY, MONEY_MSG),
  /** Blank means today, which is the server's own default. */
  spentOn: z.string().regex(/^$|^\d{4}-\d{2}-\d{2}$/, "Use the date picker."),
  /** "" means the paper did not say which drawer or account paid. */
  paidFromAccountId: z.string(),
})

type ExpenseFormValues = z.infer<typeof expenseSchema>

const DEFAULT_VALUES: ExpenseFormValues = {
  category: "",
  description: "",
  amount: "",
  spentOn: "",
  paidFromAccountId: "",
}

const columns: ServerColumn<ExpenseRow>[] = [
  { key: "spentOn", header: "Date", cell: (row) => <span className="tabular-nums">{row.spentOn}</span> },
  {
    key: "category",
    header: "Category",
    cell: (row) => (
      <span className="flex min-w-0 flex-col">
        <span className="truncate text-sm font-medium">{row.category}</span>
        {row.description && (
          <span className="truncate text-xs text-muted-foreground">{row.description}</span>
        )}
      </span>
    ),
  },
  {
    key: "account",
    header: "Paid from",
    cell: (row) => row.paidFromAccountName ?? <span className="text-muted-foreground">not recorded</span>,
  },
  {
    key: "amount",
    header: "Amount",
    align: "right",
    cell: (row) => <span className="font-medium tabular-nums">{formatMoneyString(row.amount)}</span>,
  },
  {
    key: "staff",
    header: "Filed by",
    cell: (row) => row.staffName ?? <span className="text-muted-foreground">—</span>,
  },
]

function ExpenseForm({
  onSaved,
  categories,
  accounts,
  ...props
}: EditableFormProps<ExpenseRow> & {
  onSaved?: () => void
  categories: string[]
  accounts: { id: string; code: string; name: string }[]
}) {
  const idempotencyKey = useIdempotencyKey("expense-create")
  const editing = Boolean(props.record)

  return (
    <FormDialog
      trigger="New expense"
      title="New expense"
      description="Money that left the drawer or the bank. The shop's ledger, not one branch's — an expense row does not record where it happened."
      submitLabel="File expense"
      successMessage="Expense filed"
      editSubmitLabel="Save expense"
      {...props}
      schema={expenseSchema}
      defaultValues={DEFAULT_VALUES}
      onSubmit={async (values) => {
        const body = {
          category: values.category.trim(),
          description: values.description.trim() || undefined,
          amount: values.amount.trim(),
          spentOn: values.spentOn || undefined,
          paidFromAccountId: values.paidFromAccountId || null,
        }
        if (props.record) await updateExpense(props.record.id, body)
        else {
          await createExpense(body, idempotencyKey.current)
          idempotencyKey.rotate()
        }
        onSaved?.()
      }}
    >
      {({ control }) => (
        <>
          <datalist id="expense-category-suggestions">
            {categories.map((category) => (
              <option key={category} value={category} />
            ))}
          </datalist>
          <FieldGrid cols={2}>
            <TextInput
              control={control}
              name="category"
              label="Category"
              required
              placeholder="Rent, fuel, maintenance…"
              description="Type a new one, or pick from what this shop has already filed."
            />
            <TextInput control={control} name="amount" label="Amount" required placeholder="0.00" />
          </FieldGrid>
          <FieldGrid cols={2}>
            <TextInput
              control={control}
              name="spentOn"
              type="date"
              label="Spent on"
              description="Blank means today. A date inside a closed period is refused."
            />
            <SelectInput
              control={control}
              name="paidFromAccountId"
              label="Paid from"
              description="The drawer or bank account that went down."
              items={[
                {
                  value: "",
                  label: accounts.length
                    ? "Not recorded"
                    : "No cash or bank account exists in the chart of accounts yet",
                },
                ...accounts.map((account) => ({
                  value: account.id,
                  label: `${account.code} · ${account.name}`,
                })),
              ]}
            />
          </FieldGrid>
          <TextAreaInput control={control} name="description" label="Description" placeholder="What it bought" />
          {editing && (
            <p className="text-xs text-muted-foreground">
              Correcting a filed expense replaces the field you change. Nothing here can move money to a
              different day inside a period that has been signed off — the ledger's date stays where the
              audit trail put it.
            </p>
          )}
        </>
      )}
    </FormDialog>
  )
}

/**
 * The window's figures.
 *
 * Its own read, its own filters, and a sentence that says so: the search box above filters the ROWS
 * and does not reach this strip, and pretending the two were the same set is how a figure ends up
 * disagreed with rather than disagreed about.
 */
function WindowTotals({ from, to, category }: { from: string; to: string; category: string }) {
  const [totals, setTotals] = React.useState<ExpenseTotals | null>(null)
  const [error, setError] = React.useState<string | null>(null)

  React.useEffect(() => {
    if (!from || !to) {
      setTotals(null)
      setError(null)
      return
    }
    const controller = new AbortController()
    listExpenses({ from, to, category: category || undefined, limit: 1 }, { signal: controller.signal })
      .then((page) => {
        setTotals(page.totals)
        setError(null)
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return
        setTotals(null)
        setError(cause instanceof Error ? cause.message : "The period total could not be read.")
      })
    return () => controller.abort()
  }, [from, to, category])

  if (!from || !to) {
    return (
      <p className="text-xs text-muted-foreground">
        Pick a start and an end date to see the period's total. Without both ends there is no
        interval to add up, and a sum over all of history is not a figure anyone asked for.
      </p>
    )
  }
  if (error) return <p className="text-xs text-destructive">{error}</p>
  if (!totals) return <p className="text-xs text-muted-foreground">Adding up {from} → {to}…</p>

  return (
    <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 rounded-lg border bg-muted/40 px-3 py-2">
      <p className="text-sm">
        <span className="font-medium tabular-nums">{formatMoneyString(totals.total)}</span>{" "}
        <span className="text-muted-foreground">
          across {totals.count} expense{totals.count === 1 ? "" : "s"}, {totals.from} → {totals.to}
        </span>
      </p>
      {totals.byCategory.slice(0, 4).map((row) => (
        <p key={row.category} className="text-xs text-muted-foreground tabular-nums">
          {row.category} {formatMoneyString(row.total)}
        </p>
      ))}
      {totals.byCategory.length > 4 && (
        <p className="text-xs text-muted-foreground">
          +{totals.byCategory.length - 4} more categories
        </p>
      )}
      <p className="text-xs text-muted-foreground">Not affected by the search box.</p>
    </div>
  )
}

export function ExpensesScreen() {
  const [from, setFrom] = React.useState("")
  const [to, setTo] = React.useState("")
  const [category, setCategory] = React.useState("")
  const [reloadKey, setReloadKey] = React.useState(0)
  // The row a correction was opened from. The list row is the whole document for this table — there
  // are no nested grids to read back — so no detail fetch is needed the way /products needs one.
  const [editing, setEditing] = React.useState<ExpenseRow | null>(null)
  const reload = () => setReloadKey((key) => key + 1)

  const [options, setOptions] = React.useState<{
    categories: { category: string; count: number }[]
    accounts: { id: string; code: string; name: string }[]
    error: string | null
  }>({ categories: [], accounts: [], error: null })

  React.useEffect(() => {
    const controller = new AbortController()
    listExpenseOptions({ signal: controller.signal })
      .then((next) => setOptions({ ...next, error: null }))
      .catch((cause: unknown) =>
        setOptions((current) => ({
          ...current,
          error: cause instanceof Error ? cause.message : "The category suggestions could not be read.",
        })),
      )
    return () => controller.abort()
  }, [])

  const fetcher = React.useCallback(
    (params: PageParams) =>
      listExpenses({
        q: params.q,
        cursor: params.cursor,
        limit: params.limit,
        category: params.filters?.category || undefined,
        from: params.filters?.from || undefined,
        to: params.filters?.to || undefined,
      }),
    [],
  )

  return (
    <>
    <ServerTable
      title="Expenses"
      description="Money that left the till, filed by whoever paid it. This is the whole shop's spending: an expense row carries no branch."
      searchPlaceholder="Search category or description…"
      columns={columns}
      fetcher={fetcher}
      pageSize={25}
      reloadKey={reloadKey}
      emptyMessage="No expenses match this filter. Clear the dates or the category, or file one."
      action={<ExpenseForm onSaved={reload} categories={options.categories.map((row) => row.category)} accounts={options.accounts} />}
      summary={<WindowTotals from={from} to={to} category={category} />}
      toolbarExtra={
        <>
          {options.error && <span className="text-xs text-destructive">{options.error}</span>}
          <Select
            value={category || null}
            onValueChange={(value) => setCategory(String(value ?? ""))}
            items={[
              { value: "", label: "Every category" },
              ...options.categories.map((row) => ({ value: row.category, label: `${row.category} (${row.count})` })),
            ]}
          >
            <SelectTrigger size="sm" className="w-44" aria-label="Filter by category">
              <SelectValue placeholder="Every category" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="">Every category</SelectItem>
              {options.categories.map((row) => (
                <SelectItem key={row.category} value={row.category}>
                  {`${row.category} (${row.count})`}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Input
            type="date"
            value={from}
            onChange={(event) => setFrom(event.target.value)}
            className="h-8 w-36"
            aria-label="From date"
          />
          <Input
            type="date"
            value={to}
            onChange={(event) => setTo(event.target.value)}
            className="h-8 w-36"
            aria-label="To date"
          />
        </>
      }
      filters={{
        ...(from ? { from } : {}),
        ...(to ? { to } : {}),
        ...(category ? { category } : {}),
      }}
      onEdit={setEditing}
    />
      {editing && (
        <ExpenseForm
          key={editing.id}
          record={editing}
          open
          onOpenChange={(open) => {
            if (!open) setEditing(null)
          }}
          onSaved={reload}
          categories={options.categories.map((row) => row.category)}
          accounts={options.accounts}
        />
      )}
    </>
  )
}