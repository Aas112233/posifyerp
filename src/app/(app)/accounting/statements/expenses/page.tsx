import { PageHeader } from "@/components/layout/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";

const rows = [
  { label: "Salaries", value: 5849.35, total: 5855.4 },
  { label: "Rent", value: 0, total: 5855.4 },
  { label: "Utilities", value: 6.05, total: 5855.4 },
];

export default function Page() {
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Expenses by Category" description="Where operating money went this month." />
      <div className="grid max-w-3xl gap-3 md:grid-cols-2">
        {rows.map((r) => (
          <Card key={r.label} className="gap-2">
            <CardHeader className="space-y-0 pb-0">
              <CardTitle className="flex items-center justify-between text-sm font-medium">
                {r.label}
                <span className="text-base tabular-nums">{r.value.toLocaleString()}</span>
              </CardTitle>
              <CardDescription className="text-xs">{Math.round((r.value / r.total) * 100)}% of expenses</CardDescription>
            </CardHeader>
            <CardContent>
              <Progress value={(r.value / r.total) * 100} className="h-2" />
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
