#!/usr/bin/env node
// List-endpoint envelope sweep: sign in once, then ask every endpoint that a screen feeds into a table
// whether it answers with an array.
//
//   node scripts/verify-list-shapes.mjs <email> <password>
//
// WHY THIS EXISTS WHEN verify-screens.mjs ALREADY WALKS THE ROUTES
//   `page.rows.map is not a function` on /accounting/journals was real, and every check that existed passed
//   it. A paged route that returns the service's `{ rows, hasMore, nextCursor }` object as `data` compiles
//   (the envelope is generic), type-checks (each client asserts its own row type), and server-renders
//   perfectly, because ServerTable's first paint holds an empty array. The crash only happens once the
//   browser's first fetch lands, which is after the document verify-screens.mjs reads. The shape therefore
//   has to be asserted where it is produced, not inferred from a render that happens too early to know.
//
// WHY THE ENDPOINTS ARE SCANNED AND NOT LISTED
//   The set is read out of the calls the screens actually make (`apiPage` / `apiTotalPage` in src/lib/api).
//   A hand-written list quietly stops matching the app the day someone adds a screen, and a check that
//   covers less than the app reports green for the gap.
//
// WHAT COUNTS AS FAILING
//   A 2xx whose `data` is not an array; a 5xx; a body that is not JSON. A 4xx is reported and skipped:
//   whether a given role may open a screen is `verify-backend.mjs`'s question, not this one.
//
// Like every other verify script, it never starts a server — the app must already be running.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

const envFile = '.env.local'
if (existsSync(envFile)) process.loadEnvFile(envFile)

const ORIGIN = new URL(process.env.POSIFY_APP_URL ?? 'http://localhost:3000').origin
const [email, password] = process.argv.slice(2)
if (!email || !password) {
  console.log('usage: node scripts/verify-list-shapes.mjs <email> <password>')
  process.exit(1)
}

const API_DIR = join(process.cwd(), 'src', 'lib', 'api')

/**
 * The endpoints handed to the paged unwrappers, with anything dynamic cut away.
 *
 * `buildQuery` contributes query parameters, never path segments, so each template literal can be read up to
 * its first `${`. A path that still ends in a bare `/` after that is one whose record id sat in the middle
 * (`/api/v1/sales/${id}/returns`): it cannot be reached without a row this script does not own, so it is
 * reported as skipped rather than quietly swapped for a similar endpoint.
 */
function scanEndpoints() {
  const found = new Map()
  const skipped = []
  for (const file of readdirSync(API_DIR).filter((name) => name.endsWith('.ts'))) {
    const source = readFileSync(join(API_DIR, file), 'utf8')
    const pattern = /api(?:Total)?Page\s*(?:<[^()]*>)?\(\s*[`'"]([^`'"]+)/g
    for (const match of source.matchAll(pattern)) {
      const path = String(match[1]).split('${')[0]
      if (!path.startsWith('/api/v1/')) continue
      if (path.endsWith('/')) {
        skipped.push(`${file}: ${match[1]}`)
        continue
      }
      if (!found.has(path)) found.set(path, file)
    }
  }
  return { paths: [...found.entries()], skipped }
}

async function signIn() {
  const response = await fetch(`${ORIGIN}/api/v1/auth/sign-in`, {
    method: 'POST',
    headers: { origin: ORIGIN, 'x-posify-request': '1', 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
    signal: AbortSignal.timeout(20_000),
  })
  if (!response.ok) throw new Error(`sign-in failed: ${response.status} ${(await response.text()).slice(0, 200)}`)
  return (response.headers.get('set-cookie') ?? '').split(';')[0]
}

const { paths, skipped } = scanEndpoints()
if (paths.length === 0) {
  console.log('no paged endpoints found in src/lib/api - the scanner has stopped matching how clients call them')
  process.exit(1)
}

// Reported before the credentials are used, so a scanner that has stopped matching is visible even when
// sign-in is the thing that fails — the failure mode worth catching early is the quiet one that sweeps
// nothing and calls it green.
console.log(`origin ${ORIGIN}`)
console.log(`paged endpoints in the client layer: ${paths.length}`)
for (const item of skipped) console.log(`  skipped, needs a record id: ${item}`)

let cookie = ''
try {
  cookie = await signIn()
} catch (error) {
  // One line, not a stack trace: the common cause is that the app is not running, which this script
  // deliberately does not fix by starting a server of its own.
  console.log(`could not sign in: ${String(error && error.message).slice(0, 160)}`)
  console.log('is the app running at ' + ORIGIN + '? This script never starts one.')
  process.exit(1)
}

let failures = 0
let refused = 0

for (const [path, from] of paths) {
  let problem = ''
  let status = 0
  try {
    const response = await fetch(ORIGIN + path, {
      headers: { origin: ORIGIN, 'x-posify-request': '1', cookie },
      signal: AbortSignal.timeout(20_000),
    })
    status = response.status
    const text = await response.text()
    if (response.status >= 500) {
      problem = `HTTP ${response.status}`
    } else if (!response.ok) {
      refused += 1
    } else {
      let body = null
      try {
        body = JSON.parse(text)
      } catch {
        problem = 'the body is not JSON'
      }
      if (!problem && !body) problem = 'empty body'
      if (!problem && typeof body !== 'object') problem = 'the envelope is not an object'
      if (!problem && !('data' in body)) problem = 'no data field in the envelope'
      if (!problem && !Array.isArray(body.data)) {
        const shape = body.data && typeof body.data === 'object' ? `an object with keys ${Object.keys(body.data).join(', ')}` : typeof body.data
        problem = `data is ${shape} - a table fed this would crash on the first render after hydration`
      }
    }
  } catch (error) {
    problem = `fetch failed: ${String(error && error.message).slice(0, 80)}`
  }

  if (problem) {
    failures += 1
    console.log(`  FAIL ${path} (${from}) ${status || 'no response'}: ${problem}`)
  } else if (status >= 400) {
    console.log(`  -    ${path} (${from}) ${status}, this role may not read it`)
  } else {
    console.log(`  ok   ${path} (${from})`)
  }
}

console.log(`\n${paths.length} checked, ${failures} failing, ${refused} refused by the role's grants`)
process.exit(failures === 0 ? 0 : 1)