"use client";

// The one place that decides what something costs.
//
// A price is a product, a unit and — for the customer in front of the counter — a
// channel. Three screens could each work that out and three screens would each get
// it slightly wrong, so they do not: the till, the product form and the customer
// forms all come through here.
//
// The rule, in the order it is applied:
//
//   1. Every product has a shelf price (`Product.price`), which is the price filed
//      under the channel marked `isDefault`. An unassigned customer pays it.
//   2. A customer may be assigned to one channel. If this product is priced in that
//      channel *for the unit being sold*, that price wins — it is an override, not a
//      discount, and it is what rings up.
//   3. A channel price is the channel's own percentage off, applied here, so the
//      stored row stays exactly what the shop typed on the product form.
//   4. Anything that does not resolve falls back to the shelf price rather than to
//      zero. A wholesale buyer buying an item with no wholesale price pays the shelf
//      price; a retired channel stops overriding but stays resolvable, because sales
//      already recorded name it.

import { priceChannelsStore, productsStore } from "@/lib/data/collections";
import { clamp } from "@/lib/utils";
import type { CartLine, Customer, PriceChannelRow, Product } from "@/types";

/** Where a quoted price came from. */
export type PriceSource = "shelf" | "channel";

export type PriceQuote = {
  /** What to charge, per unit, already rounded to money. */
  price: number;
  source: PriceSource;
  /** The channel that supplied it; "" when the answer was the shelf price. */
  channelCode: string;
  /** The shelf price, so a screen can show what the listing was worth. */
  listPrice: number;
};

const money = (value: number) => Math.round(value * 100) / 100;

/** Same unit, tolerating the case and spacing a form or a spreadsheet can leave. */
function sameUnit(a: string | undefined, b: string | undefined): boolean {
  const left = (a ?? "").trim().toLowerCase();
  const right = (b ?? "").trim().toLowerCase();
  return left !== "" && left === right;
}

/** The master, in the order the shop maintains it. */
export function allChannels(rows?: PriceChannelRow[]): PriceChannelRow[] {
  return rows ?? priceChannelsStore.get();
}

/** Channels a form may offer. A retired channel is not offered; history still resolves it. */
export function activeChannels(rows?: PriceChannelRow[]): PriceChannelRow[] {
  return allChannels(rows).filter((channel) => channel.status === "active");
}

/** Resolve a code from a record, retired rows included — an old sale still names its list. */
export function channelByCode(code?: string, rows?: PriceChannelRow[]): PriceChannelRow | undefined {
  if (!code) return undefined;
  return allChannels(rows).find((channel) => channel.code === code);
}

/** The shelf channel: the one whose prices *are* the catalog price. */
export function shelfChannel(rows?: PriceChannelRow[]): PriceChannelRow | undefined {
  const active = activeChannels(rows);
  return active.find((channel) => channel.isDefault) ?? active[0];
}

export function channelNameOf(code?: string): string {
  return channelByCode(code)?.name ?? "";
}

/**
 * True when the code names a list that has been retired, so it no longer moves any
 * price. A screen shows this on a customer rather than leaving them looking like a
 * wholesale buyer who is being charged retail.
 */
export function channelIsRetired(code?: string): boolean {
  const channel = channelByCode(code);
  return Boolean(channel && channel.status !== "active");
}

/**
 * Picker items, keyed by code — the value records store. `keep` re-includes retired
 * rows that are still named by the record being edited, so opening a customer or a
 * product cannot silently drop them off a list they are on. The "no list" choice
 * belongs to the control, not here: a picker's blank option is a UI value, while
 * "" is what the record stores.
 */
export function channelItems(opts: { keep?: (string | undefined)[] } = {}): {
  value: string;
  label: string;
}[] {
  const rows = activeChannels();
  const kept = (opts.keep ?? [])
    .map((code) => channelByCode(code))
    .filter((channel): channel is PriceChannelRow => Boolean(channel) && !rows.includes(channel!));
  return [...rows, ...[...new Set(kept)]].map((channel) => ({
    value: channel.code,
    label: channel.isDefault ? `${channel.name} — base sale price` : channel.name,
  }));
}

/**
 * The channel a customer buys at. Empty, unknown or retired all answer `undefined`,
 * which means the shelf price — a typo on the customer card must never become a
 * free discount, and retiring a list is exactly the act of stopping it applying.
 */
export function customerChannel(customer?: Customer | null): PriceChannelRow | undefined {
  const channel = channelByCode(customer?.priceChannel);
  return channel && channel.status === "active" && !channel.isDefault ? channel : undefined;
}

/**
 * What to charge for one product, in one unit, for one channel.
 *
 * `unitName` defaults to the product's base unit, which is what the till sells and
 * what stock is counted in. Pass the unit when pricing a line that is rung up in a
 * trade pack, or the pack price will not be found.
 */
export function quoteFor(
  product: Product,
  opts: { channelCode?: string; unitName?: string } = {},
): PriceQuote {
  const listPrice = product.price;
  const unitName = opts.unitName ?? product.unitName;
  const channel = customerChannelCodeIsShelf(opts.channelCode)
    ? undefined
    : channelByCode(opts.channelCode);

  const shelf = (): PriceQuote => ({ price: listPrice, source: "shelf", channelCode: "", listPrice });
  if (!channel || channel.status !== "active" || channel.isDefault) return shelf();

  const row = (product.priceChannels ?? []).find(
    (entry) => entry.channelCode === channel.code && sameUnit(entry.unitName, unitName),
  );
  // Not priced in this list for this unit: the shelf price stands.
  if (!row || row.price <= 0) return shelf();

  return {
    price: money(row.price * (1 - clamp(row.discount || 0, 0, 100) / 100)),
    source: "channel",
    channelCode: channel.code,
    listPrice,
  };
}

/** Asking for the shelf channel by code is the same as asking for no channel. */
function customerChannelCodeIsShelf(code?: string): boolean {
  const channel = channelByCode(code);
  return !code || (channel?.isDefault ?? false);
}

/**
 * Re-price a cart for a channel, leaving alone every line the cashier typed by hand.
 * Returns the lines to keep (`the same array when nothing moved`) and how many lines
 * moved, which is what the counter tells the operator out loud.
 */
export function repriceLines(
  lines: CartLine[],
  channelCode?: string,
  find: (productId: string) => Product | undefined = (id) => productsStore.find(id),
): { lines: CartLine[]; changed: number } {
  let changed = 0;
  const next = lines.map((line) => {
    if (line.priceSource === "manual") return line;
    const product = find(line.productId);
    if (!product) return line;
    const quote = quoteFor(product, { channelCode });
    if (quote.price === line.price) {
      // Same number, but the line must now say where it came from, or the next
      // customer change will not know it is allowed to move this price.
      return line.priceSource === quote.source ? line : { ...line, priceSource: quote.source };
    }
    changed += 1;
    return { ...line, price: quote.price, priceSource: quote.source };
  });
  return { lines: changed > 0 ? next : lines, changed };
}

/** The codes this product is priced in, for a screen that lists what exists. */
export function pricedChannelsOf(product: Product): string[] {
  return [...new Set((product.priceChannels ?? []).map((entry) => entry.channelCode))];
}
