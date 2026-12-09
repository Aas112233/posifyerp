"use client";

// Gift cards.
//
// A card is money the shop has already taken and not yet earned: the cash lands
// in the drawer on the day it is sold, and the revenue arrives later, when
// somebody spends it. So a balance is not a field here — it is the sum of
// `giftCardTxnStore`, and the only way to change it is to write an entry saying
// what moved, why, against which receipt and by whose hand.
//
// That single choice is what makes the rest of the list possible: a part-refund
// onto a card, a card that stops working at its expiry with nothing scheduled to
// run at midnight, a freeze a manager can lift, and a statement that reconciles
// to the penny against the money that came in.
//
// `expired` and `exhausted` are read from the data rather than stored, for that
// same reason — a stored flag is a second truth that has to be remembered.

import { createCollection } from "@/lib/data/store";
import { customers } from "@/lib/data/mock";
import { appSettings } from "@/lib/data/app-settings";
import { nextDocumentRef } from "@/lib/data/documents";
import type { GiftCard, GiftCardStatus, GiftCardTxn, GiftCardTxnKind } from "@/types";

const round2 = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;

/** Every answer from this module is one of these two shapes. */
export type GiftCardResult<T = Record<never, never>> = ({ ok: true } & T) | { ok: false; error: string };

export const giftCardStore = createCollection<GiftCard>([]);
export const giftCardTxnStore = createCollection<GiftCardTxn>([]);

/**
 * The three cards the app used to show as rows with a typed-in balance. Their
 * balances are kept exactly, but now as an opening `issue` entry, so the money on
 * the shelf has a document behind it from the first render.
 */
function seedCard(input: {
  id: string;
  code: string;
  holder: string;
  amount: number;
  daysAgo: number;
  status: GiftCardStatus;
  expiresAfterDays: number | null;
}) {
  const issuedAt = new Date(Date.now() - input.daysAgo * 86400_000).toISOString();
  giftCardStore.add({
    id: input.id,
    code: input.code,
    customerId: customers.find((c) => c.name === input.holder)?.id ?? null,
    customerName: input.holder,
    issuedAmount: input.amount,
    currency: appSettings().currency,
    issuedAt,
    activatedAt: input.status === "draft" ? null : issuedAt,
    expiresAt: input.expiresAfterDays === null ? null : new Date(Date.now() + input.expiresAfterDays * 86400_000).toISOString(),
    status: input.status,
    canReload: true,
  });
  giftCardTxnStore.add({
    id: `gct-${input.id}-0`,
    cardId: input.id,
    at: issuedAt,
    kind: "issue",
    amount: input.amount,
    balanceAfter: input.amount,
    actor: "Demo Owner",
    note: "Opening balance when card tracking began",
  });
}

seedCard({ id: "gc-1", code: "GC-8842-1001", holder: "Walk-in Customer", amount: 50, daysAgo: 40, status: "active", expiresAfterDays: null });
seedCard({ id: "gc-2", code: "GC-8842-1002", holder: "Rahel Gebre", amount: 12.5, daysAgo: 26, status: "active", expiresAfterDays: 200 });
seedCard({ id: "gc-3", code: "GC-8842-1003", holder: "Amara Alemu", amount: 0, daysAgo: 120, status: "active", expiresAfterDays: null });

// ---- Reading ----

export const cardById = (id: string) => giftCardStore.get().find((c) => c.id === id);
export const cardByCode = (code: string) => {
  const needle = code.trim().toUpperCase();
  return giftCardStore.get().find((c) => c.code.toUpperCase() === needle);
};

export const txnsOf = (cardId: string): GiftCardTxn[] =>
  giftCardTxnStore.get().filter((t) => t.cardId === cardId).sort((a, b) => b.at.localeCompare(a.at));

/** The derived balance. Nothing else in the app computes it. */
export function balanceOf(cardId: string): number {
  return round2(giftCardTxnStore.get().filter((t) => t.cardId === cardId).reduce((sum, t) => sum + t.amount, 0));
}

export function cardsOfCustomer(customerId: string): GiftCard[] {
  return giftCardStore.get().filter((c) => c.customerId === customerId);
}

