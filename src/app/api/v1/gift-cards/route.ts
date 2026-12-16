import { apiRoute } from '@/lib/server/http/route'
import { assertAnyPermission } from '@/lib/server/security/rbac'
import {
  giftCardIssueSchema,
  giftCardSearchSchema,
  type GiftCardIssueInput,
  type GiftCardSearchQuery,
} from '@/lib/server/contracts/gift-cards'
import { issueGiftCard, listGiftCards } from '@/lib/server/services/gift-cards'

// GET  /api/v1/gift-cards?q=&code=&state=&limit=&cursor=
// POST /api/v1/gift-cards  { code, amount, customerId?, note? }
//
// The stored-value register. Cards are not branch-scoped, unlike every stock document: stored value bought in
// one shop is spendable in any of them, which is what `services/sales.ts` already assumes when it redeems one.
//
// WHY THE READ OPENS TO `pos.access` AS WELL
//   A cashier handed a card needs "what is left on this?" and holds no back-office grant — the identical
//   reasoning that opens `/api/v1/customers` to both. The `code` parameter is that lookup: the sale endpoint
//   wants a card id and the customer has a printed number, and until now nothing in the app could resolve one
//   to the other. What is readable is a balance and a holder's name, which the till already prints on a
//   receipt when it tenders the card.
//
// WHY WRITES ARE `customers.manage`
//   Issuing a card creates a liability the shop owes a customer. That is a change to the customer's money, not
//   to points (`loyalty.manage`) and not to the general ledger (`accounting.*`), which cannot yet see this
//   value at all.
export const GET = apiRoute({ search: giftCardSearchSchema }, async ({ search, principal }) => {
  await assertAnyPermission(principal, ['customers.view', 'pos.access'])
  const page = await listGiftCards(principal, search as GiftCardSearchQuery)
  return { data: page.rows, meta: { nextCursor: page.nextCursor, hasMore: page.hasMore } }
})

export const POST = apiRoute(
  {
    body: giftCardIssueSchema,
    permission: 'customers.manage',
    idempotent: true,
    rate: { scope: 'gift-card-write', limit: 60, windowMs: 60_000 },
  },
  async ({ body, principal }) => ({ status: 201, data: await issueGiftCard(principal, body as GiftCardIssueInput) }),
)

// A duplicate code is refused by `gift_cards_code_key` and worded inside the service, because the sentence is
// about a physical card rather than about a request: two cards carrying one number cannot be told apart when a
// customer brings one back.
