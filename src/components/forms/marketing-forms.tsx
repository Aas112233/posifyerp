"use client";

import { z } from "zod";
import { FormDialog, type EditableFormProps } from "@/components/shared/form-dialog";
import { TextInput, TextAreaInput, SelectInput } from "@/components/shared/form-field";
import { campaignsStore, messageTemplatesStore, couponsStore, promotionsStore } from "@/lib/data/collections";
import type { CampaignRow, TemplateRow, CouponRow, PromotionRow } from "@/types";

export function CampaignForm(props: EditableFormProps<CampaignRow> = {}) {
  return (
    <FormDialog
      trigger="New campaign"
      title="New campaign"
      description="Send a message to a group of customers."
      submitLabel="Create campaign"
      collection={campaignsStore}
      // Sent/opened counts and the send state are written when it goes out.
      toRecord={(values) => ({
        name: values.name,
        channel: values.channel,
        audience: values.audience,
      })}
      {...props}
      schema={z.object({
        name: z.string().min(2, "Name is required"),
        channel: z.enum(["SMS", "Email", "WhatsApp", "Push"]),
        audience: z.string().min(1, "Pick an audience"),
      })}
      defaultValues={{}}
      onSubmit={(values) => {
        campaignsStore.add({
          name: values.name,
          channel: values.channel,
          audience: values.audience,
          sent: 0,
          opened: 0,
          status: "draft",
        } as CampaignRow);
      }}
    >
      {({ control }) => (
        <>
          <TextInput control={control} name="name" label="Campaign name" required />
          <div className="grid grid-cols-2 gap-4">
            <SelectInput
              control={control}
              name="channel"
              label="Channel"
              items={["SMS", "Email", "WhatsApp", "Push"].map((c) => ({ value: c, label: c }))}
            />
            <SelectInput
              control={control}
              name="audience"
              label="Audience"
              items={["All customers", "VIP", "Regular", "Wholesale", "Walk-in"].map((a) => ({ value: a, label: a }))}
            />
          </div>
        </>
      )}
    </FormDialog>
  );
}

export function TemplateForm(props: EditableFormProps<TemplateRow> = {}) {
  return (
    <FormDialog
      trigger="New template"
      title="New message template"
      description="Use {{name}}, {{amount}}, {{ref}} as variables."
      submitLabel="Create template"
      collection={messageTemplatesStore}
      toRecord={(values) => ({
        name: values.name,
        channel: values.channel,
        body: values.body,
      })}
      {...props}
      schema={z.object({
        name: z.string().min(2, "Name is required"),
        channel: z.enum(["SMS", "Email", "WhatsApp", "Push"]),
        body: z.string().min(4, "Write the message body"),
      })}
      defaultValues={{}}
      onSubmit={(values) => {
        messageTemplatesStore.add({
          name: values.name,
          channel: values.channel,
          body: values.body,
        } as TemplateRow);
      }}
    >
      {({ control }) => (
        <>
          <div className="grid grid-cols-2 gap-4">
            <TextInput control={control} name="name" label="Template name" required />
            <SelectInput
              control={control}
              name="channel"
              label="Channel"
              items={["SMS", "Email", "WhatsApp", "Push"].map((c) => ({ value: c, label: c }))}
            />
          </div>
          <TextAreaInput control={control} name="body" label="Body" required placeholder="Hi {{name}}, …" rows={4} />
        </>
      )}
    </FormDialog>
  );
}

export function CouponForm(props: EditableFormProps<CouponRow> = {}) {
  return (
    <FormDialog
      trigger="New coupon"
      title="New coupon"
      description="A discount code customers can use at the till."
      submitLabel="Create coupon"
      collection={couponsStore}
      toRecord={(values) => ({
        code: values.code,
        type: values.type,
        // The row stores the amount the way it is displayed: "10%" or "25.00".
        value: values.type === "Percent" ? `${values.value}%` : values.value.toFixed(2),
        limit: values.limit ?? 100,
      })}
      fromRecord={(record) => {
        const stored = String(record.value ?? "");
        const percent = stored.endsWith("%");
        return {
          type: percent ? ("Percent" as const) : ("Fixed" as const),
          value: Number(stored.replace("%", "")) || 0,
        };
      }}
      {...props}
      schema={z.object({
        code: z.string().min(3, "Code required").regex(/^[A-Z0-9]+$/, "Use capitals and numbers only"),
        type: z.enum(["Percent", "Fixed"]),
        value: z.coerce.number().positive("Value required"),
        limit: z.coerce.number().min(1).default(100),
      })}
      defaultValues={{ type: "Percent", limit: 100 }}
      onSubmit={(values) => {
        couponsStore.add({
          code: values.code,
          type: values.type,
          value: values.type === "Percent" ? `${values.value}%` : values.value.toFixed(2),
          used: 0,
          limit: values.limit ?? 100,
          status: "active",
        } as CouponRow);
      }}
    >
      {({ control }) => (
        <>
          <div className="grid grid-cols-2 gap-4">
            <TextInput control={control} name="code" label="Code" required placeholder="WELCOME10" />
            <SelectInput
              control={control}
              name="type"
              label="Type"
              items={[{ value: "Percent", label: "Percent off" }, { value: "Fixed", label: "Fixed amount" }]}
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <TextInput control={control} name="value" label="Value" type="number" step="0.01" required />
            <TextInput control={control} name="limit" label="Max uses" type="number" />
          </div>
        </>
      )}
    </FormDialog>
  );
}

export function PromotionForm(props: EditableFormProps<PromotionRow> = {}) {
  return (
    <FormDialog
      trigger="New promotion"
      title="New promotion"
      description="Automatic discounts by time, bundle or category."
      submitLabel="Create promotion"
      collection={promotionsStore}
      toRecord={(values) => ({
        name: values.name,
        kind: values.kind,
        when: values.when,
      })}
      {...props}
      schema={z.object({
        name: z.string().min(2, "Name is required"),
        kind: z.enum(["Time-based discount", "Bundle deal", "Category discount"]),
        when: z.string().min(2, "Say where/when it applies"),
      })}
      defaultValues={{}}
      onSubmit={(values) => {
        promotionsStore.add({
          name: values.name,
          kind: values.kind,
          when: values.when,
          status: "active",
        } as PromotionRow);
      }}
    >
      {({ control }) => (
        <>
          <TextInput control={control} name="name" label="Promotion name" required />
          <div className="grid grid-cols-2 gap-4">
            <SelectInput
              control={control}
              name="kind"
              label="Kind"
              items={["Time-based discount", "Bundle deal", "Category discount"].map((k) => ({ value: k, label: k }))}
            />
            <TextInput control={control} name="when" label="Applies to" required placeholder="e.g. Daily 14:00–16:00" />
          </div>
        </>
      )}
    </FormDialog>
  );
}
