import { QuotationsScreen } from "@/components/screens/quotations-screen";

// Quotations, on /api/v1/quotations. A client screen like the counter: issuing, selling and
// declining are interactive states over the API, and the prices, totals and VAT are the
// server's in both directions — the request never carries a price, and the response decides
// what the paper says.

export default function Page() {
  return <QuotationsScreen />;
}
