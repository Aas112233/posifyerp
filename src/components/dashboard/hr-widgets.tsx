import Link from "next/link";
import { CalendarOffIcon, ClockIcon, UserCheckIcon } from "lucide-react";
import { Panel, PanelBody, PanelHeader } from "@/components/dashboard/panel";
import { StatusBadge } from "@/components/shared/status-badge";
import { attendance, leaveRequests } from "@/lib/data/mock";
import { cn, initials } from "@/lib/utils";

export function HrWidgets() {
  const pendingLeave = leaveRequests.filter((leave) => leave.status === "pending");
  const present = attendance.filter((entry) => entry.status !== "absent");
  const onBreak = present.filter((entry) => entry.status === "on_break").length;
  const late = attendance.filter((entry) => entry.status === "late").length;

  return (
    <div className="grid gap-3 md:grid-cols-2">
      <Panel className="animate-rise">
        <PanelHeader
          icon={<UserCheckIcon className="size-3.5" aria-hidden />}
          title="Team on the floor"
          description={`${present.length - onBreak} working · ${onBreak} on break · ${late} late`}
          action={
            <Link
              href="/hr/attendance"
              className="rounded-md text-[12px] font-medium text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none"
            >
              Attendance
            </Link>
          }
        />
        <PanelBody className="pt-3">
          <div className="flex items-center gap-1.5">
            {present.slice(0, 6).map((entry) => (
              <span
                key={entry.id}
                title={`${entry.staffName} · ${entry.status.replaceAll("_", " ")}`}
                className={cn(
                  "grid size-7 place-items-center rounded-full text-[10px] font-semibold ring-2 ring-card",
                  entry.status === "on_break"
                    ? "bg-sky-500/15 text-sky-700 dark:text-sky-300"
                    : entry.status === "late"
                      ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                      : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                )}
              >
                {initials(entry.staffName)}
              </span>
            ))}
            <span className="ml-1 text-[11px] text-muted-foreground">
              {present.length} of {attendance.length} clocked in
            </span>
          </div>

          <ul className="mt-3 divide-y divide-border/60">
            {present.map((entry) => (
              <li key={entry.id} className="flex items-center justify-between gap-2 py-2 text-[12.5px]">
                <span className="min-w-0">
                  <span className="block truncate font-medium">{entry.staffName}</span>
                  <span className="flex items-center gap-1 text-[10.5px] text-muted-foreground">
                    <ClockIcon className="size-3" aria-hidden />
                    since {entry.clockIn ?? "—"} · {entry.workedHours}h logged
                  </span>
                </span>
                <StatusBadge status={entry.status} className="h-5 px-1.5 text-[10px]" />
              </li>
            ))}
          </ul>
        </PanelBody>
      </Panel>

      <Panel className="animate-rise">
        <PanelHeader
          icon={<CalendarOffIcon className="size-3.5" aria-hidden />}
          title="Leave to approve"
          description={
            pendingLeave.length === 0
              ? "Nothing waiting on you"
              : `${pendingLeave.length} request${pendingLeave.length > 1 ? "s" : ""} waiting on you`
          }
          action={
            <Link
              href="/hr/leave"
              className="rounded-md text-[12px] font-medium text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none"
            >
              See all
            </Link>
          }
        />
        <PanelBody className="pt-3">
          {pendingLeave.length === 0 ? (
            <p className="rounded-lg bg-muted/60 px-3 py-4 text-center text-[12.5px] text-muted-foreground">
              No leave request is waiting. The team is fully covered.
            </p>
          ) : (
            <ul className="space-y-2">
              {pendingLeave.map((leave) => (
                <li
                  key={leave.id}
                  className="flex items-center justify-between gap-3 rounded-lg border border-border/70 p-2.5"
                >
                  <div className="min-w-0">
                    <p className="truncate text-[12.5px] font-medium">{leave.staffName}</p>
                    <p className="truncate text-[11px] text-muted-foreground">
                      {leave.type} · {leave.from} → {leave.to}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="rounded-md bg-muted px-1.5 py-0.5 text-[10.5px] font-medium tnum">
                      {leave.days}d
                    </span>
                    <StatusBadge status={leave.status} className="h-5 px-1.5 text-[10px]" />
                  </div>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-3 text-[11px] leading-relaxed text-muted-foreground">
            Approving a request updates the rota and notifies the cashier automatically.
          </p>
        </PanelBody>
      </Panel>
    </div>
  );
}
