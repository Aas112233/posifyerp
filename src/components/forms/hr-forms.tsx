"use client";

import { z } from "zod";
import type { Control, FieldValues, UseFormRegister } from "react-hook-form";
import { FormDialog } from "@/components/shared/form-dialog";
import { TextInput, SelectInput } from "@/components/shared/form-field";
import { localDay } from "@/lib/dates";
import { postingDayDefault } from "@/components/shared/posting-date";
import {
  staffStore,
  rolesStore,
  leaveStore,
  claimsStore,
  jobOpeningsStore,
  payRunsStore,
  attendanceStore,
  branchesStore,
} from "@/lib/data/collections";
import { allowanceFor, leaveYear, overlapsApproved, remainingAllowance } from "@/lib/data/hr";
import type { StaffMember, LeaveRequest, ClaimRow, JobOpeningRow, PayRunRow, AttendanceEntry } from "@/types";

// Read through the store so warehouses added on the Warehouses screen appear.
const branchItems = () => branchesStore.get().map((b) => ({ value: b.name, label: b.name }));
const roleItems = () => rolesStore.get().map((r) => ({ value: r.name, label: r.name }));
const staffItems = () => staffStore.get().map((s) => ({ value: s.name, label: s.name }));

/**
 * The day an HR record falls on, in the shop's own calendar. Was
 * `new Date().toISOString().slice(0, 10)`, which converts to UTC first and therefore
 * dated everything before 03:00 local as the previous day.
 */
function today() {
  return localDay();
}

export function StaffInviteForm({ trigger = "Invite staff" }: { trigger?: string }) {
  return (
    <FormDialog
      trigger={trigger}
      title="Invite a staff member"
      description="They'll get an email to set their password."
      submitLabel="Send invite"
      schema={z.object({
        name: z.string().min(2, "Name is required"),
        email: z.string().email("Not a valid email"),
        role: z.string().min(1, "Pick a role"),
        branchName: z.string().min(1, "Pick a branch"),
      })}
      defaultValues={{}}
      onSubmit={(values) => {
        staffStore.add({
          name: values.name,
          email: values.email,
          role: values.role,
          branchId: branchesStore.get().find((b) => b.name === values.branchName)?.id ?? "br-1",
          status: "invited",
          createdAt: today(),
        } as Omit<StaffMember, "id">);
      }}
    >
      {({ control }) => (
        <>
          <TextInput control={control} name="name" label="Full name" required />
          <TextInput control={control} name="email" label="Email" type="email" required />
          <div className="grid grid-cols-2 gap-4">
            <SelectInput control={control} name="role" label="Role" required items={roleItems()} />
            <SelectInput control={control} name="branchName" label="Branch" required items={branchItems()} />
          </div>
        </>
      )}
    </FormDialog>
  );
}

const permissionList = [
  "dashboard.view", "pos.access", "sales.view", "sales.create", "products.view", "products.create",
  "inventory.view", "inventory.adjust", "inventory.approve", "purchasing.view", "purchasing.pay",
  "accounting.view", "reports.sales", "customers.view", "marketing.view", "staff.view", "settings.*",
];

export function RoleForm() {
  return (
    <FormDialog
      trigger="New role"
      title="New role"
      description="Pick what this kind of staff can see and do."
      submitLabel="Create role"
      schema={z.object({
        name: z.string().min(2, "Name is required"),
        description: z.string().min(4, "Short description required"),
        permissions: z.array(z.string()).min(1, "Pick at least one permission"),
      })}
      defaultValues={{ permissions: ["dashboard.view"] }}
      onSubmit={(values) => {
        rolesStore.add({
          name: values.name,
          description: values.description,
          staffCount: 0,
          permissions: values.permissions,
        });
      }}
    >
      {({ control, register }) => (
        <RoleFields control={control} register={register} />
      )}
    </FormDialog>
  );
}

type RoleFormValues = { name: string; description: string; permissions: string[] };

