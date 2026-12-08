import { PageHeader } from "@/components/layout/page-header";
import { Card, CardContent } from "@/components/ui/card";
import { attendance } from "@/lib/data/mock";

const days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export default function Page() {
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Roster" description="This week's shifts." />
      <div className="overflow-x-auto">
        <div className="grid min-w-[700px] grid-cols-[140px_repeat(7,1fr)] gap-2">
          <div />
          {days.map((d) => (
            <div key={d} className="text-center text-xs font-medium text-muted-foreground">
              {d}
            </div>
          ))}
          {attendance.map((a) => (
            <div key={a.id} className="contents">
              <div className="py-2 text-sm font-medium">{a.staffName}</div>
              {days.map((d) => (
                <div
                  key={d}
                  className={`grid h-14 place-items-center rounded-lg border text-xs ${
                    a.status === "absent"
                      ? "bg-muted/40 text-muted-foreground"
                      : "border-primary/30 bg-primary/5 text-foreground"
                  }`}
                >
                  {a.status === "absent" ? "—" : "08:00 – 17:00"}
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
      <Card className="py-0">
        <CardContent className="px-6 py-4 text-sm text-muted-foreground">
          Shift times are pulled from the roster; employees clock in at the till. Future backend integration will sync shifts with attendance.
        </CardContent>
      </Card>
    </div>
  );
}
