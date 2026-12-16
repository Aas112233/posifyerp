import { z } from 'zod'
import { apiRoute } from '@/lib/server/http/route'
import { ApiError } from '@/lib/server/http/errors'
import { counterSetSchema, type CounterSetInput } from '@/lib/server/contracts/staff'
import { clearCounter, setCounter } from '@/lib/server/services/staff'

// PUT    /api/v1/staff/:id/counter   { counterId, pin }
// DELETE /api/v1/staff/:id/counter
//
// WHY THE CODE AND THE PIN ARE ONE ENDPOINT
//   They are one capability: `counter-auth.ts` finds the person by `pos_user_id` and then checks the
//   PIN, and it has two different refusal sentences for the two half-states. Splitting the write in
//   two would make it possible — and then normal — to save a till that answers "ask a manager to set
//   one" to the person holding it.
//
// WHAT A BODY MAY NOT SAY
//   No hash, no salt, no expiry, no terminal. The hash is made by `hashPin` with the counter
//   parameters; `pos_pin_salt` is written NULL because the Argon2 PHC string carries its own salt and
//   a second one would be a credential nothing reads. Which till a person may use is not a property of
//   the person — `signInAtCounter` checks the terminal's branch against the member's, and a stored
//   allowance here would be a second answer to that question.
//
// THE CONSEQUENCE THE SCREEN HAS TO SAY OUT LOUD
//   Giving somebody a counter code and PIN does not let them sign in at the till until the row is
//   `active`, and `active` requires a password. This endpoint therefore does not claim to have made a
//   cashier: it reports the counter facts and leaves `canSignIn` to the row.
const CREDENTIAL_RATE = { scope: 'staff-credential', limit: 20, windowMs: 60_000 }

function readId(params: Record<string, string>): string {
  const result = z.string().uuid().safeParse(params.id)
  if (!result.success) throw new ApiError('VALIDATION_ERROR', 'That staff id is not valid.')
  return result.data
}

export const PUT = apiRoute(
  { body: counterSetSchema, permission: 'staff.manage', idempotent: true, rate: CREDENTIAL_RATE },
  async ({ params, body, principal }) => ({
    status: 201,
    data: await setCounter(principal, readId(params), body as CounterSetInput),
  }),
)

export const DELETE = apiRoute(
  { permission: 'staff.manage', idempotent: true, rate: CREDENTIAL_RATE },
  async ({ params, principal }) => ({ data: await clearCounter(principal, readId(params)) }),
)
