import { PageHeader } from "@/components/layout/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

const rows = [
  { label: "Opening equity", value: -350000 },
  { label: "Owner put money in", value: 50000 },
  { label: "Owner took money out", value: -12000 },
  { label: "Net profit (loss)", value: -537.22 },
  { label: "Closing equity", value: -412537.22, bold: true },
];

export default function Page() {
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Changes in Equity" description="How the owner's stake in the business changed." />
      <Card className="gap-0 max-w-2xl py-0">
        <CardHeader className="border-b py-4">
          <CardTitle className="text-base">This month</CardTitle>
        </CardHeader>
        <CardContent className="divide-y">
          {rows.map((r) => (
            <div key={r.label} className={`flex items-center justify-between py-3 ${r.bold ? "font-semibold" : ""}`}>
              <span className={r.bold ? "" : "text-muted-foreground"}>{r.label}</span>
              <span className="tabular-nums">{r.value.toLocaleString()}</span>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
