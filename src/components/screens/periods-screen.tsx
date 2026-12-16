"use client"

// Accounting periods on /api/v1/accounting-periods: the windows trading may be filed into.
// Closing one is the only way this app stops writes to a set of books; docs/accounting-periods.md.

import * as React from "react"
import { z } from "zod"

import { FormDialog } from "@/components/shared/form-dialog"
import { MasterList, type MasterAction, type MasterColumn } from "@/components/shared/master-list"
import { FieldGrid } from "@/components/shared/form-section"
import { SelectInput, TextInput } from "@/components/shared/form-field"
import { localDay } from "@/lib/dates"
import { StatusBadge } from "@/components/shared/status-badge"
import { newIdempotencyKey } from "@/lib/api/client"
import { listBranches, type BranchOption } from "@/lib/api/inventory"
import { useIdempotencyKey } from "@/lib/api/use-idempotency-key"
import {
  closeAccountingPeriod,
  createAccountingPeriod,
  listAccountingPeriods,
  reopenAccountingPeriod,
  type AccountingPeriod,
} from "@/lib/api/accounting"

const today = localDay()

const periodSchema = z
  .object({
    branchId: z.string().trim().optional(),
    startsOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/u, "Pick the first day."),
    endsOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/u, "Pick the last day."),
  })
  .refine((period) => period.startsOn <= period.endsOn, { message: "The period ends before it starts.", path: ["endsOn"] })

type PeriodFormValues = z.infer<typeof periodSchema>

function PeriodForm({
  branches,
  onSaved,
  open,
  onOpenChange,
}: {
  branches: BranchOption[]
  onSaved?: () => void
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const key = useIdempotencyKey("period-create")
  return (
    <FormDialog
      hideTrigger
      open={open}
      onOpenChange={onOpenChange}
      trigger="Open a period"
      title="Open an accounting period"
      description="Sales, purchases, expenses and journal entries can only be dated inside an open window. Two periods may not overlap."
      submitLabel="Open period"
      successMessage="Period opened"
      schema={periodSchema}
      defaultValues={{ branchId: "", startsOn: today, endsOn: today }}
      onSubmit={async (values: PeriodFormValues) => {
        await createAccountingPeriod(
          { branchId: values.branchId || null, startsOn: values.startsOn, endsOn: values.endsOn },
          key.current,
        )
        key.rotate()
        onSaved?.()
      }}
    >
      {({ control }) => (
        <FieldGrid cols={3}>
          <SelectInput
            control={control}
            name="branchId"
            label="Scope"
            items={[
              { value: "", label: "Every branch (chain-wide period)" },
              ...branches.map((branch) => ({ value: branch.id, label: branch.name })),
            ]}
            description="A branch's own period wins over a chain-wide one for its days."
          />
          <TextInput control={control} name="startsOn" type="date" label="From" required />
          <TextInput control={control} name="endsOn" type="date" label="To" required />
        </FieldGrid>
      )}
    </FormDialog>
  )
}

const columns: MasterColumn<AccountingPeriod>[] = [
  {
    key: "window",
    header: "Window",
    cell: (row: AccountingPeriod) => (
      <span className="whitespace-nowrap tabular-nums">
        {row.startsOn} → {row.endsOn}
      </span>
    ),
  },
  {
    key: "scope",
    header: "Scope",
    cell: (row: AccountingPeriod) => row.branchName ?? <span className="text-muted-foreground">every branch</span>,
  },
  { key: "status", header: "Status", cell: (row: AccountingPeriod) => <StatusBadge status={row.status} /> },
  {
    key: "closed",
    header: "Closed",
    cell: (row: AccountingPeriod) =>
      row.closedAt ? (
        <span className="text-muted-foreground">
          {row.closedAt.slice(0, 10)} {row.closedByName ? `· ${row.closedByName}` : ""}
        </span>
      ) : (
        <span className="text-muted-foreground">—</span>
      ),
  },
  {
    key: "reopened",
    header: "Reopened",
    cell: (row: AccountingPeriod) => (row.reopenedAt ? <span className="text-muted-foreground">{row.reopenedAt.slice(0, 10)}</span> : "—"),
  },
]

export function PeriodsScreen() {
  const [rows, setRows] = React.useState<AccountingPeriod[]>([])
  const [branches, setBranches] = React.useState<BranchOption[]>([])
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState("")
  const [nonce, setNonce] = React.useState(0)
  const [formOpen, setFormOpen] = React.useState(false)

  const reload = () => setNonce((value) => value + 1)

  React.useEffect(() => {
    let cancelled = false
    Promise.all([listAccountingPeriods(), listBranches()])
      .then(([periods, branchList]) => {
        if (cancelled) return
        setRows(periods)
        setBranches(branchList)
        setError("")
      })
      .catch((cause: unknown) => !cancelled && setError(cause instanceof Error ? cause.message : "The accounting periods could not be read."))
      .finally(() => !cancelled && setLoading(false))
    return () => {
      cancelled = true
    }
  }, [nonce])

  const actions = (row: AccountingPeriod): MasterAction<AccountingPeriod>[] =>
    row.status === "open"
      ? [
          {
            label: "Close period",
            danger: true,
            confirm: `Closing ${row.startsOn} → ${row.endsOn} stops sales, purchases, expenses and journal entries being dated inside it. Trading already recorded stays.`,
            run: async () => {
              await closeAccountingPeriod(row.id, newIdempotencyKey("period-close"))
              reload()
            },
          },
        ]
      : [
          {
            label: "Reopen period",
            confirm: `Reopening ${row.startsOn} → ${row.endsOn} lets documents be dated inside it again. The close and the reopen are both kept on the record.`,
            run: async () => {
              await reopenAccountingPeriod(row.id, newIdempotencyKey("period-reopen"))
              reload()
            },
          },
        ]

  return (
    <>
      <MasterList
      title="Accounting periods"
      description="The windows a document may be dated into. A branch's own period governs its days; a chain-wide period covers the rest."
      columns={columns}
      rows={rows}
      matches={(row: AccountingPeriod, needle: string) => `${row.startsOn} ${row.endsOn} ${row.branchName ?? "every branch"} ${row.status}`.includes(needle)}
      emptyMessage="No accounting periods. Until one is open, no sale, purchase, expense or journal entry can be dated anywhere."
      loading={loading}
      error={error}
      onRetry={reload}
      searchLabel="Search by window, scope or status"
        createLabel="Open a period"
        onCreate={() => setFormOpen(true)}
        actions={actions}
        rowLabel={(row: AccountingPeriod) => `${row.startsOn} to ${row.endsOn}`}
        note="whole calendar, read from /api/v1/accounting-periods"
      />
      <PeriodForm branches={branches} open={formOpen} onOpenChange={setFormOpen} onSaved={reload} />
    </>
  )
}
