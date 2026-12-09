"use client";

// Loyalty points.
//
// A point is a discount the shop has promised and not yet given, so a points
// balance is a liability in the same family as a gift card balance. It is stored
// the same way for the same reason: as an append-only ledger, with the number a
// screen shows derived from it.
//
// Two rules shape the whole file:
//
//  1. Earning follows the goods. A line's own `loyaltyMode` beats the shop rate,
//     so a margin-heavy product can carry three times the points and a loss-leader
//     can carry none, without a special case in the till.
//  2. Spending is oldest-first. Each grant remembers what is left of it
//     (`remaining`), which is the only way expiry can say "the points you earned
//     in March are gone" while leaving December's alone. Without that, an expiry
//     rule quietly burns the wrong points and the customer notices first.

import { createCollection } from "@/lib/data/store";
import { customersStore, productsStore } from "@/lib/data/collections";
import type { LoyaltySettings, PointTxn, SaleLine } from "@/types";

const round2 = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;

export type LoyaltyResult<T = Record<never, never>> = ({ ok: true } & T) | { ok: false; error: string };

/**
 * One row, edited on Settings → Loyalty. The defaults are the shape of a normal
 * retail scheme: 1 point per whole unit of money, 1 point worth 1 cent, no
 * expiry, and nothing spendable below 100 points so a till never offers to shave
 * a rounding artefact off a bill.
 */
export const loyaltySettingsStore = createCollection<LoyaltySettings>([
  {
    id: "loyalty-settings",
    enabled: true,
    pointsPerAmount: 1,
    amountStep: 1,
    pointValue: 0.01,
    earnRounding: "down",
    expiresAfterMonths: 0,
    minPointsToRedeem: 100,
    maxPercentOfSale: 50,
    requireAuthorisation: false,
  },
]);

export const loyaltySettings = (): LoyaltySettings => loyaltySettingsStore.get()[0];

export function updateLoyaltySettings(patch: Partial<LoyaltySettings>, actor = "Back office") {
  const clean = { ...patch };
  delete clean.id;
  // A rate of 0 or a negative step would make every earn divide by zero or run
  // backwards, so the settings row cannot be typed into an unusable state.
  if (clean.amountStep !== undefined && !(Number(clean.amountStep) > 0)) clean.amountStep = 1;
  if (clean.pointValue !== undefined) clean.pointValue = Math.max(0, Number(clean.pointValue) || 0);
  if (clean.pointsPerAmount !== undefined) clean.pointsPerAmount = Math.max(0, Number(clean.pointsPerAmount) || 0);
  if (clean.expiresAfterMonths !== undefined) clean.expiresAfterMonths = Math.max(0, Math.trunc(clean.expiresAfterMonths));
  loyaltySettingsStore.update(loyaltySettings().id, clean);
  void actor;
}

export const pointsTxnStore = createCollection<PointTxn>([]);

/**
 * The seeded customers already displayed a loyalty figure with nothing behind it.
 * Rather than silently zero it, each becomes an opening ledger entry, so the
 * number on the customers table reconciles to something from the first render.
 */
for (const customer of customersStore.get()) {
  if (customer.loyaltyPoints <= 0) continue;
  pointsTxnStore.add({
    customerId: customer.id,
    at: customer.createdAt,
    kind: "seed",
    points: customer.loyaltyPoints,
    balanceAfter: customer.loyaltyPoints,
    remaining: customer.loyaltyPoints,
    expiresAt: null,
    actor: "Demo Owner",
    note: "Balance when points tracking began",
  });
}

// ---- Reading ----

const grantsOf = (customerId: string) =>
  pointsTxnStore.get().filter((t) => t.customerId === customerId && (t.remaining ?? 0) > 0);

/** The derived balance, oldest entries first for everything that spends it. */
export function pointsBalanceOf(customerId: string): number {
  return pointsTxnStore.get().filter((t) => t.customerId === customerId).reduce((sum, t) => sum + t.points, 0);
}

