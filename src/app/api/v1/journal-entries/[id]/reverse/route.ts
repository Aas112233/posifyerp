import { apiRoute } from '@/lib/server/http/route'
import { journalReverseSchema, type JournalReverseInput } from '@/lib/server/contracts/journal'
import { reverseJournalEntry } from '@/lib/server/services/journal'

// POST /api/v1/journal-entries/:id/reverse   { reason? }
//
// THE CORRECTION THIS TABLE CAN ACTUALLY EXPRESS
//   A wrong entry is not edited and not deleted — `journal_entries` has no column for either — it is
//   answered by a new entry whose lines point the other way and whose `reversed_entry_id` names the
//   original. Both stay on the record, which is the point: an auditor gets to see the mistake, the
//   correction, and who made each.
//
// THE NEW ENTRY IS DATED TODAY
//   So it is gated by today's accounting period, not the original date's. That is the difference between
//   being allowed to correct a closed week and being allowed to post into one: the first is the reason
//   reversals exist, the second is what closing a period is meant to prevent. Because this POST writes
//   money, it needs an idempotency key like every other write here.
export const POST = apiRoute(
  {
    body: journalReverseSchema,
    permission: 'accounting.post',
    idempotent: true,
    rate: { scope: 'journal-write', limit: 60, windowMs: 60_000 },
  },
  async ({ body, params, principal }) => ({ status: 201, data: await reverseJournalEntry(principal, params.id, body as JournalReverseInput) }),
)
