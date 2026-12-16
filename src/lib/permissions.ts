"use client";

// Role permissions, evaluated — but the ROLE DATA is no longer client-side.
//
// The demo read roles from a seeded store, which meant the client decided what it was
// allowed to do from a list it invented. That store is gone. The server answers the same
// question from `role_permissions` on every request, and its 403 messages name the missing
// grant and the roles that hold it. The client's remaining job is only to hide a button
// before the call is made, which is cosmetic and must never be treated as enforcement.
//
// Matching moved to `lib/permission-match.ts` when the server started answering the same
// question: a wildcard rule implemented twice is a rule that drifts. Re-exported here so
// every existing `from "@/lib/permissions"` keeps working.

export { listAllows, PERMISSION } from "./permission-match";
