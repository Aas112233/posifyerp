// The Staff screen's window onto /api/v1/staff.
//
// WHAT THIS FILE IS FOR
//   Naming the endpoints and typing their answers. The transport — the session cookie, the
//   `x-posify-request` header, the one envelope, the one error type — belongs to `./client`, and the
//   rules about which fields a browser may send belong to the contracts on the server.
//
// WHAT NO FUNCTION HERE CAN SEND
//   A hash. Every credential in this module is made by the server from a secret the manager typed, so
//   there is no parameter that could carry one and no response that returns one. Where the answer is a
//   fact about the account — `canSignIn`, `hasPin`, `sessionsRevoked` — that fact is what comes back.
//
// WHY EVERY WRITE TAKES AN IDEMPOTENCY KEY
//   The same reason the HR forms take one: a key belongs to the INTENT, not the attempt. A retry after
//   a dropped response must carry the same key or the shop gets a second audit row claiming a second
//   credential issue — and for "remove this person's password", a second attempt is a second chance to
//   lock somebody out. Callers mint one key per open dialog and replace it only after a success.

import { apiPage, apiRequest, buildQuery, type CursorPage } from './client'

export type StaffIdentityRow = {
  id: string
  name: string
  email: string | null
  phone: string | null
  status: 'active' | 'inactive' | 'invited'
  roleId: string
  roleName: string
  branchId: string
  branchName: string
  /** Whether a password exists — the back-office door. */
  canSignIn: boolean
  /** The code typed at the till, or null. */
  counterId: string | null
  /** Whether a PIN exists. A code without a PIN is a real state, and the till says so. */
  hasPin: boolean
  /** Unrevoked sessions inside their idle deadline, right now. */
  liveSessions: number
  /** The most recent request this account made from anywhere. */
  lastSeenAt: string | null
  createdAt: string
}

export type StaffListParams = {
  q?: string
  status?: StaffIdentityRow['status']
  roleId?: string
  limit?: number
  cursor?: string
}

/** The people who sign in, A→Z — the same order the register walks. */
export function listStaffIdentities(
  params: StaffListParams = {},
  options: { signal?: AbortSignal } = {},
): Promise<CursorPage<StaffIdentityRow>> {
  const query = buildQuery({
    q: params.q,
    status: params.status,
    roleId: params.roleId,
    limit: params.limit,
    cursor: params.cursor,
  })
  return apiPage<StaffIdentityRow>(`/api/v1/staff${query}`, { signal: options.signal })
}

export type StaffSessionRow = {
  id: string
  ip: string | null
  /** What the browser called itself. Unverified, and the screen labels it as such. */
  device: string | null
  branchName: string | null
  signedInAt: string
  lastSeenAt: string
  expiresAt: string
}

/** Where one person is signed in now. Live sessions only; the server decides what "live" means. */
export function listStaffSessions(
  staffId: string,
  params: { limit?: number; cursor?: string } = {},
  options: { signal?: AbortSignal } = {},
): Promise<CursorPage<StaffSessionRow>> {
  const query = buildQuery({ limit: params.limit, cursor: params.cursor })
  return apiPage<StaffSessionRow>(
    `/api/v1/staff/${encodeURIComponent(staffId)}/sessions${query}`,
    { signal: options.signal },
  )
}

export type CredentialOutcome = {
  id: string
  counterId: string | null
  hasPin: boolean
  sessionsRevoked: number
}

/**
 * Gives a person their sign-in password, or replaces it.
 *
 * The answer is the full identity row, so the screen can show the two things that just changed —
 * `canSignIn` and, when the row was `invited`, `status` — without a second request that could race a
 * colleague's edit.
 */
export async function setSignInPassword(
  staffId: string,
  password: string,
  idempotencyKey: string,
): Promise<StaffIdentityRow> {
  const { data } = await apiRequest<StaffIdentityRow>(`/api/v1/staff/${encodeURIComponent(staffId)}/password`, {
    method: 'PUT',
    body: { password },
    headers: { 'idempotency-key': idempotencyKey },
  })
  return data
}

/** Takes the sign-in away. The row comes back `inactive`, because nothing can sign in with it. */
export async function removeSignInPassword(staffId: string, idempotencyKey: string): Promise<StaffIdentityRow> {
  const { data } = await apiRequest<StaffIdentityRow>(`/api/v1/staff/${encodeURIComponent(staffId)}/password`, {
    method: 'DELETE',
    headers: { 'idempotency-key': idempotencyKey },
  })
  return data
}

/** Sets the counter code and the PIN together — one capability, one write. */
export async function setCounter(
  staffId: string,
  input: { counterId: string; pin: string },
  idempotencyKey: string,
): Promise<CredentialOutcome> {
  const { data } = await apiRequest<CredentialOutcome>(`/api/v1/staff/${encodeURIComponent(staffId)}/counter`, {
    method: 'PUT',
    body: input,
    headers: { 'idempotency-key': idempotencyKey },
  })
  return data
}

export async function clearCounter(staffId: string, idempotencyKey: string): Promise<CredentialOutcome> {
  const { data } = await apiRequest<CredentialOutcome>(`/api/v1/staff/${encodeURIComponent(staffId)}/counter`, {
    method: 'DELETE',
    headers: { 'idempotency-key': idempotencyKey },
  })
  return data
}

export async function endStaffSessions(staffId: string, idempotencyKey: string): Promise<{ id: string; sessionsRevoked: number }> {
  const { data } = await apiRequest<{ id: string; sessionsRevoked: number }>(
    `/api/v1/staff/${encodeURIComponent(staffId)}/sessions`,
    { method: 'DELETE', headers: { 'idempotency-key': idempotencyKey } },
  )
  return data
}
