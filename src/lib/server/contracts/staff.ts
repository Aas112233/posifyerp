import { z } from 'zod'
import { pageQuerySchema } from '../http/envelope'
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from './auth'

// The staff identity contracts: who can sign in, how, and where they are signed in now.
//
// WHAT THIS FILE OWNS AND WHAT IT REFUSES TO OWN
//   The roster — a name, a role, a branch, a start day — is `contracts/hr.ts`'s business and writes
//   the `staff` row through `/api/v1/hr/employees`. These schemas cover the four facts this module
//   changes instead: the password hash, the counter code, the counter PIN and the live sessions.
//   Two endpoints that can both set a person's name would disagree the first time one of them
//   learned a new rule, which is the reason the split is by fact and not by screen.
//
// WHAT CANNOT BE SENT FROM OUTSIDE
//   * The hash. There is no field on any of these bodies that accepts a hash, a salt or an
//     Argon2 parameter set. The server makes the hash with `security/password.ts` and nothing else,
//     because a caller who can supply a hash can supply one it already knows the preimage of.
//   * `status`. Promoting or retiring a person is the register's edit. What happens here is narrower
//     and mechanical — a password landing on an `invited` row completes that row, and a password
//     being taken off an `active` row must leave it `inactive` — and both are decided by the service
//     from the row's own state, never from a body field.
//   * `branchId`, `role_id`, `pos_pin_salt`. One belongs to the register, the other is a column the
//     PHC hash makes redundant: it is written NULL, exactly as `terminals.ts` writes
//     `approval_pin_salt`.

/**
 * The counter code as the keypad will type it.
 *
 * `counter-auth.ts` looks a person up with `pos_user_id = $1` after normalising what was scanned or
 * typed through `.normalize('NFKC').toUpperCase()`. The write has to store the same shape the read
 * searches with, or the code exists in the table and is never found — which reads as "wrong staff
 * code" to a cashier holding a valid card. Normalising here, at the boundary, means the column only
 * ever holds values the lookup can produce.
 */
const counterCode = z
  .string()
  .transform((value) => value.normalize('NFKC').trim().toUpperCase())
  .pipe(
    z
      .string()
      .min(2, 'A counter code needs at least two characters.')
      .max(24, 'That is too long for a keypad or a card reader.')
      .regex(/^[A-Z0-9][A-Z0-9_-]*$/, 'Use letters, numbers, hyphens or underscores — it is typed at a till.'),
  )

/**
 * A PIN is 4–12 digits because that is what `hashPin` will accept; the same rule is stated here so
 * the operator hears it from the form instead of from a 500. No composition rule: a PIN is defended
 * by the limiter and the lockout, not by complexity, and `security/password.ts` says why the hash is
 * the expensive one.
 */
const counterPin = z.string().regex(/^\d{4,12}$/, 'A counter PIN is 4 to 12 digits.')

export const staffSearchSchema = pageQuerySchema.extend({
  /** Name, email or phone, partial. Matched in the database, never in a render path. */
  q: z.string().trim().max(80).optional(),
  /** `invited` has no sign-in; `active` has; `inactive` is retired and cannot get in anywhere. */
  status: z.enum(['active', 'inactive', 'invited']).optional(),
  /** One role's people — "show me everyone who is a Cashier". */
  roleId: z.string().uuid().optional(),
})

/**
 * A sign-in password, handed over by a manager.
 *
 * The length rule is the same constant the account owner's own password change uses, so a phrase a
 * manager picks for somebody cannot be one the sign-in form would later refuse. Deliberately not
 * trimmed: a space is a legitimate character in a passphrase, and `hashPassword` normalises to NFKC
 * exactly as it does on every other path.
 */
export const passwordSetSchema = z.object({
  password: z
    .string()
    .min(MIN_PASSWORD_LENGTH, `A password needs at least ${MIN_PASSWORD_LENGTH} characters.`)
    .max(MAX_PASSWORD_LENGTH),
})

/** The code and the PIN are one intent — "this person can open a till" — so they arrive together. */
export const counterSetSchema = z.object({
  counterId: counterCode,
  pin: counterPin,
})

export type StaffSearchQuery = z.infer<typeof staffSearchSchema>
export type PasswordSetInput = z.infer<typeof passwordSetSchema>
export type CounterSetInput = z.infer<typeof counterSetSchema>
