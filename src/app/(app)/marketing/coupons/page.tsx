"use client";

import { CouponForm } from "@/components/forms/marketing-forms";
import { couponsStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import { DataTablePage, type Column } from "@/components/shared/data-table-page";
import { StatusBadge } from "@/components/shared/status-badge";

type Coupon = { id: string; code: string; type: string; value: string; used: number; limit: number; status: string };

const coupons: Coupon[] = [
  { id: "cp-1", code: "WELCOME10", type: "Percent", value: "10%", used: 32, limit: 100, status: "active" },
  { id: "cp-2", code: "FREESHIP", type: "Fixed", value: "5.00", used: 12, limit: 50, status: "active" },
  { id: "cp-3", code: "HOLIDAY25", type: "Percent", value: "25%", used: 50, limit: 50, status: "inactive" },
];

const columns: Column<Coupon>[] = [
  { key: "code", header: "Code", cell: (r) => <span className="font-mono text-sm font-medium">{r.code}</span>, sortValue: (r) => r.code },
  { key: "type", header: "Type", cell: (r) => r.type },
  { key: "value", header: "Value", align: "right", cell: (r) => r.value },
  { key: "used", header: "Used", align: "right", cell: (r) => `${r.used} / ${r.limit}` },
  { key: "status", header: "Status", align: "right", cell: (r) => <StatusBadge status={r.status} /> },
];

export default function Page() {
  const coupons = useCollection(couponsStore);
  return (
    <DataTablePage
      title="Coupons"
      description="Discount codes customers can apply at the till."
      searchPlaceholder="Search coupon…"
      searchKeys={(r) => `${r.code} ${r.type}`}
      columns={columns}
      rows={coupons}
      collection={couponsStore}
      action={<CouponForm />}
      editWithForm
    />
  );
}
