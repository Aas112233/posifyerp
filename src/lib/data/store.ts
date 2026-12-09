"use client";

// Tiny reactive collection store so forms can create records that appear in
// tables immediately. When the backend lands, `add()` becomes an API call +
// refetch — components keep using the same `useCollection` hook.

import * as React from "react";

type Listener = () => void;

export function createCollection<T extends { id: string }>(seed: T[]) {
  let items: T[] = [...seed];
  const listeners = new Set<Listener>();

  function emit() {
    for (const l of listeners) l();
  }

  return {
    get: () => items,
    add(item: Omit<T, "id"> & { id?: string }) {
      const id = item.id ?? `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      // Two rows with one id would update() together and duplicate table keys.
      if (items.some((it) => it.id === id)) throw new Error(`Duplicate record id: ${id}`);
      items = [...items, { ...item, id } as T];
      emit();
      return items[items.length - 1];
    },
    update(id: string, patch: Partial<T>) {
      items = items.map((it) => (it.id === id ? { ...it, ...patch } : it));
      emit();
    },
    // Mirrors update()/add() so a table's Delete action has somewhere to write.
    // Becomes a DELETE call + refetch when the backend lands.
    remove(id: string) {
      const next = items.filter((it) => it.id !== id);
      if (next.length === items.length) return;
      items = next;
      emit();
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
