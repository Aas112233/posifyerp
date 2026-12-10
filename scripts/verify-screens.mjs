#!/usr/bin/env node
// Screen sweep: sign in once over HTTP, then fetch every route in the app shell and report
// exactly which ones render, which redirect, and which fail.
//
//   node scripts/verify-screens.mjs <email> <password>
//
// WHY THIS EXISTS, AND WHY IT IS HEADLESS
//   Removing the demo collections is the kind of change that `npm run build` accepts happily
//   and that then throws at render time: a `reduce` with no initial value over an empty array,
//   a `[0]` on nothing, a share of a total that is now zero. None of it is a compile error — it
//   is a white screen in front of a cashier. The owner checks the UI himself and does not want a
//   browser driven at his app, so this does what a browser does at the HTTP layer and reads the
//   returned document for the signatures Next writes when a route blew up.
//
// WHAT COUNTS AS A FAILURE
//   * a 5xx, or a document carrying an error signature (see ERROR_MARKERS)
//   * a redirect to /sign-in, which means the session cookie was not accepted rather than the
//     screen being broken — reported separately because the fix is different
//   * a route that renders nothing recognisable at all
//
// WHAT IS A PASS
//   An empty table. This sweep measures whether rendering survived, not whether a screen has
//   data yet; the second question belongs to the migration of that screen.
//
// It never starts a server, same rule as `npm run verify`: the app must already be running.
import { existsSync } from 'node:fs'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

const ORIGIN = process.env.POSIFY_APP_URL ?? 'http://localhost:3000'
const [email, password] = process.argv.slice(2)

if (!email || !password) {
  console.error('usage: node scripts/verify-screens.mjs <email> <password>')
  process.exit(1)
}

/**
 * Strings Next puts in the document when a route failed to render or to build. Matched on the
 * whole body because a server-rendered error page still looks like a page: a 200 with one of
 * these inside is precisely the failure a human would notice and a status code would not.
 */
const ERROR_MARKERS = [
  'Application error',
  'Unhandled Runtime Error',
  'Build Error',
  'Internal Server Error',
  'Internal Server Error',
  'digest:',
  'Cannot read properties of undefined',
  'Cannot read properties of null',
  'Reduce of empty array with no initial value',
  'is not a function',
  'Cannot destructure',
]

const APP_ROOT = join(process.cwd(), 'src', 'app', '(app)')

/** Route list built from the filesystem, never from memory: a screen that exists and is not
 *  swept is a screen whose breakage would be reported as success. */
function collectRoutes(directory, prefix) {
  const routes = []
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const segment = entry.name
    if (segment.startsWith('(') || segment.startsWith('_')) continue
    const path = join(directory, segment)
    const childPrefix = `${prefix}/${segment}`
    if (existsSync(join(path, 'page.tsx')) || existsSync(join(path, 'page.js'))) routes.push(childPrefix)
    routes.push(...collectRoutes(path, childPrefix))
  }
  return routes
}

const routes = collectRoutes(APP_ROOT, '')
if (routes.length === 0) {
  console.error(`no pages found under ${relative(process.cwd(), APP_ROOT)}`)
  process.exit(1)
}

const dynamic = routes.filter((route) => route.includes('['))
const sweepable = routes.filter((route) => !route.includes('['))

const signIn = await fetch(`${ORIGIN}/api/v1/auth/sign-in`, {
  method: 'POST',
  headers: {
    'content-type': 'application/json',
    origin: ORIGIN,
    'x-posify-request': '1',
  },
  // Hand-built so a password containing nothing but base64url characters cannot be mangled by
  // a serialisation step in the probe itself.
  body: '{"email":"' + email + '","password":"' + password + '"}',
  redirect: 'manual',
})

if (signIn.status !== 200) {
  console.error(`sign-in failed with ${signIn.status}: ${(await signIn.text()).slice(0, 200)}`)
  process.exit(1)
}
const rawCookie = signIn.headers.getSetCookie?.()[0] ?? signIn.headers.get('set-cookie') ?? ''
const cookie = String(rawCookie).split(';')[0]
if (!cookie.includes('=')) {
  console.error('sign-in returned no session cookie; nothing can be swept')
  process.exit(1)
}

const results = []
for (const route of sweepable) {
  const started = Date.now()
  let status = 0
  let markers = []
  let bytes = 0
  let location = ''
  try {
    const response = await fetch(`${ORIGIN}${route}`, {
      headers: { cookie, origin: ORIGIN },
      redirect: 'manual',
      signal: AbortSignal.timeout(120_000),
    })
    status = response.status
    location = response.headers.get('location') ?? ''
    const text = await response.text()
    bytes = text.length
    markers = ERROR_MARKERS.filter((marker) => text.includes(marker))
  } catch (error) {
    status = -1
    markers = [String(error?.message ?? error)]
  }

  const verdict = status === -1
    ? 'unreachable'
    : status >= 500
      ? 'server error'
      : markers.length > 0
        ? 'error page'
        : [301, 302, 307, 308].includes(status) && location.includes('sign-in')
          ? 'redirected to sign-in'
          : [301, 302, 307, 308].includes(status)
            ? `redirect ${location || '(no target)'}`
            : status === 404
              ? 'not found'
              : bytes < 2_000
                ? 'empty document'
                : 'renders'
  results.push({ route, status, verdict, markers, ms: Date.now() - started })
  console.info(`${verdict.padEnd(22)} ${String(status).padStart(4)}  ${route}  (${Date.now() - started} ms)${markers.length ? `  ${markers.join(' | ')}` : ''}`)
}

const broken = results.filter((row) => row.verdict !== 'renders')
console.info('')
console.info(`swept ${results.length} of ${routes.length} routes under /${relative(process.cwd(), APP_ROOT).split(sep).pop()}/`)
console.info(`  renders: ${results.length - broken.length}`)
for (const kind of ['error page', 'server error', 'unreachable', 'empty document', 'not found', 'redirected to sign-in']) {
  const rows = broken.filter((row) => row.verdict === kind)
  if (rows.length) console.info(`  ${kind}: ${rows.length}  ${rows.map((row) => row.route).join(' ')}`)
}
if (dynamic.length) console.info(`  skipped (need a real id): ${dynamic.join(' ')}`)
if (broken.length) process.exit(1)
