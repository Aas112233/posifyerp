import { changePasswordSchema } from '@/lib/server/contracts/auth'
import { apiRoute } from '@/lib/server/http/route'
import { changePassword } from '@/lib/server/services/auth'
import { clearSessionCookie } from '@/lib/server/security/session'

// POST /api/v1/auth/password/change
//
// Changes the caller's OWN password. There is deliberately no `staffId` in the
// body: an endpoint that takes a target user from the request is an account
// takeover one missing authorisation check away. Changing somebody else's
// credential is a different permission on a different endpoint (`staff.manage`),
// and when it exists it will issue a forced reset rather than set a known value.
//
// The caller's session ends with the password. Every session is revoked by the
// service, so the client must sign in again — that is the point, not a side
// effect: if the reason for the change was that someone else knew it, "your other
// device is still logged in" is not an acceptable outcome.
export const POST = apiRoute({ body: changePasswordSchema }, async ({ body, principal }) => {
  await changePassword({
    principal,
    currentPassword: body.currentPassword,
    newPassword: body.newPassword,
  })
  await clearSessionCookie()
  return {
    data: { changed: true, sessionsRevoked: true, mustSignInAgain: true },
  }
})
