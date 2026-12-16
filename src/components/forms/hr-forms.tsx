"use client";

// The HR forms, on the server.
//
// WHY THESE FORMS WRITE TO AN ENDPOINT AND NOT TO A COLLECTION
//   The collection these forms used to write into was a demo array in the browser: a
//   leave request saved there was a request nobody decided, an attendance fix saved
//   there corrected a number the payroll run would never read. Each form below now
//   POSTs or PATCHes, and the server's own refusal is what the operator reads when it
//   says no.
//
// WHAT THESE FORMS MAY NOT ASK FOR
//   * NO DAYS on a leave request. The server derives the number of days from the two
//     dates that were typed, inside the transaction that writes the row, so the request
//     and the paper it lands on cannot disagree. A form that asked for the days would
//     be a form that could put eleven on a fortnight.
//   * NO ALLOWANCE, NO BALANCE, NO "LATE BY". The shop's leave policy and its shift
//     pattern are not in this system, so nothing here may imply they are.
//   * NO PASSWORD. A new employee is put on the roster and marked `invited`. No
//     credential is created and no mail is sent — a button that says "invite" while
//     sending nothing is a button that lies to the person waiting for the mail.
//
// WHY EVERY WRITE CARRIES AN IDEMPOTENCY KEY
//   The key belongs to the INTENT, not the attempt: a retry after a dropped response
//   must carry the same key, or the shop ends up with two employees, two leave requests
//   or two attendance days. Each form mints one key and keeps it until the write
//   succeeds; only then does it mint the next one.
//
// WHY THE TIMES ARE TAKEN FROM THE SHOP'S OWN CLOCK
//   The browser on the counter is the shop's machine, and its clock is the clock the
//   shop works by. A clock-in typed at 08:15 is converted to an instant using the
//   browser's own time zone — the server never reads a clock to decide when something
//   happened, because an instant the server invented is an instant nobody was there for.

import * as React from "react"
import { z } from "zod"
import { FormDialog } from "@/components/shared/form-dialog"
import { TextInput, TextAreaInput, SelectInput } from "@/components/shared/form-field"
import {
  createAttendance,
  createEmployee,
  createLeave,
  decideLeave,
  loadHrOptions,
  updateAttendance,
  updateEmployee,
  type AttendanceRow,
  type EmployeeRow,
  type HrOptions,
  type LeaveRow,
} from "@/lib/api/hr"
import { localDay } from "@/lib/dates"
import { useIdempotencyKey } from "@/lib/api/use-idempotency-key"

// ---------------------------------------------------------------------------
// Reference data
// ---------------------------------------------------------------------------

/**
 * The roles, branches and people the forms pick from.
 *
 * Cached for the session: they are reference data, and a form that re-fetched them on
 * every keystroke would be a form that answered the network more often than the
 * operator. A failed load is not cached, so a retry after the network comes back works.
 */
let optionsPromise: Promise<HrOptions> | null = null

function loadOptions(): Promise<HrOptions> {
  optionsPromise ??= loadHrOptions().catch((error) => {
    optionsPromise = null
    throw error
  })
  return optionsPromise
}

function useHrOptions(): { options: HrOptions | null; error: string | null } {
  const [options, setOptions] = React.useState<HrOptions | null>(null)
  const [error, setError] = React.useState<string | null>(null)

  React.useEffect(() => {
    let cancelled = false
    loadOptions()
      .then((loaded) => {
        if (!cancelled) setOptions(loaded)
      })
      .catch((cause: unknown) => {
        if (cancelled) return
        setError(cause instanceof Error ? cause.message : "The staff list could not be read.")
      })
    return () => {
      cancelled = true
    }
  }, [])

  return { options, error }
}

/** Today in the shop's calendar. Empty on the server: a form default may not read a clock there. */
function todayDefault(): string {
  if (typeof window === "undefined") return ""
  return localDay()
}

/** `HH:MM` in the shop's own clock → an instant. The browser's time zone is the shop's. */
function instantFor(day: string, time: string): string | undefined {
  if (!day || !time) return undefined
  const parsed = new Date(`${day}T${time}:00`)
  if (Number.isNaN(parsed.getTime())) return undefined
  return parsed.toISOString()
}

