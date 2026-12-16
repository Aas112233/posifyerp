"use client";

// Who is standing behind the counter, in this browser.
//
// WHY THIS IS SO MUCH SMALLER THAN WHAT IT REPLACES
//   `lib/data/pos-session.ts` verified PINs in the browser against a seeded store, kept the
//   session in a client-side collection and invented the till assignment. None of that survives
//   contact with the API: `POST /api/v1/pos/sign-in` checks the code, the PIN, the terminal and
//   the branch, and answers by replacing the session cookie. What is left for the client is a
//   display record — a name and a role for the badge — plus the memory of which till this
//   machine is, because a till is a physical counter and picking it is a property of the
//   hardware, not of the person.
//
// WHAT "LOCKED" ACTUALLY MEANS HERE
//   Locking clears this record, so the gate comes back and the next action needs a PIN. The
//   cookie still belongs to the last operator until somebody signs in again or signs out from
//   the sidebar; that is the same trust boundary the shop already has — a person with devtools
//   on the till's browser is past every screen lock. A full end-of-day sign-out is the sidebar's
//   `/api/v1/auth/sign-out`, not this gate.
//
// WHY THE RESTORE GOES THROUGH THE SERVER
//   The saved record could be edited in localStorage. Before the badge shows a name and sales
//   start attributing, `GET /api/v1/auth/me` must agree that this session really is that staff
//   member. A mismatch is treated as no session at all.

import * as React from "react";

import { getCurrentPrincipal, signInAtCounter } from "@/lib/pos/api";

export type PosOperator = {
  staffId: string;
  name: string;
  role: string;
  /** The till this operator's PIN session was opened on. */
  terminalId: string;
  terminalName: string;
  /** ISO instant from the sign-in response — when the counter session stops working. */
  expiresAt: string;
};

const OPERATOR_KEY = "posify:counter-operator";
const TERMINAL_KEY = "posify:counter-terminal";

function readStoredOperator(): PosOperator | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(OPERATOR_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PosOperator;
    if (
      typeof parsed?.staffId === "string" &&
      typeof parsed?.name === "string" &&
      typeof parsed?.terminalId === "string"
    ) {
      return parsed;
    }
  } catch {
    // A corrupt record is no record. The gate comes up and a PIN settles it.
  }
  return null;
}

/** The till this machine last opened — shown pre-selected on the sign-in panel. */
export function rememberedTerminalId(): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem(TERMINAL_KEY);
}

export type CounterSession = {
  operator: PosOperator | null;
  /** True while the restore check against `/auth/me` is in flight. */
  checking: boolean;
  /** Open the counter with a staff code and PIN. Throws `TillError` with the server's words. */
  unlock: (input: { terminalId: string; identifier: string; pin: string }) => Promise<void>;
  /** End the PIN session at this counter. The drawer and the shift are left alone. */
  lock: () => void;
};

/**
 * The counter session for this browser.
 *
 * Mounted once, by the till screen. `checking` covers the page-reload case: the operator is
 * restored only when the server confirms the cookie still belongs to them, so a reload mid-shift
 * does not lose the badge but a stale record cannot impersonate one.
 */
export function useCounterSession(): CounterSession {
  const [operator, setOperator] = React.useState<PosOperator | null>(null);
  const [checking, setChecking] = React.useState(() => readStoredOperator() !== null);

  React.useEffect(() => {
    const saved = readStoredOperator();
    if (!saved) return;
    const controller = new AbortController();
    getCurrentPrincipal({ signal: controller.signal })
      .then((me) => {
        if (me.id === saved.staffId) setOperator(saved);
        else window.localStorage.removeItem(OPERATOR_KEY);
      })
      .catch(() => {
        // Unreachable or refused: the gate stays up. Nothing is signed out — a network failure
        // must not destroy the shop's ability to reopen this counter once it returns.
        setOperator(null);
      })
      .finally(() => setChecking(false));
    return () => controller.abort();
  }, []);

  async function unlock(input: { terminalId: string; identifier: string; pin: string }) {
    const outcome = await signInAtCounter(input);
    const next: PosOperator = {
      staffId: outcome.staff.id,
      name: outcome.staff.name,
      role: outcome.staff.roleName,
      terminalId: outcome.terminal.id,
      terminalName: outcome.terminal.name,
      expiresAt: outcome.expiresAt,
    };
    window.localStorage.setItem(OPERATOR_KEY, JSON.stringify(next));
    window.localStorage.setItem(TERMINAL_KEY, outcome.terminal.id);
    setOperator(next);
  }

  function lock() {
    window.localStorage.removeItem(OPERATOR_KEY);
    setOperator(null);
  }

  return { operator, checking, unlock, lock };
}
