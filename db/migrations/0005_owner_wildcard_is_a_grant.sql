-- ===========================================================================
-- 0005 — `*` is a grantable permission, not a side-channel
--
-- WHY THIS CONTRADICTS A COMMENT IN 0003, DELIBERATELY
--   0003 populated the permission catalogue and said the owner's `*` was
--   "deliberately not inserted… it is a wildcard the matcher understands, not a
--   grantable entry". That leaves a hole: `loadPrincipal` builds a principal's
--   permissions from `role_permissions` rows, so an Owner with no rows would be
--   granted NOTHING by the matcher. The only way to rescue that is to let
--   `roles.is_owner` imply full access somewhere in the code — and then two things
--   decide what the owner may do: the boolean flag, and the rows the roles screen
--   edits. Unchecking a permission for the owner would change nothing, which is a
--   silent lie in an interface, and exactly the second-representation-of-one-fact
--   pattern AGENTS.md forbids.
--
--   Making `*` an ordinary row fixes it in one direction: the roles screen is the
--   only place access is decided, the matcher already understands the value, and
--   `is_owner` goes back to being what it can honestly be — a label meaning
--   "this role cannot be deleted or demoted by a peer manager".
-- ===========================================================================

BEGIN;

INSERT INTO permissions (id, label)
VALUES ('*', 'Full access to every module and setting')
ON CONFLICT (id) DO NOTHING;

COMMENT ON COLUMN roles.is_owner IS
    'A label, not a grant: marks the proprietor role so screens can refuse to delete or demote it. Access comes from role_permissions, where the `*` row is the wildcard grant.';

COMMIT;
