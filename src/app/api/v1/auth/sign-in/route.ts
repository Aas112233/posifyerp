import { signInSchema } from '@/lib/server/contracts/auth'
import { publicRoute } from '@/lib/server/http/route'
import { signIn } from '@/lib/server/services/auth'
import { setSessionCookie } from '@/lib/server/security/session'

// POST /api/v1/auth/sign-in
//
// The one endpoint an unauthenticated caller may reach. It is rate limited by
// client address (in the service, so the counter and the office share one
// answer), and the refusal is identical whether the address is not a member of
// staff or the password was wrong.
//
// WHY THE TOKEN IS NOT IN THE BODY
//   The session cookie is the credential. Returning the token in JSON as well
//   would put it somewhere a browser extension, an access log or a React DevTools
//   snapshot can see it, for no benefit: the caller cannot use a body to
//   authenticate a subsequent request.
//
// Retry safety: signing in again after a lost response is harmless — it mints a
// second session and the client keeps the newest cookie. That is why this route
// takes no Idempotency-Key while every money route does.
export const POST = publicRoute({ body: signInSchema }, async ({ body, request, ip }) => {
  const outcome = await signIn({
    email: body.email,
    password: body.password,
    meta: { ip, userAgent: request.headers.get('user-agent') ?? undefined },
    remember: body.remember,
  })

  // The cookie's life is taken from the row that was just written, so the two
  // cannot drift: a "remember me" session sets a 30-day cookie because its row
  // expires in 30 days, not because the form asked for one.
  const maxAgeSeconds = Math.max(
    60,
    Math.floor((outcome.absoluteExpiresAt.getTime() - Date.now()) / 1000),
  )
  await setSessionCookie(outcome.token, maxAgeSeconds)

  return {
    data: {
      staff: outcome.staff,
      // A number the UI can show a countdown against, not a credential.
      expiresAt: outcome.expiresAt.toISOString(),
    },
  }
})