/**
 * The status the customer actually experiences, derived rather than remembered.
 *
 * `at: null` means "the clock is not available yet" — the first render of a Client
 * Component (see hooks/use-clock.ts). Expiry is then left unjudged, which is why
 * `expired` is never assumed from a null clock; a caller that must decide may only
 * do so with a real time, as the spend path below always does.
 */
export function effectiveStatus(card: GiftCard, at: Date | null = new Date()): GiftCardStatus | "expired" | "exhausted" {
  if (card.status === "voided") return "voided";
  if (card.status === "frozen") return "frozen";
  if (card.status === "draft") return "draft";
  if (at && card.expiresAt && new Date(card.expiresAt).getTime() <= at.getTime()) return "expired";
  if (balanceOf(card.id) <= 0) return "exhausted";
  return "active";
}

/** What the till may spend right now: the balance, or nothing. */
export function spendableOf(card: GiftCard, at: Date | null = new Date()): number {
  return effectiveStatus(card, at) === "active" ? balanceOf(card.id) : 0;
}

/**
 * What the shop owes card holders in total — the gift card liability. `at: null`
 * counts an expired card's balance as still owed, so a screen that has not read the
 * clock yet cannot understate the number; it corrects itself a paint later.
 */
export function giftCardLiability(at: Date | null = new Date()): number {
  return round2(
    giftCardStore
      .get()
      .reduce((sum, c) => sum + (effectiveStatus(c, at) === "voided" ? 0 : Math.max(0, balanceOf(c.id))), 0),
  );
}

/** Cards a till could offer when several belong to the same customer. */
export const redeemableCardsFor = (customerId: string) => cardsOfCustomer(customerId).filter((c) => spendableOf(c) > 0);

// ---- Writing ----

/** One ledger entry plus the invariant that makes a statement readable. */
function post(card: GiftCard, kind: GiftCardTxnKind, amount: number, meta: Partial<GiftCardTxn> & { actor: string }): GiftCardTxn {
  const balanceAfter = round2(balanceOf(card.id) + amount);
  return giftCardTxnStore.add({
    cardId: card.id,
    at: new Date().toISOString(),
    kind,
    amount: round2(amount),
    balanceAfter,
    ...meta,
  });
}

/**
 * Sell a card. The money arrives with it, so the caller is either the till (a
 * tender line) or a back-office issue with a payment already recorded — this
 * function never touches the drawer itself, because a card sold for cash and a
 * card sold on account move money in different places.
 */
export function issueGiftCard(input: {
  amount: number;
  actor: string;
  customerId?: string | null;
  customerName?: string;
  /** Days from today; null or 0 means the card never expires. */
  validForDays?: number | null;
  canReload?: boolean;
  /** A draft card exists on the shelf but no till will take it until it is activated. */
  activate?: boolean;
  receiptNo?: string;
  terminalId?: string;
  branchId?: string;
  note?: string;
}): GiftCardResult<{ card: GiftCard }> {
  const amount = round2(Number(input.amount) || 0);
  if (amount <= 0) return { ok: false, error: "A card has to carry some money." };
  // A ceiling is not paranoia: a typo in a balance field is a five-figure loss
  // that leaves the till with no way to undo it.
  if (amount > 100000) return { ok: false, error: "Amount above the 100,000 limit for one card." };

  const holder = input.customerId
    ? customers.find((c) => c.id === input.customerId)
    : customers.find((c) => c.name === input.customerName);
  if (input.customerId && !holder) return { ok: false, error: "That customer is not in the book." };

  const code = nextDocumentRef("giftCard");
  if (cardByCode(code)) return { ok: false, error: `Card number ${code} is already issued. Reload the page and try again.` };

  const now = new Date();
  const days = Number(input.validForDays) || 0;
  const card = giftCardStore.add({
    code,
    customerId: holder?.id ?? null,
    customerName: holder?.name ?? (input.customerName?.trim() || "Walk-in Customer"),
    issuedAmount: amount,
    currency: appSettings().currency,
    issuedAt: now.toISOString(),
    activatedAt: input.activate === false ? null : now.toISOString(),
    expiresAt: days > 0 ? new Date(now.getTime() + days * 86400_000).toISOString() : null,
    status: input.activate === false ? "draft" : "active",
    canReload: input.canReload !== false,
    note: input.note,
  });
  post(card, "issue", amount, {
    actor: input.actor,
    receiptNo: input.receiptNo,
    terminalId: input.terminalId,
    branchId: input.branchId,
  });
  return { ok: true, card };
}

