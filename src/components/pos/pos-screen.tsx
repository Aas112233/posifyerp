"use client";

import * as React from "react";
import Link from "next/link";
import {
  ChevronDownIcon,
  MinusIcon,
  PlusIcon,
  ScanBarcodeIcon,
  SearchIcon,
  ShoppingBagIcon,
  Trash2Icon,
  UserRoundIcon,
  XIcon,
  VaultIcon,
  ArrowDownToLineIcon,
  ArrowUpFromLineIcon,
  LockKeyholeIcon,
  MaximizeIcon,
  MinimizeIcon,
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
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { customersStore, paymentTypesStore, productsStore, registersStore, salesStore } from "@/lib/data/collections";
import { defaultPaymentType } from "@/lib/data/payment-types";
import { documentSettings } from "@/lib/data/documents";
import { issueDocument, printPath, roundToIncrement } from "@/lib/data/printing";
import {
  closeShift,
  defaultCashierFor,
  discountCeiling,
  expectedCash,
  findSession,
  needsCustomer,
  nextReceiptNumber,
  openShift,
  posTerminalsStore,
  recordCashMove,
  recordCashSale,
  staffAllowedOn,
} from "@/lib/data/pos";
import { useCollection } from "@/lib/data/store";
import type { CartLine, PosTerminal } from "@/types";
import { formatCurrency } from "@/lib/utils";
import { cn } from "@/lib/utils";
import { useFullScreen } from "@/hooks/use-fullscreen";

/** Why the counter will not take money, in the words a cashier can act on. */
type Blocker = { label: string; hint: string } | null;

export function PosScreen() {
  const products = useCollection(productsStore);
  const customers = useCollection(customersStore);
  const tills = useCollection(posTerminalsStore);
  // Subscribed, because whether the drawer is open decides whether selling is
  // allowed at all: opening a shift has to unlock the counter on the spot.
  const sessions = useCollection(registersStore);

  const [query, setQuery] = React.useState("");
  const [category, setCategory] = React.useState("All");
  const [cart, setCart] = React.useState<CartLine[]>([]);
  const [held, setHeld] = React.useState(0);
  const [payOpen, setPayOpen] = React.useState(false);
  const [customerOpen, setCustomerOpen] = React.useState(false);
  const [customerName, setCustomerName] = React.useState("");
  const [tillId, setTillId] = React.useState("");
  const [cashier, setCashier] = React.useState("");
  // Tender list is the Payment types module, filtered to what is active and
  // allowed at the register, so a type created there reaches the keypad without a
  // code change. A line holds the type's own name — the same string a sale row
  // stores — so the till, the sales list and the delete protection agree.
  const paymentTypes = useCollection(paymentTypesStore);
  const payMethods = React.useMemo(
    () => paymentTypes.filter((m) => m.active && m.atTill && m.atSale),
    [paymentTypes],
  );
  const [payMethod, setPayMethod] = React.useState<string>(
    () => defaultPaymentType({ atTill: true, usage: "sale" })?.value ?? "",
  );
  const activeMethod =
    payMethods.find((m) => m.name === payMethod) ??
    payMethods.find((m) => m.defaultSale) ??
    payMethods[0];
  // Only cash has a drawer to physically balance, so that is the one tender where
  // the till refuses to complete until enough has been handed over.
  const isCashTender = activeMethod?.kind === "Cash";
  const [received, setReceived] = React.useState<string>("");
  const [lastPaid, setLastPaid] = React.useState<number | null>(null);
  const [shiftDialog, setShiftDialog] = React.useState<"open" | "cash-in" | "cash-out" | "close" | null>(null);
  const [shiftAmount, setShiftAmount] = React.useState("");
  const [shiftNote, setShiftNote] = React.useState("");
  const [shiftMessage, setShiftMessage] = React.useState<string | null>(null);
  const fullScreen = useFullScreen();

  // The counter this screen is standing behind. Falls back to the first live till,
  // so deleting or disabling the picked one cannot leave the till rule-less.
  const till: PosTerminal | undefined =
    tills.find((t) => t.id === tillId && t.active) ?? tills.find((t) => t.active);

  // The crew list the till offers is exactly who POS setup assigned to this counter.
  const allowedCashiers = till ? staffAllowedOn(till) : [];
  const cashierName = allowedCashiers.some((s) => s.name === cashier)
    ? cashier
    : till
      ? defaultCashierFor(till)
      : "";

  const session = till ? findSession(sessions, till) : undefined;

  const saleable = products.filter((p) => p.status === "active" && p.saleable !== false);
  const categoryNames = ["All", ...Array.from(new Set(saleable.map((p) => p.categoryName)))];
  const filtered = saleable.filter(
    (p) =>
      (category === "All" || p.categoryName === category) &&
      (p.name.toLowerCase().includes(query.toLowerCase()) ||
        p.sku.toLowerCase().includes(query.toLowerCase()) ||
        p.barcode.toLowerCase().includes(query.toLowerCase())),
  );

  /** Stock on hand, unless the till is allowed to sell past it. */
  function canAddMore(productId: string, goingIn: number) {
    if (!till || till.allowNegativeStock) return true;
    const p = products.find((x) => x.id === productId);
    const inCart = cart.find((l) => l.productId === productId)?.quantity ?? 0;
    return inCart + goingIn <= (p?.stock ?? 0);
  }

  function addToCart(productId: string) {
    if (!till) return;
    const p = products.find((x) => x.id === productId);
    if (!p) return;
    if (!canAddMore(productId, 1)) {
      setShiftMessage(`${p.name}: ${p.stock} on hand — this till cannot sell past stock.`);
      setTimeout(() => setShiftMessage(null), 4000);
      return;
    }
    setCart((c) => {
      const existing = c.find((l) => l.productId === productId);
      if (existing) return c.map((l) => (l.productId === productId ? { ...l, quantity: l.quantity + 1 } : l));
      return [...c, { productId, name: p.name, sku: p.sku, price: p.price, quantity: 1, discount: 0 }];
    });
    // A barcode gun types a code and hits Enter; leaving the last code in the box
    // would make the next scan a search for the previous one.
    if (till.clearSearchAfterAdd) setQuery("");
  }

  function setQty(productId: string, qty: number) {
    if (qty > 0 && !canAddMore(productId, qty - (cart.find((l) => l.productId === productId)?.quantity ?? 0))) {
      const p = products.find((x) => x.id === productId);
      setShiftMessage(`${p?.name}: only ${p?.stock} on hand.`);
      setTimeout(() => setShiftMessage(null), 4000);
      return;
    }
    setCart((c) => (qty <= 0 ? c.filter((l) => l.productId !== productId) : c.map((l) => (l.productId === productId ? { ...l, quantity: qty } : l))));
  }

  /**
   * A line discount is refused past the till's ceiling rather than silently
   * allowed: the cashier sees the cap instead of finding out at the drawer count.
   */
  function setDiscount(productId: string, value: number) {
    if (!till?.allowDiscount) return;
    const line = cart.find((l) => l.productId === productId);
    if (!line) return;
    const ceiling = discountCeiling(till, line.price * line.quantity);
    const next = Math.max(0, Math.min(Number.isFinite(value) ? value : 0, ceiling));
    if (value > ceiling) {
      setShiftMessage(`Discount capped at ${till.maxDiscountPercent}% of the line.`);
      setTimeout(() => setShiftMessage(null), 4000);
    }
    setCart((c) => c.map((l) => (l.productId === productId ? { ...l, discount: next } : l)));
  }

  function setPrice(productId: string, value: number) {
    if (!till?.allowPriceChange) return;
    setCart((c) => c.map((l) => (l.productId === productId ? { ...l, price: Math.max(0, value || 0) } : l)));
  }

  // Tax rate, rounding and the till's own identity come from POS setup, so the
  // counter can be reconfigured without editing this screen.
  const subtotal = cart.reduce((s, l) => s + l.price * l.quantity - l.discount, 0);
  const lineDiscount = cart.reduce((s, l) => s + l.discount, 0);
  const gross = subtotal + lineDiscount;
  const tax = subtotal * ((till?.taxRate ?? 0) / 100);
  const total = till ? roundToIncrement(subtotal + tax, till.roundingIncrement) : 0;
  const change = Math.max(0, (Number(received) || 0) - total);
  const customerRequired = till ? needsCustomer(till, total) : false;
  const effectiveCustomer = customerName || till?.defaultCustomerName || "Walk-in Customer";

  // One place decides whether money may be taken, so every CTA agrees on it.
  const blocker: Blocker =
    !till
      ? { label: "No till enabled", hint: "Enable a counter on POS setup." }
      : cart.length === 0
        ? null
        : till.requireShift && session?.status !== "open"
          ? { label: "Shift not opened", hint: "Count the float in from the Shift menu before selling." }
          : customerRequired && !customerName
            ? { label: "Customer required", hint: "Attach a customer to this sale." }
            : null;

  function completeSale() {
    if (!till || blocker || cart.length === 0) return;
    const receivedNum = Number(received) || total;
    // Number and names come from the till's own settings: the receipt sequence
    // belongs to this register, not to a global counter.
    const receiptNo = nextReceiptNumber(till.id);
    salesStore.add({
      receiptNo,
      at: new Date().toISOString(),
      customerName: effectiveCustomer,
      staffName: cashierName,
      branchName: till.branchName,
      channel: "in-store",
      items: cart.reduce((s, l) => s + l.quantity, 0),
      total,
      method: activeMethod?.name ?? "Cash",
      status: "completed",
      // The maths a sale was priced with, so the sales list and a later credit
      // note can show how the total was reached. `subtotal` is the gross of the
      // lines and `lineDiscount` what came off them — the same convention the
      // invoicing forms use, so the two never double-count a discount.
      subtotal: gross,
      discount: 0,
      lineDiscount,
      taxRate: till.taxRate,
      tax,
    });
    // A cash tender physically lands in this till's drawer, so the amount the next
    // count is checked against moves with it.
    if (isCashTender) recordCashSale(till, total);
    // Issue the printable receipt before the cart is cleared. It stores its own
    // lines, prices and footer text, so a price or policy change afterwards cannot
    // rewrite a receipt that has already left the counter.
    const doc = issueDocument({
      kind: "pos-receipt",
      number: receiptNo,
      sourceId: receiptNo,
      terminalId: till.id,
      branchName: till.branchName,
      partyName: effectiveCustomer,
      lines: cart.map((l) => ({
        description: l.name,
        sku: l.sku,
        quantity: l.quantity,
        price: l.price,
        discount: l.discount,
        total: l.price * l.quantity - l.discount,
      })),
      subtotal: gross,
      discount: lineDiscount,
      taxLabel: documentSettings().taxLabel,
      taxRate: till.taxRate,
      tax,
      total,
      paid: receivedNum,
      change,
      method: activeMethod?.name ?? "Cash",
      cashierName,
    });
    // Same task as the click, so the browser still allows the print window.
    if (till.printOnSale) window.open(printPath(doc.id), "_blank", "noopener");
    setCart([]);
    setPayOpen(false);
    setReceived("");
    setCustomerName("");
    setLastPaid(total);
    setTimeout(() => setLastPaid(null), 4000);
  }

  function handleShiftAction() {
    if (!till || !shiftDialog) return;
    const amount = Number(shiftAmount) || 0;
    if (shiftDialog === "open") {
      // Whatever was actually counted, not the configured figure: that is what the
      // close will be reconciled against.
      const opened = openShift(till, cashierName, amount > 0 ? amount : till.openingCash);
      setShiftMessage(`Shift open on ${till.name} · ${formatCurrency(opened.float)} float counted in.`);
    }
    if (shiftDialog === "cash-in" || shiftDialog === "cash-out") {
      const done = recordCashMove(till, shiftDialog === "cash-in" ? "in" : "out", amount, shiftNote);
      setShiftMessage(
        done
          ? `${shiftDialog === "cash-in" ? "Cash in" : "Cash out"} ${formatCurrency(amount)} logged${shiftNote ? ` — ${shiftNote}` : ""}.`
          : "Nothing is logged until the drawer has been opened.",
      );
    }
    if (shiftDialog === "close") {
      const variance = closeShift(till, amount);
      setShiftMessage(
        variance === null
          ? "This till has no drawer to close."
          : `Shift closed · counted ${formatCurrency(amount)}, ${
              variance === 0 ? "drawer correct" : `${variance > 0 ? "over" : "short"} by ${formatCurrency(Math.abs(variance))}`
            }.`,
      );
    }
    setShiftDialog(null);
    setShiftAmount("");
    setShiftNote("");
    setTimeout(() => setShiftMessage(null), 6000);
  }

  // A till is not a fallback here: without an enabled counter there is no tax rate,
  // no drawer and no receipt sequence, so the screen says so instead of guessing.
  if (!till) {
    return (
      <Card className="mx-auto max-w-md gap-4 py-8 text-center">
        <CardContent className="flex flex-col items-center gap-3">
          <VaultIcon className="size-8 text-muted-foreground" />
          <div>
            <CardTitle className="text-base">No till is enabled</CardTitle>
            <p className="mt-1 text-sm text-muted-foreground">
              POS setup holds the counters. Enable one, or create the counter this shop needs, then come back here.
            </p>
          </div>
        </CardContent>
        <CardFooter className="justify-center">
          <Button render={<Link href="/pos/setup" />}>Open POS setup</Button>
        </CardFooter>
      </Card>
    );
  }

  return (
    <div
      className={cn(
        "grid grid-cols-1 gap-4 lg:grid-cols-[1fr_380px]",
        // Full screen pins to the viewport so it covers the sidebar and header
        // whatever the shell's offsets and max-w-[1680px] clamp are doing.
        fullScreen.active
          ? "fixed inset-0 z-30 h-svh overflow-hidden bg-background p-4"
          : "h-[calc(100svh-7.5rem)]",
      )}
    >
      {/* Products */}
      <div className="flex min-h-0 flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-48">
            <SearchIcon className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                // A barcode gun sends the code then Enter, which would otherwise just
                // filter the grid. This is what makes the search box a scanner.
                if (e.key !== "Enter" || !till.enterAddsFirst || filtered.length === 0) return;
                e.preventDefault();
                addToCart(filtered[0].id);
              }}
              placeholder={till.enterAddsFirst ? "Scan or search name, SKU, barcode…" : "Search products…"}
              className="pl-9"
            />
          </div>
          <Button variant="outline">
            <ScanBarcodeIcon />
            Scan
          </Button>

          {/* Which counter this screen is standing behind. */}
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="outline" />}>
              <VaultIcon />
              {till.name}
              <ChevronDownIcon />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuLabel>Tills at this business</DropdownMenuLabel>
              {tills
                .filter((t) => t.active)
                .map((t) => (
                  <DropdownMenuItem key={t.id} onClick={() => setTillId(t.id)}>
                    {t.name}
                    <span className="text-xs text-muted-foreground">{t.branchName}</span>
                  </DropdownMenuItem>
                ))}
            </DropdownMenuContent>
          </DropdownMenu>

          {/* Who is taking the money: only the crew assigned to this counter. */}
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="outline" />}>
              <UserRoundIcon />
              {cashierName || "No cashier"}
              <ChevronDownIcon />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuLabel>Assigned to {till.name}</DropdownMenuLabel>
              {allowedCashiers.map((s) => (
                <DropdownMenuItem key={s.id} onClick={() => setCashier(s.name)}>
                  {s.name}
                  <span className="text-xs text-muted-foreground">{s.role}</span>
                </DropdownMenuItem>
              ))}
              {allowedCashiers.length === 0 && (
                <DropdownMenuItem disabled>No active staff assigned</DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>

          <Button
            variant={fullScreen.active ? "default" : "outline"}
            onClick={fullScreen.toggle}
            aria-pressed={fullScreen.active}
            title={fullScreen.active ? "Exit full screen" : "Full screen"}
          >
            {fullScreen.active ? <MinimizeIcon /> : <MaximizeIcon />}
            {fullScreen.active ? "Exit full screen" : "Full screen"}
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
            {till.name}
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
                {session?.status === "open" ? (
                  <>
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
                  </>
                ) : (
                  <DropdownMenuItem onClick={() => setShiftDialog("open")}>
                    <ArrowDownToLineIcon />
                    Open shift · {formatCurrency(till.openingCash)} float
                  </DropdownMenuItem>
                )}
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
              {cart.map((l, i) => {
                const stock = products.find((p) => p.id === l.productId)?.stock ?? 0;
                return (
                  <li key={l.productId} className="px-3 py-2">
                    <div className="flex items-start gap-2">
                      <span className="w-4 shrink-0 text-right text-[11px] tabular-nums text-muted-foreground">
                        {i + 1}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium">{l.name}</div>
                        <div className="text-[11px] text-muted-foreground">
                          {l.sku}
                          {!till.allowNegativeStock && ` · ${stock} on hand`}
                        </div>
                      </div>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-6 text-muted-foreground"
                        onClick={() => setQty(l.productId, 0)}
                      >
                        <XIcon className="size-3.5" />
                      </Button>
                    </div>
                    <div className="mt-1.5 flex items-center gap-2 pl-6">
                      {till.allowPriceChange ? (
                        <label className="flex items-center gap-1 text-xs text-muted-foreground">
                          Price
                          <Input
                            type="number"
                            step="0.01"
                            value={l.price}
                            onChange={(e) => setPrice(l.productId, Number(e.target.value))}
                            className="h-7 w-20 text-right text-sm tabular-nums"
                          />
                        </label>
                      ) : (
                        <span className="text-xs text-muted-foreground tabular-nums">
                          {formatCurrency(l.price)} each
                        </span>
                      )}
                      <div className="ml-auto flex items-center gap-1">
                        <Button variant="outline" size="icon" className="size-6" onClick={() => setQty(l.productId, l.quantity - 1)}>
                          <MinusIcon className="size-3" />
                        </Button>
                        <span className="w-6 text-center text-sm tabular-nums">{l.quantity}</span>
                        <Button variant="outline" size="icon" className="size-6" onClick={() => setQty(l.productId, l.quantity + 1)}>
                          <PlusIcon className="size-3" />
                        </Button>
                      </div>
                      {till.allowDiscount && (
                        <Input
                          type="number"
                          step="0.01"
                          min="0"
                          value={l.discount || ""}
                          placeholder="Disc"
                          onChange={(e) => setDiscount(l.productId, Number(e.target.value))}
                          className="h-7 w-16 text-right text-sm tabular-nums"
                          title={`Up to ${till.maxDiscountPercent}% of this line`}
                        />
                      )}
                      <span className="w-16 text-right text-sm font-medium tabular-nums">
                        {formatCurrency(l.price * l.quantity - l.discount)}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
        <CardFooter className="flex-col gap-2 border-t p-4">
          {/* Attaching a customer is what makes a credit sale and a return possible,
              and on some tills it is not optional. */}
          <Button
            variant="outline"
            size="sm"
            className="w-full justify-start"
            onClick={() => setCustomerOpen(true)}
          >
            <UserRoundIcon />
            <span className="truncate">{effectiveCustomer}</span>
            {customerRequired && !customerName && (
              <Badge variant="warning" className="ml-auto text-[10px]">Required</Badge>
            )}
          </Button>
          <div className="w-full space-y-1 text-sm">
            <div className="flex justify-between text-muted-foreground">
              <span>Subtotal</span>
              <span className="tabular-nums">{formatCurrency(gross)}</span>
            </div>
            {lineDiscount > 0 && (
              <div className="flex justify-between text-muted-foreground">
                <span>Discount</span>
                <span className="tabular-nums">-{formatCurrency(lineDiscount)}</span>
              </div>
            )}
            <div className="flex justify-between text-muted-foreground">
              <span>{documentSettings().taxLabel} ({till.taxRate}%)</span>
              <span className="tabular-nums">{formatCurrency(tax)}</span>
            </div>
            <Separator className="my-1.5" />
            <div className="flex justify-between text-base font-semibold">
              <span>Total</span>
              <span className="tabular-nums">{formatCurrency(total)}</span>
            </div>
          </div>
          {blocker && (
            <p className="w-full rounded-lg bg-warning/10 px-3 py-2 text-xs text-warning-foreground">
              {blocker.label} — {blocker.hint}
            </p>
          )}
          <div className="grid w-full grid-cols-3 gap-1.5 pt-1">
            {payMethods.map((m) => (
              <Button key={m.id} variant="outline" size="sm" disabled={cart.length === 0 || Boolean(blocker)}
                onClick={() => { setPayMethod(m.name); setPayOpen(true); setReceived(total.toFixed(2)); }}>
                {m.name}
              </Button>
            ))}
          </div>
          <Button className="w-full" size="lg" disabled={cart.length === 0 || Boolean(blocker)} onClick={() => { setPayMethod(activeMethod?.name ?? ""); setPayOpen(true); setReceived(total.toFixed(2)); }}>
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
            <DialogDescription>
              Charge {formatCurrency(total)} · {activeMethod?.name} · {till.name}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            <div className="grid grid-cols-3 gap-1.5">
              {payMethods.map((m) => (
                <button
                  key={m.id}
                  onClick={() => setPayMethod(m.name)}
                  className={cn(
                    "rounded-lg border px-3 py-2 text-sm font-medium transition-colors",
                    activeMethod?.name === m.name ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:border-primary/60"
                  )}
                >
                  {m.name}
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
            {/* Shortcut tendering, straight from POS setup: what a shop puts here
                is its own choice (100/200/500 vs 5/10/20). */}
            {till.quickAmounts.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {till.quickAmounts.map((amount) => (
                  <Button
                    key={amount}
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setReceived(String((Number(received) || 0) + amount))}
                  >
                    +{formatCurrency(amount)}
                  </Button>
                ))}
              </div>
            )}
            <Button onClick={completeSale} disabled={(Number(received) || 0) < total && isCashTender}>
              Complete sale
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Who is buying. Searched by name or phone: at a counter nobody scrolls a list. */}
      <Dialog open={customerOpen} onOpenChange={setCustomerOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Attach a customer</DialogTitle>
            <DialogDescription>
              The sale is booked to them, and a return can be honoured without the receipt.
            </DialogDescription>
          </DialogHeader>
          <CustomerPicker
            customers={customers}
            onPick={(name) => {
              setCustomerName(name);
              setCustomerOpen(false);
            }}
            onCashSale={() => {
              setCustomerName("");
              setCustomerOpen(false);
            }}
            fallback={till.defaultCustomerName}
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setCustomerOpen(false)}>Cancel</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Shift dialogs */}
      <Dialog open={shiftDialog !== null} onOpenChange={(o) => !o && setShiftDialog(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>
              {shiftDialog === "open" ? "Open shift" : shiftDialog === "cash-in" ? "Cash in" : shiftDialog === "cash-out" ? "Cash out" : "Close shift"}
            </DialogTitle>
            <DialogDescription>
              {shiftDialog === "open"
                ? `Lay in ${formatCurrency(till.openingCash)} and start taking money on ${till.name}.`
                : shiftDialog === "close"
                  ? "Count the drawer, then close your shift."
                  : shiftDialog === "cash-in"
                    ? "Put money into the drawer."
                    : "Take money out of the drawer."}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            <label className="grid gap-1.5">
              <span className="text-sm font-medium">
                {shiftDialog === "close" ? "Counted cash" : shiftDialog === "open" ? "Float counted in" : "Amount"}
              </span>
              <Input
                type="number"
                step="0.01"
                value={shiftDialog === "open" && shiftAmount === "" ? till.openingCash : shiftAmount}
                onChange={(e) => setShiftAmount(e.target.value)}
                className="tabular-nums"
              />
            </label>
            {(shiftDialog === "cash-in" || shiftDialog === "cash-out") && (
              <label className="grid gap-1.5">
                <span className="text-sm font-medium">Reason</span>
                <Input value={shiftNote} onChange={(e) => setShiftNote(e.target.value)} placeholder="e.g. change for a customer" />
              </label>
            )}
            {shiftDialog === "close" && (
              <div className="rounded-lg border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                Expected cash: {formatCurrency(session ? expectedCash(session) : till.openingCash)} ({till.branchName} · {till.name})
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShiftDialog(null)}>Cancel</Button>
            <Button onClick={handleShiftAction}>
              {shiftDialog === "close" ? "Close shift" : shiftDialog === "open" ? "Open shift" : "Record"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Sale + shift confirmations */}
      {lastPaid !== null && (
        <div className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-full bg-emerald-600 px-4 py-2 text-sm font-medium text-white shadow-lg">
          Sale paid · {formatCurrency(lastPaid)} · {till.name} · {cashierName}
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

/**
 * Name or phone search over the customer list. The list is deliberately short —
 * a cashier picks from a handful of matches, they do not browse the book.
 */
function CustomerPicker({
  customers,
  onPick,
  onCashSale,
  fallback,
}: {
  customers: { id: string; name: string; phone: string; groupName: string }[];
  onPick: (name: string) => void;
  onCashSale: () => void;
  fallback: string;
}) {
  // Its own box, not the product search: a cashier who just scanned a barcode is
  // not looking for a customer called "milk".
  const [query, setQuery] = React.useState("");
  const q = query.trim().toLowerCase();
  const matches = (q ? customers.filter((c) => c.name.toLowerCase().includes(q) || c.phone.includes(q)) : customers).slice(0, 8);
  return (
    <div className="grid gap-2">
      <div className="relative">
        <SearchIcon className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Name or phone…" className="pl-9" />
      </div>
      <div className="max-h-64 overflow-y-auto rounded-lg border">
        {matches.map((c) => (
          <button
            key={c.id}
            onClick={() => onPick(c.name)}
            className="flex w-full items-center justify-between gap-2 border-b px-3 py-2 text-left text-sm last:border-b-0 hover:bg-muted/60"
          >
            <span>{c.name}</span>
            <span className="text-xs text-muted-foreground">{c.phone} · {c.groupName}</span>
          </button>
        ))}
        {matches.length === 0 && (
          <p className="px-3 py-6 text-center text-sm text-muted-foreground">Nobody matches “{query}”.</p>
        )}
      </div>
      <Button variant="ghost" size="sm" className="justify-start text-muted-foreground" onClick={onCashSale}>
        Cash sale · {fallback}
      </Button>
    </div>
  );
}
