import { posSignInSchema } from '@/lib/server/contracts/pos'
import { publicRoute } from '@/lib/server/http/route'
import { signInAtCounter } from '@/lib/server/services/counter-auth'
import { setSessionCookie } from '@/lib/server/security/session'

// POST /api/v1/pos/sign-in — staff code and PIN at a named till.
//
// Anonymous by necessity (`publicRoute`): it is the door, not a room behind it. The limits
// that make a PIN safe live in the service, where they are shared with the web sign-in:
// the per-address spray budget is one bucket for both doors, while the lockout ledger keeps
// `pos` and `web` scopes apart so a burned PIN does not disable an office password.
//
// The token is not returned in the body. The cookie is the credential, and echoing the
// token back would put it where an extension, an access log or a DevTools snapshot can see
// it, for no use — a caller cannot authenticate a later request with a JSON field.
//
// Retry safety: like the web sign-in, calling this twice mints a second session and the
// client keeps the newest cookie. No Idempotency-Key, because the only side effect is a
// session the next call would replace anyway.
export const POST = publicRoute({ body: posSignInSchema }, async ({ body, request, ip }) => {
  const outcome = await signInAtCounter({
    terminalId: body.terminalId,
    identifier: body.identifier,
    pin: body.pin,
    meta: { ip, userAgent: request.headers.get('user-agent') ?? undefined },
  })

  await setSessionCookie(outcome.token)

  return {
    data: {
      staff: outcome.staff,
      terminal: outcome.terminal,
      expiresAt: outcome.expiresAt.toISOString(),
    },
  }
})
