"use client";

// One production order, read in full, with the two buttons that decide it.
//
// WHY THE ON-HAND COLUMN IS HERE AND NOT ON THE LIST
//   The approver's question is "can the shelf pay for this run?", and that number is only true at the moment
//   they look at it. A list column would be a screenshot of somebody's earlier request.
//
// WHY THE GROSS FIGURE IS PRINTED AND NOT DERIVED
//   `grossQuantity` comes from a Postgres generated column. The form, this dialog and the movement that will
//   be posted all quote the same stored cell, so there is no arithmetic left in JavaScript to disagree with it.

import * as React from "react";
import { toast } from "sonner";
import { AlertCircleIcon, Loader2Icon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DIALOG_HEIGHTS, DIALOG_SIZES } from "@/components/shared/dialog-sizes";
import { StatusBadge } from "@/components/shared/status-badge";
import { formatQuantityString } from "@/lib/utils";
import { useIdempotencyKey } from "@/lib/api/use-idempotency-key"
import {
  approveProductionOrder,
  declineProductionOrder,
  getProductionOrder,
  type ProductionOrder,
} from "@/lib/api/production";

export function ProductionOrderDetail({
  orderId,
  open,
  onOpenChange,
  onChanged,
}: {
  orderId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onChanged?: () => void;
}) {
  const [load, setLoad] = React.useState<{ id: string; order: ProductionOrder | null; error: string | null } | null>(null);
  const [busy, setBusy] = React.useState<"approve" | "decline" | null>(null);
  const [refusal, setRefusal] = React.useState<string | null>(null);
  const [reason, setReason] = React.useState("");

  React.useEffect(() => {
    if (!open || !orderId) return;
    let cancelled = false;
    getProductionOrder(orderId)
      .then((order) => {
        if (!cancelled) setLoad({ id: orderId, order, error: null });
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          setLoad({
            id: orderId,
            order: null,
            error: cause instanceof Error ? cause.message : "That production order could not be read.",
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [open, orderId]);

  const order = load?.id === orderId ? load.order : null;
  const error = load?.id === orderId ? load.error : null;
  const loading = open && Boolean(orderId) && !order && !error;

  // One key per answer rather than per click: a retried approval is the same approval, and a fresh key would
  // let the materials leave the shelf twice under one reference.
  const approveKey = useIdempotencyKey("production-approve");
  const declineKey = useIdempotencyKey("production-decline");

  async function decide(which: "approve" | "decline") {
    if (!order) return;
    setBusy(which);
    setRefusal(null);
    try {
      if (which === "approve") await approveProductionOrder(order.id, approveKey.current);
      else await declineProductionOrder(order.id, reason.trim(), declineKey.current);
    } catch (cause) {
      // The sheet stays open: a refusal naming a short shelf is the thing the approver has to read before
      // deciding what to raise instead.
      setRefusal(cause instanceof Error ? cause.message : "The decision was not recorded.");
      setBusy(null);
      return;
    }
    setBusy(null);
    toast.success(which === "approve" ? "Run posted — materials out, finished goods in" : "Production order refused");
    onChanged?.();
    onOpenChange(false);
  }

  const pending = order?.state === "pending";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={`overflow-y-auto ${DIALOG_HEIGHTS.document} ${DIALOG_SIZES.document}`}>
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">
            <span className="font-mono">{order?.reference ?? "…"}</span>
            {order && <StatusBadge status={order.state} />}
          </DialogTitle>
          <DialogDescription>
            {order
              ? `${order.productName} × ${formatQuantityString(order.quantity)}${order.unitName ? ` ${order.unitName}` : ""} · ${order.producedOn} · ${order.lineCount} material${order.lineCount === 1 ? "" : "s"} · raised by ${order.raisedBy ?? "unknown"}`
              : "Reading the order before anything can be signed."}
          </DialogDescription>
        </DialogHeader>

        {error && (
          <div className="flex items-start gap-3">
            <AlertCircleIcon className="mt-0.5 size-4 shrink-0 text-destructive" />
            <p className="text-sm">{error}</p>
          </div>
        )}
        {loading && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2Icon className="size-4 animate-spin" /> Reading this order…
          </p>
        )}

        {order && (
          <>
            {order.note && <p className="text-sm text-muted-foreground">{order.note}</p>}
            {order.backdateReason && (
              <p className="text-sm text-muted-foreground">
                Dated earlier than it was keyed: <span className="text-foreground">{order.backdateReason}</span>
              </p>
            )}
            {order.declineReason && (
              <p className="text-sm text-muted-foreground">
                Refused by {order.decidedBy ?? "someone"}: <span className="text-foreground">{order.declineReason}</span>
              </p>
            )}
            {order.decidedBy && order.state === "approved" && (
              <p className="text-xs text-muted-foreground">Posted to stock by {order.decidedBy}.</p>
            )}

            <div className="rounded-lg border">
              <div className="grid grid-cols-[minmax(0,1fr)_6rem_5rem_7rem_7rem] gap-2 border-b px-3 py-2 text-xs uppercase tracking-wide text-muted-foreground">
                <span>Raw material</span>
                <span className="text-right">Net</span>
                <span className="text-right">Waste</span>
                <span className="text-right">Consumed</span>
                <span className="text-right">On hand</span>
              </div>
              {order.lines.map((line) => {
                const short = Number(line.grossQuantity) > Number(line.onHand);
                return (
                  <div key={line.id} className="grid grid-cols-[minmax(0,1fr)_6rem_5rem_7rem_7rem] gap-2 border-b px-3 py-2 last:border-b-0">
                    <span className="min-w-0">
                      <span className="block truncate text-sm">{line.productName}</span>
                      <span className="block truncate font-mono text-xs text-muted-foreground">{line.sku}</span>
                    </span>
                    <span className="text-right text-sm tabular-nums">{formatQuantityString(line.netQuantity)}</span>
                    <span className="text-right text-xs tabular-nums text-muted-foreground">
                      {Number(line.wastagePercent) === 0 ? "—" : `${Number(line.wastagePercent)}%`}
                    </span>
                    {/* net + wastage, as the database computed it. This is the figure the movement quotes. */}
                    <span className="text-right text-sm font-medium tabular-nums">
                      −{formatQuantityString(line.grossQuantity)}
                    </span>
                    <span className={`text-right text-sm tabular-nums ${short ? "text-destructive" : "text-muted-foreground"}`}>
                      {formatQuantityString(line.onHand)}
                    </span>
                  </div>
                );
              })}
            </div>
            <p className="text-xs text-muted-foreground">
              Approving takes the <span className="font-medium">Consumed</span> column off this branch&apos;s shelf and
              puts {formatQuantityString(order.quantity)}
              {order.unitName ? ` ${order.unitName}` : ""} of {order.productName} on it, in one step. A short material
              refuses the whole run.
            </p>

            {refusal && (
              <p
                role="alert"
                className="rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive"
              >
                {refusal}
              </p>
            )}

            {pending && (
              <div className="grid gap-2 rounded-lg border bg-muted/40 px-3 py-3">
                <p className="text-sm font-medium">This order has not moved anything yet</p>
                <Input
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  placeholder="Why the run is refused (needed to decline)"
                  aria-label="Reason for declining this production order"
                />
              </div>
            )}
          </>
        )}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          {pending && (
            <Button
              type="button"
              variant="outline"
              disabled={busy !== null || reason.trim().length < 3}
              onClick={() => void decide("decline")}
            >
              {busy === "decline" && <Loader2Icon className="size-4 animate-spin" />}
              Refuse the run
            </Button>
          )}
          {pending && (
            <Button type="button" disabled={busy !== null} onClick={() => void decide("approve")}>
              {busy === "approve" && <Loader2Icon className="size-4 animate-spin" />}
              Approve and post
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
