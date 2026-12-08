"use client";

import { PayrollRunForm } from "@/components/forms/hr-forms";
import { payRunsStore, attendanceStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

export default function Page() {
  const payRuns = useCollection(payRunsStore);
  const attendance = useCollection(attendanceStore);

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Payroll"
        description="Runs based on worked hours and approved adjustments."
        actions={<PayrollRunForm />}
      />
      {payRuns.map((run) => (
        <Card key={run.id} className="gap-3 max-w-2xl">
          <CardHeader className="space-y-0">
            <CardTitle className="flex items-center justify-between text-base">
              {run.period}
              <Badge variant={run.state === "draft" ? "warning" : "success"} className="capitalize">
                {run.state}
              </Badge>
            </CardTitle>
            <CardDescription>
              {run.from} – {run.to} · {run.staffCount} employees
            </CardDescription>
          </CardHeader>
          <CardContent className="divide-y">
            {attendance.slice(0, 4).map((a) => (
              <div key={a.id} className="flex items-center justify-between py-2.5 text-sm">
                <div>
                  <div className="font-medium">{a.staffName}</div>
                  <div className="text-xs text-muted-foreground">{a.workedHours}h worked</div>
                </div>
                <span className="font-medium tabular-nums">{(a.workedHours * 35).toFixed(2)}</span>
              </div>
            ))}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
