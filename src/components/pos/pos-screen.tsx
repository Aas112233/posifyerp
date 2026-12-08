"use client";

import * as React from "react";
import {
  MinusIcon,
  PlusIcon,
  ScanBarcodeIcon,
  SearchIcon,
  ShoppingBagIcon,
  Trash2Icon,
  XIcon,
  VaultIcon,
  ArrowDownToLineIcon,
  ArrowUpFromLineIcon,
  LockKeyholeIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { products } from "@/lib/data/mock";
import { salesStore } from "@/lib/data/collections";
import type { CartLine } from "@/types";
import { formatCurrency } from "@/lib/utils";
import { cn } from "@/lib/utils";

const categoryNames = ["All", ...Array.from(new Set(products.map((p) => p.categoryName)))];

const payMethods = [
  { value: "cash", label: "Cash" },
  { value: "card", label: "Card" },
  { value: "mobile_money", label: "Mobile" },
] as const;

export function PosScreen() {
  const [query, setQuery] = React.useState("");
  const [category, setCategory] = React.useState("All");
  const [cart, setCart] = React.useState<CartLine[]>([]);
  const [held, setHeld] = React.useState(0);
  const [payOpen, setPayOpen] = React.useState(false);
  const [payMethod, setPayMethod] = React.useState<string>("cash");
  const [received, setReceived] = React.useState<string>("");
  const [lastPaid, setLastPaid] = React.useState<number | null>(null);
  const [shiftDialog, setShiftDialog] = React.useState<"cash-in" | "cash-out" | "close" | null>(null);
  const [shiftAmount, setShiftAmount] = React.useState("");
  const [shiftNote, setShiftNote] = React.useState("");
  const [shiftMessage, setShiftMessage] = React.useState<string | null>(null);

  const filtered = products.filter(
    (p) =>
      (category === "All" || p.categoryName === category) &&
      p.name.toLowerCase().includes(query.toLowerCase())
  );

  function addToCart(productId: string) {
    const p = products.find((x) => x.id === productId)!;
    setCart((c) => {
      const existing = c.find((l) => l.productId === productId);
      if (existing) return c.map((l) => (l.productId === productId ? { ...l, quantity: l.quantity + 1 } : l));
      return [...c, { productId, name: p.name, sku: p.sku, price: p.price, quantity: 1, discount: 0 }];
    });
  }

  function setQty(productId: string, qty: number) {
    setCart((c) => (qty <= 0 ? c.filter((l) => l.productId !== productId) : c.map((l) => (l.productId === productId ? { ...l, quantity: qty } : l))));
  }

  const subtotal = cart.reduce((s, l) => s + l.price * l.quantity - l.discount, 0);
  const tax = subtotal * 0.15;
  const total = subtotal + tax;
  const change = Math.max(0, (Number(received) || 0) - total);

  function completeSale() {
    const receivedNum = Number(received) || total;
    salesStore.add({
      receiptNo: `RCP-2026-${String(50000 + salesStore.get().length)}`,
      at: new Date().toISOString(),
      customerName: "Walk-in Customer",
      staffName: "Demo Owner",
      branchName: "Main Branch",
      channel: "in-store",
      items: cart.reduce((s, l) => s + l.quantity, 0),
      total,
      method: payMethods.find((m) => m.value === payMethod)?.label ?? "Cash",
      status: "completed",
    });
    setCart([]);
    setPayOpen(false);
    setReceived("");
    setLastPaid(total);
    setTimeout(() => setLastPaid(null), 4000);
  }

  function handleShiftAction() {
    if (!shiftDialog) return;
    const amount = Number(shiftAmount) || 0;
    if (shiftDialog === "cash-in") setShiftMessage(`Cash in ${formatCurrency(amount)} recorded${shiftNote ? ` — ${shiftNote}` : ""}.`);
    if (shiftDialog === "cash-out") setShiftMessage(`Cash out ${formatCurrency(amount)} recorded${shiftNote ? ` — ${shiftNote}` : ""}.`);
    if (shiftDialog === "close") setShiftMessage(`Shift closed. Counted ${formatCurrency(amount)}.`);
    setShiftDialog(null);
    setShiftAmount("");
    setShiftNote("");
    setTimeout(() => setShiftMessage(null), 5000);
  }

  return (
    <div className="grid h-[calc(100svh-7.5rem)] grid-cols-1 gap-4 lg:grid-cols-[1fr_380px]">
      {/* Products */}
      <div className="flex min-h-0 flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-48">
            <SearchIcon className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search products or scan barcode…"
              className="pl-9"
            />
          </div>
          <Button variant="outline">
            <ScanBarcodeIcon />
            Scan
          </Button>
        </div>
        <div className="no-scrollbar flex gap-1.5 overflow-x-auto pb-0.5">
          {categoryNames.map((c) => (
            <button
              key={c}
              onClick={() => setCategory(c)}
              className={cn(
                "shrink-0 rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                category === c
                  ? "border-primary bg-primary text-primary-foreground"
                  : "bg-card text-muted-foreground hover:text-foreground"
              )}
            >
              {c}
            </button>
          ))}
        </div>
        <div className="grid min-h-0 flex-1 grid-cols-2 content-start gap-3 overflow-y-auto pb-2 sm:grid-cols-3 xl:grid-cols-4">
          {filtered.map((p) => (
            <button
              key={p.id}
              onClick={() => addToCart(p.id)}
              className="group flex flex-col rounded-xl border bg-card p-3 text-left transition-all hover:border-primary hover:shadow-sm"
            >
              <div className="mb-2 grid h-20 place-items-center rounded-lg bg-muted text-muted-foreground">
                <ShoppingBagIcon className="size-7" />
              </div>
              <span className="line-clamp-2 min-h-9 text-sm font-medium leading-tight">{p.name}</span>
              <span className="mt-1 text-[11px] text-muted-foreground">{p.sku}</span>
              <span className="mt-1.5 flex items-center justify-between">
                <span className="text-sm font-semibold tabular-nums">{formatCurrency(p.price)}</span>
                {p.stock <= p.reorderPoint && (
                  <Badge variant={p.stock === 0 ? "destructive" : "warning"} className="text-[10px]">
                    {p.stock === 0 ? "Out" : `${p.stock} left`}
                  </Badge>
                )}
              </span>
            </button>
          ))}
          {filtered.length === 0 && (
            <div className="col-span-full py-16 text-center text-sm text-muted-foreground">
              No products match your search.
            </div>
          )}
        </div>
      </div>

      {/* Cart */}
      <Card className="flex h-full flex-col gap-0 py-0">
        <CardHeader className="flex flex-row items-center justify-between space-y-0 border-b py-3.5">
          <CardTitle className="flex items-center gap-2 text-base">
            <ShoppingBagIcon className="size-4" />
            Current sale
          </CardTitle>
          <div className="flex items-center gap-1">
            <DropdownMenu>
              <DropdownMenuTrigger
                render={<Button variant="ghost" size="sm" className="text-muted-foreground" />}
              >
                <VaultIcon className="size-3.5" />
                Shift
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={() => setShiftDialog("cash-in")}>
                  <ArrowDownToLineIcon />
                  Cash in
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => setShiftDialog("cash-out")}>
                  <ArrowUpFromLineIcon />
                  Cash out
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => setShiftDialog("close")}>
                  <LockKeyholeIcon />
                  Close shift
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <Button
              variant="ghost"
              size="sm"
              className="text-muted-foreground"
              disabled={cart.length === 0}
              onClick={() => {
                setHeld((h) => h + 1);
                setCart([]);
              }}
            >
              Hold
            </Button>
          </div>
        </CardHeader>
        <CardContent className="min-h-0 flex-1 overflow-y-auto p-0">
          {cart.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 py-10 text-center text-muted-foreground">
              <ShoppingBagIcon className="size-8 opacity-40" />
              <p className="text-sm">Cart is empty. Tap a product to add it.</p>
              {held > 0 && (
                <Badge variant="secondary" className="text-xs">
                  {held} held order{held > 1 ? "s" : ""}
                </Badge>
              )}
            </div>
          ) : (
            <ul className="divide-y">
              {cart.map((l) => (
                <li key={l.productId} className="flex items-start gap-2 px-4 py-2.5">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">{l.name}</div>
                    <div className="text-xs text-muted-foreground tabular-nums">
                      {formatCurrency(l.price)} × {l.quantity}
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <Button variant="outline" size="icon" className="size-6" onClick={() => setQty(l.productId, l.quantity - 1)}>
                      <MinusIcon className="size-3" />
                    </Button>
                    <span className="w-6 text-center text-sm tabular-nums">{l.quantity}</span>
                    <Button variant="outline" size="icon" className="size-6" onClick={() => setQty(l.productId, l.quantity + 1)}>
                      <PlusIcon className="size-3" />
                    </Button>
                  </div>
                  <span className="w-16 text-right text-sm font-medium tabular-nums">
                    {formatCurrency(l.price * l.quantity - l.discount)}
                  </span>
                  <Button variant="ghost" size="icon" className="size-6 text-muted-foreground" onClick={() => setQty(l.productId, 0)}>
                    <XIcon className="size-3.5" />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
        <CardFooter className="flex-col gap-2 border-t p-4">
          <div className="w-full space-y-1 text-sm">
            <div className="flex justify-between text-muted-foreground">
              <span>Subtotal</span>
              <span className="tabular-nums">{formatCurrency(subtotal)}</span>
            </div>
            <div className="flex justify-between text-muted-foreground">
              <span>Tax (15%)</span>
              <span className="tabular-nums">{formatCurrency(tax)}</span>
            </div>
            <Separator className="my-1.5" />
            <div className="flex justify-between text-base font-semibold">
              <span>Total</span>
              <span className="tabular-nums">{formatCurrency(total)}</span>
            </div>
          </div>
          <div className="grid w-full grid-cols-3 gap-1.5 pt-1">
            {payMethods.map((m) => (
              <Button key={m.value} variant="outline" size="sm" disabled={cart.length === 0}
                onClick={() => { setPayMethod(m.value); setPayOpen(true); setReceived(total.toFixed(2)); }}>
                {m.label}
              </Button>
            ))}
          </div>
          <Button className="w-full" size="lg" disabled={cart.length === 0} onClick={() => { setPayMethod("cash"); setPayOpen(true); setReceived(total.toFixed(2)); }}>
            Charge {formatCurrency(total)}
          </Button>
          <Button variant="ghost" size="sm" className="text-destructive" disabled={cart.length === 0} onClick={() => setCart([])}>
            <Trash2Icon className="size-3.5" />
            Clear sale
          </Button>
        </CardFooter>
      </Card>

      {/* Payment dialog */}
      <Dialog open={payOpen} onOpenChange={setPayOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Take payment</DialogTitle>
            <DialogDescription>Charge {formatCurrency(total)} · {payMethods.find((m) => m.value === payMethod)?.label}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            <div className="grid grid-cols-3 gap-1.5">
              {payMethods.map((m) => (
                <button
                  key={m.value}
                  onClick={() => setPayMethod(m.value)}
                  className={cn(
                    "rounded-lg border px-3 py-2 text-sm font-medium transition-colors",
                    payMethod === m.value ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:border-primary/60"
                  )}
                >
                  {m.label}
                </button>
              ))}
            </div>
            <label className="grid gap-1.5">
              <span className="text-sm font-medium">Amount received</span>
              <Input
                type="number"
                step="0.01"
                value={received}
                onChange={(e) => setReceived(e.target.value)}
                className="text-lg tabular-nums"
              />
            </label>
            <div className="flex items-center justify-between rounded-lg border bg-muted/40 px-3 py-2 text-sm">
              <span className="text-muted-foreground">Change due</span>
              <span className="font-semibold tabular-nums">{formatCurrency(change)}</span>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPayOpen(false)}>Cancel</Button>
            <Button onClick={completeSale} disabled={(Number(received) || 0) < total && payMethod === "cash"}>
              Complete sale
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Shift dialogs */}
      <Dialog open={shiftDialog !== null} onOpenChange={(o) => !o && setShiftDialog(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>
              {shiftDialog === "cash-in" ? "Cash in" : shiftDialog === "cash-out" ? "Cash out" : "Close shift"}
            </DialogTitle>
            <DialogDescription>
              {shiftDialog === "close"
                ? "Count the drawer, then close your shift."
                : shiftDialog === "cash-in"
                  ? "Put money into the drawer."
                  : "Take money out of the drawer."}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            <label className="grid gap-1.5">
              <span className="text-sm font-medium">
                {shiftDialog === "close" ? "Counted cash" : "Amount"}
              </span>
              <Input type="number" step="0.01" value={shiftAmount} onChange={(e) => setShiftAmount(e.target.value)} className="tabular-nums" />
            </label>
            {shiftDialog !== "close" && (
              <label className="grid gap-1.5">
                <span className="text-sm font-medium">Note</span>
                <Input value={shiftNote} onChange={(e) => setShiftNote(e.target.value)} placeholder="optional" />
              </label>
            )}
            {shiftDialog === "close" && (
              <div className="rounded-lg border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                Expected cash: {formatCurrency(200 + 8430.5)} (Main Branch · Register 1)
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShiftDialog(null)}>Cancel</Button>
            <Button onClick={handleShiftAction}>
              {shiftDialog === "close" ? "Close shift" : "Record"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Sale + shift confirmations */}
      {lastPaid !== null && (
        <div className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-full bg-emerald-600 px-4 py-2 text-sm font-medium text-white shadow-lg">
          Sale paid · {formatCurrency(lastPaid)}
        </div>
      )}
      {shiftMessage && (
        <div className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-full bg-primary px-4 py-2 text-sm font-medium text-white shadow-lg">
          {shiftMessage}
        </div>
      )}
    </div>
  );
}
