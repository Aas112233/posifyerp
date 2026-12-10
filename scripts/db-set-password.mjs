#!/usr/bin/env node
// Give a dev staff account a password you actually know.
//
//   npm run db:password -- owner@example.com
//   npm run db:password -- owner@example.com 'a phrase of at least twelve characters'
//
// WHY THIS EXISTS
//   `db:seed` generates a random password per person and prints it once, deliberately: the
//   hash is Argon2id with a pepper, so nothing in this repository can recover what it printed,
//   and a seed that stored a known password would put a working credential in git. The cost of
//   that design is precisely the situation this command solves — close the terminal and the
//   account is unreachable. Re-running the seed does NOT help: it is idempotent by
//   `ON CONFLICT (email) DO NOTHING`, so existing staff keep their unknown hash and nothing is
//   printed. The correct answer is a deliberate reset, which is this file.
//
// THE ARGON2 PARAMETERS ARE REPEATED FROM src/lib/server/security/password.ts, and that
// duplication is acceptable here for the reason `db-seed.mjs` records: this runs in plain Node,
// outside the app, before any request exists. A hash written with other cost factors would
// still verify — the PHC string carries its own parameters — but the app would immediately
// flag it for rehash, and a tool that quietly produces hashes it considers stale is a tool
// that misdescribes what it wrote.
//
// WHAT ELSE IT DOES, AND WHY NONE OF IT IS OPTIONAL
//   * NFKC normalisation and the 12/256 length policy, so a "working" dev password can never be
//     one the login path would refuse.
//   * the stored hash is verified inside the transaction before commit. A hash built with the
//     wrong pepper looks identical to a wrong password at the counter, and the error message
//     blames the person standing there rather than the script that wrote it.
//   * every live session for that person is revoked with `password_changed`. A password change
//     that leaves old cookies valid is a change that did not happen.
//   * that person's failed attempts are cleared, because a reset followed by a lockout
//     countdown reads as a reset that failed.
//
// IT REFUSES TO RUN IN PRODUCTION. Not because resetting a password is unsafe — administrators
// do it — but because this command authenticates with the database credential from `.env.local`
// and therefore knows nothing about who typed it. A production password change belongs behind
// the API, which knows who is asking and can require the old password.
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { Client } from 'pg'
import { hash, verify } from '@node-rs/argon2'

function die(message) {
  console.error(`db:password: ${message}`)
  process.exit(1)
}

for (const file of ['.env.local', '.env']) {
  if (existsSync(file)) {
    process.loadEnvFile(file)
    break
  }
}

const PEPPER = process.env.POSIFY_PASSWORD_PEPPER
if (!PEPPER) die('POSIFY_PASSWORD_PEPPER is not set. Run `npm run db:setup` first.')
if (process.env.NODE_ENV === 'production') {
  die('refusing to reset a password on a production database from a command line that cannot authenticate the person typing it.')
}

// Mirrors `PASSWORD_PARAMS` in scripts/db-seed.mjs, which mirrors
// src/lib/server/security/password.ts. Repeating a number is the price of running this outside
// the app; the self-verification below is what stops a stale copy from failing silently.
const PASSWORD_PARAMS = {
  algorithm: 2, // Algorithm.Argon2id
  version: 1, // Version.V0x13, written into the string as `v=19`
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
  outputLen: 32,
}

const MIN_LENGTH = 12
const MAX_LENGTH = 256

const [rawEmail, ...rest] = process.argv.slice(2)
if (!rawEmail) die('usage: npm run db:password -- <email> [password]')

const email = rawEmail.normalize('NFKC').toLowerCase()
const typed = rest.join(' ')
const generated = typed === ''
// 12 CSPRNG bytes as base64url is 16 characters: long enough for the policy without inventing
// a "strong-looking" phrase, which is how seeded credentials end up in a README and then in
// production.
const password = (generated ? randomBytes(12).toString('base64url') : typed).normalize('NFKC')

if (password.length < MIN_LENGTH || password.length > MAX_LENGTH) {
  die(`the password must be ${MIN_LENGTH}-${MAX_LENGTH} characters after normalisation.`)
}

const pepper = Buffer.from(PEPPER, 'utf8')
const digest = await hash(Buffer.from(password, 'utf8'), { ...PASSWORD_PARAMS, secret: pepper })

const client = new Client({ connectionString: process.env.DATABASE_URL, application_name: 'posify-db-set-password' })
try {
  await client.connect()
} catch (error) {
  die(`cannot reach the database: ${error.message}`)
}

try {
  await client.query('BEGIN')

  const staff = await client.query('SELECT id, name, status FROM staff WHERE email = $1', [email])
  if (!staff.rows[0]) {
    await client.query('ROLLBACK')
    die(`no staff member holds that email. Run \`npm run db:seed\` to create the dev accounts.`)
  }
  const member = staff.rows[0]

  await client.query('UPDATE staff SET password_hash = $2 WHERE id = $1', [member.id, digest])

  // Read it back and verify the STORED value rather than the string in memory: the failure this
  // guards against is a pepper or parameter mismatch, which otherwise only ever shows up as
  // "wrong password" at the counter and gets blamed on the login code.
  const stored = await client.query('SELECT password_hash FROM staff WHERE id = $1', [member.id])
  const accepted = await verify(stored.rows[0].password_hash, Buffer.from(password, 'utf8'), { secret: pepper })
  if (!accepted) {
    await client.query('ROLLBACK')
    die('the hash written does not verify against the pepper in this environment; nothing was changed.')
  }

  const sessions = await client.query(
    `UPDATE app_sessions
        SET revoked_at = now(), revoked_reason = 'password_changed'
      WHERE staff_id = $1 AND revoked_at IS NULL`,
    [member.id],
  )
  const attempts = await client.query('DELETE FROM pos_login_attempts WHERE staff_id = $1 AND ok = FALSE', [member.id])

  await client.query('COMMIT')

  console.info(`password set for ${email} (${member.name}, status ${member.status})`)
  console.info(`  ${sessions.rowCount} live session(s) revoked · ${attempts.rowCount} failed attempt(s) cleared`)
  console.info(generated ? `  password: ${password}` : '  password: the one you typed, not repeated here')
  console.info('  sign in at http://localhost:3000/sign-in · five wrong attempts lock the account for 15 minutes')
} finally {
  await client.end()
}
