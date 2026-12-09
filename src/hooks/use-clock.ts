"use client";

// The clock, read outside the render path.
//
// Expiry is a real rule — a gift card must stop working on its expiry date and
// points must die when the scheme says they die — but reading `new Date()` during a
// Client Component's render is what this build refuses outright: the value would be
// baked into the prerendered HTML and disagree with every later visit
// (`blocking-prerender-current-time-client`).
//
// So the clock is treated as what it actually is: an external system. One module
// holds the current time, ticks it once per minute, and tells its subscribers when
// it moves. `useSyncExternalStore` reads it, with a server snapshot of `null` so the
// server HTML and the client's first render agree exactly and nothing hydrates
// mismatched.
//
// Callers must treat `null` as *the clock is not known yet* — never as "nothing has
// expired". A screen that shows an expiry figure renders it a beat later, which is
// the correct trade against shipping a date that was true at build time.

import * as React from "react";

/** Expiry is measured in days; a minute of lag on the display is invisible. */
const TICK_MS = 60_000;

let cached: Date | null = null;
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;

function tick() {
  cached = new Date();
  for (const notify of listeners) notify();
}

function subscribe(onStoreChange: () => void) {
  listeners.add(onStoreChange);
  if (!timer) {
    // A timeout rather than a synchronous read: the first value must not appear
    // during the render that subscribed, or hydration would see two different trees.
    setTimeout(tick, 0);
    timer = setInterval(tick, TICK_MS);
  }
  return () => {
    listeners.delete(onStoreChange);
    if (listeners.size === 0 && timer) {
      clearInterval(timer);
      timer = null;
    }
  };
}

const getSnapshot = () => cached;
const getServerSnapshot = () => null;

export function useClock(): Date | null {
  return React.useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
