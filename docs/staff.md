# Staff — the people who sign in

The card this replaces said: *"The people who sign in, and their roles. Tables that already exist:
`staff`, `roles`, `role_permissions`."*

## What the screen is for, and what it is not

`/hr/employees` already is the register. It creates the person, names them, gives them a role, a
branch and a start day — it writes the `staff` row (`services/employees.ts` opens by explaining why
a second table of employees would be a second representation of the same person). So this module
does **not** add a second roster, a second create form or a second list of names.

What the register deliberately cannot do is give anybody a way to sign in. That is stated in its own
words in three places:

* `createEmployee` refuses to accept a password, and marks the row `invited` instead — "on the
  roster, not able to sign in".
* `updateEmployee` refuses to mark a person `active` while `password_hash IS NULL`.
* `signInAtCounter` refuses a member with no PIN: *"This account has no counter PIN yet. Ask a
  manager to set one."*

There was no "ask a manager" button anywhere in the application. The only way to put a credential
on a row was `npm run db:password`, which runs on the database server, authenticates as the
database owner and knows nothing about who typed it — the script itself says a production password
change belongs behind an API. `/hr/employees` even tells the operator to "end those sessions before
moving them", with no way to end a session either.

**So `/staff` is the credential and session side of the same rows**: who can sign in, how, where
they are signed in right now, and the four controls that change those facts.

## What the schema can honestly express

`staff` holds, per person: `password_hash`, `pos_pin_hash`, `pos_pin_salt`, `pos_user_id` (the
counter code, unique), `status` (`invited | active | inactive`), `role_id`, `branch_id`,
`created_at`. `app_sessions` holds every back-office **and** counter session — `counter-auth.ts`
mints through the same `createSession` — with `created_at`, `last_seen_at`, `expires_at`,
`absolute_expires_at`, `revoked_at`, `revoked_reason`, `ip`, `user_agent`.

Three consequences that are not obvious and are worth writing down:

1. **`pos_pin_salt` is dead.** The Argon2id PHC string carries its own salt. `terminals.ts` already
   writes `approval_pin_salt = NULL` for exactly this reason, and this module does the same for the
   staff column rather than inventing a second salt that nothing reads.
2. **A PIN alone does not admit anyone.** `signInAtCounter` checks `status = 'active'` after the
   PIN, and `active` can only be reached by a row that has a password. A till-only cashier
   therefore needs *both*: a sign-in password (which is what makes the account work) and a counter
   PIN (which is what they type twenty times a shift). The screen says this rather than letting the
   operator discover it at the till.
3. **`pos_user_id` is looked up upper-case.** `counter-auth.ts` normalises the typed code with
   `.normalize('NFKC').toUpperCase()` before the `WHERE`. A code stored any other way would exist in
   the table and never be found, so the write path normalises identically — in one place, at the
   contract boundary.

## The endpoints

| Endpoint | Permission | What it does |
| --- | --- | --- |
| `GET /api/v1/staff` | `staff.view` | Keyset page over the same rows the register shows, projected as identities: `canSignIn`, `counterId`, `hasPin`, `liveSessions`, `lastSeenAt`. Filters: `q`, `status`, `roleId`. |
| `GET /api/v1/staff/{id}/sessions` | `staff.view` | Live sessions only — device, address, first seen, last seen, when it expires. Keyset on `(last_seen_at DESC, id DESC)`. |
| `DELETE /api/v1/staff/{id}/sessions` | `staff.manage` | Ends every session for that person. Returns how many. |
| `PUT /api/v1/staff/{id}/password` | `staff.manage` | Sets the back-office password. |
| `DELETE /api/v1/staff/{id}/password` | `staff.manage` | Removes it. |
| `PUT /api/v1/staff/{id}/counter` | `staff.manage` | Sets the counter code and the PIN together. |
| `DELETE /api/v1/staff/{id}/counter` | `staff.manage` | Clears both. |

Every write is `idempotent: true` and rate-limited (`staff-credential`, 20/minute per member). The
hash is never in a response — the answers are facts about the account (`canSignIn: true`,
`hasPin: true`, `sessionsRevoked: 3`), in the shape `terminals.ts` already uses for
`approvalPinSet`. Password hashing goes through `security/password.ts` (Argon2id, pepper) and PINs
through `hashPin` (64 MiB, t=3), which is the same door the two sign-in paths use. Nothing here
re-implements a KDF, a normalisation or a matcher.

## The decisions, with the reason each one has

