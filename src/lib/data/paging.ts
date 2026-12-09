"use client";

// Keyset paging, shared by every list in the app.
//
// The cursor is an opaque string the caller hands back verbatim. It encodes
// `(at, id)`, which is exactly the pair a SQL keyset query compares:
//
//     WHERE (created_at, id) < (:at, :id)
//     ORDER BY created_at DESC, id DESC
//     LIMIT :limit
//
// That is deliberate. An OFFSET over two million rows gets slower on every page
// and silently skips or repeats rows when something is written mid-scroll;
// a keyset cursor does neither. Because the format matches the query, swapping
// the in-memory adapter for the API is a change of implementation, not of
// contract.

export type Cursor = string | null;

export type Page<T> = {
  rows: T[];
  /** Pass back to fetch the next page. Null means this is the last one. */
  nextCursor: Cursor;
};

/** Rows per page. One place, so the UI and the query agree on the window. */
export const PAGE = {
  /** A counter grid shows a screenful; the cashier narrows with the search box. */
  catalog: 60,
  /** Receipts in the setup register. */
  receipts: 10,
  /** Shifts shown under a counter. */
  shifts: 5,
  /** Audit entries under a counter. */
  audit: 12,
  /** Today's sales a void can pick from. */
  voidableSales: 50,
} as const;

/**
 * How far back an in-memory scan may walk before it gives up. This is the demo's
 * stand-in for an index range scan: the SQL version reads only the rows the index
 * points at, so it needs no window. Here it keeps one query from walking two
 * million rows.
 */
export const SCAN_WINDOW = 2000;

export function encodeCursor(at: string, id: string): string {
  return `${at}|${id}`;
}

export type DecodedCursor = { at: string; id: string };

export function decodeCursor(cursor: Cursor): DecodedCursor | null {
  if (!cursor) return null;
  const split = cursor.lastIndexOf("|");
  if (split <= 0) return null;
  const at = cursor.slice(0, split);
  const id = cursor.slice(split + 1);
  return at && id ? { at, id } : null;
}

/**
 * True when `row` sits strictly after the cursor in a newest-first list, i.e. it
 * belongs on a later page. Ties on the timestamp are broken by id so a page
 * boundary can never drop or duplicate a row.
 */
export function isAfterCursor(row: { at: string; id: string }, cursor: DecodedCursor): boolean {
  if (row.at !== cursor.at) return row.at < cursor.at;
  return row.id < cursor.id;
}

/**
 * A cache keyed by the identity of the array it was built from. The stores
 * replace their array on every write, so identity is a reliable version: the
 * index rebuilds once per change and every read after that is O(1).
 *
 * This is the in-memory stand-in for a database index. It is only acceptable
 * because it is keyed on a version and rebuilt at most once per write — never
 * per render, never per keystroke.
 */
const memo = new Map<string, { source: unknown; value: unknown }>();

export function memoBy<T>(key: string, source: unknown, build: () => T): T {
  const hit = memo.get(key);
  if (hit && hit.source === source) return hit.value as T;
  const value = build();
  memo.set(key, { source, value });
  return value;
}
