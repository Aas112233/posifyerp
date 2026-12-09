"use client";

// The counter session. A till does not have a "current cashier" dropdown — it has
// a person who proved themselves with a PIN, and from that moment everything the
// till does is attributed to them and booked to their own warehouse.
//
// The rules this module enforces:
//
//  1. Nobody stands behind a counter without logging in. There is no default
//     operator, no fallback name, no way to type a name instead of a PIN.
//  2. The warehouse comes from the staff record, never from the screen. The
//     member can only open a counter at their own branch, so a sale can never be
//     booked to a warehouse the operator does not belong to.
//  3. The session is the only source of identity while the counter is open. The
//     operator and the warehouse cannot be changed without ending the session.
//
// In a real deployment the PIN check happens on the server over HTTPS with
// Argon2id and a per-device rate limit; here it is a salted hash compared in the
// browser, which keeps the flow honest without pretending the client is a
// authority on credentials.

import { branchesStore, staffStore } from "@/lib/data/collections";
import { createCollection, useCollection } from "@/lib/data/store";
import { logPosEvent, posTerminalsStore } from "@/lib/data/pos";
import { describeUsages, findUsages } from "@/lib/data/relations";
import type { PosTerminal, StaffMember } from "@/types";

export type PosSession = {
  id: string;
  staffId: string;
  /** The numeric ID the member typed at the keypad. Shown on the counter badge. */
  posUserId: string;
  staffName: string;
  role: string;
  /** The warehouse the member belongs to. Not a choice; a fact of their record. */
  branchId: string;
  branchName: string;
  /** The counter they opened. Fixed for the life of the session. */
  terminalId: string;
  loggedAt: string;
};

export const posSessionStore = createCollection<PosSession>([]);

/** The live counter session, or undefined when nobody is logged in. */
export function currentPosSession(): PosSession | undefined {
  return posSessionStore.get()[0];
}

export function usePosSession(): PosSession | undefined {
  return useCollection(posSessionStore)[0];
}

async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * The member behind a numeric counter ID. Staff is a small table, so a scan is
 * fine here and the SQL version is one indexed lookup:
 *
 *     SELECT * FROM staff WHERE pos_user_id = $1 AND status = 'active'
 */
export function findStaffByUserId(code: string): StaffMember | undefined {
  const wanted = code.trim();
  if (!wanted) return undefined;
  return staffStore.get().find((s) => s.posUserId === wanted);
}

export async function verifyStaffPin(staff: StaffMember, pin: string): Promise<boolean> {
  if (!staff.posPinHash || !staff.posPinSalt) return false;
  const hash = await sha256Hex(`${staff.posPinSalt}:${pin}`);
  return hash === staff.posPinHash;
}

/**
 * The counter this member may open: the first live counter at their own warehouse
 * whose crew list admits them. Nothing else is offered — a member from the Mall
 * cannot open a Main Branch counter, and a member nobody assigned cannot open a
 * locked-down counter.
 */
export function tillForStaff(staff: StaffMember): PosTerminal | undefined {
  const branch = branchesStore.get().find((b) => b.id === staff.branchId);
  if (!branch) return undefined;
  return posTerminalsStore.get().find(
    (t) =>
      t.active &&
      t.branchName === branch.name &&
      (t.staffNames.length === 0 || t.staffNames.includes(staff.name)),
  );
}

// ---- Failed attempts -------------------------------------------------------

/**
 * Five wrong PINs and the counter cools down for thirty seconds. This is a
 * courtesy, not the control — the server owns real lockouts, keyed by device as
 * well as by member, because a client that counts its own attempts can be
 * reloaded. Kept at module level so a re-render does not forgive an attacker.
 */
const FAILED_LIMIT = 5;
const FAILED_COOLDOWN_MS = 30_000;
const failures = new Map<string, { count: number; until: number }>();

export function loginBlockedSeconds(staffId: string): number {
  const entry = failures.get(staffId);
  if (!entry) return 0;
  const remaining = Math.ceil((entry.until - Date.now()) / 1000);
  return remaining > 0 ? remaining : 0;
}

