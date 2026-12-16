"use client";

// The staff identities: who can sign in, how, and where they are signed in now.
//
// WHAT REPLACED THE OLD PAGE
//   This route used to render invented people in a realistic-looking table, with rows that existed only
//   in the browser. The screen is now backed by `GET /api/v1/staff` — the same `staff` rows the register
//   writes, projected as credentials and sessions — and the writes behind it (`PUT/DELETE
//   /api/v1/staff/:id/password`, `PUT/DELETE /api/v1/staff/:id/counter`,
//   `GET/DELETE /api/v1/staff/:id/sessions`) are in `docs/staff.md`.
//
// WHY ADDING A PERSON IS NOT AN ACTION ON THIS SCREEN
//   `/hr/employees` owns the row: the name, the role, the branch, the start day, and the delete that
//   refuses anybody with paperwork behind them. It creates the row `invited` precisely because it does
//   not create a credential — and this screen is the credential. The empty state says where to go
//   rather than offering a second form that would have to agree with the first one forever.
//
// WHO SEES WHAT
//   The list reads on `staff.view`; every write needs `staff.manage`, which the seeded roles grant to
//   nobody but the owner. That is the seed's policy and this module does not quietly widen it: an
//   Administrator who should be able to hand out passwords gets the tick on the Roles screen.

import { StaffScreen } from "@/components/screens/staff-screen";

export default function Page() {
  return <StaffScreen />;
}
