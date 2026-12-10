// Cookie names, in one dependency-free file.
//
// WHY NOT IMPORT `security/session.ts` FOR THESE
//   `proxy.ts` runs before routes render and, in a hosted deployment, at the edge;
//   the Next 16 proxy documentation warns against depending on shared modules, and
//   importing the session module would drag `pg` and `server-only` into a bundle
//   that must stay small. But a cookie name duplicated as a literal in two files is
//   worse: renaming one and not the other produces an application that appears to be
//   signed in and never is, which reads as a login bug rather than a name mismatch.
//   So this file imports nothing and is safe on both sides.

export const SESSION_COOKIE = 'posify_session'

/** Paths that must render without a session. Everything else is gated by `proxy.ts`. */
export const PUBLIC_PATHS = ['/sign-in', '/forgot-password'] as const
