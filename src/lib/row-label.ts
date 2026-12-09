// The words a person uses for a row — used wherever the app names a record out
// loud (action menus, delete confirmations, toasts, "which record is this").
//
// Every row here starts with a generated surrogate key ("p-3", "ca-1", "st-2"), so
// picking "the first string field" always returns the database key. That is how a
// confirmation dialog came to read "p-2 is in use". A screen that knows better
// passes `rowLabel` to DataTablePage; this is the fallback for the ones that do
// not, and it never returns a key.

/**
 * Fields that can name the row, best first. Order matters: an expense carries
 * `description` *and* `staffName`, and it is the bill it describes, not the person
 * who typed it. Document numbers rank below a real name but above a party's name,
 * because "PO-1043" is what a purchase order is called on the shop floor.
 */
const NAME_KEYS = [
  "name",
  "productName",
  "title",
  "label",
  "displayName",
  "accountName",
  "account",
  "reference",
  "ref",
  "receiptNo",
  "invoiceNo",
  "billNo",
  "orderNo",
  "poNo",
  "number",
  // What the record is about, before whose name happens to be on it: an expense is
  // the electricity bill, not "Demo Owner".
  "description",
  "entry",
  "customerName",
  "customer",
  "supplierName",
  "supplier",
  "groupName",
  "partyName",
  "businessName",
  "cashierName",
  "terminalName",
  "staffName",
  "who",
  "code",
  "sku",
] as const;

/**
 * Fields that name some *other* row, or that say nothing a reader would act on.
 * Foreign keys are also caught by suffix; this list is for the plain ones.
 */
const NOISE_KEYS = new Set([
  "status",
  "kind",
  "type",
  "state",
  "channel",
  "currency",
  "method",
  "note",
  "notes",
  "date",
  "createdAt",
  "updatedAt",
  "email",
  "phone",
  "city",
  "barcode",
]);

/**
 * Surrogate keys this app generates: a short *lowercase* prefix, a separator, a
 * number ("p-3", "ca-12", "adj-7"). Document references are deliberately not
 * matched — "RCP-0032" is written for humans and is a fine label.
 */
const SURROGATE_KEY = /^[a-z]{1,4}[-_]\d+$/;

/** Dates, timestamps and long digit runs: never a name. */
const INSTANT = /^\d{4}-\d{2}-\d{2}([T ]|$)/;
const DIGIT_RUN = /^\d{6,}$/;

/** A key whose spelling suggests it carries a human value ("unitName", "taxLabel"). */
const NAMEISH_KEY = /(name|title|label|desc|summary|entry|reason|subject|ref|code|no$)/i;

function usableText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (text === "") return null;
  if (SURROGATE_KEY.test(text)) return null;
  if (INSTANT.test(text) || DIGIT_RUN.test(text)) return null;
  return text;
}

/** Does this key point at another row rather than describe this one? */
function isForeignKey(key: string): boolean {
  return key === "id" || /Ids$/.test(key) || /Id$/.test(key);
}

type Picked = { key: string | null; text: string };

function pickLabel(row: Record<string, unknown>): Picked {
  for (const key of NAME_KEYS) {
    const named = usableText(row[key]);
    if (named) return { key, text: named };
  }

  // Nothing known. Take the best remaining scalar string, preferring keys that
  // read like a name, then field order.
  const nameish: { key: string; text: string }[] = [];
  const others: { key: string; text: string }[] = [];
  for (const [key, value] of Object.entries(row)) {
    if (isForeignKey(key) || NOISE_KEYS.has(key)) continue;
    const text = usableText(value);
    if (!text) continue;
    (NAMEISH_KEY.test(key) ? nameish : others).push({ key, text });
  }
  const best = nameish[0] ?? others[0];
  return best ? { key: best.key, text: best.text } : { key: null, text: "record" };
}

/**
 * The row's human name, or "record" when nothing on it reads as one. The fallback
 * is lowercase on purpose: it goes into sentences like "Delete record?".
 */
export function rowLabel(row: Record<string, unknown>): string {
  return pickLabel(row).text;
}

/** Which field `rowLabel` picked, so a dialog can show the rest without repeating it. */
export function rowLabelKey(row: Record<string, unknown>): string | null {
  return pickLabel(row).key;
}

/** `rowLabel` for anything shaped like a stored row. */
export function labelOfRow(row: { id: string }): string {
  return rowLabel(row as unknown as Record<string, unknown>);
}