function RoleFields({
  control,
  register,
}: {
  control: Control<RoleFormValues>;
  register: UseFormRegister<RoleFormValues>;
}) {
  return (
    <>
      <TextInput control={control} name="name" label="Role name" required placeholder="e.g. Supervisor" />
      <TextInput control={control} name="description" label="Description" required placeholder="What this role is for" />
      <div className="space-y-1.5">
        <span className="text-sm font-medium">Permissions</span>
        <div className="grid max-h-52 grid-cols-2 gap-1.5 overflow-y-auto rounded-lg border p-3">
          {permissionList.map((p) => (
            <label key={p} className="flex items-center gap-2 text-xs">
              <input type="checkbox" value={p} {...register("permissions")} className="size-3.5 accent-[var(--color-primary)]" />
              <span className="font-mono">{p}</span>
            </label>
          ))}
        </div>
      </div>
    </>
  );
}

/**
 * A leave request is only valid against what the person has left and what they
 * already have booked — those two checks are what makes an approval mean
 * something, so they run before the row is ever written.
 */
const leaveSchema = () =>
  z
    .object({
      staffName: z.string().min(1, "Pick an employee"),
      type: z.enum(["Annual", "Sick", "Unpaid", "Other"]),
      from: z.string().min(1, "From date required"),
      to: z.string().min(1, "To date required"),
      days: z.coerce.number().positive("Days required"),
      reason: z.string().optional(),
    })
    .superRefine((values, ctx) => {
      if (values.to < values.from) {
        ctx.addIssue({ code: "custom", path: ["to"], message: "End date is before the start date" });
      }
      const year = leaveYear(values.from);
      if (values.type !== "Unpaid") {
        const left = remainingAllowance(values.staffName, year);
        if (values.days > left) {
          ctx.addIssue({
            code: "custom",
            path: ["days"],
            message: `Only ${left} paid leave day${left === 1 ? "" : "s"} left in ${year} (${allowanceFor(values.staffName)} a year)`,
          });
        }
      }
      const clash = overlapsApproved(values.staffName, values.from, values.to);
      if (clash) {
        ctx.addIssue({
          code: "custom",
          path: ["from"],
          message: `Overlaps approved ${clash.type} leave already booked ${clash.from} → ${clash.to}`,
        });
      }
    });

export function LeaveForm() {
  return (
    <FormDialog
      trigger="Record leave"
      title="New leave request"
      submitLabel="Save request"
      schema={leaveSchema()}
      defaultValues={{}}
      onSubmit={(values) => {
        leaveStore.add({
          staffName: values.staffName,
          type: values.type,
          from: values.from,
          to: values.to,
          days: values.days,
          reason: values.reason ?? "",
          status: "pending",
        } as Omit<LeaveRequest, "id">);
      }}
    >
      {({ control }) => (
        <>
          <SelectInput control={control} name="staffName" label="Employee" required items={staffItems()} />
          <div className="grid grid-cols-2 gap-4">
            <SelectInput
              control={control}
              name="type"
              label="Type"
              items={["Annual", "Sick", "Unpaid", "Other"].map((t) => ({ value: t, label: t }))}
            />
            <TextInput control={control} name="days" label="Days" type="number" required />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <TextInput control={control} name="from" label="From" type="date" required />
            <TextInput control={control} name="to" label="To" type="date" required />
          </div>
          <TextInput control={control} name="reason" label="Reason" placeholder="optional" />
        </>
      )}
    </FormDialog>
  );
}

