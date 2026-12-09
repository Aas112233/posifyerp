"use client";

// The counter sign-in, built for hands rather than keyboards.
//
// Layout follows the shared kiosk pattern: one panel asking for the operator,
// one panel of keys big enough to hit while standing. Fields are a numeric user
// ID and a PIN — both typed on the on-screen keypad, both mirrored for a
// physical number pad, and neither ever needs the OS keyboard.
//
// The identity strip resolves as the ID is typed, so an operator sees the
// warehouse and counter they are about to open before entering the PIN.

import * as React from "react";
import { AlertTriangleIcon, LockKeyholeIcon, VaultIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { NumericKeypad, SegmentedDigits } from "@/components/shared/touch-keypad";
import { branchesStore, staffStore } from "@/lib/data/collections";
import { findStaffByUserId, loginPos, tillForStaff } from "@/lib/data/pos-session";
import { useCollection } from "@/lib/data/store";
import type { StaffMember } from "@/types";

const USER_ID_LENGTH = 4;
const PIN_MIN = 4;
const PIN_MAX = 8;

type Field = "id" | "pin";

export function PosLoginPanel() {
  // Subscribed, so the identity strip re-resolves if a manager edits staff or a
  // counter while someone is halfway through signing in.
  const staff = useCollection(staffStore);
  const branches = useCollection(branchesStore);

  const [userId, setUserId] = React.useState("");
  const [pin, setPin] = React.useState("");
  const [field, setField] = React.useState<Field>("id");
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  // Resolves once the ID is complete, so the strip below stops guessing.
  const member: StaffMember | undefined =
    userId.length === USER_ID_LENGTH
      ? staff.find((s) => s.posUserId === userId)
      : undefined;
  const warehouse = member
    ? branches.find((b) => b.id === member.branchId)?.name
    : undefined;
  const counter = member ? tillForStaff(member)?.name : undefined;

  function pushDigit(digit: number) {
    setError(null);
    if (field === "id") {
      if (userId.length >= USER_ID_LENGTH) return;
      const next = userId + String(digit);
      setUserId(next);
      // A full ID moves the underline to the PIN. No tap wasted.
      if (next.length === USER_ID_LENGTH) setField("pin");
      return;
    }
    if (pin.length >= PIN_MAX) return;
    setPin(pin + String(digit));
  }

  function backspace() {
    setError(null);
    if (field === "id") {
      setUserId(userId.slice(0, -1));
      return;
    }
    if (pin.length > 0) setPin(pin.slice(0, -1));
    else setField("id");
  }

  function clearAll() {
    setUserId("");
    setPin("");
    setField("id");
    setError(null);
  }

  async function submit() {
    if (busy) return;
    const staffMember = findStaffByUserId(userId);
    if (!staffMember) {
      setError(`No counter user with ID ${userId || "—"}.`);
      return;
    }
    if (pin.length < PIN_MIN) return;
    setBusy(true);
    const result = await loginPos({ staffId: staffMember.id, pin });
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      setPin("");
      return;
    }
    // The session store emits; the till replaces this panel.
  }

  // A physical number pad types straight into the active field, so a counter
  // with a keyboard wedge works exactly like the on-screen keys.
  React.useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (/^[0-9]$/.test(event.key)) {
        pushDigit(Number(event.key));
      } else if (event.key === "Backspace") {
        event.preventDefault();
        backspace();
      } else if (event.key === "Escape") {
        clearAll();
      } else if (event.key === "Enter") {
        void submit();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  const pinBoxes = Math.min(PIN_MAX, Math.max(PIN_MIN, pin.length + 1));

  return (
    <div className="grid min-h-svh place-items-center bg-muted/30 p-4 print:hidden">
      <div className="grid w-full max-w-4xl gap-2.5 rounded-2xl border bg-muted/40 p-2.5 lg:grid-cols-[1fr_300px]">
        {/* Operator panel */}
        <div className="rounded-xl border bg-card p-4 sm:p-5">
          <div className="flex items-start justify-between gap-3 border-b pb-3">
            <div className="flex items-center gap-3">
              <span className="grid size-10 place-items-center rounded-xl bg-muted">
                <VaultIcon className="size-5" />
              </span>
              <div className="leading-tight">
                <div className="text-sm font-semibold">Posify counter</div>
                <div className="text-xs text-muted-foreground">Sign in</div>
              </div>
            </div>
            <div className="text-right leading-tight">
              <div className="text-sm font-semibold">Keypad</div>
              <div className="text-xs text-muted-foreground">Touch first</div>
            </div>
          </div>

          <h1 className="mt-4 text-2xl font-bold tracking-tight sm:text-3xl">
            Sign in to the counter
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Type your {USER_ID_LENGTH}-digit user ID, then your PIN.
          </p>

          <div className="mt-4 grid gap-3">
            <SegmentedDigits
              label="User ID"
              value={userId}
              length={USER_ID_LENGTH}
              active={field === "id"}
            />
            <SegmentedDigits
              label="PIN"
              value={pin}
              length={pinBoxes}
              masked
              active={field === "pin"}
            />
          </div>

          {error ? (
            <p className="mt-3 flex items-start gap-1.5 rounded-lg bg-destructive/10 px-3 py-2 text-xs text-destructive">
              <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0" />
              {error}
            </p>
          ) : (
            <p className="mt-3 text-xs text-muted-foreground">
              In this demo, use ID 1003 · PIN 1234.
            </p>
          )}

          {/* Identity strip: what this sign-in will open. */}
          <div className="mt-4 grid grid-cols-3 gap-3 border-t border-dashed pt-3">
            {(
              [
                ["Warehouse", warehouse],
                ["Counter", counter],
                ["Role", member?.role],
              ] as const
            ).map(([label, value]) => (
              <div key={label}>
                <div className="text-xs text-muted-foreground">{label}</div>
                <div
                  className={
                    value
                      ? "mt-0.5 truncate text-sm font-semibold"
                      : "mt-0.5 text-sm font-semibold text-muted-foreground/60"
                  }
                >
                  {value ?? "—"}
                </div>
              </div>
            ))}
          </div>

          <div className="mt-4 flex items-center gap-2 border-t pt-3 text-xs text-muted-foreground">
            <LockKeyholeIcon className="size-3.5" />
            5 wrong PINs cool the keypad down for 30 seconds.
          </div>
        </div>

        {/* Keypad panel */}
        <div className="grid content-start gap-3">
          <NumericKeypad
            onDigit={pushDigit}
            onClear={clearAll}
            onBackspace={backspace}
            disabled={busy}
          />
          <Button
            size="lg"
            className="h-14 w-full text-base sm:h-16 sm:text-lg"
            onClick={submit}
            disabled={
              busy ||
              userId.length < USER_ID_LENGTH ||
              pin.length < PIN_MIN ||
              !member
            }
          >
            {busy ? "Checking…" : "Open the counter"}
          </Button>
        </div>
      </div>
    </div>
  );
}
