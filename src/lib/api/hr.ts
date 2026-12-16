// The HR screens' window onto /api/v1/hr.
//
// WHAT THIS MODULE MAY NOT ASK FOR
//   There is no branch parameter on an ordinary write. The branch of a new employee, of
//   a leave request and of an attendance day is the caller's own branch, decided by the
//   session — a form that could name another branch would be a form that puts one
//   branch's people on another branch's roster.
//
// WHAT THE SCREENS MAY NOT DERIVE
//   No allowance, no balance, no "late by". The server sends the days it derived and
//   the hours it computed; the screen renders them. A screen that worked out a balance
//   from the rows it happens to have loaded would disagree with the server on the day
//   the page was short.
//
// THE TRANSPORT IS SHARED
//   `apiRequest` / `apiPage` in `./client` own the session cookie, the CSRF header, the
//   one envelope and the one error type. This file only names the HR endpoints.

import { apiPage, apiRequest, buildQuery, type CursorPage } from './client'

// ---------------------------------------------------------------------------
// Employees
// ---------------------------------------------------------------------------

export type EmployeeRow = {
  id: string
  name: string
  email: string | null
  phone: string | null
  status: 'active' | 'inactive' | 'invited'
  roleId: string
  roleName: string
  branchId: string
  branchName: string
  /** `YYYY-MM-DD`, or null when the employment has no recorded start. */
  hiredOn: string | null
  createdAt: string
  /** Whether the row has a password — that is, whether it can sign in. */
  canSignIn: boolean
  /** Leave requests waiting for a decision. */
  pendingLeave: number
}

export type EmployeeListParams = {
  q?: string
  status?: EmployeeRow['status']
  limit?: number
  cursor?: string
}

/** The register, A→Z. The order is the endpoint's: it walks the name index. */
export function listEmployees(
  params: EmployeeListParams = {},
  options: { signal?: AbortSignal } = {},
): Promise<CursorPage<EmployeeRow>> {
  const query = buildQuery({
    q: params.q,
    status: params.status,
    limit: params.limit,
    cursor: params.cursor,
  })
  return apiPage<EmployeeRow>(`/api/v1/hr/employees${query}`, { signal: options.signal })
}

export type EmployeeCreateBody = {
  name: string
  email?: string
  phone?: string
  roleId: string
  /** Only the owner may place somebody in another branch. */
  branchId?: string
  hiredOn?: string
}

export type EmployeePatchBody = {
  name?: string
  email?: string
  phone?: string
  roleId?: string
  /** Only the owner may move somebody to another branch. */
  branchId?: string
  /** `null` clears the recorded start day. */
  hiredOn?: string | null
  status?: 'active' | 'inactive'
}

/**
 * Puts somebody on the roster.
 *
 * `idempotencyKey` belongs to the INTENT, not the attempt: a retry after a dropped
 * response must carry the same key or the shop ends up with the person twice. The form
 * keeps one key for as long as the dialog is open and mints a new one only after a
 * success.
 */
export async function createEmployee(input: EmployeeCreateBody, idempotencyKey: string): Promise<EmployeeRow> {
  const { data } = await apiRequest<EmployeeRow>('/api/v1/hr/employees', {
    method: 'POST',
    body: input,
    headers: { 'idempotency-key': idempotencyKey },
  })
  return data
}

/**
 * Edits a person on the register.
 *
 * The key belongs to the intent, as it does for the create: a retry after a dropped
 * response must carry the same key, or the second attempt is a second change with a
 * second audit row behind it.
 */
export async function updateEmployee(id: string, patch: EmployeePatchBody, idempotencyKey: string): Promise<EmployeeRow> {
  const { data } = await apiRequest<EmployeeRow>(`/api/v1/hr/employees/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: patch,
    headers: { 'idempotency-key': idempotencyKey },
  })
  return data
}

/**
 * Removes a person who was a typing mistake.
 *
 * The server only allows it when nothing references them; anybody with a receipt, an
 * attendance day or a leave request behind them is answered with "set them inactive
 * instead", and that refusal is shown to the operator.
 */
export async function deleteEmployee(id: string, idempotencyKey: string): Promise<{ id: string }> {
  const { data } = await apiRequest<{ id: string }>(`/api/v1/hr/employees/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: { 'idempotency-key': idempotencyKey },
  })
  return data
}

// ---------------------------------------------------------------------------
// Leave
// ---------------------------------------------------------------------------

export type LeaveRow = {
  id: string
  staffId: string
  staffName: string
  branchId: string
  kind: string
  /** `YYYY-MM-DD`. */
  startsOn: string
  /** `YYYY-MM-DD`. */
  endsOn: string
  /** Inclusive calendar days, derived by the server from the range. */
  days: number
  reason: string | null
  state: 'pending' | 'approved' | 'declined'
  decidedBy: string | null
  decidedByName: string | null
  decidedAt: string | null
  decisionNote: string | null
  createdAt: string
}

export type LeaveListParams = {
  q?: string
  state?: LeaveRow['state']
  staffId?: string
  /** `YYYY-MM-DD`, inclusive. */
  from?: string
  /** `YYYY-MM-DD`, inclusive. */
  to?: string
  limit?: number
  cursor?: string
}

