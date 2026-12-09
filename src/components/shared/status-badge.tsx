import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

type Variant = "default" | "secondary" | "destructive" | "outline" | "success" | "warning" | "info";

const statusMap: Record<string, Variant> = {
  // sales / payments
  completed: "success",
  paid: "success",
  due: "warning",
  overdue: "destructive",
  voided: "destructive",
  returned: "info",
  part_returned: "info",
  partially_returned: "info",
  // purchases
  draft: "secondary",
  sent: "info",
  partially_received: "warning",
  received: "success",
  cancelled: "destructive",
  open: "warning",
  part_paid: "warning",
  // inventory
  in_stock: "success",
  low: "warning",
  out: "destructive",
  // production
  in_progress: "info",
  // products / staff
  active: "success",
  archived: "secondary",
  inactive: "secondary",
  invited: "info",
  // hr
  on_time: "success",
  late: "warning",
  absent: "destructive",
  on_break: "info",
  pending: "warning",
  approved: "success",
  declined: "destructive",
  recorded: "success",
};

export function StatusBadge({ status, className }: { status: string; className?: string }) {
  const variant = statusMap[status] ?? "outline";
  const label = status.replaceAll("_", " ");
  return (
    <Badge variant={variant} className={cn("capitalize", className)}>
      {label}
    </Badge>
  );
}