/** An instant → `HH:MM` in the shop's own clock, for prefilling a correction. */
function timeOf(iso: string | null | undefined): string {
  if (!iso) return ""
  const parsed = new Date(iso)
  if (Number.isNaN(parsed.getTime())) return ""
  return `${String(parsed.getHours()).padStart(2, "0")}:${String(parsed.getMinutes()).padStart(2, "0")}`
}

// ---------------------------------------------------------------------------
// Employee
// ---------------------------------------------------------------------------

const employeeSchema = z.object({
  name: z.string().trim().min(2, "A person needs a name worth printing."),
  email: z
    .string()
    .trim()
    .refine((value) => value === "" || /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]{2,}$/.test(value), {
      message: "That does not look like an email address.",
    })
    .optional(),
  phone: z.string().trim().optional(),
  roleId: z.string().min(1, "Pick a role."),
  branchId: z.string().optional(),
  hiredOn: z.string().optional(),
})

type EmployeeValues = z.infer<typeof employeeSchema>

export function EmployeeForm({
  trigger = "Add employee",
  onSaved,
}: {
  trigger?: string
  /** Called after the server accepts the row, so the list can read it again. */
  onSaved?: () => void
}) {
  const { options, error } = useHrOptions()
  const key = useIdempotencyKey("hr-employee")

  async function submit(values: EmployeeValues) {
    await createEmployee(
      {
        name: values.name,
        email: values.email?.trim() ? values.email.trim() : undefined,
        phone: values.phone?.trim() ? values.phone.trim() : undefined,
        roleId: values.roleId,
        branchId: values.branchId || undefined,
        hiredOn: values.hiredOn || undefined,
      },
      key.current,
    )
    // The person is on the roster; the next one is a new intent and needs a new key.
    key.rotate()
    onSaved?.()
  }

  const roleItems = (options?.roles ?? []).map((role) => ({ value: role.id, label: role.name }))
  const branchItems = (options?.branches ?? []).map((branch) => ({ value: branch.id, label: branch.name }))

  return (
    <FormDialog
      trigger={trigger}
      title="Add an employee"
      description="Adds them to the roster. No account is created and no email is sent — a sign-in is set up separately."
      submitLabel="Add to roster"
      successMessage="Added to the roster"
      schema={employeeSchema}
      defaultValues={{}}
      onSubmit={submit}
    >
      {({ control }) => (
        <>
          <TextInput control={control} name="name" label="Full name" required />
          <div className="grid gap-4 sm:grid-cols-2">
            <TextInput control={control} name="email" label="Email" type="email" description="Optional — used to identify them." />
            <TextInput control={control} name="phone" label="Phone" />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <SelectInput
              control={control}
              name="roleId"
              label="Role"
              required
              items={roleItems}
              description={error ? "The roles could not be read — the server refused." : undefined}
            />
            {/* The branch is only asked for when there is more than one to ask for: the
                caller's own branch is the default, and a single-branch shop should not
                be made to pick one. */}
            {branchItems.length > 1 && (
              <SelectInput control={control} name="branchId" label="Branch" items={branchItems} description="Own branch unless you say otherwise." />
            )}
          </div>
          <TextInput control={control} name="hiredOn" label="Started on" type="date" description="Optional." />
        </>
      )}
    </FormDialog>
  )
}

// ---------------------------------------------------------------------------
// Leave
// ---------------------------------------------------------------------------

const LEAVE_KIND_LABELS: { value: LeaveRow["kind"]; label: string }[] = [
  { value: "annual", label: "Annual" },
  { value: "sick", label: "Sick" },
  { value: "unpaid", label: "Unpaid" },
  { value: "other", label: "Other" },
]

const leaveSchema = z
  .object({
    staffId: z.string().min(1, "Pick an employee."),
    kind: z.enum(["annual", "sick", "unpaid", "other"]),
    startsOn: z.string().min(1, "From date required."),
    endsOn: z.string().min(1, "To date required."),
    reason: z.string().trim().optional(),
  })
  .refine((values) => !values.endsOn || !values.startsOn || values.endsOn >= values.startsOn, {
    message: "The last day of the leave cannot be before the first day.",
    path: ["endsOn"],
  })

