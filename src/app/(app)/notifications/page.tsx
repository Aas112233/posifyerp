import { PageHeader } from "@/components/layout/page-header";
import { Card, CardContent } from "@/components/ui/card";
import { notifications } from "@/lib/data/mock";
import { TriangleAlertIcon, PackageIcon, InfoIcon, CircleCheckIcon } from "lucide-react";
import { cn } from "@/lib/utils";

const kindIcon = { approval: TriangleAlertIcon, stock: PackageIcon, system: InfoIcon, sale: CircleCheckIcon } as const;

export default function Page() {
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Notifications" description="Approvals, alerts and everything that needs your eye." />
      <Card className="gap-0 py-0">
        <CardContent className="divide-y">
          {notifications.map((n) => {
            const Icon = kindIcon[n.kind];
            return (
              <div key={n.id} className={cn("flex items-start gap-3 px-6 py-4", !n.read && "bg-primary/[0.03]")}>
                <Icon className={cn("mt-0.5 size-4.5 shrink-0", n.read ? "text-muted-foreground" : "text-primary")} />
                <div className="min-w-0 flex-1">
                  <div className={cn("text-sm", n.read ? "text-muted-foreground" : "font-medium")}>{n.title}</div>
                  <div className="text-sm text-muted-foreground">{n.body}</div>
                </div>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {new Date(n.at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                </span>
              </div>
            );
          })}
        </CardContent>
      </Card>
    </div>
  );
}