**Setting a password promotes `invited` → `active`.** The row was `invited` for exactly one reason
— no credential. Leaving it `invited` after the credential lands produces a state the sign-in page
refuses with "this account has not been set up yet" while a manager who just set a password watches
it fail. The promotion is the completion of what `createEmployee` started, and the response says
whether it happened.

**Setting a password does not promote `inactive` → `active`.** Disabled is a decision somebody made
about a person; supplying a credential is not that decision. Re-enabling stays an explicit edit on
the register.

**Removing a password demotes `active` → `inactive`.** The inverse of the rule above, and the reason
`updateEmployee` already refuses the contradiction: an `active` row the sign-in page cannot admit.
The same statement writes both, so there is no instant where the two disagree.

**Either credential changing signs the person out of everything.** `RevocationReason` already names
`password_changed`, `pin_changed`, `role_changed` and `staff_disabled` — a vocabulary designed for
these moments — and `revokeAllForStaff`'s own comment says when it is called: "when their password
or PIN changes". `changePassword` gives the reason: the reason a credential changes is usually that
it should not have been working somewhere else. A PIN reset in the middle of a shift therefore does
drop the till's session, and the dialog says so before it is offered, because a card that has been
read off a shoulder is worth five seconds of re-typing. The response carries `sessionsRevoked` so
the manager sees the size of what they just did rather than discovering it at the counter.

**You cannot remove your own sign-in.** The sentence explains why: the account you are using is the
account you would be locking out, mid-session, with nobody else guaranteed to be signed in to undo
it. Ending your own *sessions* is allowed and the screen warns about it.

**A counter code in use is refused, not stolen.** `staff_pos_user_id_key` is unique because the code
is what the keypad resolves a person from: two people answering to one code means every sale at the
till is attributed to the wrong person. The duplicate-key error names the person who holds it, so
the manager's next action is obvious.

**Deleting a person is not offered here.** `deleteEmployee` already owns that decision and already
refuses anybody with a receipt, an attendance day or a leave request behind them; the paperwork has
to keep saying who it was. Retirement is a status edit on the register.

**The `roles` column links to `/staff/roles`; it does not become an editor here.** Editing what a
role grants is the Roles screen's job (`role_permissions` is 48 rows of somebody's policy), and a
second editor with a different subset of the matrix is how two screens start disagreeing about what
"Manager" means.

## Permissions: what the seed says today

`staff.view` → Administrator (and Owner, through `*`). `staff.manage` → **nobody but the Owner**.

That is the seed's decision and this module does not quietly change it: it does not insert
`role_permissions` rows, does not invent a coarser `staff.*` wildcard, and does not special-case the
Administrator. A shop that wants its Administrator to hand out passwords ticks `staff.manage` on the
Roles screen, and until then every refusal here comes from `assertPermission`, which names the
permission and lists the roles that actually hold it. The consequence is worth stating plainly: on a
fresh install, **this screen is read-only for everybody except the owner.**

## The index this read needed

`app_sessions_active_idx` is partial — `(staff_id) WHERE revoked_at IS NULL` — which serves the live
session count exactly. It cannot serve "when did we last see this person", which must look at revoked
and expired rows too, and those rows only leave the table when `npm run db:maintenance` (or the
server's own sweep) removes them. So `0020_staff_sign_in_reads.sql` adds
`app_sessions_staff_seen_idx (staff_id, last_seen_at DESC)`, following the rule 0006 states: index a
read that exists today, not every foreign key.

## Deliberately not built

* **No invitation mail.** There is no mail transport in this project. A button labelled "send invite"
  that sends nothing is a lie about a thing the shop cannot do, so a new person stays `invited` until
  a human hands them a phrase — which is what the register already assumed.
* **No password generation on the server, and no password shown after the fact.** The dialog offers a
  suggested phrase generated in the browser, in the field, so the manager reads it out and writes it
  down. It is never stored, logged, returned, or placed in an audit row.
* **No self-service PIN change for staff.** That is a POS screen, not a back-office one, and this
  card did not ask for it.
* **No "sign in as this person".** Impersonation is a different product with a different audit trail.
* **No salary, no contact directory, no employment history.** The register reads
  `employee_profiles.salary` nowhere on purpose, and this module has no more right to it.
* **No `GET /api/v1/staff/activity`.** That is the Activity log card, and its own note is right: a
  trail that shows a Cashier every colleague's actions is a different product from the one being
  built. Scoping it is that card's decision to make, not a side effect of this one.

## What was verified, over HTTP, against the real server

See `docs/module-status.md` for the running account of what has been executed rather than written.