function recordFailure(staffId: string) {
  const entry = failures.get(staffId);
  const count = (entry?.count ?? 0) + 1;
  failures.set(staffId, {
    count,
    until: count >= FAILED_LIMIT ? Date.now() + FAILED_COOLDOWN_MS : 0,
  });
}

export type PosLoginResult =
  | { ok: true; session: PosSession }
  | { ok: false; error: string };

export async function loginPos(input: { staffId: string; pin: string }): Promise<PosLoginResult> {
  const staff = staffStore.get().find((s) => s.id === input.staffId);
  if (!staff) return { ok: false, error: "Pick your name to open a counter." };

  const blocked = loginBlockedSeconds(staff.id);
  if (blocked > 0) {
    return { ok: false, error: `Too many wrong PINs. Wait ${blocked}s and try again.` };
  }

  if (staff.status !== "active") {
    return { ok: false, error: `${staff.name} is not active. Activation happens in Staff.` };
  }
  if (!staff.posPinHash || !staff.posPinSalt) {
    return { ok: false, error: `${staff.name} has no counter PIN yet. Ask a manager to set one.` };
  }

  const branch = branchesStore.get().find((b) => b.id === staff.branchId);
  const till = tillForStaff(staff);

  if (!branch) {
    return { ok: false, error: `${staff.name} has no warehouse assigned. Assign one in Staff first.` };
  }
  if (!till) {
    const atBranch = posTerminalsStore.get().some((t) => t.active && t.branchName === branch.name);
    return {
      ok: false,
      error: atBranch
        ? `No counter at ${branch.name} is open to ${staff.name}. POS setup assigns the crew.`
        : `${branch.name} has no enabled counter. Enable one in POS setup.`,
    };
  }

  const match = await verifyStaffPin(staff, input.pin);
  if (!match) {
    recordFailure(staff.id);
    // The failed attempt is logged against the counter it was tried on. A wrong
    // PIN that leaves no trace is the one an auditor asks about.
    logPosEvent({
      terminal: till,
      kind: "operator",
      actor: staff.name,
      detail: "Failed PIN attempt.",
    });
    const left = FAILED_LIMIT - (failures.get(staff.id)?.count ?? 0);
    return {
      ok: false,
      error:
        left > 0
          ? `That PIN is not right. ${left} attempt${left === 1 ? "" : "s"} left before a cooldown.`
          : "That PIN is not right. The counter is cooling down.",
    };
  }

  failures.delete(staff.id);

  // One session at a time: whatever was open is ended, and the new one owns the
  // counter until it is locked.
  const previous = currentPosSession();
  if (previous) posSessionStore.remove(previous.id);

  const session: PosSession = {
    id: `pos-session-${Date.now()}`,
    staffId: staff.id,
    posUserId: staff.posUserId ?? "",
    staffName: staff.name,
    role: staff.role,
    branchId: branch.id,
    branchName: branch.name,
    terminalId: till.id,
    loggedAt: new Date().toISOString(),
  };
  posSessionStore.add(session);

  logPosEvent({
    terminal: till,
    kind: "operator",
    actor: staff.name,
    detail: `Counter opened by ${staff.name} (${staff.role}) at ${branch.name}.`,
  });
  return { ok: true, session };
}

/**
 * End the session. The drawer stays exactly as it is — an open shift belongs to
 * the person who counted the float in, and locking the screen does not close it.
 */
export function lockPos(): void {
  const session = currentPosSession();
  if (!session) return;
  const till = posTerminalsStore.get().find((t) => t.id === session.terminalId);
  if (till) {
    logPosEvent({
      terminal: till,
      kind: "operator",
      actor: session.staffName,
      detail: "Counter locked.",
    });
  }
  posSessionStore.remove(session.id);
}

/** End a member's open session, if they have one, and say why in the log. */
function endSessionOf(staffId: string, detail: string, actor: string) {
  const session = posSessionStore.get().find((s) => s.staffId === staffId);
  if (!session) return;
  const till = posTerminalsStore.get().find((t) => t.id === session.terminalId);
  if (till) logPosEvent({ terminal: till, kind: "operator", actor, detail });
  posSessionStore.remove(session.id);
}