/** Add money to a card that is already out there. */
export function reloadGiftCard(input: {
  cardId: string;
  amount: number;
  actor: string;
  receiptNo?: string;
  terminalId?: string;
}): GiftCardResult<{ card: GiftCard; balance: number }> {
  const card = cardById(input.cardId);
  if (!card) return { ok: false, error: "That card is not in the register." };
  if (!card.canReload) return { ok: false, error: `${card.code} cannot be reloaded.` };
  if (card.status === "voided") return { ok: false, error: `${card.code} is voided.` };
  if (card.status === "frozen") return { ok: false, error: `${card.code} is frozen — unfreeze it first.` };
  const amount = round2(Number(input.amount) || 0);
  if (amount <= 0) return { ok: false, error: "Enter the amount to add." };
  if (effectiveStatus(card) === "expired") return { ok: false, error: `${card.code} expired — issue a new card instead.` };

  post(card, "reload", amount, { actor: input.actor, receiptNo: input.receiptNo, terminalId: input.terminalId });
  if (card.status === "draft") giftCardStore.update(card.id, { status: "active", activatedAt: card.activatedAt ?? new Date().toISOString() });
  return { ok: true, card: { ...card, status: "active" }, balance: balanceOf(card.id) };
}

/**
 * Spend from a card at the till. Everything a customer can lose money to is
 * checked here rather than in the screen, because the screen is not the only
 * caller once the backend lands.
 */
export function redeemGiftCard(input: {
  cardId: string;
  amount: number;
  actor: string;
  receiptNo?: string;
  terminalId?: string;
}): GiftCardResult<{ applied: number; balance: number }> {
  const card = cardById(input.cardId);
  if (!card) return { ok: false, error: "That card is not in the app." };
  const status = effectiveStatus(card);
  if (status === "voided") return { ok: false, error: `${card.code} is voided.` };
  if (status === "frozen") return { ok: false, error: `${card.code} is frozen.` };
  if (status === "draft") return { ok: false, error: `${card.code} has not been activated yet.` };
  if (status === "expired") return { ok: false, error: `${card.code} expired on ${new Date(card.expiresAt!).toLocaleDateString()}.` };

  const wanted = round2(Number(input.amount) || 0);
  if (wanted <= 0) return { ok: false, error: "Nothing to take off the card." };
  const balance = balanceOf(card.id);
  if (wanted > balance) {
    return { ok: false, error: `${card.code} holds ${balance.toFixed(2)}, not ${wanted.toFixed(2)}.` };
  }

  post(card, "redeem", -wanted, { actor: input.actor, receiptNo: input.receiptNo, terminalId: input.terminalId });
  return { ok: true, applied: wanted, balance: balanceOf(card.id) };
}

/**
 * Put money back on a card after a return. Deliberately separate from `adjust`:
 * a refund is tied to a receipt, an adjustment is somebody overriding the maths,
 * and an auditor needs to tell those two apart.
 */
export function refundToCard(input: {
  cardId: string;
  amount: number;
  actor: string;
  receiptNo: string;
  note?: string;
}): GiftCardResult<{ balance: number }> {
  const card = cardById(input.cardId);
  if (!card) return { ok: false, error: "That card is not in the app." };
  if (card.status === "voided") return { ok: false, error: `${card.code} is voided, so it cannot be credited.` };
  const amount = round2(Number(input.amount) || 0);
  if (amount <= 0) return { ok: false, error: "Nothing to refund." };

  post(card, "refund", amount, { actor: input.actor, receiptNo: input.receiptNo, note: input.note });
  return { ok: true, balance: balanceOf(card.id) };
}

