"use client"

// The staff screen: the people in the register, seen from the sign-in side.
//
// WHY THIS SCREEN DOES NOT ADD PEOPLE
//   Creating a person is `/hr/employees` — it writes the name, the role, the branch and the start day,
//   and it creates the row `invited` because no credential was made. A second create form here would
//   be a second place that decides what a new staff row looks like. This screen takes that `invited`
//   row and gives it the two doors: a password, and a counter code with a PIN.
//
// WHY THE COLUMNS ARE ABOUT ABSENCE
//   The register's columns describe a person. These describe what they can do: `No sign-in yet` is the
//   sentence the sign-in page will answer them with, and a counter code without a PIN is the state the
//   till refuses with its own sentence. A screen that showed only the role would leave the manager to
//   discover both by watching somebody fail at a keypad.
//
// WHY THERE IS NO SALARY, NO PHONE DIRECTORY AND NO EMPLOYMENT HISTORY
//   `employee_profiles.salary` is read by nothing in this application on purpose, and this module has
//   no more claim on it than the register does.
//
// WHAT THE ACTIONS DO TO THE PERSON'S OWN SESSIONS
//   Every credential write ends their sessions, and the server reports how many. The counts are shown
//   in the toasts rather than left implicit, because "I changed the PIN" and "the till just dropped
//   four devices" are different sentences to the person standing at the counter.

import * as React from "react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { DIALOG_HEIGHTS, DIALOG_SIZES } from "@/components/shared/dialog-sizes"
import { FilterSelect } from "@/components/shared/filter-select"
import { ServerTable, type ServerColumn } from "@/components/shared/server-table"
import { StatusBadge } from "@/components/shared/status-badge"
import { CounterDialog, SignInPasswordDialog } from "@/components/forms/staff-forms"
import { newIdempotencyKey } from "@/lib/api/client"
import { loadHrOptions, type HrOptions } from "@/lib/api/hr"
import {
  clearCounter,
  endStaffSessions,
  listStaffIdentities,
  listStaffSessions,
  removeSignInPassword,
  type StaffIdentityRow,
  type StaffSessionRow,
} from "@/lib/api/staff"
import { useIdempotencyKey } from "@/lib/api/use-idempotency-key"
import { formatInstant } from "@/lib/dates"
import { cn } from "@/lib/utils"
import type { PageParams } from "@/lib/api/use-server-page"

const TABS = [
  { value: "", label: "Everyone" },
  { value: "active", label: "Can sign in" },
  { value: "invited", label: "No sign-in yet" },
  { value: "inactive", label: "Disabled" },
]

