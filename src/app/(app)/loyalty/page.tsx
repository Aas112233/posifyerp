"use client";

// Loyalty, in one place: what the scheme gives out, what it owes, and how points
// can be moved by hand.
//
// The rules below are what `recordPosSale` reads through lib/data/loyalty.ts, so
// changing one changes the next sale — there is no second copy of the maths living
// on the till. The balances are derived from the points ledger, which means the
// figure in this table and the figure a cashier is allowed to spend are the same
// number, computed the same way.

import * as React from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { toast } from "sonner";
import { CalendarClockIcon } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { SelectInput, SwitchInput, TextInput } from "@/components/shared/form-field";
import { FormDialog } from "@/components/shared/form-dialog";
import { customersStore } from "@/lib/data/collections";
import {
  adjustPoints,
  expirePoints,
  expiringSoon,
  loyaltyLiability,
  loyaltySettingsStore,
  pointsBalanceOf,
  updateLoyaltySettings,
  valueOf,
} from "@/lib/data/loyalty";
import { useCollection } from "@/lib/data/store";
import { useClock } from "@/hooks/use-clock";
import { formatCurrency } from "@/lib/utils";

const ROUNDING = [
  { value: "down", label: "Round down (best for the shop)" },
  { value: "nearest", label: "Round to nearest" },
  { value: "up", label: "Round up (best for the customer)" },
];

type RuleValues = {
  enabled: boolean;
  pointsPerAmount: number;
  amountStep: number;
  pointValue: number;
  earnRounding: "down" | "nearest" | "up";
  expiresAfterMonths: number;
  minPointsToRedeem: number;
  maxPercentOfSale: number;
  requireAuthorisation: boolean;
};

