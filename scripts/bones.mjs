#!/usr/bin/env node
// npm run bones -- capture the app's boneyard skeletons against a running dev server.
//
// WHAT THIS ADDS OVER `npx boneyard-js build`
//   Every screen worth capturing sits behind `posify_session`, and `proxy.ts` answers an anonymous
//   visit with a redirect to /sign-in. The CLI would then photograph the sign-in page — no
//   `[data-boneyard]` elements, so it reports "nothing found" and you conclude the wiring is broken.
//   This script signs in first, hands the fresh cookie to the CLI, and stops if the sign-in failed.
//
// WHY THE CREDENTIALS COME FROM OUTSIDE
//   `npm run db:seed` generates the owner's password and prints it once; it is not stored in the
//   repository, and a session token or a password committed here would outlive the thing it opens.
//   So: BONES_EMAIL / BONES_PASSWORD in the environment, or --email / --password on the command line.
//
//   BONES_EMAIL=owner@example.com BONES_PASSWORD='…' npm run bones
//   npm run bones -- --email owner@example.com --password '…'
//
// Extra positional arguments replace the config's route list entirely.

import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

process.loadEnvFile('.env.local')

const die = (message) => {
  console.error(`\n  bones: ${message}\n`)
  process.exit(1)
}

const argv = process.argv.slice(2)
const flag = (name) => {
  const i = argv.indexOf(`--${name}`)
  return i >= 0 ? argv[i + 1] : undefined
}
const extra = argv.filter((a, i) => !a.startsWith('--') && argv[i - 1] !== '--email' && argv[i - 1] !== '--password')

const config = JSON.parse(readFileSync(new URL('../boneyard.config.json', import.meta.url), 'utf8'))
const origin = process.env.BONES_ORIGIN ?? new URL(process.env.POSIFY_APP_URL ?? 'http://localhost:3000').origin
const email = flag('email') ?? process.env.BONES_EMAIL
const password = flag('password') ?? process.env.BONES_PASSWORD

if (!email || !password) {
  die('no credentials. Pass BONES_EMAIL and BONES_PASSWORD (or --email/--password); see the header of scripts/bones.mjs.')
}

const urls = (extra.length > 0 ? extra : (config.routes ?? []).map((route) => origin + route)).map((u) =>
  /^https?:\/\//.test(u) ? u : origin + u,
)
if (urls.length === 0) die('nothing to capture. Add "routes" to boneyard.config.json or pass URLs.')

// Is anything listening? A closed port costs a long browser timeout to discover.
try {
  await fetch(origin, { method: 'HEAD', signal: AbortSignal.timeout(4000) })
} catch {
  die(`no dev server answering at ${origin}. Start it with npm run dev (and the database tunnel, npm run db:tunnel).`)
}

const response = await fetch(`${origin}/api/v1/auth/sign-in`, {
  method: 'POST',
  // The route is `publicRoute`, and `publicRoute` refuses a cross-site form post: no `origin` header
  // means 403. A script is not a browser, so it states the origin and marks the call as an in-app
  // request the same way `src/lib/api/client.ts` does.
  headers: {
    'content-type': 'application/json',
    origin,
    'x-posify-request': '1',
  },
  body: JSON.stringify({ email, password, remember: true }),
})
if (!response.ok) {
  const detail = await response.text()
  die(`sign-in failed with ${response.status} at ${origin}: ${detail.slice(0, 200)}`)
}

// `getSetCookie()` because a Set-Cookie header list is not one string; the session cookie is
// HttpOnly, so a document.cookie read in the browser would not have found it either.
const cookies = response.headers.getSetCookie?.() ?? []
const session = cookies.map((c) => c.split(';')[0]).find((c) => c.startsWith('posify_session='))
if (!session) die('sign-in succeeded but sent no posify_session cookie — is this the app you think it is?')

const require = createRequire(import.meta.url)
const cli = join(dirname(require.resolve('boneyard-js/package.json')), 'bin', 'cli.js')

console.log(`  bones: capturing ${urls.length} route${urls.length === 1 ? '' : 's'} at ${origin}`)
const child = spawn(process.execPath, [cli, 'build', ...urls, '--cookie', session], { stdio: 'inherit' })
child.on('exit', (code) => process.exit(code ?? 1))
