import 'server-only'

import { queryOne } from '../db/pool'
import { ApiError } from '../http/errors'
import { listAllows } from '@/lib/permission-match'
import { RATE, assertNotLockedOut, recordAuthAttempt, throwIfLimited } from '../security/ratelimit'
import { hashPin, verifyPin } from '../security/password'
import { createSession, type SessionMeta } from '../security/session'
import { audit } from '../audit'

// Counter sign-in: a staff code and a PIN, on a named terminal.
//
// WHY THIS EXISTS AS A SEPARATE PATH AND NOT A FLAG ON THE WEB ONE
//   Two different credentials with two different guessing budgets. An email and password is
//   something a person types once a day behind a lockout they cannot easily defeat; a counter
//   PIN is 4–8 digits typed twenty times a shift by whoever is standing at the till, and the
//   whole defence against reading it off a shoulder is that it is cheap to retype and hard to
//   brute force. Merging the two would mean one lockout policy for both, and whichever
//   policy you picked would be wrong for the other: strict enough for a PIN and the manager
//   is locked out of the office before the lunch rush, loose enough for a password and the
//   counter is guessable.
//
//   The failure ledger is therefore scoped `pos`, so burning a PIN does not disable the
//   account's password, and the per-address spray budget deliberately IS shared with the web
//   sign-in (same bucket name below): an attacker cannot double their attempts by walking from
//   one door to the other.
//
// WHY THE PIN HASH IS THE EXPENSIVE ONE
//   `hashPin` runs Argon2id at 64 MiB and t=3, harder than a password. A PIN has ~10^4–10^6
//   possibilities, so the hash is not what stops a live guesser — the limiter and the lockout
//   are. What hashing buys is that a stolen database does not read the PINs, and that an
//   offline guess costs real memory. It is verified a handful of times per shift, so the
//   latency is invisible to the person at the counter.
//
// WHY THE TERMINAL IS PART OF THE CREDENTIAL CHECK
//   A code that works at any till is a code that works wherever the card is read. The
//   terminal must exist, be active, and the member must belong to its branch — otherwise a
//   staff record from branch A could open a drawer at branch B and the takings would land
//   somewhere nobody is accountable for.

const INVALID_COUNTER_CREDENTIALS = 'That staff code or PIN was not recognised.'

type CounterStaffRow = {
  id: string
  name: string
  status: string
  branch_id: string
  role_id: string
  role_name: string
  pos_pin_hash: string | null
}

const SELECT_STAFF_BY_CODE = `
  SELECT s.id, s.name, s.status, s.branch_id, s.role_id, r.name AS role_name, s.pos_pin_hash
    FROM staff s
    JOIN roles r ON r.id = s.role_id
   WHERE s.pos_user_id = $1`

const SELECT_TERMINAL = `
  SELECT id, name, branch_id, is_active
    FROM pos_terminals
   WHERE id = $1`

/**
 * A hash of a PIN nobody knows, verified when the code does not exist.
 *
 * Without this, a wrong code answers in about a millisecond and a wrong PIN for a real code
 * takes tens of them, so the response time alone reads out the staff register — the same
 * oracle the web path closes, closed here for the same reason.
 */
let pinTimingEqualiser: Promise<string> | null = null
async function equaliseTiming(): Promise<void> {
  if (!pinTimingEqualiser) pinTimingEqualiser = hashPin('0429')
  await verifyPin('1234', await pinTimingEqualiser)
}

export type CounterSignInOutcome = {
  token: string
  expiresAt: Date
  staff: { id: string; name: string; branchId: string; roleName: string }
  terminal: { id: string; name: string }
}

