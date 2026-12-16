import 'server-only'

// The reference data the HR forms need: the roles a person can hold, the branches a
// person can be at, and the people themselves.
//
// WHY ONE ENDPOINT AND NOT THREE
//   A form opens with three selects and a picker. Three round trips to fill one dialog
//   is three chances for the screen to render half-populated, and every one of them
//   is cheap: these are the smallest tables in the schema. One endpoint, one dialog,
//   one failure.
//
// WHAT IS IN IT, AND WHAT IS NOT
//   Roles and branches are reference data — a handful of rows each, the whole table.
//   The employee list is the caller's own branch, capped, and it is a STARTER: the
//   picker searches the employees endpoint for the rest, so the cap never hides a
//   person from a typed search.
//
//   `employee_profiles.salary` is not in here, and no branch of this module reads it.

import { query } from '../db/pool'
import type { Principal } from '../security/session'
import { listBranch } from './hr-common'

export type HrRoleOption = { id: string; name: string }
export type HrBranchOption = { id: string; name: string }
export type HrEmployeeOption = { id: string; name: string; branchId: string; status: string }

export type HrOptions = {
  roles: HrRoleOption[]
  branches: HrBranchOption[]
  employees: HrEmployeeOption[]
}

/**
 * The cap on the people list returned as a starter.
 *
 * It exists so a mistake in the picker cannot ask for the whole register in one
 * response. It is a starter, not the answer: the picker searches `/api/v1/hr/employees`
 * for anybody it does not show.
 */
const EMPLOYEE_STARTER_LIMIT = 200

export async function listHrOptions(principal: Principal): Promise<HrOptions> {
  const roles = await query<{ id: string; name: string }>('SELECT id, name FROM roles ORDER BY name', [])

  // The owner sees every branch, because their own branch is one among several. Anyone
  // else sees theirs alone — a branch's name and its existence are not the caller's to
  // browse.
  const branchId = listBranch(principal, null)
  const branches = await query<{ id: string; name: string }>(
    'SELECT id, name FROM branches WHERE ($1::uuid IS NULL OR id = $1::uuid) ORDER BY name',
    [branchId],
  )

  const employees = await query<{ id: string; name: string; branch_id: string; status: string }>(
    `SELECT st.id, st.name, st.branch_id, st.status
       FROM staff st
      WHERE ($1::uuid IS NULL OR st.branch_id = $1::uuid)
      ORDER BY lower(st.name)
      LIMIT $2`,
    [branchId, EMPLOYEE_STARTER_LIMIT],
  )

  return {
    roles: roles.rows.map((row) => ({ id: row.id, name: row.name })),
    branches: branches.rows.map((row) => ({ id: row.id, name: row.name })),
    employees: employees.rows.map((row) => ({
      id: row.id,
      name: row.name,
      branchId: row.branch_id,
      status: row.status,
    })),
  }
}
