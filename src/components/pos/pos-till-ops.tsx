"use client";

import * as React from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  closeShift,
  discardCart,
  listCarts,
  moveCash,
  newIntentKey,
  openShift,
  parkCart,
  resumeCart,
  searchCustomers,
  TillError,
  type CashMovement,
  type HeldCart,
  type HeldCartLine,
  type TillRegister,
  type TillTerminal,
} from "@/lib/pos/api";

/**
 * The counter's own operations: open and close the drawer, move cash in and out of it, park and
 * resume carts, attach a customer.
 *
 * Each dialog owns its error text rather than routing it through the parent. The reason is at the
 * counter: the message that comes back from a 409 ("that shift is already closed") is the operator's
 * next action, and it must sit under the field they just filled in, not in a banner behind a modal.
 *
 * Every write carries an idempotency key minted when the dialog opens and reused for retries inside
 * that session, so pressing "Open" twice cannot open two registers.
 */

function decimal(value: string): boolean {
  return /^\d{1,10}(\.\d{1,2})?$/.test(value.trim());
}

function words(error: unknown): string {
  if (error instanceof TillError) return error.message;
  if (error instanceof Error) return error.message;
  return "Something went wrong. Nothing was changed.";
}

// ---------------------------------------------------------------------------
// Open a shift
// ---------------------------------------------------------------------------