type LeaveValues = z.infer<typeof leaveSchema>

export function LeaveForm({
  trigger = "Record leave",
  onSaved,
}: {
  trigger?: string
  onSaved?: () => void
}) {
  const { options, error } = useHrOptions()
  const key = useIdempotencyKey("hr-leave")

  async function submit(values: LeaveValues) {
    await createLeave(
      {
        staffId: values.staffId,
        kind: values.kind,
        startsOn: values.startsOn,
        endsOn: values.endsOn,
        reason: values.reason?.trim() ? values.reason.trim() : undefined,
      },
      key.current,
    )
    key.rotate()
    onSaved?.()
  }

  const staffItems = (options?.employees ?? []).map((employee) => ({ value: employee.id, label: employee.name }))

  return (
    <FormDialog
      trigger={trigger}
      title="Record a leave request"
      description="The number of days is worked out from the dates, and the request waits for a decision."
      submitLabel="Save request"
      successMessage="Leave request recorded"
      schema={leaveSchema}
      defaultValues={{ kind: "annual" }}
      onSubmit={submit}
    >
      {({ control }) => (
        <>
          <SelectInput
            control={control}
            name="staffId"
            label="Employee"
            required
            items={staffItems}
            description={error ? "The staff list could not be read — the server refused." : undefined}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <SelectInput control={control} name="kind" label="Type" required items={LEAVE_KIND_LABELS} />
            <div className="grid gap-4 sm:grid-cols-2">
              <TextInput control={control} name="startsOn" label="From" type="date" required />
              <TextInput control={control} name="endsOn" label="To" type="date" required />
            </div>
          </div>
          <TextAreaInput control={control} name="reason" label="Reason" rows={2} placeholder="Optional" />
        </>
      )}
    </FormDialog>
  )
}

/**
 * The decision on a request, with a note.
 *
 * A refusal the employee cannot ask about is a refusal that has not happened yet, so
 * the note is right there in the dialog. It is still optional: not every approval needs
 * a paragraph, and the decider is always recorded whoever they are.
 */
export function LeaveDecisionDialog({
  request,
  decision,
  open,
  onOpenChange,
  onDecided,
}: {
  request: LeaveRow | null
  decision: "approved" | "declined"
  open: boolean
  onOpenChange: (open: boolean) => void
  onDecided?: () => void
}) {
  const key = useIdempotencyKey("hr-leave-decision")

  const schema = React.useMemo(
    () => z.object({ note: z.string().trim().max(500).optional() }),
    [],
  )

  async function submit(values: { note?: string }) {
    if (!request) return
    await decideLeave(request.id, { decision, note: values.note?.trim() ? values.note.trim() : undefined }, key.current)
    key.rotate()
    onDecided?.()
  }

  return (
    <FormDialog
      key={request?.id ?? 'no-request'}
      open={open}
      onOpenChange={onOpenChange}
      hideTrigger
      trigger="Decide"
      title={decision === "approved" ? "Approve this leave" : "Decline this leave"}
      description={
        request
          ? `${request.staffName} · ${request.startsOn} → ${request.endsOn} · ${request.days} day${request.days === 1 ? "" : "s"}`
          : undefined
      }
      submitLabel={decision === "approved" ? "Approve" : "Decline"}
      successMessage={decision === "approved" ? "Leave approved" : "Leave declined"}
      schema={schema}
      defaultValues={{}}
      onSubmit={submit}
    >
      {({ control }) => (
        <TextAreaInput
          control={control}
          name="note"
          label="Note"
          rows={3}
          placeholder={decision === "approved" ? "Anything they should know" : "Say why — this is what they are told"}
        />
      )}
    </FormDialog>
  )
}

// ---------------------------------------------------------------------------
// Attendance
// ---------------------------------------------------------------------------