// ---- Counter users ---------------------------------------------------------

// A counter user is a staff member with a numeric ID and a PIN. Without both,
// the keypad has nobody to let in — so POS setup can mint one even when the
// Staff module has never seen the person.
const POS_USER_ID_RE = /^\d{4,8}$/;
const POS_PIN_RE = /^\d{4,8}$/;

async function hashPin(pin: string): Promise<{ hash: string; salt: string }> {
  const salt =
    typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const hash = await sha256Hex(`${salt}:${pin}`);
  return { hash, salt };
}

/** Members who can actually sign in: active, with an ID and a PIN set. */
export function staffWithCounterAccess(rows: StaffMember[] = staffStore.get()): StaffMember[] {
  return rows.filter((s) => s.status === "active" && Boolean(s.posUserId) && Boolean(s.posPinHash));
}

/** Everyone else — invited, inactive, or simply never given counter access. */
export function staffWithoutCounterAccess(rows: StaffMember[] = staffStore.get()): StaffMember[] {
  const able = new Set(staffWithCounterAccess(rows).map((s) => s.id));
  return rows.filter((s) => !able.has(s.id));
}

/** The next free numeric ID, so the dialog never suggests a taken one. */
export function suggestPosUserId(rows: StaffMember[] = staffStore.get()): string {
  const numbers = rows
    .map((s) => Number(s.posUserId))
    .filter((n) => Number.isFinite(n) && n > 0);
  return String((numbers.length > 0 ? Math.max(...numbers) : 1000) + 1);
}

export type PosUserResult =
  | { ok: true; staff: StaffMember }
  | { ok: false; error: string };

function auditCredentialChange(member: StaffMember, detail: string, actor: string) {
  const till = tillForStaff(member);
  // A credential change belongs in a counter's trail only if the member can
  // reach one; staff without a warehouse are a Staff-module matter.
  if (!till) return;
  logPosEvent({
    terminal: till,
    kind: "config",
    actor,
    reference: member.posUserId,
    detail,
  });
}

/**
 * Mint a counter user from scratch: a staff member who may not have existed
 * before, active from the first second because the whole point is to let them
 * through the keypad.
 */
