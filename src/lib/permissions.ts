"use client";

// Role permissions, evaluated.
//
// `Role.permissions` has held dotted strings (`"sales.*"`, `"inventory.approve"`,
// `"*"`) since the first seed, and nothing anywhere read them — a role list that
// decides nothing is decoration. This is the one matcher; anything that needs to ask
// "is this person allowed" goes through it, so the wildcard rules cannot be
// reimplemented slightly differently in the tenth screen.
//
// Matching is deliberately narrow: `"*"` allows everything, `"sales.*"` allows
// anything under `sales.`, anything else must match exactly. No partial-string
// matching — `sales.v` matching `sales.view_own` is how permissions leak.

import { rolesStore, staffStore } from "@/lib/data/collections";

// The matcher itself moved to `lib/permission-match.ts` when the server started
// answering the same question: a wildcard rule implemented twice is a rule that
// drifts, and the client's copy only ever hides a button. Imported and re-exported
// here so every existing `from "@/lib/permissions"` keeps working.
export { listAllows, PERMISSION } from "./permission-match";
import { listAllows } from "./permission-match";

/** Does the named role hold this permission? Unknown roles hold nothing. */
export function roleAllows(roleName: string | null | undefined, permission: string): boolean {
  if (!roleName) return false;
  const role = rolesStore.get().find((r) => r.name === roleName);
  return listAllows(role?.permissions, permission);
}

/** Does this staff member, by name, hold this permission? */
export function staffAllows(staffName: string | null | undefined, permission: string): boolean {
  if (!staffName) return false;
  const staff = staffStore.get().find((s) => s.name === staffName);
  return roleAllows(staff?.role, permission);
}

/**
 * Which roles could be asked to approve this. Used to name a role in the refusal,
 * because "you are not allowed" without "ask a Store Manager" just sends the cashier
 * back to the counter to try again.
 */
export function rolesHolding(permission: string): string[] {
  return rolesStore.get().filter((r) => listAllows(r.permissions, permission)).map((r) => r.name);
}
