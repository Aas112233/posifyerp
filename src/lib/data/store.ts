"use client";

// Reactive collection store. Designed for the shape the backend will have —
// NOT for holding millions of rows in the browser (that is the API's job, the
// same way db/schema.sql already indexes them). Within a page's working set it
// does the scaling basics: rows live in a Map keyed by id, so add/update/remove
// and find() are O(1) instead of scanning arrays; the array snapshot that
// React reads is rebuilt at most once per change burst, not once per read.
// When the backend lands, `add()` becomes an API call + refetch — components
// keep using the same `useCollection` hook.

import * as React from "react";

type Listener = () => void;

export function createCollection<T extends { id: string }>(seed: T[]) {
  const rows = new Map<string, T>();
  const order: string[] = [];
  for (const it of seed) {
    if (rows.has(it.id)) continue; // the seed itself can never carry a twin
    rows.set(it.id, it);
    order.push(it.id);
  }
  let snapshot: T[] | null = null;
  const listeners = new Set<Listener>();

  function changed() {
    snapshot = null; // O(1) writes; the array is rebuilt on the next read only
    for (const l of listeners) l();
  }

  return {
    get: () => (snapshot ??= order.map((id) => rows.get(id)!)),
    /** O(1) row lookup — use this instead of `.get().find(...)`. */
    find: (id: string) => rows.get(id),
    add(item: Omit<T, "id"> & { id?: string }) {
      const id = item.id ?? `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      // Two rows with one id would update() together and duplicate table keys.
      if (rows.has(id)) throw new Error(`Duplicate record id: ${id}`);
      const row = { ...item, id } as T;
      rows.set(id, row);
      order.push(id);
      changed();
      return row;
    },
    update(id: string, patch: Partial<T>) {
      const current = rows.get(id);
      if (!current) return;
      rows.set(id, { ...current, ...patch });
      changed();
    },
    // Mirrors update()/add() so a table's Delete action has somewhere to write.
    // Becomes a DELETE call + refetch when the backend lands.
    remove(id: string) {
      if (!rows.delete(id)) return;
      const at = order.indexOf(id);
      if (at >= 0) order.splice(at, 1);
      changed();
    },
    subscribe(listener: Listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export type Collection<T extends { id: string }> = ReturnType<typeof createCollection<T>>;

export function useCollection<T extends { id: string }>(collection: Collection<T>) {
  return React.useSyncExternalStore(collection.subscribe, collection.get, collection.get);
}
