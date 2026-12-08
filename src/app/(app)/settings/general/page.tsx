"use client";

import * as React from "react";
import { useForm, Controller } from "react-hook-form";
import { z } from "zod";
import { CheckCircle2Icon } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { Field, FieldContent, FieldDescription, FieldLabel } from "@/components/ui/field";

const settingsSchema = z.object({
  storeName: z.string().min(2),
  currency: z.string().min(1),
  taxRate: z.coerce.number().min(0).max(100),
  timezone: z.string().min(1),
  askCustomer: z.boolean(),
  autoPrint: z.boolean(),
  priceOverride: z.boolean(),
});

type SettingsValues = z.infer<typeof settingsSchema>;

const posToggles: { name: keyof SettingsValues; title: string; desc: string }[] = [
  { name: "priceOverride", title: "Allow price override", desc: "Cashiers can change a price with permission" },
  { name: "askCustomer", title: "Ask for customer on every sale", desc: "Prompt to attach a customer before charging" },
  { name: "autoPrint", title: "Print receipt automatically", desc: "Receipts print as soon as a sale completes" },
];

export default function Page() {
  const [saved, setSaved] = React.useState(false);
  const { register, control, handleSubmit } = useForm<SettingsValues>({
    defaultValues: {
      storeName: "Posify Demo Store",
      currency: "USD ($)",
      taxRate: 15,
      timezone: "GMT+3",
      priceOverride: false,
      askCustomer: false,
      autoPrint: true,
    },
  });

  function onSubmit() {
    setSaved(true);
    setTimeout(() => setSaved(false), 3000);
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-4">
      <PageHeader
        title="Settings"
        description="Store name, currency, tax and how the POS behaves."
        actions={
          <div className="flex items-center gap-2">
            {saved && (
              <span className="inline-flex items-center gap-1 text-sm font-medium text-emerald-600 dark:text-emerald-400">
                <CheckCircle2Icon className="size-4" />
                Saved
              </span>
            )}
            <Button type="submit">Save changes</Button>
          </div>
        }
      />
      <div className="grid max-w-3xl gap-4">
        <Card className="gap-4">
          <CardHeader className="space-y-0">
            <CardTitle className="text-base">General</CardTitle>
            <CardDescription>The basics of your store.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-2">
              <Label htmlFor="storeName">Store name</Label>
              <Input id="storeName" {...register("storeName")} />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="currency">Currency</Label>
              <Input id="currency" {...register("currency")} />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="taxRate">Tax rate (%)</Label>
              <Input id="taxRate" type="number" step="0.01" {...register("taxRate")} />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="timezone">Timezone</Label>
              <Input id="timezone" {...register("timezone")} />
            </div>
          </CardContent>
        </Card>

        <Card className="gap-4">
          <CardHeader className="space-y-0">
            <CardTitle className="text-base">POS</CardTitle>
            <CardDescription>How the till works.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {posToggles.map((t) => (
              <Controller
                key={t.name}
                control={control}
                name={t.name}
                render={({ field }) => (
                  <Field orientation="horizontal">
                    <FieldContent>
                      <FieldLabel htmlFor={t.name}>{t.title}</FieldLabel>
                      <FieldDescription>{t.desc}</FieldDescription>
                    </FieldContent>
                    <Switch checked={Boolean(field.value)} onCheckedChange={field.onChange} id={t.name} />
                  </Field>
                )}
              />
            ))}
          </CardContent>
        </Card>

        <Separator />

        <Card className="border-destructive/40 py-0">
          <CardContent className="flex items-center justify-between px-6 py-4">
            <div>
              <div className="text-sm font-medium text-destructive">Demo mode</div>
              <CardDescription className="text-xs">Settings changes are disabled on the real demo site — this replica saves locally.</CardDescription>
            </div>
            <Badge variant="secondary">Local only</Badge>
          </CardContent>
        </Card>
      </div>
    </form>
  );
}
