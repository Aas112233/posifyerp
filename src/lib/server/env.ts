import 'server-only'

// Configuration, validated once, at the only edge that is allowed to read it.
//
// WHY A MODULE OF ITS OWN
//   The Next.js data-security guide's rule is that only the Data Access Layer
//   touches `process.env`. That is not tidiness: an unvalidated `process.env.X!`
//   is a crash that arrives at 08:00 on the first till of the day, and a default
//   you forgot you wrote is a security setting nobody chose. Everything the
//   backend needs to start is declared here or it does not exist.
//
// WHY LAZY
//   `next build` imports every route module to analyse and prerender it. A
//   throw at module scope therefore turns "no database configured" into a build
//   failure, which is indistinguishable from "your code is broken". Validation
//   runs on first use instead, so a missing secret fails the request that needs
//   it and leaves the build alone.

import { z } from 'zod'

// Everything the backend needs to start is declared here or it does not exist. A boolean
// environment helper used to sit above this schema for an option nothing read; it was
// deleted with that option. See the note beside the session lifetimes for where a real
// offline switch belongs — in the change that implements the behaviour.

const Schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),

  // The runtime role. It has data rights and no DDL rights, so a compromised
  // query path can corrupt rows but cannot install a function.
  DATABASE_URL: z.string().refine((v) => /^postgres(ql)?:\/\//.test(v), {
    message: 'DATABASE_URL must be a postgresql:// URL',
  }),
  // Owner credentials. The runtime never uses this — only the migration runner
  // does — so its presence in the app environment is tolerated but never read by
  // request code.
  DATABASE_ADMIN_URL: z.string().optional(),

  // Post-hash pepper: HMAC-SHA-256 over the finished Argon2id digest, keyed with
  // a secret that does not live in the database. A dump plus this key is the
  // attacker's starting line; a dump alone is not. 32 bytes minimum.
  POSIFY_PASSWORD_PEPPER: z.string().min(32, {
    message: 'POSIFY_PASSWORD_PEPPER must be at least 32 characters (generate: openssl rand -base64 32)',
  }),

  // The origin this deployment answers to. Cross-site form posts are refused by
  // comparing the request's Origin against this, which is what makes the
  // httpOnly session cookie safe to send with SameSite=Lax.
  POSIFY_APP_URL: z.string().regex(/^https?:\/\/[^/]+/, {
    message: 'POSIFY_APP_URL must be an absolute http(s) origin, e.g. http://localhost:3000',
  }),

  // Session lifetimes. Idle is the counter's "still there?" window; absolute is
  // the backstop for a laptop that is never locked. Both are checked on every
  // request — see security/session.ts.
  POSIFY_SESSION_IDLE_MINUTES: z.coerce.number().int().min(1).max(720).default(30),
  // A till that cannot reach the network must keep selling, so an offline POS path will
  // eventually need a deliberate switch. It is NOT declared here, because a variable no
  // code reads is worse than no variable: someone would set it to true and believe the
  // tills were covered. Introduce it in the change that implements the behaviour, at the
  // place that behaves differently — and note that today's mock screens need no flag,
  // since they never reach the server at all.
  POSIFY_SESSION_ABSOLUTE_HOURS: z.coerce.number().int().min(1).max(24 * 7).default(12),
  // "Remember me" on the sign-in form. It extends the ABSOLUTE deadline for that
  // one session — the idle window still applies, so a remembered laptop left
  // unattended locks like any other. 30 days is the ceiling a shop owner would
  // recognise; anything longer is a promise this product should not make about a
  // machine in a stockroom. It is a server value, never a number the client sends.
  POSIFY_SESSION_REMEMBER_HOURS: z.coerce.number().int().min(1).max(24 * 90).default(24 * 30),
})

export type ServerEnv = z.infer<typeof Schema>

let cached: ServerEnv | null = null

/**
 * @throws when configuration is unusable. Called on first use, not at import.
 */
export function getEnv(): ServerEnv {
  if (cached) return cached

  const parsed = Schema.safeParse(process.env)
  if (!parsed.success) {
    // Names and reasons only. Never the values: these strings are secrets, and a
    // build log is a place secrets leak.
    const issues = z
      .treeifyError(parsed.error)
      .properties
      ? Object.entries(z.treeifyError(parsed.error).properties ?? {}).map(
          ([key, value]) => `  ${key}: ${(value as { errors?: string[] }).errors?.join(', ') ?? 'invalid'}`,
        )
      : []
    throw new Error(
      `Server configuration is invalid:\n${issues.join('\n')}\n` +
        `  Copy .env.example to .env.local, or run \`npm run db:setup\` to generate local secrets.`,
    )
  }

  const env = parsed.data
  // Development convenience stops where the deployment stops being a laptop.
  if (env.NODE_ENV === 'production') {
    if (env.DATABASE_URL.includes('postgres:postgres@')) {
      throw new Error('refusing to start in production with the default postgres/postgres superuser')
    }
    if (!env.POSIFY_APP_URL.startsWith('https://')) {
      throw new Error('POSIFY_APP_URL must be https:// in production: the session cookie is worthless over plain HTTP')
    }
  }

  cached = env
  return env
}

/** Test seam only: forget the validated snapshot. Not for request code. */
export function __resetEnvCacheForTests() {
  cached = null
}