/** The leave register, newest first. */
export function listLeave(
  params: LeaveListParams = {},
  options: { signal?: AbortSignal } = {},
): Promise<CursorPage<LeaveRow>> {
  const query = buildQuery({
    q: params.q,
    state: params.state,
    staffId: params.staffId,
    from: params.from,
    to: params.to,
    limit: params.limit,
    cursor: params.cursor,
  })
  return apiPage<LeaveRow>(`/api/v1/hr/leave${query}`, { signal: options.signal })
}

export type LeaveCreateBody = {
  staffId: string
  kind: 'annual' | 'sick' | 'unpaid' | 'other'
  /** `YYYY-MM-DD`. */
  startsOn: string
  /** `YYYY-MM-DD`. */
  endsOn: string
  reason?: string
}

/** The days are NOT in this body: the server derives them from the two dates. */
export async function createLeave(input: LeaveCreateBody, idempotencyKey: string): Promise<LeaveRow> {
  const { data } = await apiRequest<LeaveRow>('/api/v1/hr/leave', {
    method: 'POST',
    body: input,
    headers: { 'idempotency-key': idempotencyKey },
  })
  return data
}

/**
 * Decides a request — once.
 *
 * A second decision on the same request is refused by the server, not overwritten, and
 * the refusal says who decided it and when.
 */
export async function decideLeave(
  id: string,
  decision: { decision: 'approved' | 'declined'; note?: string },
  idempotencyKey: string,
): Promise<LeaveRow> {
  const { data } = await apiRequest<LeaveRow>(`/api/v1/hr/leave/${encodeURIComponent(id)}/decision`, {
    method: 'POST',
    body: decision,
    headers: { 'idempotency-key': idempotencyKey },
  })
  return data
}

// ---------------------------------------------------------------------------
// Attendance
// ---------------------------------------------------------------------------

export type AttendanceRow = {
  id: string
  staffId: string
  staffName: string
  branchId: string
  /** `YYYY-MM-DD`. */
  workDate: string
  /** An ISO instant, or null when the day has no punch. */
  clockIn: string | null
  clockOut: string | null
  state: 'on_time' | 'late' | 'absent' | 'on_break' | null
  /** Minutes between clock-in and clock-out, when both are known. */
  workedMinutes: number | null
  recordedBy: string | null
  recordedByName: string | null
  /** When the row was last corrected. There is no `createdAt`: see the server's note on this DTO. */
  updatedAt: string
}

export type AttendanceListParams = {
  q?: string
  state?: NonNullable<AttendanceRow['state']>
  staffId?: string
  /** `YYYY-MM-DD`, inclusive. */
  from?: string
  /** `YYYY-MM-DD`, inclusive. */
  to?: string
  limit?: number
  cursor?: string
}

/** The attendance register, newest day first. */
export function listAttendance(
  params: AttendanceListParams = {},
  options: { signal?: AbortSignal } = {},
): Promise<CursorPage<AttendanceRow>> {
  const query = buildQuery({
    q: params.q,
    state: params.state,
    staffId: params.staffId,
    from: params.from,
    to: params.to,
    limit: params.limit,
    cursor: params.cursor,
  })
  return apiPage<AttendanceRow>(`/api/v1/hr/attendance${query}`, { signal: options.signal })
}

export type AttendanceCreateBody = {
  staffId: string
  /** `YYYY-MM-DD`. */
  workDate: string
  clockIn?: string
  clockOut?: string
  state?: 'on_time' | 'late' | 'absent' | 'on_break'
}

/** One entry per person per day: a second one is refused, not merged. */
export async function createAttendance(input: AttendanceCreateBody, idempotencyKey: string): Promise<AttendanceRow> {
  const { data } = await apiRequest<AttendanceRow>('/api/v1/hr/attendance', {
    method: 'POST',
    body: input,
    headers: { 'idempotency-key': idempotencyKey },
  })
  return data
}

/**
 * Corrects a day.
 *
 * The reason is not optional: a correction without one cannot be explained to an
 * auditor, and the server keeps it with the values before and after the change.
 */
export async function updateAttendance(
  id: string,
  patch: {
    clockIn?: string | null
    clockOut?: string | null
    state?: 'on_time' | 'late' | 'absent' | 'on_break' | null
    reason: string
  },
  idempotencyKey: string,
): Promise<AttendanceRow> {
  const { data } = await apiRequest<AttendanceRow>(`/api/v1/hr/attendance/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: patch,
    headers: { 'idempotency-key': idempotencyKey },
  })
  return data
}

// ---------------------------------------------------------------------------
// Reference data for the forms
// ---------------------------------------------------------------------------

export type HrOptions = {
  roles: { id: string; name: string }[]
  branches: { id: string; name: string }[]
  employees: { id: string; name: string; branchId: string; status: string }[]
}

/** The reference data the HR forms open with: roles, branches and people. */
export async function loadHrOptions(options: { signal?: AbortSignal } = {}): Promise<HrOptions> {
  const { data } = await apiRequest<HrOptions>('/api/v1/hr/options', { signal: options.signal })
  return data
}