const ATTENDANCE_STATE_LABELS: { value: NonNullable<AttendanceRow["state"]>; label: string }[] = [
  { value: "on_time", label: "On time" },
  { value: "late", label: "Late" },
  { value: "absent", label: "Absent" },
  { value: "on_break", label: "On break" },
]

const attendanceSchema = z.object({
  staffId: z.string().min(1, "Pick an employee."),
  workDate: z.string().min(1, "Date required."),
  clockIn: z.string().optional(),
  clockOut: z.string().optional(),
  state: z.enum(["on_time", "late", "absent", "on_break"]).optional(),
})

type AttendanceValues = z.infer<typeof attendanceSchema>

export function AttendanceForm({
  trigger = "Record a day",
  onSaved,
}: {
  trigger?: string
  onSaved?: () => void
}) {
  const { options, error } = useHrOptions()
  const key = useIdempotencyKey("hr-attendance")

  async function submit(values: AttendanceValues) {
    await createAttendance(
      {
        staffId: values.staffId,
        workDate: values.workDate,
        clockIn: instantFor(values.workDate, values.clockIn ?? ""),
        clockOut: instantFor(values.workDate, values.clockOut ?? ""),
        state: values.state,
      },
      key.current,
    )
    key.rotate()
    onSaved?.()
  }

  const staffItems = (options?.employees ?? []).map((employee) => ({ value: employee.id, label: employee.name }))

  return (
    <FormDialog
      trigger={trigger}
      title="Record a day"
      description="One entry per person per day. A day that is already recorded is edited, not added twice."
      submitLabel="Save day"
      successMessage="Day recorded"
      schema={attendanceSchema}
      defaultValues={{ workDate: todayDefault() }}
      onSubmit={submit}
    >
      {({ control }) => (
        <>
          <SelectInput
            control={control}
            name="staffId"
            label="Employee"
            required
            items={staffItems}
            description={error ? "The staff list could not be read — the server refused." : undefined}
          />
          <div className="grid gap-4 sm:grid-cols-3">
            <TextInput control={control} name="workDate" label="Date" type="date" required />
            <TextInput control={control} name="clockIn" label="In" type="time" />
            <TextInput control={control} name="clockOut" label="Out" type="time" />
          </div>
          <SelectInput control={control} name="state" label="State" items={ATTENDANCE_STATE_LABELS} description="Optional — whether they were late is the shop's call, not the server's." />
        </>
      )}
    </FormDialog>
  )
}

const correctionSchema = z.object({
  clockIn: z.string().optional(),
  clockOut: z.string().optional(),
  state: z.enum(["on_time", "late", "absent", "on_break"]).optional(),
  reason: z.string().trim().min(3, "Say why this is being changed — it is kept with the correction."),
})

type CorrectionValues = z.infer<typeof correctionSchema>

/**
 * A correction to a day that was already recorded.
 *
 * The reason is required, and the server keeps it with the values before and after the
 * change: a day of hours that can be altered without saying why is a day nobody can
 * defend to an auditor or to the person whose pay it moved.
 */
export function AttendanceCorrectionDialog({
  entry,
  open,
  onOpenChange,
  onCorrected,
}: {
  entry: AttendanceRow | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onCorrected?: () => void
}) {
  const key = useIdempotencyKey("hr-attendance-correction")

  async function submit(values: CorrectionValues) {
    if (!entry) return
    await updateAttendance(
      entry.id,
      {
        clockIn: values.clockIn ? instantFor(entry.workDate, values.clockIn) : null,
        clockOut: values.clockOut ? instantFor(entry.workDate, values.clockOut) : null,
        state: values.state ?? null,
        reason: values.reason,
      },
      key.current,
    )
    key.rotate()
    onCorrected?.()
  }

  return (
    <FormDialog
      key={entry?.id ?? 'no-entry'}
      open={open}
      onOpenChange={onOpenChange}
      hideTrigger
      trigger="Correct"
      title="Correct a day"
      description={entry ? `${entry.staffName} · ${entry.workDate}` : undefined}
      submitLabel="Save correction"
      successMessage="Day corrected"
      schema={correctionSchema}
      defaultValues={
        entry
          ? {
              clockIn: timeOf(entry.clockIn),
              clockOut: timeOf(entry.clockOut),
              state: entry.state ?? undefined,
            }
          : {}
      }
      onSubmit={submit}
    >
      {({ control }) => (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <TextInput control={control} name="clockIn" label="In" type="time" />
            <TextInput control={control} name="clockOut" label="Out" type="time" />
          </div>
          <SelectInput control={control} name="state" label="State" items={ATTENDANCE_STATE_LABELS} />
          <TextAreaInput control={control} name="reason" label="Why" rows={2} required placeholder="What was wrong, and why it is being changed" />
        </>
      )}
    </FormDialog>
  )
}

