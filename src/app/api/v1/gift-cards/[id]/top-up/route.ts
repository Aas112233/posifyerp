import { z } from 'zod'
import { apiRoute } from '@/lib/server/http/route'
import { giftCardTopUpSchema, type GiftCardTopUpInput } from '@/lib/server/contracts/gift-cards'
import { topUpGiftCard } from '@/lib/server/services/gift-cards'

// POST /api/v1/gift-cards/:id/top-up   { amount, note? }
//
// Money in, recorded as `top_up` — a kind the schema has allowed since 0004 and nothing could write until
// now. No reason is demanded: value arriving on a customer's card explains itself, and the ledger row carries
// the actor, the moment and the resulting balance regardless.
//
// Idempotency-keyed because a stutter on a money write is a customer finding double the value on their card,
// which is the kind of thing a shop discovers weeks later.
export const POST = apiRoute(
  {
    body: giftCardTopUpSchema,
    permission: 'customers.manage',
    idempotent: true,
    rate: { scope: 'gift-card-write', limit: 60, windowMs: 60_000 },
  },
  async ({ body, params, principal }) => ({
    data: await topUpGiftCard(principal, z.string().uuid().parse(params.id), body as GiftCardTopUpInput),
  }),
)
