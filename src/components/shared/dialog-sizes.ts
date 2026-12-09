// One dialog-width vocabulary for the app, so a form, its read-only twin and the
// pickers they open all agree on how much room a shape of content gets.
//
// Each entry keeps a viewport gutter at every size: the cap is written as
// min(100% - 2rem, <cap>) so a wide dialog never runs edge-to-edge in a narrow
// window. Tailwind turns the underscores into spaces inside the arbitrary value.

export const DIALOG_SIZES = {
  /** One column of fields — the usual record form (was sm:max-w-lg). */
  default: "sm:max-w-[min(100%_-_2rem,44rem)]",
  /**
   * A document with repeating lines: quotations, purchase orders, invoices.
   * The line grid carries ten real columns (unit, net/incl price pair, last
   * cost, discount, on-hand) — anything narrower squeezes the product name
   * back into illegibility.
   */
  document: "sm:max-w-[min(100%_-_2rem,88rem)]",
  /** A grid-heavy form: product units, price channels, thresholds. */
  grid: "sm:max-w-[min(100%_-_2rem,78rem)]",
} as const;

export type DialogSize = keyof typeof DIALOG_SIZES;

/** Height allowance that goes with each size. */
export const DIALOG_HEIGHTS = {
  default: "max-h-[88svh]",
  document: "max-h-[92svh]",
  grid: "max-h-[94svh]",
} as const satisfies Record<DialogSize, string>;
