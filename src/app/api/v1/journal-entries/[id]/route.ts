import { apiRoute } from '@/lib/server/http/route'
import { getJournalEntry } from '@/lib/server/services/journal'

// GET /api/v1/journal-entries/:id
//
// ONLY A READ, DELIBERATELY
//   `journal_entries` has no status, no void column and no edit timestamp; the single correction the
//   schema can express is a second entry pointing back at the first (`reversed_entry_id`), and that is
//   `POST /:id/reverse`. So this resource has no PATCH and no DELETE, and an accounting record that can
//   be edited in place is the thing every other guard in this repository exists to prevent: 0008's
//   retention sweeps explicitly never touch `journal_lines`, and 0001 makes `pos_audit_events`
//   append-only by trigger.
//
// An entry carries no branch, so this read is not filtered by the caller's branch — the same fact that
// makes the journals list chain-wide (see the service header). What the caller still needs is
// `accounting.view`, which is what keeps the book out of the hands of a role that has no business
// reading it.
export const GET = apiRoute({ permission: 'accounting.view' }, async ({ params, principal }) => ({
  data: await getJournalEntry(principal, params.id),
}))
