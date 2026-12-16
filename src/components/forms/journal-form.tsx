"use client"

// Posting a manual journal entry: /api/v1/journal-entries.
//
// The out-of-balance figure in the footer is the only arithmetic on this screen, and it is integer
// cents over amounts the schema has already restricted to two decimals — exact for that shape, and a
// preview only. The entry is accepted or refused by the database's own `numeric` sum, whose sentence
// is what the operator reads if the two ever disagree.

import * as React from "react"
import { useWatch, type Control } from "react-hook-form"
import { z } from "zod"

import { FormDialog } from "@/components/shared/form-dialog"
import { FieldGrid } from "@/components/shared/form-section"
import { RepeatingTableField, type TableColumn } from "@/components/shared/repeating-table-field"
import { TextAreaInput, TextInput } from "@/components/shared/form-field"
import { PostingDateField, postingDayDefault, reviewPostingDay } from "@/components/shared/posting-date"
import { createJournalEntry, type AccountRow } from "@/lib/api/accounting"
import { formatMoneyString } from "@/lib/utils"
import { useIdempotencyKey } from "@/lib/api/use-idempotency-key"

const MONEY = /^\d{1,12}(\.\d{1,2})?$/
const MONEY_MSG = 'An amount is a figure like "250.00" — digits and up to two decimals.'

const journalSchema = z
  .object({
    description: z.string().trim().min(3, "Say what the entry is for — this is the sentence an audit reads.").max(300),
    postedOn: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/u, "Pick the day this entry belongs to."),
    backdateReason: z.string().trim().max(300),
    lines: z
      .array(
        z.object({
          accountId: z.string().min(1, "Pick the account this line posts to."),
          debit: z.union([z.literal(""), z.string().trim().regex(MONEY, MONEY_MSG)]),
          credit: z.union([z.literal(""), z.string().trim().regex(MONEY, MONEY_MSG)]),
        }),
      )
      .min(2, "A journal entry needs at least two lines — that is the whole idea."),
  })
  .superRefine((values, ctx) => {
    values.lines.forEach((line, index) => {
      const debit = line.debit.trim()
      const credit = line.credit.trim()
      if (debit && credit) {
        ctx.addIssue({ code: "custom", message: "A line is a debit or a credit, never both.", path: [`lines`, index, `credit`] })
      }
      if (!debit && !credit) {
        ctx.addIssue({ code: "custom", message: "Put an amount on one side of this line.", path: [`lines`, index, `debit`] })
      }
    })

    const out = netCents(values.lines)
    if (out !== 0) {
      ctx.addIssue({
        code: "custom",
        message: `Out of balance by ${formatMoneyString(String(Math.abs(out) / 100))}. Every line has to be paid for by another line.`,
        path: [`description`],
      })
    }

    // Only the future is refused here (see posting-date.tsx). An earlier day also needs a reason, which
    // the server demands when it holds the accounting period; asking here would block a day the server
    // would have taken.
    if (reviewPostingDay({ day: values.postedOn }).backdated && values.backdateReason.trim().length < 3) {
      ctx.addIssue({
        code: "custom",
        message: "This day is earlier than today. Say why in a sentence — the server refuses the entry without it.",
        path: [`backdateReason`],
      })
    }
  })

type JournalFormValues = z.infer<typeof journalSchema>

/** Integer cents. Exact because the schema has refused anything with more than two decimals. */
function cents(amount: string): number {
  const trimmed = amount.trim()
  if (!MONEY.test(trimmed)) return 0
  return Math.round(Number(trimmed) * 100)
}

function netCents(lines: JournalFormValues["lines"]): number {
  return lines.reduce((total, line) => total + cents(line.debit) - cents(line.credit), 0)
}

function fromCents(cents_: number): string {
  const sign = cents_ < 0 ? "-" : ""
  return `${sign}${(Math.abs(cents_) / 100).toFixed(2)}`
}

type LineRow = JournalFormValues["lines"][number]

