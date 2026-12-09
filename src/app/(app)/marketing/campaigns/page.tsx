"use client";

import { CampaignForm } from "@/components/forms/marketing-forms";
import { campaignsStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import { DataTablePage, type Column } from "@/components/shared/data-table-page";
import { StatusBadge } from "@/components/shared/status-badge";

type Campaign = { id: string; name: string; channel: string; audience: string; sent: number; opened: number; status: string };

const campaigns: Campaign[] = [
  { id: "c-1", name: "December sale blast", channel: "SMS", audience: "All customers", sent: 240, opened: 158, status: "sent" },
  { id: "c-2", name: "New year greeting", channel: "WhatsApp", audience: "VIP", sent: 40, opened: 36, status: "draft" },
  { id: "c-3", name: "Loyalty points reminder", channel: "Email", audience: "Regular", sent: 120, opened: 64, status: "sent" },
];

const columns: Column<Campaign>[] = [
  { key: "name", header: "Campaign", cell: (r) => <span className="font-medium">{r.name}</span>, sortValue: (r) => r.name },
  { key: "channel", header: "Channel", cell: (r) => r.channel },
  { key: "audience", header: "Audience", cell: (r) => r.audience },
  { key: "sent", header: "Sent", align: "right", cell: (r) => r.sent, sortValue: (r) => r.sent },
  { key: "opened", header: "Opened", align: "right", cell: (r) => `${r.opened} (${Math.round((r.opened / r.sent) * 100)}%)` },
  { key: "status", header: "Status", align: "right", cell: (r) => <StatusBadge status={r.status} /> },
];

export default function Page() {
  const campaigns = useCollection(campaignsStore);
  return (
    <DataTablePage
      title="Campaigns"
      description="Messages sent to customers in bulk."
      searchPlaceholder="Search campaign…"
      searchKeys={(r) => `${r.name} ${r.channel}`}
      columns={columns}
      rows={campaigns}
      collection={campaignsStore}
      action={<CampaignForm />}
      editWithForm
    />
  );
}
