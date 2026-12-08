import { PageHeader } from "@/components/layout/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

const rows = [
  { label: "Cash from customers", value: 45120.4, positive: true },
  { label: "Paid to suppliers", value: -28400.9, positive: false },
  { label: "Operating expenses", value: -6.05, positive: false },
  { label: "Net cash from operations", value: 16713.45, bold: true, positive: true },
  { label: "Owner drawings", value: -12000, positive: false },
  { label: "Net change in cash", value: 4713.45, bold: true, positive: true },
];

export default function Page() {
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Cash Flow" description="Where money came from and where it went." />
      <Card className="gap-0 max-w-2xl py-0">
        <CardHeader className="border-b py-4">
          <CardTitle className="text-base">This month</CardTitle>
        </CardHeader>
        <CardContent className="divide-y">
          {rows.map((r) => (
            <div key={r.label} className={`flex items-center justify-between py-3 ${r.bold ? "font-semibold" : ""}`}>
              <span className={r.bold ? "" : "text-muted-foreground"}>{r.label}</span>
              <span className={`tabular-nums ${r.positive ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400"}`}>
                {r.value > 0 ? "+" : ""}
                {r.value.toLocaleString()}
              </span>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