function LinesAndBalance({ control, accounts }: { control: Control<JournalFormValues>; accounts: AccountRow[] }) {
  const lines = (useWatch({ control, name: "lines" }) ?? []) as LineRow[]
  const debitCents = lines.reduce((total, line) => total + cents(line.debit), 0)
  const creditCents = lines.reduce((total, line) => total + cents(line.credit), 0)
  const out = debitCents - creditCents

  const columns: TableColumn[] = [
    {
      key: "accountId",
      header: "Account",
      type: "select",
      items: [{ value: "", label: accounts.length ? "Pick an account…" : "The chart of accounts is empty" }, ...accounts.map((account) => ({ value: account.id, label: `${account.code} · ${account.name}` }))],
      width: "w-[38%]",
    },
    { key: "debit", header: "Debit", type: "text", placeholder: "0.00", width: "w-[18%]" },
    { key: "credit", header: "Credit", type: "text", placeholder: "0.00", width: "w-[18%]" },
  ]

  return (
    <div className="grid gap-2">
      <RepeatingTableField
        control={control}
        name="lines"
        columns={columns}
        minRows={2}
        addLabel="Add a line"
        emptyRow={{ accountId: "", debit: "", credit: "" }}
        emptyHint="Every line is posted against one account, on one side."
      />
      <dl className="flex flex-wrap items-center gap-x-6 gap-y-1 rounded-lg border bg-muted/30 px-3 py-2 text-sm">
        <div className="flex gap-2">
          <dt className="text-muted-foreground text-[11px] uppercase tracking-wide">Debits</dt>
          <dd className="font-mono tabular-nums">{formatMoneyString(fromCents(debitCents))}</dd>
        </div>
        <div className="flex gap-2">
          <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">Credits</dt>
          <dd className="font-mono tabular-nums">{formatMoneyString(fromCents(creditCents))}</dd>
        </div>
        <div className="flex gap-2">
          <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">Out by</dt>
          <dd className={out === 0 ? "font-mono tabular-nums text-emerald-700 dark:text-emerald-400" : "font-mono tabular-nums text-destructive"}>
            {out === 0 ? "balanced" : formatMoneyString(fromCents(Math.abs(out)))}
          </dd>
        </div>
      </dl>
      <p className="text-xs text-muted-foreground">
        A preview only — the entry is balanced by the database before it is stored, in decimal arithmetic.
      </p>
    </div>
  )
}

export function JournalForm({ onSaved, accounts }: { onSaved?: () => void; accounts: AccountRow[] }) {
  const idempotencyKey = useIdempotencyKey("journal-post")

  return (
    <FormDialog
      trigger="New journal entry"
      title="New journal entry"
      description="Two or more lines that add up the same way twice. Debits on the left, credits on the right, and the entry is refused if they do not agree."
      submitLabel="Post entry"
      successMessage="Journal entry posted"
      schema={journalSchema}
      defaultValues={{ description: "", postedOn: postingDayDefault(), backdateReason: "", lines: [{ accountId: "", debit: "", credit: "" }, { accountId: "", debit: "", credit: "" }] }}
      onSubmit={async (values: JournalFormValues) => {
        await createJournalEntry(
          {
            description: values.description.trim(),
            postedOn: values.postedOn,
            backdateReason: values.backdateReason.trim() || undefined,
            lines: values.lines.map((line) => ({
              accountId: line.accountId,
              debit: line.debit.trim() || undefined,
              credit: line.credit.trim() || undefined,
            })),
          },
          idempotencyKey.current,
        )
        idempotencyKey.rotate()
        onSaved?.()
      }}
    >
      {({ control }) => (
        <>
          <TextInput control={control} name="description" label="Description" required placeholder="e.g. Owner float issued to till 1" />
          <FieldGrid cols={2}>
            <PostingDateField control={control} name="postedOn" module="accounting" label="Posted on" />
            <TextInput
              control={control}
              name="backdateReason"
              label="Why the earlier day"
              placeholder="Only needed for an earlier day"
              description="Stored on the audit row. The entry itself keeps no backdate note."
            />
          </FieldGrid>
          <LinesAndBalance control={control} accounts={accounts} />
        </>
      )}
    </FormDialog>
  )
}
