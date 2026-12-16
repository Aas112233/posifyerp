import { apiRoute } from '@/lib/server/http/route'
import { deleteBatch } from '@/lib/server/services/batches'

// DELETE /api/v1/production/batches/:id
//
// No PATCH, because a batch row is a leaf: no foreign key points at it, so correcting it by deleting and
// re-filing cannot orphan anything, costs no update path, and leaves the same two audited entries an edit
// would. It is the decision `/api/v1/owner-loans` made for the same shape of table.
//
// The delete itself is period-guarded inside the service — the row's own `produced_on` is re-read under a
// row lock — so a month somebody has closed stays closed.
export const DELETE = apiRoute(
  {
    permission: 'inventory.adjust',
    idempotent: true,
  },
  async ({ params, principal }) => ({ data: await deleteBatch(principal, params.id) }),
)
