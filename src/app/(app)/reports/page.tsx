import { PageHeader } from "@/components/layout/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ArrowRightIcon, BarChart3Icon, LandmarkIcon, PackageIcon, PiggyBankIcon, ReceiptIcon, ShoppingCartIcon, TruckIcon, UsersIcon, WarehouseIcon } from "lucide-react";
import Link from "next/link";

const groups = [
  {
    title: "Sales",
    icon: ReceiptIcon,
    reports: [
      { name: "Sales by day", desc: "Net sales, orders and averages per day" },
      { name: "Sales by product", desc: "What sells, by quantity and revenue" },
      { name: "Sales by category", desc: "Category mix over any period" },
      { name: "Payment methods", desc: "Cash, card and wallet breakdown" },
    ],
  },
  {
    title: "Inventory",
    icon: WarehouseIcon,
    reports: [
      { name: "Stock valuation", desc: "What your shelves are worth at cost" },
      { name: "Low stock", desc: "Everything at or below reorder point" },
      { name: "Movements", desc: "Every stock change, with references" },
    ],
  },
  {
    title: "Purchasing",
    icon: ShoppingCartIcon,
    reports: [
      { name: "Supplier spend", desc: "What you bought and from whom" },
      { name: "Open orders", desc: "Sent orders not fully received yet" },
    ],
  },
  {
    title: "Finance",
    icon: LandmarkIcon,
    reports: [
      { name: "Profit & loss", desc: "Full P&L for any period and branch" },
      { name: "Cash flow", desc: "Money in and out of the business" },
      { name: "Receivables aging", desc: "Customer dues by how late they are" },
      { name: "Tax report", desc: "Tax collected and payable" },
    ],
  },
  {
    title: "Staff",
    icon: UsersIcon,
    reports: [
      { name: "Till reports", desc: "Sales per cashier and register" },
      { name: "Attendance", desc: "On-time, late and absent trends" },
    ],
  },
];

export default function Page() {
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="All reports" description="Sales, stock, buying, profit and money owed, for any period and branch." />
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {groups.map((g) => (
          <Card key={g.title} className="gap-3">
            <CardHeader className="space-y-0 pb-0">
              <CardTitle className="flex items-center gap-2 text-base">
                <g.icon className="size-4 text-primary" />
                {g.title}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-1">
              {g.reports.map((r) => (
                <Link
                  key={r.name}
                  href="/reports"
                  className="group flex items-center gap-2 rounded-lg px-2 py-2 transition-colors hover:bg-muted"
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium">{r.name}</div>
                    <CardDescription className="truncate text-xs">{r.desc}</CardDescription>
                  </div>
                  <ArrowRightIcon className="size-4 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
                </Link>
              ))}
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
