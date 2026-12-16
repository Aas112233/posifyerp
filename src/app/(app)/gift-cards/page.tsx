import { GiftCardsScreen } from "@/components/screens/gift-cards-screen"

// `/gift-cards` — the stored-value register, on /api/v1/gift-cards.
// The ledger behind it is append-only by database trigger, which is why corrections here are new movements
// rather than edits. docs/gift-cards.md
export default function Page() {
  return <GiftCardsScreen />
}