export function StaffScreen() {
  const [tab, setTab] = React.useState("")
  const [roleId, setRoleId] = React.useState("")
  const [options, setOptions] = React.useState<HrOptions | null>(null)
  const [reloadKey, setReloadKey] = React.useState(0)
  const reload = () => setReloadKey((key) => key + 1)

  const [passwordFor, setPasswordFor] = React.useState<StaffIdentityRow | null>(null)
  const [counterFor, setCounterFor] = React.useState<StaffIdentityRow | null>(null)
  const [sessionsFor, setSessionsFor] = React.useState<StaffIdentityRow | null>(null)
  const [confirming, setConfirming] = React.useState<{
    person: StaffIdentityRow
    kind: "password" | "counter"
  } | null>(null)

  // The role list is the HR forms' reference data — the same roles the register assigns from, read
  // from the same endpoint, so a filter on this screen cannot offer a role that no form knows about.
  React.useEffect(() => {
    let cancelled = false
    loadHrOptions()
      .then((loaded) => {
        if (!cancelled) setOptions(loaded)
      })
      .catch(() => {
        // A missing picker is a narrower screen, not a broken one: the list and every action on it
        // still work. The failure is left unshown rather than shouted over a table that loaded fine.
        if (!cancelled) setOptions(null)
      })
    return () => {
      cancelled = true
    }
  }, [])

  const fetcher = React.useCallback(
    (params: PageParams) =>
      listStaffIdentities({
        q: params.q,
        status: (params.filters?.status || undefined) as StaffIdentityRow["status"] | undefined,
        roleId: params.filters?.roleId || undefined,
        cursor: params.cursor,
        limit: params.limit,
      }),
    [],
  )

  const columns: ServerColumn<StaffIdentityRow>[] = [
    {
      key: "name",
      header: "Person",
      cell: (row) => (
        <div className="min-w-0">
          <div className="font-medium">{row.name}</div>
          <div className="truncate text-xs text-muted-foreground">{row.email ?? row.phone ?? "—"}</div>
        </div>
      ),
    },
    { key: "role", header: "Role", cell: (row) => row.roleName },
    {
      key: "canSignIn",
      header: "Sign-in",
      cell: (row) =>
        row.canSignIn ? (
          <StatusBadge status={row.status} />
        ) : (
          <span className="text-xs text-muted-foreground">
            No sign-in yet{row.status === "inactive" ? " · retired" : ""}
          </span>
        ),
    },
    {
      key: "counterId",
      header: "Counter",
      cell: (row) =>
        row.counterId ? (
          <div className="min-w-0">
            <span className="tabular-nums">{row.counterId}</span>
            <span className={cn("ml-2 text-xs", row.hasPin ? "text-muted-foreground" : "text-destructive")}>
              {row.hasPin ? "PIN set" : "no PIN"}
            </span>
          </div>
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        ),
    },
    {
      key: "liveSessions",
      header: "Devices",
      align: "right",
      cell: (row) =>
        row.liveSessions > 0 ? (
          <button
            type="button"
            className="font-medium tabular-nums text-left underline decoration-dotted underline-offset-4"
            onClick={() => setSessionsFor(row)}
          >
            {row.liveSessions} signed in
          </button>
        ) : (
          <span className="tabular-nums text-muted-foreground">—</span>
        ),
    },
    {
      key: "lastSeenAt",
      header: "Last seen",
      align: "right",
      cell: (row) => (
        <span className="tabular-nums text-xs text-muted-foreground">
          {row.lastSeenAt ? formatInstant(row.lastSeenAt, { withTime: true }) : "never"}
        </span>
      ),
    },
  ]

  return (
    <>
      <ServerTable<StaffIdentityRow>
        title="Staff"
        description="Who can sign in, how, and where they are signed in now. Names, roles and branches are edited on the Employees screen; a person added there appears here without a way in until you give them one."
        searchPlaceholder="Search name, email or phone…"
        columns={columns}
        fetcher={fetcher}
        reloadKey={reloadKey}
        tabs={TABS}
        activeTab={tab}
        onTabChange={setTab}
        filters={{ ...(tab ? { status: tab } : {}), ...(roleId ? { roleId } : {}) }}
        emptyMessage="Nobody matches. Clear the search, or add the person on the Employees screen."
        toolbarExtra={
          <FilterSelect
            label="Role"
            value={roleId}
            options={(options?.roles ?? []).map((role) => ({ value: role.id, label: role.name }))}
            allLabel={options ? "Every role" : "Loading roles…"}
            onChange={setRoleId}
          />
        }
        rowActions={(row) => [
          {
            label: row.canSignIn ? "Reset their password" : "Give them a sign-in",
            onSelect: () => setPasswordFor(row),
          },
          {
            label: row.counterId ? "Change their till code" : "Give them a till code",
            onSelect: () => setCounterFor(row),
          },
          {
            label: "Devices signed in",
            onSelect: () => setSessionsFor(row),
          },
          {
            label: "Remove their sign-in",
            destructive: true,
            disabled: !row.canSignIn,
            onSelect: () => setConfirming({ person: row, kind: "password" }),
          },
          {
            label: "Remove their till access",
            destructive: true,
            disabled: !row.counterId && !row.hasPin,
            onSelect: () => setConfirming({ person: row, kind: "counter" }),
          },
        ]}
      />

      {passwordFor && (
        <SignInPasswordDialog
          person={passwordFor}
          open
          onOpenChange={(open) => {
            if (!open) setPasswordFor(null)
          }}
          onSaved={() => {
            setPasswordFor(null)
            reload()
          }}
        />
      )}

      {counterFor && (
        <CounterDialog
          person={counterFor}
          open
          onOpenChange={(open) => {
            if (!open) setCounterFor(null)
          }}
          onSaved={() => {
            setCounterFor(null)
            reload()
          }}
        />
      )}

      {sessionsFor && (
        <SessionsDialog
          person={sessionsFor}
          open
          onOpenChange={(open) => {
            if (!open) setSessionsFor(null)
          }}
          onChanged={reload}
        />
      )}

      {confirming && (
        <ConfirmAction
          open
          onOpenChange={(open) => {
            if (!open) setConfirming(null)
          }}
          title={confirming.kind === "password" ? `Remove ${confirming.person.name}'s sign-in?` : `Remove ${confirming.person.name}'s till access?`}
          description={
            confirming.kind === "password"
              ? "They will not be able to sign in anywhere, and every device they are on is signed out. Their record stays on the register and is marked inactive, because the receipts and days they already worked still have to say who did them."
              : "Their counter code and PIN are deleted together, and every till they are signed in on drops to the sign-in screen. Their back-office password is not touched."
          }
          confirmLabel={confirming.kind === "password" ? "Remove sign-in" : "Remove till access"}
          run={async () => {
            if (confirming.kind === "password") {
              await removeSignInPassword(confirming.person.id, newIdempotencyKey("staff-password-remove"))
              return `${confirming.person.name} can no longer sign in.`
            }
            const outcome = await clearCounter(confirming.person.id, newIdempotencyKey("staff-counter-clear"))
            return `${confirming.person.name}'s till access is gone${outcome.sessionsRevoked > 0 ? ` and ${outcome.sessionsRevoked} device${outcome.sessionsRevoked === 1 ? "" : "s"} signed out` : ""}.`
          }}
          onDone={() => {
            setConfirming(null)
            reload()
          }}
        />
      )}
    </>
  )
}

