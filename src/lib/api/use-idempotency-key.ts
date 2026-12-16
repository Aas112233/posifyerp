"use client"

// A per-intent idempotency key, minted the first time it is used — never while a component renders.
//
// WHY THIS EXISTS
//   `newIdempotencyKey()` calls crypto.randomUUID(). Next 16 with cacheComponents treats a value read during a
//   Client Component's render as one the prerender would bake in instead of recomputing per visit, and refuses
//   to build the route ("Blocking Route / unstable value"). The pattern this replaces looks lazy and is not:
//
//     const key = useRef(newIdempotencyKey("journal-post"))   // the argument runs on every render
//
// WHAT IS PRESERVED
//   Exactly one key per intent, which is the whole point of the header. The first read inside the submit
//   handler mints it; every retry of that same submission reuses it; `rotate()` after a success replaces it so
//   the next document is a new intent. A dialog opened and then abandoned now costs nothing, where the
//   render-time version burned a key on every render of the parent.
//
// WHY A GETTER RATHER THAN EDITING EVERY CALL SITE
//   Twenty-eight components already read `key.current` at submit time. Reading through a property keeps all of
//   them correct with one changed line each, instead of rewriting thirty call sites and hoping none was missed.
//
// WHY ROTATION IS A METHOD AND NOT AN ASSIGNMENT
//   `key.current = newIdempotencyKey("prefix")` reads as ordinary ref bookkeeping and is the shape the
//   `react-hooks/immutability` rule exists to stop: a component reaching into a hook's returned value and
//   rewriting it. Naming the operation instead says what it is — a new intent begins — and keeps the rule
//   switchable on. The setter remains for the one place that genuinely needs to assign a specific key.

import * as React from "react"

import { newIdempotencyKey } from "./client"

export type LazyIdempotencyKey = {
  current: string
  /** Replace the held key with a fresh one: the next submission is a new intent. */
  rotate: () => void
}

export function useIdempotencyKey(prefix: string): LazyIdempotencyKey {
  const holder = React.useRef({ value: null as string | null })
  return React.useMemo<LazyIdempotencyKey>(
    () => ({
      get current(): string {
        if (holder.current.value === null) holder.current.value = newIdempotencyKey(prefix)
        return holder.current.value
      },
      set current(next: string) {
        holder.current.value = next
      },
      rotate() {
        holder.current.value = newIdempotencyKey(prefix)
      },
    }),
    [prefix],
  )
}