export function ShiftOpenDialog(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  till: TillTerminal;
  onDone: () => void;
}) {
  const [float, setFloat] = React.useState("0.00");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const keyRef = React.useRef<string | null>(null);

  React.useEffect(() => {
    if (props.open) {
      keyRef.current = null;
      setError(null);
      setBusy(false);
    }
  }, [props.open, keyRef]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!decimal(float)) {
      setError("Enter the float as an amount like 200.00.");
      return;
    }
    // The same intent across retries: minted once, kept until the dialog closes.
    if (!keyRef.current) keyRef.current = newIntentKey("shift-open");
    setBusy(true);
    setError(null);
    try {
      await openShift({ terminalId: props.till.id, floatAmount: float.trim(), idempotencyKey: keyRef.current });
      props.onOpenChange(false);
      props.onDone();
    } catch (cause) {
      setError(words(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Open the drawer on {props.till.name}</DialogTitle>
          <DialogDescription>
            The float is what the drawer starts with. Every cash sale adds to it and every payout
            subtracts, so the shift can be counted against a figure at close.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={submit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="pos-float">Opening float</Label>
            <Input
              id="pos-float"
              inputMode="decimal"
              autoFocus
              value={float}
              onChange={(event) => setFloat(event.target.value)}
              className="text-right font-semibold tabular-nums"
            />
          </div>

          {error && (
            <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {error}
            </p>
          )}

          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => props.onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? "Opening…" : "Open shift"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Cash in / cash out
// ---------------------------------------------------------------------------

export function CashMoveDialog(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  drawer: TillRegister | undefined;
  onDone: () => void;
}) {
  const [direction, setDirection] = React.useState<"in" | "out">("in");
  const [amount, setAmount] = React.useState("");
  const [reason, setReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const keyRef = React.useRef<string | null>(null);

  React.useEffect(() => {
    if (props.open) {
      keyRef.current = null;
      setAmount("");
      setReason("");
      setError(null);
    }
  }, [props.open]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!props.drawer) return;
    if (!decimal(amount)) {
      setError("Enter an amount like 50.00.");
      return;
    }
    if (reason.trim().length < 3) {
      setError("A reason is required — a drawer that changes without one cannot be reconciled.");
      return;
    }
    if (!keyRef.current) keyRef.current = newIntentKey("cash-move");
    setBusy(true);
    setError(null);
    try {
      await moveCash({
        registerId: props.drawer.id,
        direction,
        amount: amount.trim(),
        reason: reason.trim(),
        idempotencyKey: keyRef.current,
      });
      props.onOpenChange(false);
      props.onDone();
    } catch (cause) {
      setError(words(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Cash in / cash out</DialogTitle>
          <DialogDescription>
            {props.drawer
              ? `Register ${props.drawer.name} · ${props.drawer.expectedCash} expected in the drawer now.`
              : "No drawer is open on this till."}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={submit} className="space-y-4">
          <div className="grid grid-cols-2 gap-2">
            {(["in", "out"] as const).map((option) => (
              <Button
                key={option}
                type="button"
                variant={direction === option ? "default" : "outline"}
                onClick={() => setDirection(option)}
              >
                {option === "in" ? "Put in" : "Take out"}
              </Button>
            ))}
          </div>

          <div className="space-y-2">
            <Label htmlFor="pos-cash-amount">Amount</Label>
            <Input
              id="pos-cash-amount"
              inputMode="decimal"
              autoFocus
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
              className="text-right font-semibold tabular-nums"
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="pos-cash-reason">Reason</Label>
            <Input
              id="pos-cash-reason"
              value={reason}
              placeholder="Petty cash to supplier, float top-up, change taken…"
              onChange={(event) => setReason(event.target.value)}
            />
          </div>

          {error && (
            <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {error}
            </p>
          )}

          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => props.onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || !props.drawer}>
              {busy ? "Saving…" : "Record it"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Close a shift
// ---------------------------------------------------------------------------

export function ShiftCloseDialog(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  till: TillTerminal;
  drawer: TillRegister | undefined;
  movements: CashMovement[];
  onDone: () => void;
}) {
  const [counted, setCounted] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const keyRef = React.useRef<string | null>(null);

  React.useEffect(() => {
    if (props.open) {
      keyRef.current = null;
      setCounted(props.drawer?.expectedCash ?? "");
      setError(null);
    }
  }, [props.open, props.drawer?.expectedCash]);

  const expected = Number(props.drawer?.expectedCash ?? "0") || 0;
  const difference = (Number(counted) || 0) - expected;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!props.drawer) return;
    if (!decimal(counted)) {
      setError("Count the drawer and enter the figure, like 512.40.");
      return;
    }
    if (!keyRef.current) keyRef.current = newIntentKey("shift-close");
    setBusy(true);
    setError(null);
    try {
      await closeShift({
        registerId: props.drawer.id,
        countedCash: counted.trim(),
        idempotencyKey: keyRef.current,
      });
      props.onOpenChange(false);
      props.onDone();
    } catch (cause) {
      setError(words(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Close the shift on {props.till.name}</DialogTitle>
          <DialogDescription>
            Count the notes and coins and enter what is physically there. The server writes the
            expected figure, your count and the difference; a shift cannot be counted twice.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={submit} className="space-y-4">
          <div className="rounded-lg border bg-muted/40 p-3 text-sm">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Expected in the drawer</span>
              <span className="font-semibold tabular-nums">{props.drawer?.expectedCash ?? "—"}</span>
            </div>
            {props.movements.length > 0 && (
              <ul className="mt-2 space-y-0.5 border-t pt-2 text-xs text-muted-foreground">
                {props.movements.slice(0, 6).map((move) => (
                  <li key={move.id} className="flex justify-between gap-2">
                    <span className="truncate">
                      {move.direction === "in" ? "+" : "−"} {move.reason}
                    </span>
                    <span className="tabular-nums">
                      {move.direction === "in" ? "" : "-"}
                      {move.amount}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor="pos-counted">Counted in the drawer</Label>
            <Input
              id="pos-counted"
              inputMode="decimal"
              autoFocus
              value={counted}
              onChange={(event) => setCounted(event.target.value)}
              className="text-right font-semibold tabular-nums"
            />
            <p className="text-xs text-muted-foreground">
              {counted === ""
                ? "The difference appears once you enter a count."
                : difference === 0
                  ? "Balanced."
                  : `This shift is ${difference > 0 ? "over by" : "short by"} ${Math.abs(difference).toFixed(2)}.`}
            </p>
          </div>

          {error && (
            <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {error}
            </p>
          )}

          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => props.onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || !props.drawer}>
              {busy ? "Closing…" : "Close shift"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Held carts
// ---------------------------------------------------------------------------

export function HoldsDialog(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  till: TillTerminal;
  /** Replace the counter's cart with this one. The parent clears the cart afterwards. */
  onResume: (cart: HeldCart) => void;
  onDone: () => void;
}) {
  const [carts, setCarts] = React.useState<HeldCart[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!props.open) return;
    const controller = new AbortController();
    let live = true;
    setLoading(true);
    setError(null);
    listCarts({ terminalId: props.till.id, signal: controller.signal })
      .then((rows) => {
        if (live) setCarts(rows);
      })
      .catch((cause) => {
        if (live && !controller.signal.aborted) setError(words(cause));
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
      controller.abort();
    };
  }, [props.open, props.till.id]);

  async function take(cart: HeldCart) {
    try {
      const fresh = await resumeCart(cart.id);
      props.onResume(fresh);
      props.onOpenChange(false);
    } catch (cause) {
      setError(words(cause));
    }
  }

  async function drop(cart: HeldCart) {
    try {
      await discardCart(cart.id);
      setCarts((current) => current.filter((row) => row.id !== cart.id));
      props.onDone();
    } catch (cause) {
      setError(words(cause));
    }
  }

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Held on {props.till.name}</DialogTitle>
          <DialogDescription>
            A parked cart is the customer&rsquo;s goods, so it survives a reload and can be resumed
            from any signed-in counter on this till. Expired carts are not listed.
          </DialogDescription>
        </DialogHeader>

        {loading && <p className="text-sm text-muted-foreground">Loading…</p>}
        {error && (
          <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {error}
          </p>
        )}
        {!loading && carts.length === 0 && !error && (
          <p className="py-6 text-center text-sm text-muted-foreground">Nothing is parked on this till.</p>
        )}

        <ul className="max-h-80 space-y-2 overflow-y-auto">
          {carts.map((cart) => (
            <li key={cart.id} className="rounded-lg border p-3">
              <div className="flex items-center gap-2">
                <Badge variant="secondary">#{cart.holdNumber}</Badge>
                <span className="truncate text-sm font-medium">{cart.customerName}</span>
                <span className="ml-auto text-xs text-muted-foreground">
                  {cart.lines.length} line{cart.lines.length === 1 ? "" : "s"} · {new Date(cart.createdAt).toLocaleTimeString()}
                </span>
              </div>
              <div className="mt-2 flex gap-2">
                <Button size="sm" onClick={() => take(cart)}>
                  Resume
                </Button>
                <Button size="sm" variant="outline" onClick={() => drop(cart)}>
                  Discard
                </Button>
              </div>
            </li>
          ))}
        </ul>

        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => props.onOpenChange(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Park what is on the counter now. Prices go along for display; the sale re-prices itself. */
export async function parkCurrentCart(input: {
  till: TillTerminal;
  customerId?: string;
  lines: HeldCartLine[];
}): Promise<HeldCart> {
  return parkCart({
    terminalId: input.till.id,
    customerId: input.customerId,
    lines: input.lines,
    idempotencyKey: newIntentKey("hold"),
  });
}

// ---------------------------------------------------------------------------
// Customer
// ---------------------------------------------------------------------------

export function CustomerDialog(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPick: (customer: { id: string; name: string }) => void;
  onClear: () => void;
}) {
  const [term, setTerm] = React.useState("");
  const [rows, setRows] = React.useState<Awaited<ReturnType<typeof searchCustomers>>>([]);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    const trimmed = term.trim();
    if (!props.open || trimmed.length < 2) {
      setRows([]);
      return;
    }
    const controller = new AbortController();
    let live = true;
    setBusy(true);
    searchCustomers({ q: trimmed, signal: controller.signal })
      .then((found) => {
        if (live) setRows(found);
      })
      .catch((cause) => {
        if (live && !controller.signal.aborted) setError(words(cause));
      })
      .finally(() => {
        if (live) setBusy(false);
      });
    return () => {
      live = false;
      controller.abort();
    };
  }, [term, props.open]);

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Attach a customer</DialogTitle>
          <DialogDescription>
            The sale is priced the same either way; the name is what makes it findable later, and
            what a return is checked against.
          </DialogDescription>
        </DialogHeader>

        <Input
          placeholder="Name or phone, 2 characters or more…"
          autoFocus
          value={term}
          onChange={(event) => setTerm(event.target.value)}
        />

        {error && (
          <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {error}
          </p>
        )}
        {busy && <p className="text-sm text-muted-foreground">Searching…</p>}
        {!busy && term.trim().length >= 2 && rows.length === 0 && !error && (
          <p className="text-sm text-muted-foreground">No customer matches &ldquo;{term.trim()}&rdquo;.</p>
        )}

        <ul className="max-h-72 space-y-1 overflow-y-auto">
          {rows.map((customer) => (
            <li key={customer.id}>
              <button
                type="button"
                className="w-full rounded-md px-3 py-2 text-left hover:bg-accent"
                onClick={() => {
                  props.onPick({ id: customer.id, name: customer.name });
                  props.onOpenChange(false);
                }}
              >
                <span className="text-sm font-medium">{customer.name}</span>
                <span className="ml-2 text-xs text-muted-foreground">{customer.phone ?? "no phone"}</span>
                <span className="float-right text-xs tabular-nums text-muted-foreground">
                  owes {customer.due} · {customer.loyaltyPoints} pts
                </span>
              </button>
            </li>
          ))}
        </ul>

        <DialogFooter>
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              props.onClear();
              props.onOpenChange(false);
            }}
          >
            Walk-in customer
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
