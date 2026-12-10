import { signOutSchema } from '@/lib/server/contracts/auth'
import { apiRoute } from '@/lib/server/http/route'
import { signOut } from '@/lib/server/services/auth'
import { clearSessionCookie } from '@/lib/server/security/session'

// POST /api/v1/auth/sign-out   { everywhere?: boolean }
//
// 200 with a one-field body rather than 204, so the client has something to render
// ("Signed out on this device" vs "…everywhere") without guessing what it sent.
//
// Signed out even when the session was already gone — the caller's intent is
// "I am not logged in", and that is true either way. Revoking somebody else's
// session is impossible here because the staff id comes from the principal, not
// from the request body.
export const POST = apiRoute({ body: signOutSchema }, async ({ body, principal }) => {
  await signOut({
    staffId: principal.staffId,
    sessionId: principal.sessionId,
    everywhere: body.everywhere,
  })
  await clearSessionCookie()
  return { status: 200, data: { signedOut: true, everywhere: body.everywhere } }
})
