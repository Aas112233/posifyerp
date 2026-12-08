import { PageHeader } from "@/components/layout/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

const sections = [
  {
    title: "Assets",
    rows: [
      { label: "Cash drawer", value: 135308.66 },
      { label: "Bank account", value: -48412.71 },
      { label: "Inventory", value: 88450.2 },
      { label: "Fixed assets (net)", value: 34245 },
    ],
  },
  {
    title: "Liabilities",
    rows: [
      { label: "Accounts payable", value: 614900 },
      { label: "Tax payable", value: 1240.16 },
    ],
  },
  {
    title: "Equity",
    rows: [
      { label: "Owner's money in less out", value: 46000 },
      { label: "Retained earnings", value: -404567.35 },
    ],
  },
];

export default function Page() {
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Balance Sheet" description="What you own, what you owe and what is yours." />
      <div className="grid max-w-3xl gap-4 md:grid-cols-3">
        {sections.map((s) => (
          <Card key={s.title} className="gap-0 py-0">
            <CardHeader className="border-b py-3">
              <CardTitle className="text-sm">{s.title}</CardTitle>
            </CardHeader>
            <CardContent className="divide-y">
              {s.rows.map((r) => (
                <div key={r.label} className="flex items-center justify-between gap-2 py-2.5 text-sm">
                  <span className="text-muted-foreground">{r.label}</span>
                  <span className="font-medium tabular-nums">{r.value.toLocaleString()}</span>
                </div>
              ))}
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