// ---------------------------------------------------------------------------
// Editing an employee
// ---------------------------------------------------------------------------

const employeeEditSchema = z.object({
  name: z.string().trim().min(2, "A person needs a name worth printing."),
  email: z
    .string()
    .trim()
    .refine((value) => value === "" || /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]{2,}$/.test(value), {
      message: "That does not look like an email address.",
    })
    .optional(),
  phone: z.string().trim().optional(),
  roleId: z.string().min(1, "Pick a role."),
  hiredOn: z.string().optional(),
})

type EmployeeEditValues = z.infer<typeof employeeEditSchema>

/**
 * Edits somebody already on the roster.
 *
 * The body is built field by field rather than sent as the form's values: the patch
 * contract refuses unknown keys, and a form's values carry every default it was given.
 * An emptied email is left out of the patch rather than sent as an empty address — the
 * contract will not accept one, and a person with an empty address is a person the
 * register cannot identify.
 *
 * The status is NOT in this form. Retiring somebody and changing their name are
 * different acts: the register offers "set inactive" as its own action, so a correction
 * to a phone number never silently retires a person.
 */
export function EmployeeEditDialog({
  employee,
  open,
  onOpenChange,
  onSaved,
}: {
  employee: EmployeeRow | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onSaved?: () => void
}) {
  const { options } = useHrOptions()
  const key = useIdempotencyKey("hr-employee-edit")

  async function submit(values: EmployeeEditValues) {
    if (!employee) return
    const patch: {
      name: string
      email?: string
      phone?: string
      roleId: string
      hiredOn: string | null
    } = { name: values.name.trim(), roleId: values.roleId, hiredOn: values.hiredOn || null }
    if (values.email?.trim()) patch.email = values.email.trim()
    if (values.phone?.trim()) patch.phone = values.phone.trim()

    await updateEmployee(employee.id, patch, key.current)
    key.rotate()
    onSaved?.()
  }

  const roleItems = (options?.roles ?? []).map((role) => ({ value: role.id, label: role.name }))

  return (
    <FormDialog
      key={employee?.id ?? 'no-employee'}
      open={open}
      onOpenChange={onOpenChange}
      hideTrigger
      trigger="Edit"
      title="Edit employee"
      description={employee ? `${employee.name} · ${employee.roleName} · ${employee.branchName}` : undefined}
      submitLabel="Save changes"
      successMessage="Changes saved"
      schema={employeeEditSchema}
      defaultValues={
        employee
          ? {
              name: employee.name,
              email: employee.email ?? "",
              phone: employee.phone ?? "",
              roleId: employee.roleId,
              hiredOn: employee.hiredOn ?? "",
            }
          : {}
      }
      onSubmit={submit}
    >
      {({ control }) => (
        <>
          <TextInput control={control} name="name" label="Full name" required />
          <div className="grid gap-4 sm:grid-cols-2">
            <TextInput
              control={control}
              name="email"
              label="Email"
              type="email"
              description="Leave empty to keep the address on file."
            />
            <TextInput control={control} name="phone" label="Phone" description="Leave empty to keep the number on file." />
          </div>
          <SelectInput control={control} name="roleId" label="Role" required items={roleItems} />
          <TextInput control={control} name="hiredOn" label="Started on" type="date" description="Clear it to forget the start day." />
        </>
      )}
    </FormDialog>
  )
}
