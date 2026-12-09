"use client";

import { TemplateForm } from "@/components/forms/marketing-forms";
import { messageTemplatesStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import { DataTablePage, type Column } from "@/components/shared/data-table-page";

type Template = { id: string; name: string; channel: string; body: string };

const templates: Template[] = [
  { id: "tp-1", name: "Order receipt", channel: "SMS", body: "Thanks {{name}}! Your order {{ref}} totaled {{amount}}." },
  { id: "tp-2", name: "Payment reminder", channel: "WhatsApp", body: "Hi {{name}}, a friendly reminder about {{amount}} due." },
  { id: "tp-3", name: "Promotion blast", channel: "SMS", body: "{{name}}, enjoy {{percent}}% off this weekend!" },
];

const columns: Column<Template>[] = [
  { key: "name", header: "Template", cell: (r) => <span className="font-medium">{r.name}</span>, sortValue: (r) => r.name },
  { key: "channel", header: "Channel", cell: (r) => r.channel },
  { key: "body", header: "Body", cell: (r) => <span className="max-w-[360px] truncate text-muted-foreground">{r.body}</span> },
];

export default function Page() {
  const templates = useCollection(messageTemplatesStore);
  return (
    <DataTablePage
      title="Templates"
      description="Reusable message templates with variables."
      searchPlaceholder="Search template…"
      searchKeys={(r) => `${r.name} ${r.channel}`}
      columns={columns}
      rows={templates}
      collection={messageTemplatesStore}
      action={<TemplateForm />}
      editWithForm
    />
  );
}
