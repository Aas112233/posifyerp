import { z } from 'zod'
import { apiRoute } from '@/lib/server/http/route'
import { ApiError } from '@/lib/server/http/errors'
import { passwordSetSchema, type PasswordSetInput } from '@/lib/server/contracts/staff'
import { removeSignInPassword, setSignInPassword } from '@/lib/server/services/staff'

// PUT    /api/v1/staff/:id/password   { password }
// DELETE /api/v1/staff/:id/password
//
// PUT, not POST: there is one password per person and this replaces it. A POST would imply a
// collection of credentials to choose between, which is not what `staff.password_hash` is.
//
// WHY AN ADMIN ENDPOINT EXISTS ALONGSIDE `/auth/password`
//   The one on the auth routes proves the caller knows the current password, which is the right gate
//   for a person changing their own. It cannot help the two cases this module is for: a new person on
//   the register who has never had one, and a person who has left or forgotten theirs. Those need a
//   decision made by somebody with `staff.manage`, recorded against the person it was made about.
//   `npm run db:password` used to be the only way, and it authenticates as the database owner and
//   knows nothing about who typed it — which is exactly why it refuses to run in production.
//
// WHY THIS IS RATE-LIMITED PER MEMBER
//   Issuing credentials is the write a compromised admin account would use to keep itself. 20 a minute
//   is more than a morning's onboarding and far more than an attacker should get away with.
//
// WHY THE KEY IS REQUIRED
//   A retried "set the password" must not become a second audit row claiming a second issue, and a
//   replayed "remove the password" must not report a removal that did not happen. The key belongs to
//   the intent, so `idempotent: true` and the client's stable key per open dialog.
const CREDENTIAL_RATE = { scope: 'staff-credential', limit: 20, windowMs: 60_000 }

function readId(params: Record<string, string>): string {
  const result = z.string().uuid().safeParse(params.id)
  if (!result.success) throw new ApiError('VALIDATION_ERROR', 'That staff id is not valid.')
  return result.data
}

export const PUT = apiRoute(
  { body: passwordSetSchema, permission: 'staff.manage', idempotent: true, rate: CREDENTIAL_RATE },
  async ({ params, body, principal }) => ({
    status: 201,
    data: await setSignInPassword(principal, readId(params), body as PasswordSetInput),
  }),
)

export const DELETE = apiRoute(
  { permission: 'staff.manage', idempotent: true, rate: CREDENTIAL_RATE },
  async ({ params, principal }) => ({ data: await removeSignInPassword(principal, readId(params)) }),
)
