import { PageHeader } from "@/components/layout/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ShieldCheckIcon, TriangleAlertIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";

const checks = [
  { id: "c-1", name: "Trial balance balanced", state: "pass", detail: "Debits equal credits" },
  { id: "c-2", name: "Every sale posted to ledger", state: "pass", detail: "24 postings verified today" },
  { id: "c-3", name: "Drawer counts approved", state: "warn", detail: "2 drawer counts waiting for approval" },
  { id: "c-4", name: "Months closed on time", state: "warn", detail: "1 month waiting to be closed" },
  { id: "c-5", name: "Failed postings retried", state: "pass", detail: "No failed postings" },
];

export default function Page() {
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Books Check" description="Automatic checks that your accounting is reliable." />
      <Card className="gap-3 py-0">
        <CardContent className="divide-y">
          {checks.map((c) => (
            <div key={c.id} className="flex items-center gap-3 py-3.5 first:pt-4 last:pb-4">
              {c.state === "pass" ? (
                <ShieldCheckIcon className="size-4.5 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <TriangleAlertIcon className="size-4.5 text-amber-500" />
              )}
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium">{c.name}</div>
                <CardDescription className="text-xs">{c.detail}</CardDescription>
              </div>
              <Badge variant={c.state === "pass" ? "success" : "warning"} className="text-[11px]">
                {c.state === "pass" ? "OK" : "Needs attention"}
              </Badge>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
