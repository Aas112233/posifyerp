"use client";

import Link from "next/link";
import * as React from "react";
import { useForm } from "react-hook-form";
import { CheckCircle2Icon } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CURRENCY_OPTIONS, appSettingsStore, setCurrency, setMoneyDecimals, setQuantityDecimals } from "@/lib/data/app-settings";
import { useCollection } from "@/lib/data/store";

type SettingsValues = {
  storeName: string;
  timezone: string;
  askCustomer: boolean;
  autoPrint: boolean;
  priceOverride: boolean;
};


export default function Page() {
  const [saved, setSaved] = React.useState(false);
  const { register, handleSubmit } = useForm<SettingsValues>({
    defaultValues: {
      storeName: "Posify Demo Store",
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
              <Label>Tax rates</Label>
              <p className="text-sm text-muted-foreground">
                Rates are not typed on this screen. The whole app — sale and purchase
                documents, products, tills — picks from one shared VAT list.
              </p>
              <Button
                variant="outline"
                size="sm"
                className="w-fit"
                render={<Link href="/accounting/vat" />}
              >
                Manage VAT types
              </Button>
            </div>
            {/* The decimal master: what the app SHOWS, everywhere, at once.
                Money 0 fits dinar-style currencies, 3 fits mills; quantities
                default 3 for half-gram trades. */}
            <div className="grid gap-2">
              <Label htmlFor="moneyDecimals">Money decimals</Label>
              <Select
                items={[0, 1, 2, 3, 4].map((n) => ({ value: String(n), label: n === 2 ? "2 (standard)" : String(n) }))}
                value={String(appSettings.moneyDecimals ?? 2)}
                onValueChange={(value) => setMoneyDecimals(Number(value))}
              >
                <SelectTrigger id="moneyDecimals" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {[0, 1, 2, 3, 4].map((n) => (
                    <SelectItem key={n} value={String(n)}>
                      {n === 2 ? "2 (standard)" : n === 0 ? "0 — no cents shown" : String(n)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">Every amount in the app rounds its display to this.</p>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="qtyDecimals">Quantity decimals</Label>
              <Select
                items={[0, 1, 2, 3].map((n) => ({ value: String(n), label: n === 3 ? "3 (finest)" : String(n) }))}
                value={String(appSettings.quantityDecimals ?? 3)}
                onValueChange={(value) => setQuantityDecimals(Number(value))}
              >
                <SelectTrigger id="qtyDecimals" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {[0, 1, 2, 3].map((n) => (
                    <SelectItem key={n} value={String(n)}>
                      {n === 3 ? "3 (finest)" : String(n)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">Stock counts, line quantities and on-hand readouts follow this.</p>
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
