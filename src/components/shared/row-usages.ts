// The delete-guard vocabulary, kept out of the table components.
//
// This used to live in `lib/data/relations.ts`, which matched rows against the
// in-browser demo stores. The stores are gone, and the real answer to "what
// points at this row?" is now the server's (a DELETE that would orphan rows
// comes back 409 with the FK's own words). What survives here is only the SHAPE
// and the WORDING, because a migrated screen may still want to show a usage
// count it fetched — and shared dialogs refuse to say "p-2 is in use".

/** A group of records that would be left pointing at a deleted row. */
export type Usage = {
  /** Noun for the referencing records, e.g. "products". */
  group: string;
  count: number;
};

export function describeUsages(usages: Usage[]): string {
  return usages.map((usage) => `${usage.count} ${usage.group}`).join(" · ");
}

/**
 * The write side a row-actions menu needs from a store. The old `Collection` was
 * the reactive in-memory type; this is the structural minimum the menu actually
 * calls, so an API-backed screen can pass its own object (or nothing, and wire
 * onEdit/onDelete itself).
 */
export type RowWriter<T> = {
  update: (id: string, patch: Partial<T>) => void;
  remove: (id: string) => void;
  /** Present so Undo can put a removed row back; API-backed writers omit it. */
  add?: (row: T) => void;
};
