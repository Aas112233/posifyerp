"use client";

// The counter itself. Everything a sale touches is decided here and written by
// lib/data/pos.ts: the total, the stock, the drawer, the receipt number and the
// audit entry. This file only renders, guards and asks.
//
// The guards are the point. A till that will take money it cannot account for is
// worse than a till that refuses: no shift open, a customer the rule demands, a
// counter whose configuration is broken, a quantity past what the branch holds.
// Each one blocks with a sentence the cashier can act on.

import * as React from "react";
import Link from "next/link";
import {
  AlertTriangleIcon,
  ChevronDownIcon,
  KeyRoundIcon,
  LockKeyholeIcon,
  MaximizeIcon,
  MinimizeIcon,
  MinusIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  ScanBarcodeIcon,  SearchIcon,
  ShoppingBagIcon,
  Trash2Icon,
  Undo2Icon,
  UserRoundIcon,
  VaultIcon,
  XIcon,
  ArrowDownToLineIcon,
  ArrowUpFromLineIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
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
import {
  branchesStore,
  customersStore,
  paymentTypesStore,
  productsStore,
  registersStore,
  salesStore,
  stockStore,
} from "@/lib/data/collections";
import { documentSettings } from "@/lib/data/documents";
import { issueDocument, printPath } from "@/lib/data/printing";
import {
  cashOutNeedsApproval,
  closeShift,
  defaultCashierFor,
  discountCeiling,
  discardHold,
  expectedCash,
  holdCart,
  holdsOf,
  isTerminalReady,
  lastSessionOf,
  logPosEvent,
  needsCustomer,
  nextReceiptNumber,
  openSessionOf,
  openShift,
  posHoldsStore,
  posTerminalsStore,
  posTotals,
  recordCashMove,
  recordPosSale,
  resumeHold,
  staffAllowedOn,
  todaysSalesFor,
  verifyApprovalPin,
  voidNeedsApproval,
  voidPosSale,
} from "@/lib/data/pos";
import { InventoryError } from "@/lib/data/stock-posting";
import { useCollection } from "@/lib/data/store";
import type { CartLine, PosTerminal, StockItem } from "@/types";
import { formatCurrency } from "@/lib/utils";
import { cn } from "@/lib/utils";
import { useFullScreen } from "@/hooks/use-fullscreen";

/** Why the counter will not take money, in the words a cashier can act on. */
type Blocker = { label: string; hint: string } | null;

const money = (value: number) => formatCurrency(value);

export function PosScreen() {
  const products = useCollection(productsStore);
  const customers = useCollection(customersStore);
  const tills = useCollection(posTerminalsStore);
  // Subscribed, because whether the drawer is open decides whether selling is
  // allowed at all: opening a shift has to unlock the counter on the spot.
  const sessions = useCollection(registersStore);
  const stockRows = useCollection(stockStore);
  const holds = useCollection(posHoldsStore);
  // Subscribed so a void sees the sale it is reversing and the dialog can show
  // the latest receipt without a reload.
  const sales = useCollection(salesStore);

  const [query, setQuery] = React.useState("");
  const [category, setCategory] = React.useState("All");
  const [cart, setCart] = React.useState<CartLine[]>([]);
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
  const [payMethod, setPayMethod] = React.useState<string>("");
  const activeMethod =
    payMethods.find((m) => m.name === payMethod) ??
    payMethods.find((m) => m.defaultSale) ??
    payMethods[0];
  // Only cash has a drawer to physically balance, so that is the one tender where
  // the till refuses to complete until enough has been handed over.
  const isCashTender = activeMethod?.kind === "Cash";
  const [received, setReceived] = React.useState<string>("");
  const [lastSale, setLastSale] = React.useState<{ total: number; change: number } | null>(null);
  const [completing, setCompleting] = React.useState(false);

  const [shiftDialog, setShiftDialog] = React.useState<"open" | "cash-in" | "cash-out" | "close" | null>(null);
  const [shiftAmount, setShiftAmount] = React.useState("");
  const [shiftNote, setShiftNote] = React.useState("");
  const [shiftPin, setShiftPin] = React.useState("");
  const [shiftMessage, setShiftMessage] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  const [holdsOpen, setHoldsOpen] = React.useState(false);
  const [voidOpen, setVoidOpen] = React.useState(false);
  const [voidReceipt, setVoidReceipt] = React.useState("");
  const [voidReason, setVoidReason] = React.useState("");
  const [voidPin, setVoidPin] = React.useState("");
  const [voidError, setVoidError] = React.useState<string | null>(null);
  const [operatorPending, setOperatorPending] = React.useState<string | null>(null);
  const [operatorPin, setOperatorPin] = React.useState("");
  const [operatorError, setOperatorError] = React.useState<string | null>(null);

  const searchRef = React.useRef<HTMLInputElement>(null);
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

  // One open drawer, or the last one closed so the screen can still say what
  // happened at the end of the previous shift.
  const session = till ? openSessionOf(till, sessions) : undefined;
  const previous = till ? lastSessionOf(till, sessions) : undefined;

  /**
   * Stock for this counter's own location, indexed once per render instead of
   * scanning the stock list for every card. A shop with 4,000 SKUs would
   * otherwise do 4,000 lookups per keystroke in the search box.
   */
  const branchStock = indexBranchStock(stockRows, till?.branchName ?? "");

  const onHand = (productId: string) =>
    branchStock.get(productId) ?? products.find((p) => p.id === productId)?.stock ?? 0;

  /** Today's completed sales at this counter — what a void can pick from. */
  const todaysSales = till ? todaysSalesFor(till, sales) : [];

  // One linear pass over the catalog per render. A second index would have to be
  // kept in step with the store for a list this size, and a shop big enough for
  // that to matter would page the search on the server instead.
  const saleable = products.filter((p) => p.status === "active" && p.saleable !== false);
  const categoryNames = ["All", ...Array.from(new Set(saleable.map((p) => p.categoryName)))];
  const searchTerm = query.trim().toLowerCase();
  const filtered = saleable.filter(
    (p) =>
      (category === "All" || p.categoryName === category) &&
      (!searchTerm ||
        p.name.toLowerCase().includes(searchTerm) ||
        p.sku.toLowerCase().includes(searchTerm) ||
        p.barcode.toLowerCase().includes(searchTerm)),
  );

  const tillHolds = till ? holdsOf(till, holds) : [];

  /** Stock on hand, unless the till is allowed to sell past it. */
  function canAddMore(productId: string, goingIn: number) {
    if (!till || till.allowNegativeStock) return true;
    const inCart = cart.find((l) => l.productId === productId)?.quantity ?? 0;
    return inCart + goingIn <= onHand(productId);
  }

  function flash(message: string) {
    setShiftMessage(message);
    setTimeout(() => setShiftMessage(null), 4500);
  }

  function addToCart(productId: string) {
    if (!till) return;
    const p = products.find((x) => x.id === productId);
    if (!p) return;
    if (!canAddMore(productId, 1)) {
      flash(`${p.name}: ${onHand(productId)} on hand at ${till.branchName} — this till cannot sell past stock.`);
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
      flash(`${products.find((x) => x.id === productId)?.name}: only ${onHand(productId)} on hand here.`);
      return;
    }
    setCart((c) =>
      qty <= 0
        ? c.filter((l) => l.productId !== productId)
        : c.map((l) => (l.productId === productId ? { ...l, quantity: qty } : l)),
    );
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
    if (value > ceiling) flash(`Discount capped at ${till.maxDiscountPercent}% of the line.`);
    setCart((c) => c.map((l) => (l.productId === productId ? { ...l, discount: next } : l)));
  }

  function setPrice(productId: string, value: number) {
    if (!till?.allowPriceChange) return;
    setCart((c) => c.map((l) => (l.productId === productId ? { ...l, price: Math.max(0, value || 0) } : l)));
  }

  // Tax rate, tax treatment, rounding and the till's own identity come from POS
  // setup, and the maths lives in one function so the paper and the sale row
  // cannot disagree.
  const totals = till
    ? posTotals(till, cart)
    : { gross: 0, lineDiscount: 0, net: 0, tax: 0, rounding: 0, total: 0 };
  const change = Math.max(0, (Number(received) || 0) - totals.total);
  const customerRequired = till ? needsCustomer(till, totals.total) : false;
  const effectiveCustomer = customerName || till?.defaultCustomerName || "Walk-in Customer";
  // The name is what goes on the paper; the id is who the points belong to. Two
  // customers can share a name, and an unknown one stays a walk-in — which earns
  // nothing, rather than quietly crediting a stranger.
  const customerId = customers.find((c) => c.name === effectiveCustomer)?.id;
  const taxLabel = documentSettings().taxLabel;

  // One place decides whether money may be taken, so every CTA agrees on it.
  const blocker: Blocker =
    !till
      ? { label: "No till enabled", hint: "Enable a counter on POS setup." }
      : cart.length === 0
        ? null
        : !isTerminalReady(till, tills)
          ? {
              label: "Till configuration is incomplete",
              hint: "POS setup is showing what to fix — selling now would issue numbers the shop cannot reconcile.",
            }
          : till.requireShift && session?.status !== "open"
            ? { label: "Shift not opened", hint: "Count the float in from the Shift menu before selling." }
            : customerRequired && !customerName
              ? { label: "Customer required", hint: "Attach a customer to this sale." }
              : null;

  async function completeSale() {
    // A double click is two sales and two receipt numbers. The guard is the only
    // thing standing between a slow tablet and a duplicated charge.
    if (!till || blocker || cart.length === 0 || completing) return;
    const tendered = isCashTender ? Number(received) || totals.total : totals.total;
    if (isCashTender && tendered < totals.total) return;

    setCompleting(true);
    try {
      // Number and names come from the till's own settings: the receipt sequence
      // belongs to this register, not to a global counter.
      const receiptNo = nextReceiptNumber(till.id);
      const sale = recordPosSale({
        terminal: till,
        receiptNo,
        lines: cart,
        totals,
        customerName: effectiveCustomer,
        customerId,
        cashierName,
        method: activeMethod?.name ?? "Cash",
      });
      // Issue the printable receipt before the cart is cleared. It stores its own
      // lines, prices and footer text, so a price or policy change afterwards cannot
      // rewrite a receipt that has already left the counter.
      const doc = issueDocument({
        kind: "pos-receipt",
        number: receiptNo,
        sourceId: sale.id,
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
        subtotal: totals.gross,
        discount: totals.lineDiscount,
        taxLabel,
        taxRate: till.taxRate,
        tax: totals.tax,
        taxInclusive: till.taxInclusive,
        rounding: totals.rounding,
        total: totals.total,
        paid: tendered,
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
      setLastSale({ total: totals.total, change: isCashTender ? change : 0 });
      setTimeout(() => setLastSale(null), 5000);
    } catch (error) {
      // A sale refused on stock keeps its basket: nothing was written, so the
      // cashier can reduce the line and try again.
      flash(error instanceof InventoryError ? error.message : "The sale could not be completed.");
    } finally {
      setCompleting(false);
    }
  }

  function parkSale() {
    if (!till || cart.length === 0) return;
    const hold = holdCart({ terminal: till, cashierName, customerName, lines: cart });
    if (!hold) {
      flash("This counter already holds 20 sales. Recall or discard one first.");
      return;
    }
    setCart([]);
    setCustomerName("");
    flash(`Sale held as #${hold.number} · recall it from Held.`);
  }

  function recallHold(holdId: string) {
    const hold = resumeHold(holdId, cashierName);
    if (!hold) return;
    setCart(hold.lines);
    setCustomerName(hold.customerName);
    setHoldsOpen(false);
    flash(`Held sale #${hold.number} recalled — ${hold.lines.length} line${hold.lines.length === 1 ? "" : "s"}.`);
  }

  async function handleShiftAction() {
    if (!till || !shiftDialog || busy) return;
    const amount = Number(shiftAmount) || 0;

    if (shiftDialog === "open") {
      // Whatever was actually counted, not the configured figure: that is what the
      // close will be reconciled against.
      const opened = openShift(till, cashierName, amount > 0 ? amount : till.openingCash);
      flash(`Shift open on ${till.name} · ${money(opened.float)} float counted in.`);
    }

    if (shiftDialog === "cash-in" || shiftDialog === "cash-out") {
      // Cash leaving the drawer above the limit is the move most worth a second
      // pair of eyes, so it asks for the counter PIN before it writes anything.
      if (shiftDialog === "cash-out" && cashOutNeedsApproval(till, amount)) {
        setBusy(true);
        const ok = await verifyApprovalPin(till, shiftPin);
        setBusy(false);
        if (!ok) {
          setShiftMessage("That approval PIN is not right — nothing was recorded.");
          return;
        }
      }
      const done = recordCashMove(
        till,
        shiftDialog === "cash-in" ? "in" : "out",
        amount,
        shiftNote,
        cashierName,
      );
      flash(
        done
          ? `${shiftDialog === "cash-in" ? "Cash in" : "Cash out"} ${money(amount)} logged${shiftNote ? ` — ${shiftNote}` : ""}.`
          : "Nothing is logged until the drawer has been opened.",
      );
    }

    if (shiftDialog === "close") {
      if (amount <= 0) {
        setShiftMessage("Count the drawer first — a shift cannot close on an unentered figure.");
        return;
      }
      const variance = closeShift(till, amount, cashierName);
      flash(
        variance === null
          ? "This till has no drawer to close."
          : `Shift closed · counted ${money(amount)}, ${
              variance === 0 ? "drawer correct" : `${variance > 0 ? "over" : "short"} by ${money(Math.abs(variance))}`
            }.`,
      );
    }

    setShiftDialog(null);
    setShiftAmount("");
    setShiftNote("");
    setShiftPin("");
    setTimeout(() => setShiftMessage(null), 6000);
  }

  function openVoidDialog() {
    if (!till) return;
    const latest = todaysSales[0];
    setVoidReceipt(latest?.receiptNo ?? "");
    setVoidReason("");
    setVoidPin("");
    setVoidError(null);
    setVoidOpen(true);
  }

  async function submitVoid() {
    if (!till || busy) return;
    const sale = todaysSales.find((s) => s.receiptNo === voidReceipt.trim());
    if (!sale) {
      setVoidError("No completed sale with that receipt number on this counter today.");
      return;
    }
    if (voidReason.trim().length < 3) {
      setVoidError("Say why — a void without a reason is the first thing an auditor asks about.");
      return;
    }
    if (voidNeedsApproval(till, sale.at)) {
      setBusy(true);
      const ok = await verifyApprovalPin(till, voidPin);
      setBusy(false);
      if (!ok) {
        setVoidError("That approval PIN is not right.");
        return;
      }
    }
    const result = voidPosSale({ saleId: sale.id, actor: cashierName, reason: voidReason.trim() });
    if (!result.ok) {
      setVoidError(result.error);
      return;
    }
    setVoidOpen(false);
    flash(`${sale.receiptNo} voided · stock returned, drawer reduced.`);
  }

  async function confirmOperator() {
    if (!till || !operatorPending || busy) return;
    setBusy(true);
    const ok = await verifyApprovalPin(till, operatorPin);
    setBusy(false);
    if (!ok) {
      setOperatorError("That approval PIN is not right.");
      return;
    }
    logPosEvent({
      terminal: till,
      kind: "operator",
      actor: operatorPending,
      detail: `Counter handed from ${session?.openedBy ?? "nobody"} to ${operatorPending}.`,
    });
    setCashier(operatorPending);
    setOperatorPending(null);
    setOperatorPin("");
    setOperatorError(null);
  }

  function requestOperator(name: string) {
    if (!till) return;
    // Changing hands mid-shift is how a sale ends up attributed to the wrong
    // person, so the switch is logged and, when the counter asks, approved.
    if (till.requireApproval && session?.status === "open" && name !== session.openedBy) {
      setOperatorPending(name);
      setOperatorPin("");
      setOperatorError(null);
      return;
    }
    if (name !== cashierName) {
      logPosEvent({
        terminal: till,
        kind: "operator",
        actor: name,
        detail: `Operator set to ${name}.`,
      });
    }
    setCashier(name);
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

  const voidSale = voidOpen ? todaysSales.find((s) => s.receiptNo === voidReceipt.trim()) : undefined;
  const approvalForVoid = Boolean(voidSale && voidNeedsApproval(till, voidSale.at));
  const approvalForCashOut = shiftDialog === "cash-out" && cashOutNeedsApproval(till, Number(shiftAmount) || 0);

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
          <div className="relative min-w-48 flex-1">
            <SearchIcon className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              ref={searchRef}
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
          {/* A gun types into whatever has focus, so this puts focus back where the
              scanner needs it instead of being a button that does nothing. */}
          <Button variant="outline" onClick={() => searchRef.current?.focus()} title="Focus the scan box">
            <ScanBarcodeIcon />
            Scan
          </Button>

          {/* Which counter this screen is standing behind. Switching mid-basket is
              blocked: the tax, rounding and drawer would change under the lines. */}
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="outline" />}>
              <VaultIcon />
              {till.name}
              <ChevronDownIcon />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuLabel>
                {cart.length > 0 ? "Hold or clear this sale to switch" : "Tills at this business"}
              </DropdownMenuLabel>
              {tills
                .filter((t) => t.active)
                .map((t) => (
                  <DropdownMenuItem
                    key={t.id}
                    disabled={cart.length > 0 && t.id !== till.id}
                    onClick={() => setTillId(t.id)}
                  >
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
                <DropdownMenuItem key={s.id} onClick={() => requestOperator(s.name)}>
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
            {fullScreen.active ? "Exit" : "Full screen"}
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
                  : "bg-card text-muted-foreground hover:text-foreground",
              )}
            >
              {c}
            </button>
          ))}
        </div>
        <div className="grid min-h-0 flex-1 grid-cols-2 content-start gap-3 overflow-y-auto pb-2 sm:grid-cols-3 xl:grid-cols-4">
          {filtered.map((p) => {
            const left = onHand(p.id);
            return (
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
                  <span className="text-sm font-semibold tabular-nums">{money(p.price)}</span>
                  {(left <= 0 || left <= p.reorderPoint) && (
                    <Badge variant={left <= 0 ? "destructive" : "warning"} className="text-[10px]">
                      {left <= 0 ? "Out here" : `${left} left`}
                    </Badge>
                  )}
                </span>
              </button>
            );
          })}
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
            <span className="truncate">{till.name}</span>
          </CardTitle>
          <div className="flex items-center gap-0.5">
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="ghost" size="sm" className="text-muted-foreground" />}>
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
                    <DropdownMenuItem onClick={openVoidDialog}>
                      <Undo2Icon />
                      Void a sale
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => setShiftDialog("close")}>
                      <LockKeyholeIcon />
                      Close shift
                    </DropdownMenuItem>
                  </>
                ) : (
                  <DropdownMenuItem onClick={() => setShiftDialog("open")}>
                    <ArrowDownToLineIcon />
                    Open shift · {money(till.openingCash)} float
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
            <Button
              variant="ghost"
              size="sm"
              className="text-muted-foreground"
              disabled={cart.length === 0}
              onClick={parkSale}
              title="Park this basket and serve the next customer"
            >
              <PauseIcon className="size-3.5" />
              Hold
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="text-muted-foreground"
              disabled={tillHolds.length === 0}
              onClick={() => setHoldsOpen(true)}
              title="Recall a parked sale"
            >
              <PlayIcon className="size-3.5" />
              {tillHolds.length > 0 ? `Held ${tillHolds.length}` : "Held"}
            </Button>
          </div>
        </CardHeader>
        <CardContent className="min-h-0 flex-1 overflow-y-auto p-0">
          {cart.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 py-10 text-center text-muted-foreground">
              <ShoppingBagIcon className="size-8 opacity-40" />
              <p className="text-sm">Cart is empty. Tap a product to add it.</p>
              {tillHolds.length > 0 && (
                <Button size="xs" variant="secondary" onClick={() => setHoldsOpen(true)}>
                  {tillHolds.length} held sale{tillHolds.length === 1 ? "" : "s"} waiting
                </Button>
              )}
            </div>
          ) : (
            <ul className="divide-y">
              {cart.map((l, i) => (
                <li key={l.productId} className="px-3 py-2">
                  <div className="flex items-start gap-2">
                    <span className="w-4 shrink-0 text-right text-[11px] tabular-nums text-muted-foreground">
                      {i + 1}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium">{l.name}</div>
                      <div className="text-[11px] text-muted-foreground">
                        {l.sku}
                        {!till.allowNegativeStock && ` · ${onHand(l.productId)} on hand`}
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
                      <span className="text-xs tabular-nums text-muted-foreground">
                        {money(l.price)} each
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
                      {money(l.price * l.quantity - l.discount)}
                    </span>
                  </div>
                </li>
              ))}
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
              <span className="tabular-nums">{money(totals.gross)}</span>
            </div>
            {totals.lineDiscount > 0 && (
              <div className="flex justify-between text-muted-foreground">
                <span>Discount</span>
                <span className="tabular-nums">-{money(totals.lineDiscount)}</span>
              </div>
            )}
            <div className="flex justify-between text-muted-foreground">
              <span>
                {taxLabel} ({till.taxRate}%{till.taxInclusive ? " incl." : ""})
              </span>
              <span className="tabular-nums">{money(totals.tax)}</span>
            </div>
            {totals.rounding !== 0 && (
              <div className="flex justify-between text-muted-foreground">
                <span>Rounding</span>
                <span className="tabular-nums">{money(totals.rounding)}</span>
              </div>
            )}
            <Separator className="my-1.5" />
            <div className="flex justify-between text-base font-semibold">
              <span>Total</span>
              <span className="tabular-nums">{money(totals.total)}</span>
            </div>
          </div>
          {blocker && (
            <p className="w-full rounded-lg bg-warning/10 px-3 py-2 text-xs text-warning-foreground">
              {blocker.label} — {blocker.hint}
            </p>
          )}
          <div className="grid w-full grid-cols-3 gap-1.5 pt-1">
            {payMethods.map((m) => (
              <Button
                key={m.id}
                variant="outline"
                size="sm"
                disabled={cart.length === 0 || Boolean(blocker)}
                onClick={() => {
                  setPayMethod(m.name);
                  setPayOpen(true);
                  setReceived(totals.total.toFixed(2));
                }}
              >
                {m.name}
              </Button>
            ))}
          </div>
          <Button
            className="w-full"
            size="lg"
            disabled={cart.length === 0 || Boolean(blocker)}
            onClick={() => {
              setPayMethod(activeMethod?.name ?? "");
              setPayOpen(true);
              setReceived(totals.total.toFixed(2));
            }}
          >
            Charge {money(totals.total)}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="text-destructive"
            disabled={cart.length === 0}
            onClick={() => setCart([])}
          >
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
              Charge {money(totals.total)} · {activeMethod?.name} · {till.name}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            <div className="grid grid-cols-3 gap-1.5">
              {payMethods.map((m) => (
                <button
                  key={m.id}
                  onClick={() => {
                    setPayMethod(m.name);
                    // A card or wallet is charged the exact total; only cash has a
                    // tendered amount and a change to give back.
                    if (m.kind !== "Cash") setReceived(totals.total.toFixed(2));
                  }}
                  className={cn(
                    "rounded-lg border px-3 py-2 text-sm font-medium transition-colors",
                    activeMethod?.name === m.name
                      ? "border-primary bg-primary text-primary-foreground"
                      : "bg-card hover:border-primary/60",
                  )}
                >
                  {m.name}
                </button>
              ))}
            </div>
            {isCashTender ? (
              <>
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
                  <span className="font-semibold tabular-nums">{money(change)}</span>
                </div>
              </>
            ) : (
              <div className="rounded-lg border bg-muted/40 px-3 py-2 text-sm">
                <span className="text-muted-foreground">Charged to</span>{" "}
                <span className="font-medium">{activeMethod?.name}</span>
                <span className="ml-2 text-muted-foreground">— no change to give.</span>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPayOpen(false)}>Cancel</Button>
            {/* Shortcut tendering, straight from POS setup: what a shop puts here
                is its own choice (100/200/500 vs 5/10/20). */}
            {isCashTender && till.quickAmounts.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {till.quickAmounts.map((amount) => (
                  <Button
                    key={amount}
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setReceived(String((Number(received) || 0) + amount))}
                  >
                    +{money(amount)}
                  </Button>
                ))}
              </div>
            )}
            <Button
              onClick={completeSale}
              disabled={completing || (isCashTender && (Number(received) || 0) < totals.total)}
            >
              {completing ? "Completing…" : "Complete sale"}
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

      {/* Held sales */}
      <Dialog open={holdsOpen} onOpenChange={setHoldsOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Held sales · {till.name}</DialogTitle>
            <DialogDescription>
              A parked basket keeps its lines until it is recalled, or until it expires after{" "}
              {till.holdExpiryMinutes > 0 ? `${till.holdExpiryMinutes} minutes` : "the day"}.
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-80 divide-y overflow-y-auto rounded-lg border">
            {tillHolds.map((hold) => {
              const total = hold.lines.reduce((s, l) => s + l.price * l.quantity - l.discount, 0);
              return (
                <div key={hold.id} className="flex items-center gap-3 px-3 py-2">
                  <span className="grid size-7 shrink-0 place-items-center rounded-full bg-muted text-xs font-semibold tabular-nums">
                    {hold.number}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">{hold.customerName}</div>
                    <div className="text-[11px] text-muted-foreground">
                      {hold.lines.length} line{hold.lines.length === 1 ? "" : "s"} · {money(total)} ·{" "}
                      {new Date(hold.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                    </div>
                  </div>
                  <Button size="xs" variant="outline" onClick={() => recallHold(hold.id)}>
                    Recall
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="size-7 text-muted-foreground"
                    onClick={() => {
                      discardHold(hold.id, cashierName);
                      flash(`Held sale #${hold.number} discarded.`);
                    }}
                    title="Discard without charging"
                  >
                    <Trash2Icon className="size-3.5" />
                  </Button>
                </div>
              );
            })}
            {tillHolds.length === 0 && (
              <p className="px-3 py-8 text-center text-sm text-muted-foreground">Nothing is held here.</p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setHoldsOpen(false)}>Close</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Void a sale */}
      <Dialog open={voidOpen} onOpenChange={setVoidOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Void a sale</DialogTitle>
            <DialogDescription>
              The sale keeps its number, the stock goes back on the shelf and the drawer is reduced. Nothing is
              deleted.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            <label className="grid gap-1.5">
              <span className="text-sm font-medium">Receipt number</span>
              <Input
                value={voidReceipt}
                onChange={(e) => {
                  setVoidReceipt(e.target.value);
                  setVoidError(null);
                }}
                placeholder="RCP-50001"
                className="font-mono"
              />
              {voidSale && (
                <span className="text-xs text-muted-foreground">
                  {voidSale.customerName} · {money(voidSale.total)} ·{" "}
                  {new Date(voidSale.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                </span>
              )}
            </label>
            <label className="grid gap-1.5">
              <span className="text-sm font-medium">Reason</span>
              <Input
                value={voidReason}
                onChange={(e) => {
                  setVoidReason(e.target.value);
                  setVoidError(null);
                }}
                placeholder="e.g. wrong item rung"
              />
            </label>
            {approvalForVoid && (
              <label className="grid gap-1.5">
                <span className="flex items-center gap-1.5 text-sm font-medium">
                  <KeyRoundIcon className="size-3.5" />
                  Approval PIN
                </span>
                <Input
                  type="password"
                  inputMode="numeric"
                  value={voidPin}
                  onChange={(e) => {
                    setVoidPin(e.target.value.replace(/\D/g, "").slice(0, 8));
                    setVoidError(null);
                  }}
                  className="tabular-nums tracking-[0.3em]"
                />
                <span className="text-xs text-muted-foreground">
                  This sale is older than the {till.voidWindowMinutes}-minute window.
                </span>
              </label>
            )}
            {voidError && (
              <p className="flex items-start gap-1.5 rounded-lg bg-destructive/10 px-3 py-2 text-xs text-destructive">
                <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0" />
                {voidError}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setVoidOpen(false)}>Cancel</Button>
            <Button variant="destructive" onClick={submitVoid} disabled={busy}>
              {busy ? "Checking…" : "Void sale"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Operator change approval */}
      <Dialog open={operatorPending !== null} onOpenChange={(open) => !open && setOperatorPending(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <KeyRoundIcon className="size-4" />
              Hand the counter over
            </DialogTitle>
            <DialogDescription>
              A shift is open under {session?.openedBy}. Changing hands mid-shift needs the counter PIN so the
              next sale is attributed to the right person.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <Input
              type="password"
              inputMode="numeric"
              autoFocus
              value={operatorPin}
              onChange={(e) => {
                setOperatorPin(e.target.value.replace(/\D/g, "").slice(0, 8));
                setOperatorError(null);
              }}
              onKeyDown={(e) => e.key === "Enter" && confirmOperator()}
              className="text-center text-lg tabular-nums tracking-[0.4em]"
            />
            {operatorError && <p className="text-xs text-destructive">{operatorError}</p>}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOperatorPending(null)}>Cancel</Button>
            <Button onClick={confirmOperator} disabled={busy || operatorPin.length < 4}>
              {busy ? "Checking…" : `Hand over to ${operatorPending ?? ""}`}
            </Button>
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
                ? `Count the float in and start taking money on ${till.name}.`
                : shiftDialog === "close"
                  ? "Count the drawer, then close your shift. The difference is stored against your name."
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
            {approvalForCashOut && (
              <label className="grid gap-1.5">
                <span className="flex items-center gap-1.5 text-sm font-medium">
                  <KeyRoundIcon className="size-3.5" />
                  Approval PIN
                </span>
                <Input
                  type="password"
                  inputMode="numeric"
                  value={shiftPin}
                  onChange={(e) => setShiftPin(e.target.value.replace(/\D/g, "").slice(0, 8))}
                  className="tabular-nums tracking-[0.3em]"
                />
                <span className="text-xs text-muted-foreground">
                  Cash out above {money(till.cashOutLimit)} needs approval.
                </span>
              </label>
            )}
            {shiftDialog === "close" && (
              <div className="rounded-lg border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                Expected cash: {money(session ? expectedCash(session) : till.openingCash)} ({till.branchName} · {till.name})
                {previous?.closedAt && (
                  <div className="mt-1">
                    Last shift closed by {previous.closedBy || previous.openedBy} with a{" "}
                    {money(previous.variance ?? 0)} variance.
                  </div>
                )}
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShiftDialog(null)}>Cancel</Button>
            <Button onClick={handleShiftAction} disabled={busy}>
              {shiftDialog === "close" ? "Close shift" : shiftDialog === "open" ? "Open shift" : "Record"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Sale + shift confirmations */}
      {lastSale !== null && (
        <div className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-full bg-emerald-600 px-4 py-2 text-sm font-medium text-white shadow-lg">
          Sale paid · {money(lastSale.total)}
          {lastSale.change > 0 ? ` · change ${money(lastSale.change)}` : ""} · {cashierName}
        </div>
      )}
      {shiftMessage && (
        <div className="fixed bottom-6 left-1/2 z-50 max-w-[92vw] -translate-x-1/2 rounded-full bg-primary px-4 py-2 text-center text-sm font-medium text-white shadow-lg">
          {shiftMessage}
        </div>
      )}
    </div>
  );
}

/**
 * Product id → on-hand at one location. Built outside the render body so the
 * counter stays readable, and as a Map so each of the product cards is a
 * constant-time lookup instead of a scan.
 */
function indexBranchStock(rows: StockItem[], branchName: string): Map<string, number> {
  const branch = branchesStore.get().find((b) => b.name === branchName);
  const map = new Map<string, number>();
  if (!branch) return map;
  for (const row of rows) {
    if (row.branchId === branch.id) map.set(row.productId, row.onHand);
  }
  return map;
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
  const matches = React.useMemo(
    () => (q ? customers.filter((c) => c.name.toLowerCase().includes(q) || c.phone.includes(q)) : customers).slice(0, 8),
    [customers, q],
  );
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