export const pointsTxnsOf = (customerId: string): PointTxn[] =>
  pointsTxnStore.get().filter((t) => t.customerId === customerId).sort((a, b) => b.at.localeCompare(a.at));

/** How much a balance is worth in money right now — the loyalty liability. */
export const valueOf = (points: number) => round2(points * loyaltySettings().pointValue);

export function loyaltyLiability(): number {
  const total = customersStore.get().reduce((sum, c) => sum + pointsBalanceOf(c.id), 0);
  return valueOf(total);
}

/**
 * Mirrors the ledger onto `Customer.loyaltyPoints`, which the customers table and
 * the reports engine already read. It is a cache with exactly one writer; the
 * ledger stays the thing that is true.
 */
function syncMirror(customerId: string, balance: number) {
  if (customersStore.get().some((c) => c.id === customerId)) customersStore.update(customerId, { loyaltyPoints: balance });
}

// ---- Earning ----

export type EarnBreakdown = {
  points: number;
  /** Money the points were computed on. On the receipt, not just in the maths. */
  basis: number;
  /** Per-line detail so a customer can be told which item paid for what. */
  lines: { productName: string; points: number }[];
  skipped: string[];
};

/**
 * What a basket earns. Per item where the product says so, per amount otherwise.
 *
 * The rate is applied to the money the customer actually handed over — the sale
 * total, tax and rounding included, whichever tender it came in on — rather than
 * to the line nets, because that is the number on the receipt and the one a
 * customer will count with. Lines that carry their own rule are taken out of that
 * pool first and the remainder is shared by value, so a basket of one bonus item
 * and nine ordinary ones does not lose the ordinary nine.
 */
export function pointsForSale(lines: SaleLine[], total: number): EarnBreakdown {
  const settings = loyaltySettings();
  if (!settings.enabled) return { points: 0, basis: 0, lines: [], skipped: [] };

  const step = settings.amountStep > 0 ? settings.amountStep : 1;
  const products = productsStore.get();
  const detail: { productName: string; points: number }[] = [];
  const skipped: string[] = [];
  let netAll = 0;
  let netOnOtherRules = 0;
  let fixedPoints = 0;

  for (const line of lines) {
    const product = products.find((p) => p.id === line.productId);
    const net = Math.max(0, line.lineTotal);
    netAll += net;
    const mode = product?.loyaltyMode ?? "default";
    if (mode === "none") {
      netOnOtherRules += net;
      if (product) skipped.push(product.name);
      continue;
    }
    if (mode === "fixed") {
      const earned = (product?.loyaltyPoints ?? 0) * line.quantity;
      netOnOtherRules += net;
      fixedPoints += earned;
      if (earned) detail.push({ productName: product?.name ?? line.productName, points: earned });
    }
  }

  const rateNet = Math.max(0, netAll - netOnOtherRules);
  const share = netAll > 0 ? rateNet / netAll : 1;
  const basis = round2(Math.max(0, total) * share);
  const raw = fixedPoints + (settings.pointsPerAmount * basis) / step;
  return { points: roundPoints(raw), basis, lines: detail, skipped };

  function roundPoints(value: number) {
    if (settings.earnRounding === "up") return Math.ceil(value - 1e-9);
    if (settings.earnRounding === "nearest") return Math.round(value);
    return Math.floor(value + 1e-9);
  }
}

/** Records the earning a completed sale caused. Never called by a screen directly. */
export function earnForSale(input: {
  customerId: string;
  points: number;
  actor: string;
  receiptNo: string;
  terminalId?: string;
}): PointTxn | undefined {
  if (input.points <= 0) return undefined;
  const settings = loyaltySettings();
  const at = new Date();
  const txn = pointsTxnStore.add({
    customerId: input.customerId,
    at: at.toISOString(),
    kind: "earn",
    points: Math.trunc(input.points),
    balanceAfter: pointsBalanceOf(input.customerId) + Math.trunc(input.points),
    remaining: Math.trunc(input.points),
    expiresAt: settings.expiresAfterMonths > 0 ? addMonths(at, settings.expiresAfterMonths).toISOString() : null,
    receiptNo: input.receiptNo,
    terminalId: input.terminalId,
    actor: input.actor,
  });
  syncMirror(input.customerId, txn.balanceAfter);
  return txn;
}

