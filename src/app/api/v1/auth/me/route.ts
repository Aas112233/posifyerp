import { apiRoute } from '@/lib/server/http/route'
import { principalDto } from '@/lib/server/services/auth'

// GET /api/v1/auth/me
//
// The client's question "am I still signed in, and as whom?" answered from the
// database rather than from a cookie's existence. A session revoked five minutes
// ago — password changed, role changed, account disabled — reads as signed out
// here on the next request, which is the entire reason sessions are stored.
//
// 401 is the honest answer when there is no session: the app shell branches on it
// and goes to /sign-in. A 200 with `{ user: null }` would make "anonymous" and
// "refused" the same event, and the till would show an empty shell instead of a
// login box.
export const GET = apiRoute({}, async ({ principal }) => ({
  data: principalDto(principal),
}))
