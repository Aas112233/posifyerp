import { z } from 'zod'

// Request contracts for authentication.
//
// These are the interface. A client can generate a typed SDK from them, a test
// can assert against them, and a reviewer can read the accepted shape without
// opening the handler. The response side is `principalDto()` in
// `services/auth.ts`, which is a hand-written projection for the same reason:
// returning a row is how a column becomes public by accident.
//
// PASSWORD LENGTH
//   Minimum 12, per OWASP ASVS 5.1.1 for a new password. No composition rules:
//   NIST SP 800-63B advises against forcing symbols and case, because "Passw0rd!"
//   is not stronger than a longer phrase and it teaches people to write passwords
//   down. Maximum 256 characters bounds the hashing cost — an unbounded password
//   is a denial-of-service primitive, since Argon2 cost does not depend on length
//   until the input is enormous, and a 200 MB "password" should never reach it.
//   Unicode is accepted in full: this shop's staff type Arabic on the keypad.

export const MIN_PASSWORD_LENGTH = 12
export const MAX_PASSWORD_LENGTH = 256

export const signInSchema = z.object({
  email: z.string().min(3).max(320).transform((v) => v.trim().toLowerCase()),
  password: z.string().min(1).max(MAX_PASSWORD_LENGTH),
  // "Remember me" is a boolean, not a duration: the client asks to be remembered
  // and the server decides for how long (`POSIFY_SESSION_REMEMBER_HOURS`). A
  // client-supplied number here would let a form choose its own session lifetime.
  remember: z.boolean().optional().default(false),
})
export type SignInRequest = z.infer<typeof signInSchema>

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(MAX_PASSWORD_LENGTH),
  newPassword: z.string().min(MIN_PASSWORD_LENGTH).max(MAX_PASSWORD_LENGTH),
})
export type ChangePasswordRequest = z.infer<typeof changePasswordSchema>

/** `everywhere` is a string-tolerant boolean because it arrives from a form. */
export const signOutSchema = z.object({
  everywhere: z.boolean().default(false),
})
export type SignOutRequest = z.infer<typeof signOutSchema>
