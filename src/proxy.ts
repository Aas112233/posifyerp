import { NextResponse, type NextRequest } from 'next/server'
import { PUBLIC_PATHS, SESSION_COOKIE } from '@/lib/cookie-names'

// proxy.ts — the stateless half of the security layer.
//
// WHAT THIS MAY DECIDE, AND WHY IT IS SO LITTLE
//   Next 16 renamed `middleware` to `proxy` and is explicit that it runs outside
//   the render path, is meant to be cheap, and may run at the CDN edge — its docs
//   say not to depend on shared modules or globals here. So a proxy cannot ask the
//   database whether `app_sessions.revoked_at` is set, and a gate that cannot do
//   that is not an authorisation check. It is a redirect.
//
//   Therefore: the presence of a session cookie decides only whether to send
//   somebody to the sign-in page. Every real decision — who you are, what your role
//   permits, whether this cross-origin POST is genuine, whether the sale has already
//   been written — is made again per entry point by `apiRoute` in
//   `lib/server/http/route.ts`. That is the pattern the Next.js data-security guide
//   calls out for Server Actions too: a page-level check does not extend to the
//   endpoint beside it.
//
//   Anyone who adds a check here should ask whether it can be bypassed by calling
//   the endpoint directly. If it can, it belongs in the route.

const IS_PRODUCTION = process.env.NODE_ENV === 'production'

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl
  const response = NextResponse.next()

  applySecurityHeaders(response)

  // The API authorises itself, per route. Gating `/api` here would only make the
  // 401s less precise, and would have to special-case the sign-in endpoint anyway.
  if (pathname.startsWith('/api')) return response

  const hasSessionCookie = Boolean(request.cookies.get(SESSION_COOKIE)?.value)
  const isPublic = PUBLIC_PATHS.some((path) => pathname === path || pathname.startsWith(`${path}/`))

  // No cookie at all is the one thing a proxy can know for certain, so it is the
  // only thing it acts on.
  if (!hasSessionCookie && !isPublic) {
    const url = request.nextUrl.clone()
    url.pathname = '/sign-in'
    url.search = ''
    // The place they were heading, so a sign-in can put them back there. Validated
    // on arrival rather than trusted here — an open redirect is reached by
    // believing a query parameter is a path.
    url.searchParams.set('next', `${pathname}${search}`)
    return NextResponse.redirect(url)
  }

  // Already signed in: the sign-in page has nothing to offer.
  if (hasSessionCookie && isPublic) {
    const url = request.nextUrl.clone()
    url.pathname = '/dashboard'
    url.search = ''
    return NextResponse.redirect(url)
  }

  return response
}

// ---------------------------------------------------------------------------
// Headers
// ---------------------------------------------------------------------------

/**
 * A Content-Security-Policy is the right control and the wrong default.
 *
 * A POS front end has inline styles from Tailwind, an inline theme script from
 * next-themes, and a print stylesheet; switching a strict CSP to enforcing in one
 * step is how a shop's tills go blank on a Tuesday morning, and a blank till is not
 * a theoretical cost. So the policy is fully written and shipped as
 * `-report-only`, which surfaces every violation in the browser console without
 * breaking anything. Flip POSIFY_CSP=enforce once the list is empty, and add
 * nonces rather than 'unsafe-inline' to script-src when you do.
 */
function contentSecurityPolicy(isDev: boolean): string {
  const directives = [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
    // Inline styles are what Tailwind and the theme provider emit; removing this
    // requires hashing the stylesheets, which Next can do but has not been asked to.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    isDev ? "script-src 'self' 'unsafe-inline' 'unsafe-eval'" : "script-src 'self'",
    isDev ? "connect-src 'self' ws: wss:" : "connect-src 'self'",
    "upgrade-insecure-requests",
  ]
  return directives.join('; ')
}

function applySecurityHeaders(response: NextResponse) {
  const isDev = !IS_PRODUCTION

  response.headers.set('x-content-type-options', 'nosniff')
  // A receipt opened from another site must not leak the path or the session-bearing
  // URL in a `Referer` header.
  response.headers.set('referrer-policy', 'strict-origin-when-cross-origin')
  // Clickjacking a till is a way to void a sale. `frame-ancestors` is the modern
  // half; this header is still read by older webviews on cheap label printers.
  response.headers.set('x-frame-options', 'DENY')
  response.headers.set('cross-origin-opener-policy', 'same-origin')
  response.headers.set(
    'permissions-policy',
    // A counter needs none of these. Camera is left alone because a phone-style
    // QR/barcode scan is a plausible use; everything else is refused.
    'accelerometer=(), autoplay=(), clipboard-read=(), display-capture=(), fullscreen=(self), gamepad=(), geolocation=(), hid=(), microphone=(), midi=(), payment=(), serial=(), usb=()',
  )

  // Report-only unless explicitly switched, per the note on `contentSecurityPolicy`.
  const header =
    process.env.POSIFY_CSP === 'enforce'
      ? 'content-security-policy'
      : 'content-security-policy-report-only'
  response.headers.set(header, contentSecurityPolicy(isDev))

  // Only correct once TLS actually terminates here. Sending it over http://localhost
  // would pin the developer's browser to an origin it cannot reach, for a year.
  if (IS_PRODUCTION && process.env.POSIFY_HSTS === 'on') {
    response.headers.set('strict-transport-security', 'max-age=31536000; includeSubDomains')
  }
}

export const config = {
  matcher: [
    // Everything except Next's own machinery and the files in `public/`.
    // Auth logic that runs on `/favicon.ico` is a redirect waiting to break an asset.
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|jpeg|svg|webp|ico|css|js|woff2?|txt|map)$).*)',
  ],
}
