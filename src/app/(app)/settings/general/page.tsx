"use client";

import Link from "next/link";
import * as React from "react";
import { useForm, Controller } from "react-hook-form";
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CURRENCY_OPTIONS, appSettingsStore, setCurrency } from "@/lib/data/app-settings";
import { useCollection } from "@/lib/data/store";

type SettingsValues = {
  storeName: string;
  taxRate: number;
  timezone: string;
  askCustomer: boolean;
  autoPrint: boolean;
  priceOverride: boolean;
};


export default function Page() {
  const [saved, setSaved] = React.useState(false);
  const { register, control, handleSubmit } = useForm<SettingsValues>({
    defaultValues: {
      storeName: "Posify Demo Store",
      taxRate: 15,
      timezone: "GMT+3",
      priceOverride: false,
      askCustomer: false,
      autoPrint: true,
    },
  });
  // Currency is its own live setting: picking one re-labels the whole app at once.
  const [appSettings] = useCollection(appSettingsStore);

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
              <Select
                items={CURRENCY_OPTIONS.map((option) => ({ ...option }))}
                value={appSettings.currency}
                onValueChange={(value) => setCurrency(String(value))}
              >
                <SelectTrigger id="currency" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CURRENCY_OPTIONS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">Applies across the app immediately.</p>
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

        {/* POS behaviour lives with the till, not here: these controls used to sit
            on this form and save nothing. See POS → POS setup. */}
        <Card className="gap-4">
          <CardHeader className="space-y-0">
            <CardTitle className="text-base">POS</CardTitle>
            <CardDescription>
              Receipt format, tax at the counter, cash shortcuts and the rest of the till rules are
              managed on the POS setup screen.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button variant="outline" size="sm" render={<Link href="/pos/setup" />}>
              Open POS setup
            </Button>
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
