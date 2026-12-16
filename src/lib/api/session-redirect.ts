// The one decision: this browser is no longer signed in, so it belongs on the sign-in page.
//
// WHY A SEPARATE, DEPENCY-FREE FILE
//   Two transports can see a dead session — `lib/api/client.ts` (every back-office screen) and
//   `lib/pos/api.ts` (the till, which handles it differently and deliberately). Both need the same
//   guard rules, and a rule written twice here would be two rules: one of them would eventually
//   forget the loop test or the double-navigation test. Nothing is imported from either transport,
//   so this can be called from both without a cycle.
//
// WHY THE TRANSPORT DECIDES AND NOT EACH SCREEN
//   Eighty-odd screens each catch their own errors and show a sentence — which is right for a 409,
//   a 422 and a 403, because the operator can act on those. A 401 is different: there is nothing to
//   read and nothing to fix on a page that cannot load its data, and a screen that politely renders
//   "The server refused this (HTTP 401)" over an empty table is a screen that looks broken rather
//   than signed out. `src/proxy.ts` cannot help here either: it runs without a database, so a
//   session revoked five minutes ago — a disabled account, a changed password, a replayed token, the
//   idle deadline passing — still looks like a valid cookie to it.
//
// WHY THE FLAG
//   A screen does not make one request. Mounting one table fires several, and they all fail at the
//   same instant. Without the flag, each one calls `replace()` — which in practice means several
//   navigations queued against one page and a sign-in form that can arrive with the wrong `next`.
//   The flag is never cleared: the page it was set on is on its way out, and a fresh document starts
//   with a fresh module.
//
// WHY `replace` RATHER THAN `assign`
//   The page being left cannot render its data — the session that made it readable is gone. Leaving
//   it in history means Back returns the operator to a dead screen, which is precisely what they will
//   press. `app-sidebar.tsx` already uses `replace` for the same reason after an explicit sign-out.
//
// WHY `next` IS SENT AS TEXT AND NOT TRUSTED
//   The value is a path the browser was on, and `sign-in-form.tsx` validates it on arrival through
//   `safeNext` (root-relative, not `//host`) before anything navigates to it. Writing it here is not
//   an assertion that it is safe.

let redirecting = false

/** True when this call actually started the navigation. False when one is already underway. */
export function redirectToSignIn(): boolean {
  // Server renders have no address bar to change. `currentPrincipal()` + `redirect()` is the
  // server-side equivalent, and `/sales` uses it; this function is only the browser's half.
  if (typeof window === 'undefined') return false

  const { pathname, search } = window.location

  // Already on a page that needs no session: redirecting there from itself is an infinite loop, and
  // the list has to be the same one `PUBLIC_PATHS` in `lib/cookie-names.ts` declares. Kept as a
  // literal rather than an import so this file stays free of anything the proxy also touches.
  if (pathname === '/sign-in' || pathname === '/forgot-password') return false

  if (redirecting) return false
  redirecting = true

  const url = new URL('/sign-in', window.location.origin ?? window.location.href)
  url.searchParams.set('next', `${pathname}${search}`)
  // The distinction the operator actually wants: nobody presses "stay signed out" and then wonders
  // why the app threw them here.
  url.searchParams.set('reason', 'expired')

  window.location.replace(`${url.pathname}${url.search}`)
  return true
}