export async function signInAtCounter(input: {
  terminalId: string
  identifier: string
  pin: string
  meta?: SessionMeta
}): Promise<CounterSignInOutcome> {
  // Cheapest gate first: a spray that never reaches the database costs the shop nothing.
  // Same bucket as the web sign-in, on purpose — see the note above.
  throwIfLimited('sign-in', input.meta?.ip ?? 'unknown', RATE.signInPerIp.limit, RATE.signInPerIp.windowMs)

  const terminal = await queryOne<{ id: string; name: string; branch_id: string; is_active: boolean }>(
    SELECT_TERMINAL,
    [input.terminalId],
  )
  if (!terminal) throw new ApiError('VALIDATION_ERROR', 'That terminal is not known to this branch.')
  if (!terminal.is_active) throw new ApiError('CONFLICT', 'That terminal is retired. Use another till.')

  // The code is typed, so surrounding space is a scanner or a sticky shift key, not identity.
  const identifier = input.identifier.normalize('NFKC').toUpperCase()
  const staff = await queryOne<CounterStaffRow>(SELECT_STAFF_BY_CODE, [identifier])

  if (!staff) {
    await equaliseTiming()
    await recordFailure(identifier, input)
    throw new ApiError('UNAUTHENTICATED', INVALID_COUNTER_CREDENTIALS)
  }

  // A staff record with no PIN hash is not a member who typed the wrong PIN — it is a
  // member who was never given one. Saying "wrong PIN" would send them back to type it
  // again; the honest answer names the thing that is missing.
  if (!staff.pos_pin_hash) {
    await recordFailure(identifier, input)
    throw new ApiError('FORBIDDEN', 'This account has no counter PIN yet. Ask a manager to set one.')
  }

  await assertNotLockedOut('pos', staff.id)

  const ok = await verifyPin(input.pin, staff.pos_pin_hash)
  await recordAttempt(ok, staff.id, identifier, input)
  if (!ok) throw new ApiError('UNAUTHENTICATED', INVALID_COUNTER_CREDENTIALS)

  if (staff.status !== 'active') {
    throw new ApiError(
      'FORBIDDEN',
      staff.status === 'invited'
        ? 'This account has not been set up yet. Ask a manager to finish the invitation.'
        : 'This account is disabled. Ask a manager to re-enable it.',
    )
  }

  // Branch identity, not a preference. A till at branch B must not sell against branch A's
  // stock, drawer or accounting period, and the session is what every later read scopes by.
  if (staff.branch_id !== terminal.branch_id) {
    throw new ApiError('FORBIDDEN', 'This account belongs to another branch. Sign in at your own till.')
  }

  // `pos.access` is the gate the till's own endpoints use. Minting a session for someone who
  // could not call any of them would produce a logged-in member staring at refusals, which
  // reads like a bug in the till rather than a limit on the role.
  const grants = await queryOne<{ ids: string[] }>(
    `SELECT COALESCE(array_agg(p.id), '{}') AS ids
       FROM role_permissions rp
       JOIN permissions p ON p.id = rp.permission_id
      WHERE rp.role_id = $1`,
    [staff.role_id],
  )
  // Matched with `listAllows`, the same function the API routes and the roles screen use, so
  // `*` and `pos.*` mean here what they mean everywhere else. A second matcher would be a
  // second answer to "what may this role do", and the two would drift the first time a
  // wildcard is added to the catalogue.
  if (!grants || !listAllows(grants.ids, 'pos.access')) {
    // The shared forbidden() wording rather than a bespoke sentence, so a refusal reads the
    // same way wherever it comes from and names the permission the manager has to tick.
    throw ApiError.forbidden('pos.access')
  }

  const session = await createSession({
    staffId: staff.id,
    branchId: staff.branch_id,
    meta: { ...input.meta, userAgent: input.meta?.userAgent },
  })

  await audit({
    staffId: staff.id,
    action: 'auth.signed_in',
    target: `staff:${staff.id}`,
    metadata: { method: 'pin', terminal_id: terminal.id, ip: input.meta?.ip ?? null },
  })

  return {
    token: session.token,
    expiresAt: session.expiresAt,
    staff: { id: staff.id, name: staff.name, branchId: staff.branch_id, roleName: staff.role_name },
    terminal: { id: terminal.id, name: terminal.name },
  }
}

// Both doors write the same ledger through the same function. That is not laziness: the
// web path already decided how an attempt row is shaped, and a second INSERT here would have
// been a second place to get wrong — as it turned out, it was. My first version named an `ip`
// column on `pos_login_attempts`; the table has `id, terminal_id, staff_id, ok, device_id,
// at, scope, attempted_identifier` and no ip, so the very first wrong PIN would have thrown
// a 42703 instead of a 401. Reusing the owner of that logic is what makes the mistake
// impossible rather than merely caught.
async function recordFailure(
  identifier: string,
  input: { terminalId: string; meta?: SessionMeta },
): Promise<void> {
  await recordAttempt(false, null, identifier, input)
}

async function recordAttempt(
  ok: boolean,
  staffId: string | null,
  identifier: string,
  input: { terminalId: string; meta?: SessionMeta },
): Promise<void> {
  await recordAuthAttempt({
    scope: 'pos',
    ok,
    staffId,
    identifier,
    // The ledger has its own terminal column, which is exactly the question a manager asks
    // after a lockout: which till was this tried at. (My first draft of this line stuffed the
    // terminal id into `device_id` because I had not read the signature — a small thing, and
    // the kind that turns into a report nobody can trust.)
    terminalId: input.terminalId,
  })
}
