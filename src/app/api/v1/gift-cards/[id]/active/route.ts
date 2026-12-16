import { z } from 'zod'
import { apiRoute } from '@/lib/server/http/route'
import { giftCardActiveSchema, type GiftCardActiveInput } from '@/lib/server/contracts/gift-cards'
import { setGiftCardActive } from '@/lib/server/services/gift-cards'

// POST /api/v1/gift-cards/:id/active   { active }
//
// Freeze and unfreeze. This is the reversible half of what people ask for when they say "cancel this card":
// `services/sales.ts` refuses a card where `NOT active`, so the value stops being spendable at every till the
// moment this returns, while the balance and the whole ledger stay intact and the customer's money is still on
// record as owed.
//
// What it is NOT is a void. The schema allows a `void` entry, and this endpoint deliberately does not write
// one: deleting the remaining balance has to say where the money went — cash out of a drawer, a write-off to
// income, a credit on the account — and each answer lands in a different table, one of them a ledger this app
// cannot post to yet. Choosing silently would be inventing an accounting policy inside a button.
export const POST = apiRoute(
  {
    body: giftCardActiveSchema,
    permission: 'customers.manage',
    idempotent: true,
    rate: { scope: 'gift-card-write', limit: 60, windowMs: 60_000 },
  },
  async ({ body, params, principal }) => ({
    data: await setGiftCardActive(principal, z.string().uuid().parse(params.id), body as GiftCardActiveInput),
  }),
)
