import 'server-only'

// Authorisation for a request.
//
// WHERE THE ANSWER COMES FROM
//   `app_sessions` → `staff.role_id` → `role_permissions`, read on every request.
//   Nothing is copied into the session: a role change takes effect on the next
//   click rather than on the next login, which is the difference between a role
//   change being a control and being a suggestion. The cost is one joined
//   aggregate query per request, and that query walks a primary key.
//
// WHAT IS CHECKED AND WHERE
//   Authentication (who) and authorisation (may this be done to THIS record) are
//   separate. `assertPermission` answers the first. Ownership questions — "is this
//   the cashier's own sale?", "is this the operator's own branch?" — are answered
//   by the service that owns the row, because only it knows what the row is.
//   A route that checks a permission and then acts on any row by id is the IDOR
//   the Next.js data-security guide names explicitly.

import { listAllows, type PermissionName } from '@/lib/permission-match'
import { query } from '../db/pool'
import { ApiError } from '../http/errors'
import type { Principal } from './session'

export function principalAllows(principal: Principal, permission: PermissionName | string): boolean {
  return listAllows(principal.permissions, permission)
}

/**
 * @throws ApiError FORBIDDEN naming the permission and the roles that hold it, so
 * the refusal a cashier reads can say who to ask instead of "not allowed".
 */
export async function assertPermission(principal: Principal, permission: PermissionName | string): Promise<void> {
  if (principalAllows(principal, permission)) return
  const holders = await rolesHolding(permission)
  throw ApiError.forbidden(permission, holders)
}

/**
 * At least one of these grants, or a wildcard that covers one of them.
 *
 * This exists for an endpoint whose subject can be authorised several ways at once — the
 * reports API spans sales, inventory and financial reporting, and a role entitled to any of
 * them is entitled to ask what is available. The alternative was inventing a coarser
 * `reports.view` permission that the catalogue does not contain and the roles screen would
 * then display beside the three it already has: two names for one decision, and unchecking
 * one of them would stop meaning anything.
 *
 * The refusal still names something a cashier can act on: every role that holds any of the
 * candidates, unioned, rather than the first one they happen to lack.
 */
export async function assertAnyPermission(principal: Principal, permissions: string[]): Promise<void> {
  if (permissions.some((permission) => principalAllows(principal, permission))) return

  const holders = new Set<string>()
  for (const permission of permissions) {
    for (const name of await rolesHolding(permission)) holders.add(name)
  }
  throw ApiError.forbidden(permissions.join(' or '), [...holders].sort())
}

/** True for the owner role, which carries `*`. */
export function isOwner(principal: Principal): boolean {
  return principal.permissions.includes('*')
}

/**
 * Which roles could do this. Queried rather than hard-coded: a role's permissions
 * are edited on the roles screen, and a refusal that names a role which no longer
 * holds the permission sends the cashier to someone who will also refuse.
 */
export async function rolesHolding(permission: PermissionName | string): Promise<string[]> {
  // The `*` role holds everything, so it has no row for this permission and must
  // be added by hand — a "who can approve this?" list that omits the owner is
  // worse than no list.
  const { rows } = await query<{ name: string }>(
    `SELECT r.name
       FROM roles r
      WHERE r.is_owner
         OR EXISTS (
             SELECT 1 FROM role_permissions rp
              WHERE rp.role_id = r.id
                AND (rp.permission_id = $1 OR rp.permission_id = '*'
                     OR (rp.permission_id LIKE '%.*' AND $1 LIKE replace(rp.permission_id, '.*', '.%')))
         )
      ORDER BY r.is_owner DESC, r.name`,
    [permission],
  )
  return rows.map((row) => row.name)
}

/**
 * Branch scoping. A member belongs to one branch and the database will not let
 * their session point at another (composite key in 0003); this is the check that
 * turns that into a refusal in words.
 */
export function assertOwnBranch(principal: Principal, branchId: string): void {
  if (principal.branchId !== branchId) {
    throw new ApiError('FORBIDDEN', 'That record belongs to another branch.')
  }
}