export async function createPosUser(input: {
  name: string;
  email?: string;
  role: string;
  branchId: string;
  posUserId: string;
  pin: string;
  actor?: string;
}): Promise<PosUserResult> {
  const actor = input.actor ?? "POS setup";
  const name = input.name.trim();
  if (name.length < 2) return { ok: false, error: "A name is required." };

  const id = input.posUserId.trim();
  if (!POS_USER_ID_RE.test(id)) {
    return { ok: false, error: "The user ID is 4 to 8 digits." };
  }
  if (staffStore.get().some((s) => s.posUserId === id)) {
    return { ok: false, error: `ID ${id} is already taken.` };
  }
  if (!POS_PIN_RE.test(input.pin)) {
    return { ok: false, error: "The PIN is 4 to 8 digits." };
  }
  const branch = branchesStore.get().find((b) => b.id === input.branchId);
  if (!branch) {
    return { ok: false, error: "Pick the warehouse this user belongs to." };
  }

  const { hash, salt } = await hashPin(input.pin);
  const member: StaffMember = {
    id: `st-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name,
    email: input.email?.trim() ?? "",
    role: input.role.trim() || "Cashier",
    branchId: branch.id,
    status: "active",
    createdAt: new Date().toISOString(),
    posUserId: id,
    posPinHash: hash,
    posPinSalt: salt,
  };
  staffStore.add(member);

  auditCredentialChange(
    member,
    `Counter user created: ${name} (${member.role}) at ${branch.name}, ID ${id}.`,
    actor,
  );
  return { ok: true, staff: member };
}

/**
 * Grant counter access to an existing member, or change an existing user's ID
 * and PIN. Omitting the ID leaves it as it is, so a PIN rotation is one field.
 */
export async function updatePosUserCredentials(input: {
  staffId: string;
  posUserId?: string;
  pin?: string;
  actor?: string;
}): Promise<PosUserResult> {
  const member = staffStore.get().find((s) => s.id === input.staffId);
  if (!member) return { ok: false, error: "That member no longer exists." };

  const actor = input.actor ?? "POS setup";
  const patch: Partial<StaffMember> = {};
  const parts: string[] = [];

  const id = input.posUserId?.trim();
  if (id) {
    if (!POS_USER_ID_RE.test(id)) {
      return { ok: false, error: "The user ID is 4 to 8 digits." };
    }
    if (staffStore.get().some((s) => s.id !== member.id && s.posUserId === id)) {
      return { ok: false, error: `ID ${id} is already taken.` };
    }
    if (id !== member.posUserId) {
      patch.posUserId = id;
      parts.push(`ID changed to ${id}`);
    }
  }
  if (input.pin) {
    if (!POS_PIN_RE.test(input.pin)) {
      return { ok: false, error: "The PIN is 4 to 8 digits." };
    }
    const { hash, salt } = await hashPin(input.pin);
    patch.posPinHash = hash;
    patch.posPinSalt = salt;
    parts.push("PIN changed");
  }
  if (Object.keys(patch).length === 0) {
    return { ok: false, error: "Nothing to change." };
  }

  const updated: StaffMember = { ...member, ...patch };
  staffStore.update(member.id, patch);

  auditCredentialChange(
    updated,
    `Counter credentials updated for ${member.name}: ${parts.join(", ")}.`,
    actor,
  );
  return { ok: true, staff: updated };
}

/**
 * Revoke counter access: the ID and PIN are cleared immediately, so the member
 * cannot sign in, and an open session ends on the spot. They stay in the Staff
 * module — and on any crew list that names them, which the till editor cleans up.
 */
export async function revokePosUser(input: { staffId: string; actor?: string }): Promise<PosUserResult> {
  const member = staffStore.get().find((s) => s.id === input.staffId);
  if (!member) return { ok: false, error: "That member no longer exists." };
  if (!member.posUserId && !member.posPinHash) {
    return { ok: false, error: `${member.name} already has no counter access.` };
  }

  const actor = input.actor ?? "POS setup";
  staffStore.update(member.id, {
    posUserId: undefined,
    posPinHash: undefined,
    posPinSalt: undefined,
  });

  endSessionOf(member.id, `Session ended: counter access revoked for ${member.name}.`, actor);
  auditCredentialChange(member, `Counter access revoked for ${member.name}.`, actor);
  return {
    ok: true,
    staff: { ...member, posUserId: undefined, posPinHash: undefined, posPinSalt: undefined },
  };
}

/** The records that would be orphaned by deleting this member. */
export function posUserDeleteBlockers(member: StaffMember) {
  return findUsages(staffStore, member);
}

/**
 * Delete the staff member outright. Refused while anything still points at them
 * — sales they took, shifts they ran, crew lists they are named on — because a
 * member referenced by history is a record, not a row to drop.
 */
export function deletePosUser(input: { staffId: string; actor?: string }): PosUserResult {
  const member = staffStore.get().find((s) => s.id === input.staffId);
  if (!member) return { ok: false, error: "That member no longer exists." };

  const usages = findUsages(staffStore, member);
  if (usages.length > 0) {
    return {
      ok: false,
      error: `${member.name} is still referenced (${describeUsages(usages)}). Revoke access instead.`,
    };
  }

  const actor = input.actor ?? "POS setup";
  const till = tillForStaff(member);
  staffStore.remove(member.id);
  endSessionOf(member.id, `Staff member deleted; counter session ended for ${member.name}.`, actor);
  if (till) {
    logPosEvent({
      terminal: till,
      kind: "config",
      actor,
      reference: member.posUserId,
      detail: `Counter user deleted: ${member.name} (ID ${member.posUserId ?? "—"}).`,
    });
  }
  return { ok: true, staff: member };
}
