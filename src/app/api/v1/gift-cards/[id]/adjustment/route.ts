import { z } from 'zod'
import { apiRoute } from '@/lib/server/http/route'
import { giftCardAdjustmentSchema, type GiftCardAdjustmentInput } from '@/lib/server/contracts/gift-cards'
import { adjustGiftCard } from '@/lib/server/services/gift-cards'

// POST /api/v1/gift-cards/:id/adjustment   { amount, reason }
//
// A signed correction, and the only money movement that demands a sentence: this is value changing without a
// sale, a top-up or a refund behind it. It adds a second entry rather than touching the first, because
// `gift_card_entries_no_change` rejects UPDATE and DELETE outright — the ledger can only move forward, which
// is also why an adjustment's reason has to stand on its own.
//
// A downward adjustment that would take the card below zero is refused by the statement that would have
// written it, naming the balance the card holds. `void` is deliberately not offered here: writing value off
// means saying where the money went, and that answer belongs to the ledger this app cannot post to yet.
export const POST = apiRoute(
  {
    body: giftCardAdjustmentSchema,
    permission: 'customers.manage',
    idempotent: true,
    rate: { scope: 'gift-card-write', limit: 60, windowMs: 60_000 },
  },
  async ({ body, params, principal }) => ({
    data: await adjustGiftCard(principal, z.string().uuid().parse(params.id), body as GiftCardAdjustmentInput),
  }),
)