// ---- Spending ----

/**
 * How many points may still be spent on a sale of `total`: not more than the
 * balance, not more than the shop's share-of-bill ceiling, and not below its
 * floor. 0 means the offer is not worth showing.
 */
export function redeemablePointsFor(customerId: string, total: number): number {
  const settings = loyaltySettings();
  if (!settings.enabled) return 0;
  const balance = pointsBalanceOf(customerId);
  if (balance < settings.minPointsToRedeem) return 0;
  const ceiling = settings.maxPercentOfSale >= 100 ? Infinity : Math.floor((total * (settings.maxPercentOfSale / 100)) / settings.pointValue);
  return Math.max(0, Math.min(balance, ceiling));
}

/**
 * Spend points on a sale. Returns the money they took off, which is what the
 * tender line and the receipt both show.
 */
export function redeemPoints(input: {
  customerId: string;
  points: number;
  actor: string;
  receiptNo: string;
  terminalId?: string;
}): LoyaltyResult<{ points: number; value: number; balance: number }> {
  const settings = loyaltySettings();
  if (!settings.enabled) return { ok: false, error: "Loyalty is switched off in settings." };
  const wanted = Math.trunc(Number(input.points) || 0);
  if (wanted <= 0) return { ok: false, error: "How many points to spend?" };
  if (wanted < settings.minPointsToRedeem) {
    return { ok: false, error: `The minimum redemption is ${settings.minPointsToRedeem} points.` };
  }
  const balance = pointsBalanceOf(input.customerId);
  if (wanted > balance) {
    return { ok: false, error: `This customer has ${balance} points, not ${wanted}.` };
  }

  // Oldest grant first, so what is about to expire is what gets used.
  const grants = grantsOf(input.customerId).sort((a, b) => a.at.localeCompare(b.at));
  let left = wanted;
  for (const grant of grants) {
    if (left <= 0) break;
    const take = Math.min(grant.remaining ?? 0, left);
    pointsTxnStore.update(grant.id, { remaining: (grant.remaining ?? 0) - take });
    left -= take;
  }

  const after = balance - wanted;
  const txn = pointsTxnStore.add({
    customerId: input.customerId,
    at: new Date().toISOString(),
    kind: "redeem",
    points: -wanted,
    balanceAfter: after,
    receiptNo: input.receiptNo,
    terminalId: input.terminalId,
    actor: input.actor,
  });
  syncMirror(input.customerId, after);
  return { ok: true, points: wanted, value: valueOf(wanted), balance: txn.balanceAfter };
}

/**
 * Undo what a void did, in both directions: the points the sale earned come off,
 * the points it spent go back. A void is not a partial event — the customer
 * should be exactly where they were before it.
 */
export function reverseLoyaltyForVoid(sale: {
  customerId?: string;
  pointsEarned?: number;
  pointsRedeemed?: number;
  receiptNo: string;
  terminalId?: string;
}): void {
  const customerId = sale.customerId;
  if (!customerId) return;

  if ((sale.pointsEarned ?? 0) > 0) {
    const balance = pointsBalanceOf(customerId);
    const back = Math.min(balance, sale.pointsEarned ?? 0);
    if (back > 0) {
      const txn = pointsTxnStore.add({
        customerId,
        at: new Date().toISOString(),
        kind: "reversal",
        points: -back,
        balanceAfter: balance - back,
        receiptNo: sale.receiptNo,
        terminalId: sale.terminalId,
        actor: "Back office",
        note: `Reversed ${sale.receiptNo}`,
      });
      syncMirror(customerId, txn.balanceAfter);
    }
  }

  if ((sale.pointsRedeemed ?? 0) > 0) {
    const balance = pointsBalanceOf(customerId);
    const txn = pointsTxnStore.add({
      customerId,
      at: new Date().toISOString(),
      kind: "reversal",
      points: sale.pointsRedeemed ?? 0,
      balanceAfter: balance + (sale.pointsRedeemed ?? 0),
      // A refunded grant is as old as the sale that spent it, so it expires on
      // its own schedule rather than getting a fresh lease of life.
      remaining: sale.pointsRedeemed,
      expiresAt: null,
      receiptNo: sale.receiptNo,
      terminalId: sale.terminalId,
      actor: "Back office",
      note: `Returned from voided ${sale.receiptNo}`,
    });
    syncMirror(customerId, txn.balanceAfter);
  }
}