export default function Page() {
  const [saved, setSaved] = React.useState(false);
  const settings = useCollection(loyaltySettingsStore)[0];
  const customers = useCollection(customersStore);

  const { control, handleSubmit } = useForm<RuleValues>({
    defaultValues: {
      enabled: settings.enabled,
      pointsPerAmount: settings.pointsPerAmount,
      amountStep: settings.amountStep,
      pointValue: settings.pointValue,
      earnRounding: settings.earnRounding,
      expiresAfterMonths: settings.expiresAfterMonths,
      minPointsToRedeem: settings.minPointsToRedeem,
      maxPercentOfSale: settings.maxPercentOfSale,
      requireAuthorisation: settings.requireAuthorisation,
    },
  });

  function onSubmit(values: RuleValues) {
    updateLoyaltySettings(
      {
        enabled: values.enabled,
        pointsPerAmount: Number(values.pointsPerAmount) || 0,
        amountStep: Number(values.amountStep) || 1,
        pointValue: Number(values.pointValue) || 0,
        earnRounding: values.earnRounding,
        expiresAfterMonths: Math.trunc(Number(values.expiresAfterMonths) || 0),
        minPointsToRedeem: Math.trunc(Number(values.minPointsToRedeem) || 0),
        maxPercentOfSale: Math.trunc(Number(values.maxPercentOfSale) || 0),
        requireAuthorisation: values.requireAuthorisation,
      },
      "Loyalty settings",
    );
    setSaved(true);
    setTimeout(() => setSaved(false), 2500);
  }

  // What a basket of a round hundred would earn, so the rule can be read as
  // money rather than as four numbers in a form.
  const step = settings.amountStep > 0 ? settings.amountStep : 1;
  const previewPoints = settings.enabled ? Math.floor((settings.pointsPerAmount * 100) / step) : 0;

  const holders = customers
    .map((c) => ({ ...c, points: pointsBalanceOf(c.id) }))
    .filter((c) => c.points > 0)
    .sort((a, b) => b.points - a.points);

  // What is about to expire needs the clock, which a Client Component may not read
  // during render (see hooks/use-clock.ts), so the figure lands one paint after
  // mount. The ledger does not need its own subscription: every points movement also
  // mirrors onto the customer row below, and this screen is already listening to that.
  const now = useClock();
  const expiring = now ? customers.reduce((sum, c) => sum + expiringSoon(c.id, 30, now), 0) : 0;

  return (
    <form className="flex flex-col gap-4" onSubmit={handleSubmit(onSubmit)}>
      <PageHeader
        title="Loyalty"
        description="Points the shop promises its customers. Rules here are what the till applies to the next sale."
        actions={
          <div className="flex items-center gap-2">
            <GrantPointsForm />
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                const burned = expirePoints();
                toast.success(burned.length ? `Expired points on ${burned.length} account${burned.length === 1 ? "" : "s"}.` : "Nothing has expired yet.");
              }}
            >
              <CalendarClockIcon />
              Run expiry
            </Button>
            {saved && <span className="text-sm font-medium text-emerald-600 dark:text-emerald-400">Saved</span>}
            <Button type="submit">Save rules</Button>
          </div>
        }
      />

      <div className="grid max-w-3xl gap-4">
        <Card className="gap-4">
          <CardHeader className="space-y-0">
            <CardTitle className="text-base">Earning</CardTitle>
            <CardDescription>
              The per-amount rule. A product can override it per item on its own form, which wins for that line.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <SwitchInput control={control} name="enabled" label="Loyalty switched on" />
            <TextInput control={control} name="pointsPerAmount" label="Points earned" type="number" step="1" />
            <TextInput control={control} name="amountStep" label="Per amount spent" type="number" step="0.01" />
            <TextInput control={control} name="pointValue" label="Value of one point" type="number" step="0.001" />
            <SelectInput control={control} name="earnRounding" label="Fractional points" items={ROUNDING} />
            <TextInput control={control} name="expiresAfterMonths" label="Points expire after (months)" type="number" />
            <TextInput control={control} name="minPointsToRedeem" label="Minimum redemption (points)" type="number" />
            <TextInput control={control} name="maxPercentOfSale" label="Most of one sale points may pay (%)" type="number" />
            <SwitchInput control={control} name="requireAuthorisation" label="Spend points only with the holder confirmed" />
          </CardContent>
        </Card>

        <Card className="gap-4">
          <CardHeader className="space-y-0">
            <CardTitle className="text-base">What that means at the till</CardTitle>
            <CardDescription>Read from the rules as they stand, for a sale of 100 before any tender split.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-2 text-sm sm:grid-cols-3">
            <div>
              <div className="text-muted-foreground text-xs">Earned</div>
              <div className="font-medium tabular-nums">{previewPoints} pts</div>
            </div>
            <div>
              <div className="text-muted-foreground text-xs">Worth</div>
              <div className="font-medium tabular-nums">{formatCurrency(valueOf(previewPoints))}</div>
            </div>
            <div>
              <div className="text-muted-foreground text-xs">Spendable on that sale</div>
              <div className="font-medium tabular-nums">
                {formatCurrency(
                  settings.maxPercentOfSale >= 100 ? valueOf(previewPoints) : valueOf(previewPoints) * (settings.maxPercentOfSale / 100),
                )}
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="gap-4">
          <CardHeader className="space-y-0">
            <CardTitle className="text-base">Balances</CardTitle>
            <CardDescription>
              {holders.length} customers hold points. The shop owes{" "}
              <span className="font-medium">{formatCurrency(loyaltyLiability())}</span> against them
              {expiring > 0 ? `, of which ${expiring} points expire within 30 days` : ""}.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-1">
            {holders.length === 0 && <div className="text-sm text-muted-foreground">Nobody has points yet.</div>}
            {holders.slice(0, 12).map((c) => (
              <div key={c.id} className="flex items-center justify-between gap-4 border-b border-border/60 py-2 last:border-0">
                <div className="min-w-0">
                  <div className="truncate text-sm font-medium">{c.name}</div>
                  <div className="text-xs text-muted-foreground">{c.phone}</div>
                </div>
                <div className="text-right">
                  <div className="text-sm font-medium tabular-nums">{c.points} pts</div>
                  <div className="text-xs text-muted-foreground">{formatCurrency(valueOf(c.points))}</div>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </form>
  );
}

/**
 * A goodwill grant, or taking points back off one. The reason is required because
 * a balance moved without one cannot be explained to the customer who finds it.
 */
function GrantPointsForm() {
  const customers = customersStore.get();
  return (
    <FormDialog
      trigger="Adjust points"
      title="Adjust a points balance"
      description="Positive to grant, negative to take back. Both are written to the customer's ledger."
      submitLabel="Apply"
      schema={z.object({
        customerId: z.string().min(1, "Pick a customer"),
        points: z.coerce.number().refine((v) => v !== 0, "Enter a plus or minus number of points"),
        note: z.string().min(3, "Say why"),
      })}
      defaultValues={{ customerId: "", points: 0, note: "" }}
      onSubmit={(values) => {
        const result = adjustPoints({
          customerId: values.customerId,
          points: values.points,
          actor: "Back office",
          note: values.note,
        });
        if (!result.ok) {
          toast.error(result.error);
          return;
        }
        toast.success(`Balance is now ${result.balance} points.`);
      }}
    >
      {({ control }) => (
        <>
          <SelectInput
            control={control}
            name="customerId"
            label="Customer"
            required
            items={customers.map((c) => ({ value: c.id, label: `${c.name} · ${pointsBalanceOf(c.id)} pts` }))}
          />
          <TextInput control={control} name="points" label="Points (+/-)" type="number" required />
          <TextInput control={control} name="note" label="Reason" required placeholder="e.g. Apology for the wrong price on receipt INV-1180" />
        </>
      )}
    </FormDialog>
  );
}
