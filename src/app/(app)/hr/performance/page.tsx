import { PageHeader } from "@/components/layout/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { sales } from "@/lib/data/mock";

export default function Page() {
  const byStaff = new Map<string, number>();
  for (const s of sales) byStaff.set(s.staffName, (byStaff.get(s.staffName) ?? 0) + s.items);
  const max = Math.max(...byStaff.values(), 1);

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Performance" description="Who is selling the most this month." />
      <div className="grid max-w-3xl gap-3 md:grid-cols-2">
        {[...byStaff.entries()].map(([name, items], i) => (
          <Card key={name} className="gap-2">
            <CardHeader className="space-y-0 pb-0">
              <CardTitle className="flex items-center justify-between text-sm font-medium">
                <span className="flex items-center gap-2">
                  {name}
                  {i === 0 && <Badge variant="success" className="text-[10px]">Top</Badge>}
                </span>
                <span className="tabular-nums">{items} items</span>
              </CardTitle>
              <CardDescription className="text-xs">{Math.round((items / max) * 100)}% of top seller</CardDescription>
            </CardHeader>
            <CardContent>
              <Progress value={(items / max) * 100} className="h-2" />
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
