import { apiRoute } from '@/lib/server/http/route'
import { journalCreateSchema, journalSearchSchema, type JournalCreateInput, type JournalSearchQuery } from '@/lib/server/contracts/journal'
import { createJournalEntry, listJournalEntries } from '@/lib/server/services/journal'

// GET  /api/v1/journal-entries?q=&accountId=&from=&to=&state=&limit=&cursor=
// POST /api/v1/journal-entries   { description, postedOn?, backdateReason?, lines[{accountId, debit?, credit?}] }
//
// WHAT THE BODY MAY NOT SAY
//   No branch (the table has none), no entry number, no `posted_by`, no period id, no totals. The
//   operator's session supplies the poster; the database allocates the number through
//   `next_document_number` so two entries keyed in the same second cannot collide; the period id is
//   resolved from the date so a client cannot post into a year it chooses; and the totals are what the
//   lines add up to, which the database checks in `numeric` rather than trusting.
//
// WHY A KEY IS REQUIRED
//   This POST creates money movement in the books. A network stutter that replays it leaves two
//   identical entries, and unlike a stock document an entry has no state to catch the duplicate in —
//   it exists the moment it is inserted. `idempotent: true` makes the second attempt return the first
//   entry instead.
// The page is split across the envelope the way every other list in this API does it: `data` is the array of
// rows and `meta` carries the cursor. Returning the service's `{ rows, hasMore, nextCursor }` object as `data`
// compiles happily and breaks the screen at runtime, because the client's `apiPage` hands `data` straight to
// the table as the row list -- `page.rows.map is not a function`.
export const GET = apiRoute({ search: journalSearchSchema, permission: 'accounting.view' }, async ({ search, principal }) => {
  const page = await listJournalEntries(principal, search as JournalSearchQuery)
  return { data: page.rows, meta: { nextCursor: page.nextCursor, hasMore: page.hasMore } }
})

export const POST = apiRoute(
  {
    body: journalCreateSchema,
    permission: 'accounting.post',
    idempotent: true,
    rate: { scope: 'journal-write', limit: 60, windowMs: 60_000 },
  },
  async ({ body, principal }) => ({ status: 201, data: await createJournalEntry(principal, body as JournalCreateInput) }),
)