// ---------------------------------------------------------------------------
// One destructive action, said out loud before it happens
// ---------------------------------------------------------------------------

/**
 * The row menus in this application confirm a delete and nothing else, and neither action below is a
 * delete — the person and their paperwork both stay. They are still the two writes on this screen that
 * take something away from somebody who is not in the room, so each one gets the record quoted back and
 * a sentence about the consequence before the button works.
 */
function ConfirmAction({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  run,
  onDone,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description: string
  confirmLabel: string
  run: () => Promise<string>
  onDone: () => void
}) {
  const [busy, setBusy] = React.useState(false)

  async function go() {
    setBusy(true)
    try {
      const message = await run()
      toast.success(message)
      onDone()
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Nothing was changed.")
      setBusy(false)
    }
  }

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="gap-2">
          <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
          <AlertDialogAction variant="destructive" disabled={busy} onClick={() => void go()}>
            {confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

// ---------------------------------------------------------------------------
// Where this person is signed in
// ---------------------------------------------------------------------------

/**
 * The live sessions of one person.
 *
 * Read when the dialog opens rather than carried on the row: the table's count is one number per
 * person and this is the list behind it, and a page of twenty people multiplied by their sessions
 * would be a read sized by how many devices the shop owns.
 */
function SessionsDialog({
  person,
  open,
  onOpenChange,
  onChanged,
}: {
  person: StaffIdentityRow
  open: boolean
  onOpenChange: (open: boolean) => void
  onChanged?: () => void
}) {
  const [load, setLoad] = React.useState<{ rows: StaffSessionRow[]; error: string | null } | null>(null)
  const [busy, setBusy] = React.useState(false)
  const [reread, setReread] = React.useState(0)
  const endKey = useIdempotencyKey("staff-end-sessions")

  React.useEffect(() => {
    if (!open) return
    let cancelled = false
    listStaffSessions(person.id, { limit: 50 })
      .then((page) => {
        if (!cancelled) setLoad({ rows: page.rows, error: null })
      })
      .catch((cause: unknown) => {
        if (!cancelled) setLoad({ rows: [], error: cause instanceof Error ? cause.message : "The sessions could not be read." })
      })
    return () => {
      cancelled = true
    }
  }, [open, person.id, reread])

  async function endThem() {
    setBusy(true)
    try {
      const outcome = await endStaffSessions(person.id, endKey.current)
      endKey.rotate()
      toast.success(
        outcome.sessionsRevoked > 0
          ? `${person.name} was signed out of ${outcome.sessionsRevoked} device${outcome.sessionsRevoked === 1 ? "" : "s"}.`
          : `${person.name} had no live sessions.`,
      )
      // Bumping the key re-runs the effect above: the operator sees the list actually empty rather than
      // a success message sitting on top of the rows that were just ended. `open` and `person.id` have
      // not changed, so nothing else would ask the server again.
      setLoad(null)
      setReread((count) => count + 1)
      onChanged?.()
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Nothing was changed.")
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={cn("overflow-y-auto", DIALOG_HEIGHTS.default, DIALOG_SIZES.default)}>
        <DialogHeader>
          <DialogTitle>{person.name}</DialogTitle>
          <DialogDescription>
            {person.roleName} · {person.branchName}. A session here is one browser or one till that this
            account is open on right now.
          </DialogDescription>
        </DialogHeader>

        {load?.error && <p className="text-sm text-destructive">{load.error}</p>}

        {!load && <p className="text-sm text-muted-foreground">Reading the sessions…</p>}

        {load && load.rows.length === 0 && !load.error && (
          <p className="text-sm text-muted-foreground">Nobody is signed in as this person right now.</p>
        )}

        {load && load.rows.length > 0 && (
          <ul className="grid gap-2">
            {load.rows.map((session) => (
              <li key={session.id} className="rounded-lg border border-border/70 bg-muted/30 px-3 py-2">
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                  <span className="text-sm">{session.device?.slice(0, 90) ?? "An unnamed browser"}</span>
                  <span className="text-xs tabular-nums text-muted-foreground">{session.ip ?? "no address"}</span>
                </div>
                <div className="text-xs text-muted-foreground">
                  signed in {formatInstant(session.signedInAt, { withTime: true })} · last request{" "}
                  {formatInstant(session.lastSeenAt, { withTime: true })} · expires{" "}
                  {formatInstant(session.expiresAt, { withTime: true })}
                  {session.branchName ? ` · ${session.branchName}` : ""}
                </div>
              </li>
            ))}
          </ul>
        )}

        <DialogFooter className="gap-2">
          <p className="mr-auto text-xs text-muted-foreground">
            Ending them is how you sign somebody out of a laptop left open, and it is what the register
            asks for before moving a person to another branch.
          </p>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          <Button variant="destructive" disabled={busy || (load?.rows.length ?? 0) === 0} onClick={() => void endThem()}>
            End every session
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