export function PayrollRunForm() {
  return (
    <FormDialog
      trigger="Run payroll"
      title="New pay run"
      description="Creates a draft run for the period."
      submitLabel="Create draft run"
      schema={z.object({
        period: z.string().min(2, "Name the period"),
        from: z.string().min(1, "Start date required"),
        to: z.string().min(1, "End date required"),
      })}
      defaultValues={{}}
      onSubmit={(values) => {
        payRunsStore.add({
          period: values.period,
          from: values.from,
          to: values.to,
          state: "draft",
          total: 0,
          staffCount: staffStore.get().length,
        } as PayRunRow);
      }}
    >
      {({ control }) => (
        <>
          <TextInput control={control} name="period" label="Period name" required placeholder="e.g. January 2027" />
          <div className="grid grid-cols-2 gap-4">
            <TextInput control={control} name="from" label="From" type="date" required />
            <TextInput control={control} name="to" label="To" type="date" required />
          </div>
        </>
      )}
    </FormDialog>
  );
}

export function ClaimForm() {
  return (
    <FormDialog
      trigger="New claim"
      title="Expense claim"
      description="Ask to be reimbursed for a business expense."
      submitLabel="Submit claim"
      schema={z.object({
        date: z.string().min(1, "Say which day this was spent"),
        who: z.string().min(1, "Pick an employee"),
        title: z.string().min(2, "Describe the claim"),
        amount: z.coerce.number().positive("Amount required"),
      })}
      // The date is asked for because a claim is reimbursed long after it is incurred:
      // the taxi was Tuesday, the form is filled in Friday. `postingDayDefault()` is used
      // for the starting value not because a claim posts to the ledger — it does not,
      // the reimbursement does — but because a form default may not read the clock
      // during a server render.
      defaultValues={{ date: postingDayDefault() }}
      onSubmit={(values) => {
        claimsStore.add({
          who: values.who,
          title: values.title,
          amount: values.amount,
          date: values.date,
          status: "pending",
        } as ClaimRow);
      }}
    >
      {({ control }) => (
        <>
          <TextInput control={control} name="date" label="Spent on" type="date" required />
          <SelectInput control={control} name="who" label="Employee" required items={staffItems()} />
          <TextInput control={control} name="title" label="What for" required />
          <TextInput control={control} name="amount" label="Amount" type="number" step="0.01" required />
        </>
      )}
    </FormDialog>
  );
}

export function JobOpeningForm() {
  return (
    <FormDialog
      trigger="New opening"
      title="New job opening"
      submitLabel="Post opening"
      schema={z.object({
        title: z.string().min(2, "Title required"),
        branchName: z.string().min(1, "Pick a branch"),
      })}
      defaultValues={{}}
      onSubmit={(values) => {
        jobOpeningsStore.add({
          title: values.title,
          branch: values.branchName,
          applicants: 0,
          status: "open",
        } as JobOpeningRow);
      }}
    >
      {({ control }) => (
        <>
          <TextInput control={control} name="title" label="Job title" required />
          <SelectInput control={control} name="branchName" label="Branch" required items={branchItems()} />
        </>
      )}
    </FormDialog>
  );
}

export function AttendanceFixForm() {
  return (
    <FormDialog
      trigger="Fix hours"
      title="Fix attendance"
      description="Correct a missed or wrong clock entry."
      submitLabel="Save fix"
      schema={z.object({
        staffName: z.string().min(1, "Pick an employee"),
        date: z.string().min(1, "Date required"),
        clockIn: z.string().min(1, "Clock-in required"),
        clockOut: z.string().optional(),
      })}
      defaultValues={{}}
      onSubmit={(values) => {
        attendanceStore.add({
          staffName: values.staffName,
          date: values.date,
          clockIn: values.clockIn,
          clockOut: values.clockOut ?? null,
          status: "on_time",
          workedHours: 8,
        } as Omit<AttendanceEntry, "id">);
      }}
    >
      {({ control }) => (
        <>
          <SelectInput control={control} name="staffName" label="Employee" required items={staffItems()} />
          <div className="grid grid-cols-3 gap-2">
            <TextInput control={control} name="date" label="Date" type="date" required />
            <TextInput control={control} name="clockIn" label="In" type="time" required />
            <TextInput control={control} name="clockOut" label="Out" type="time" />
          </div>
        </>
      )}
    </FormDialog>
  );
}
