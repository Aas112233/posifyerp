"use client";

// The counter sign-in, built for hands rather than keyboards.
//
// Layout follows the shared kiosk pattern: one panel asking who is opening the till, one panel
// of keys big enough to hit while standing. The staff code is a text field because
// `staff.pos_user_id` is arbitrary text — a scanner wedge types it, and "0042" must stay
// distinct from "42". The PIN is keypad-only; it never touches a log or a URL.
//
// Everything the old panel guessed from the demo stores — which member this code is, which till
// they belong to, whether the PIN matched — is now the server's answer to
// `POST /api/v1/pos/sign-in`. The panel shows the till it is about to open (from
// `GET /api/v1/pos/context`) and hands the server's own refusal words straight back.

import * as React from "react";
import { AlertTriangleIcon, LockKeyholeIcon, VaultIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { NumericKeypad, SegmentedDigits } from "@/components/shared/touch-keypad";
import { getTillContext, TillError, type TillTerminal } from "@/lib/pos/api";
import { rememberedTerminalId } from "@/lib/pos/session";

const PIN_MIN = 4;
const PIN_MAX = 8;

export function PosLoginPanel({
  onUnlock,
}: {
  /** Called with the signed-in operator; the till screen puts them behind the counter. */
  onUnlock: (input: { terminalId: string; identifier: string; pin: string }) => Promise<void>;
}) {
  // The till is a property of the machine, so it is chosen once and remembered. It arrives from
  // the server's context, which the browser's existing session is allowed to read before any PIN
  // is typed; a till machine that was set up before this screen existed still gets the list.
  const [terminals, setTerminals] = React.useState<TillTerminal[] | null>(null);
  const [contextError, setContextError] = React.useState<TillError | null>(null);
  const [terminalId, setTerminalId] = React.useState<string>("");

  const [identifier, setIdentifier] = React.useState("");
  const [pin, setPin] = React.useState("");
  const [field, setField] = React.useState<"id" | "pin">("id");
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    const controller = new AbortController();
    getTillContext({ signal: controller.signal })
      .then((context) => {
        const remember = rememberedTerminalId();
        const chosen = context.terminals.find((t) => t.id === remember) ?? context.terminals[0];
        setTerminals(context.terminals);
        if (chosen) setTerminalId(chosen.id);
      })
      .catch((failure) => {
        if (controller.signal.aborted) return;
        setContextError(failure instanceof TillError ? failure : new TillError({ message: String(failure) }));
      });
    return () => controller.abort();
  }, []);

  const terminal = terminals?.find((t) => t.id === terminalId);

  function pushDigit(digit: number) {
    setError(null);
    if (field === "id") {
      // The code is free text; the keypad appends to it. Typing on a physical keyboard goes
      // through the field's own onChange, not this path.
      setIdentifier((current) => (current.length >= 32 ? current : current + String(digit)));
      return;
    }
    setPin((current) => (current.length >= PIN_MAX ? current : current + String(digit)));
  }

  function backspace() {
    setError(null);
    if (field === "id") {
      setIdentifier((current) => current.slice(0, -1));
      return;
    }
    if (pin.length > 0) setPin((current) => current.slice(0, -1));
    else setField("id");
  }

  function clearAll() {
    setIdentifier("");
    setPin("");
    setField("id");
    setError(null);
  }

  async function submit() {
    if (busy || !terminalId || pin.length < PIN_MIN) return;
    setBusy(true);
    setError(null);
    try {
      await onUnlock({ terminalId, identifier: identifier.trim(), pin });
      // The screen swaps this panel out for the counter when the promise resolves.
    } catch (failure) {
      const message =
        failure instanceof TillError ? failure.message : "The server could not be reached. Nothing was signed in.";
      setError(message);
      setPin("");
      setField("pin");
    } finally {
      setBusy(false);
    }
  }

  // A physical number pad types straight into the active field, so a counter with a keyboard
  // wedge works exactly like the on-screen keys. Digits alone never move focus off the PIN while
  // it is the active field, so a wedged barcode still lands wherever the cashier last tapped.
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
            Open the counter
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Type your staff code, then your PIN.
          </p>

          {/* Which till this is. A machine sits at one counter; the choice is remembered. */}
          <div className="mt-4 grid gap-1.5">
            <span className="text-xs font-medium text-muted-foreground">Till</span>
            {contextError ? (
              <p className="rounded-lg bg-destructive/10 px-3 py-2 text-xs text-destructive">
                This machine could not read its till: {contextError.message}
              </p>
            ) : !terminals ? (
              <p className="text-sm text-muted-foreground">Reading the tills from the server…</p>
            ) : terminals.length === 0 ? (
              <p className="rounded-lg bg-destructive/10 px-3 py-2 text-xs text-destructive">
                No active terminal exists for this branch. Set one up under POS · Setup.
              </p>
            ) : (
              <select
                value={terminalId}
                onChange={(e) => setTerminalId(e.target.value)}
                className="h-9 rounded-lg border bg-background px-2 text-sm"
              >
                {terminals.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="mt-4 grid gap-3">
            <label className="grid gap-1.5">
              <span className="text-xs font-medium text-muted-foreground">Staff code</span>
              <input
                value={identifier}
                onChange={(e) => {
                  setError(null);
                  setIdentifier(e.target.value.toUpperCase());
                }}
                onFocus={() => setField("id")}
                placeholder="Code on the staff card"
                autoComplete="off"
                spellCheck={false}
                className={
                  field === "id"
                    ? "h-10 rounded-lg border-2 border-primary bg-background px-3 font-mono text-lg tracking-widest outline-none"
                    : "h-10 rounded-lg border bg-background px-3 font-mono text-lg tracking-widest outline-none"
                }
              />
            </label>
            <div onClick={() => setField("pin")}>
              <SegmentedDigits label="PIN" value={pin} length={pinBoxes} masked active={field === "pin"} />
            </div>
          </div>

          {error ? (
            <p className="mt-3 flex items-start gap-1.5 rounded-lg bg-destructive/10 px-3 py-2 text-xs text-destructive">
              <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0" />
              {error}
            </p>
          ) : null}

          {/* Identity strip: what this sign-in will open. Who the code belongs to is decided
              server-side, so the strip names only the till — the member appears after the PIN. */}
          <div className="mt-4 grid grid-cols-2 gap-3 border-t border-dashed pt-3">
            <div>
              <div className="text-xs text-muted-foreground">Counter</div>
              <div
                className={
                  terminal
                    ? "mt-0.5 truncate text-sm font-semibold"
                    : "mt-0.5 text-sm font-semibold text-muted-foreground/60"
                }
              >
                {terminal?.name ?? "—"}
              </div>
            </div>
            <div>
              <div className="text-xs text-muted-foreground">Tax on receipts</div>
              <div className="mt-0.5 text-sm font-semibold tabular-nums">
                {terminal ? `${Number(terminal.taxRate)}%${terminal.taxInclusive ? " (in price)" : ""}` : "—"}
              </div>
            </div>
          </div>

          <div className="mt-4 flex items-center gap-2 border-t pt-3 text-xs text-muted-foreground">
            <LockKeyholeIcon className="size-3.5" />
            Five wrong attempts lock this staff code for up to 15 minutes.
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
            disabled={busy || !terminalId || identifier.trim().length < 2 || pin.length < PIN_MIN}
          >
            {busy ? "Checking…" : "Open the counter"}
          </Button>
        </div>
      </div>
    </div>
  );
}