/** Manual correction. The reason is not decoration: it is the audit. */
export function adjustGiftCard(input: {
  cardId: string;
  amount: number;
  actor: string;
  note: string;
}): GiftCardResult<{ balance: number }> {
  const card = cardById(input.cardId);
  if (!card) return { ok: false, error: "That card is not in the app." };
  if (card.status === "voided") return { ok: false, error: `${card.code} is voided.` };
  const amount = round2(Number(input.amount) || 0);
  if (amount === 0) return { ok: false, error: "Enter what to add or take off." };
  if (input.note.trim().length < 3) return { ok: false, error: "Say why the balance is being changed." };
  if (amount < 0 && balanceOf(card.id) + amount < 0) {
    return { ok: false, error: `That would leave ${card.code} in debit, which a card cannot be.` };
  }

  post(card, "adjust", amount, { actor: input.actor, note: input.note.trim() });
  return { ok: true, balance: balanceOf(card.id) };
}

/** Hold a card while a dispute is settled. Lifts without a trace of damage. */
export function freezeGiftCard(cardId: string, actor: string): GiftCardResult<{ card: GiftCard }> {
  const card = cardById(cardId);
  if (!card) return { ok: false, error: "That card is not in the app." };
  if (card.status === "voided") return { ok: false, error: `${card.code} is voided.` };
  giftCardStore.update(cardId, { status: "frozen" });
  post(card, "adjust", 0, { actor, note: "Frozen" });
  return { ok: true, card: { ...card, status: "frozen" } };
}

export function thawGiftCard(cardId: string, actor: string): GiftCardResult<{ card: GiftCard }> {
  const card = cardById(cardId);
  if (!card) return { ok: false, error: "That card is not in the app." };
  if (card.status !== "frozen") return { ok: false, error: `${card.code} is not frozen.` };
  giftCardStore.update(cardId, { status: "active" });
  post(card, "adjust", 0, { actor, note: "Unfrozen" });
  return { ok: true, card: { ...card, status: "active" } };
}

/**
 * Kill a card for good: stolen, cloned, or issued in error. The ledger stays,
 * because the money that bought it was real and somebody has to account for it.
 */
export function voidGiftCard(input: { cardId: string; actor: string; reason: string }): GiftCardResult<{ card: GiftCard }> {
  const card = cardById(input.cardId);
  if (!card) return { ok: false, error: "That card is not in the app." };
  if (card.status === "voided") return { ok: false, error: `${card.code} is already voided.` };
  if (input.reason.trim().length < 3) return { ok: false, error: "A void needs a reason on the record." };

  const written = balanceOf(card.id);
  giftCardStore.update(card.id, { status: "voided" });
  post(card, "close", -written, { actor: input.actor, note: `Voided: ${input.reason.trim()}` });
  return { ok: true, card: { ...card, status: "voided" } };
}

/**
 * Move what is left onto another card — a cracked plastic, or a customer who
 * wants one balance instead of three. Both cards get an entry, so the money is
 * never in two places or none.
 */
export function transferGiftCard(input: {
  fromId: string;
  toId: string;
  actor: string;
  note?: string;
}): GiftCardResult<{ amount: number }> {
  const from = cardById(input.fromId);
  const to = cardById(input.toId);
  if (!from || !to) return { ok: false, error: "Both cards have to exist." };
  if (from.id === to.id) return { ok: false, error: "That is the same card." };
  if (effectiveStatus(from) !== "active") return { ok: false, error: `${from.code} cannot be spent from.` };
  if (effectiveStatus(to) === "voided") return { ok: false, error: `${to.code} is voided.` };
  const amount = balanceOf(from.id);
  if (amount <= 0) return { ok: false, error: `${from.code} has nothing left on it.` };

  post(from, "close", -amount, { actor: input.actor, note: input.note?.trim() || `Transferred to ${to.code}` });
  post(to, "reload", amount, { actor: input.actor, note: input.note?.trim() || `Transferred from ${from.code}` });
  giftCardStore.update(from.id, { status: "voided" });
  return { ok: true, amount };
}

/**
 * The customer-facing statement: newest first, with the running balance the
 * customer was quoted at the time.
 */
export const statementOf = (cardId: string) => txnsOf(cardId);