/** Back-office correction: a goodwill grant, or taking points back off a cheat. */
export function adjustPoints(input: {
  customerId: string;
  points: number;
  actor: string;
  note: string;
}): LoyaltyResult<{ balance: number }> {
  const points = Math.trunc(Number(input.points) || 0);
  if (points === 0) return { ok: false, error: "Enter the points to add or remove." };
  if (input.note.trim().length < 3) return { ok: false, error: "Say why the balance is changing." };
  if (!customersStore.get().some((c) => c.id === input.customerId)) return { ok: false, error: "That customer is not in the book." };

  const balance = pointsBalanceOf(input.customerId);
  if (balance + points < 0) {
    return { ok: false, error: `This would leave the balance at ${balance + points}, and points cannot go negative.` };
  }
  const txn = pointsTxnStore.add({
    customerId: input.customerId,
    at: new Date().toISOString(),
    kind: "adjust",
    points,
    balanceAfter: balance + points,
    remaining: points > 0 ? points : undefined,
    expiresAt: points > 0 && loyaltySettings().expiresAfterMonths > 0 ? addMonths(new Date(), loyaltySettings().expiresAfterMonths).toISOString() : null,
    actor: input.actor,
    note: input.note.trim(),
  });
  syncMirror(input.customerId, txn.balanceAfter);
  return { ok: true, balance: txn.balanceAfter };
}

// ---- Expiry ----

/**
 * Burn whatever of each grant is old enough to die. Called from the loyalty
 * screen rather than a scheduler: this app has no clock to run, and a sweep is
 * idempotent, so running it on demand gives the same answer as running it nightly.
 */
export function expirePoints(now: Date = new Date()): { customerId: string; points: number }[] {
  if (loyaltySettings().expiresAfterMonths <= 0) return [];
  const out: { customerId: string; points: number }[] = [];
  for (const grant of pointsTxnStore.get()) {
    if ((grant.remaining ?? 0) <= 0 || !grant.expiresAt) continue;
    if (new Date(grant.expiresAt).getTime() > now.getTime()) continue;
    const dying = grant.remaining ?? 0;
    pointsTxnStore.update(grant.id, { remaining: 0 });
    const balance = pointsBalanceOf(grant.customerId);
    const txn = pointsTxnStore.add({
      customerId: grant.customerId,
      at: now.toISOString(),
      kind: "expire",
      points: -dying,
      balanceAfter: balance - dying,
      actor: "System",
      note: `Expired points from ${new Date(grant.at).toLocaleDateString()}`,
    });
    syncMirror(grant.customerId, txn.balanceAfter);
    out.push({ customerId: grant.customerId, points: dying });
  }
  return out;
}

/** What is about to be lost, so the screen can warn before it happens. */
export function expiringSoon(customerId: string, withinDays = 30, now: Date = new Date()) {
  const until = now.getTime() + withinDays * 86400_000;
  return pointsTxnStore
    .get()
    .filter((t) => t.customerId === customerId && (t.remaining ?? 0) > 0 && t.expiresAt && new Date(t.expiresAt).getTime() <= until)
    .reduce((sum, t) => sum + (t.remaining ?? 0), 0);
}

const addMonths = (from: Date, months: number) => {
  const at = new Date(from);
  at.setMonth(at.getMonth() + months);
  return at;
};
