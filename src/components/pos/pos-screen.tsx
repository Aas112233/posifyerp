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
import {
  AlertTriangleIcon,
  KeyRoundIcon,
  LockKeyholeIcon,
  LogOutIcon,
  MaximizeIcon,
  MinimizeIcon,
  MinusIcon,
  MoreHorizontalIcon,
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
  DropdownMenuSeparator,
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
import { customerChannel, quoteFor, repriceLines } from "@/lib/data/pricing";
import { issueDocument, printPath } from "@/lib/data/printing";
import {
  cashOutNeedsApproval,
  closeShift,
  discountCeiling,
  discardHold,
  expectedCash,
  holdCart,
  holdsOf,
  isTerminalReady,
  needsCustomer,
  nextReceiptNumber,
  openShift,
  posHoldsStore,
  posTerminalsStore,
  posTotals,
  recordCashMove,
  recordPosSale,
  resumeHold,
  terminalById,
  verifyApprovalPin,
  voidNeedsApproval,
  voidPosSale,
} from "@/lib/data/pos";
import { lockPos, usePosSession } from "@/lib/data/pos-session";
import { PosLoginPanel } from "@/components/pos/pos-login-panel";
import {
  catalogCategories,
  lastShiftFor,
  onHandAt,
  openShiftFor,
  productById,
  salesTodayFor,
  searchCatalog,
} from "@/lib/data/pos-queries";
import { InventoryError } from "@/lib/data/stock-posting";
import { useCollection } from "@/lib/data/store";
import type { CartLine, PosTerminal } from "@/types";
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
  const [lockOpen, setLockOpen] = React.useState(false);

  const searchRef = React.useRef<HTMLInputElement>(null);
  const fullScreen = useFullScreen();

  /**
   * Who is behind the counter. They proved it with a PIN; the session carries the
   * operator and their warehouse, and neither can be changed from this screen —
   * only ended, which puts the login gate back up.
   */
  const operator = usePosSession();

  // The counter is the one the session opened. If it disappears (disabled or
  // deleted mid-shift) the screen stops rather than guessing another till.
  const till: PosTerminal | undefined = operator ? terminalById(operator.terminalId) : undefined;
  const tillAvailable = Boolean(till?.active);

  // One open drawer, or the last one closed so the screen can still say what
  // happened at the end of the previous shift. Both come from a memoised lookup:
  // asking the register table on every render would sort every shift ever run.
  const session = till ? openShiftFor(sessions, till) : undefined;
  const previous = till ? lastShiftFor(sessions, till) : undefined;

  // Attribution is fixed by the login, not picked at the counter.
  const cashierName = operator?.staffName ?? "";

  // The counter's own location, resolved once. Stock and sales are both scoped to
  // it, and a name lookup per product card would be a scan of the branch list.
  const branchId = branchesStore.get().find((b) => b.name === till?.branchName)?.id;

  /** What may be sold here. One number per card, from an index, never a scan. */
  const onHand = (productId: string) =>
    onHandAt(stockRows, branchId, productById(products, productId));

  /** Today's completed sales at this counter — what a void can pick from. */
  const todaysSales = till ? salesTodayFor(sales, till.id) : [];

  // A screenful, not the catalog. Two years of trading puts tens of thousands of
  // products behind this box; the screen only ever holds what it can show, and
  // the query stops as soon as it has a page.
  const { rows: visible, hasMore } = searchCatalog(products, { query, category });
  const categoryNames = catalogCategories(products);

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
    const p = productById(products, productId);
    if (!p) return;
    if (!canAddMore(productId, 1)) {
      flash(`${p.name}: ${onHand(productId)} on hand at ${till.branchName} — this till cannot sell past stock.`);
      return;
    }
    // The price the line opens with is the customer's, not the shelf's: a wholesale
    // buyer adding an item mid-sale must not have to wait for the reprice effect
    // (or notice that the line they just added is the wrong number).
    const quote = quoteFor(p, { channelCode: priceChannel });
    setCart((c) => {
      const existing = c.find((l) => l.productId === productId);
      if (existing) return c.map((l) => (l.productId === productId ? { ...l, quantity: l.quantity + 1 } : l));
      return [
        ...c,
        {
          productId,
          name: p.name,
          sku: p.sku,
          price: quote.price,
          priceSource: quote.source,
          quantity: 1,
          discount: 0,
        },
      ];
    });
    // A barcode gun types a code and hits Enter; leaving the last code in the box
    // would make the next scan a search for the previous one.
    if (till.clearSearchAfterAdd) setQuery("");
  }

  function setQty(productId: string, qty: number) {
    if (qty > 0 && !canAddMore(productId, qty - (cart.find((l) => l.productId === productId)?.quantity ?? 0))) {
      flash(`${productById(products, productId)?.name}: only ${onHand(productId)} on hand here.`);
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

  /**
   * A price the cashier typed is theirs, not the price list's. Marking it `manual`
   * is what stops the next customer on the counter from overwriting a number an
   * operator chose on purpose — and the till's `allowPriceChange` rule is what made
   * the typing allowed at all.
   */
  function setPrice(productId: string, value: number) {
    if (!till?.allowPriceChange) return;
    setCart((c) =>
      c.map((l) =>
        l.productId === productId
          ? { ...l, price: Math.max(0, value || 0), priceSource: "manual" as const }
          : l,
      ),
    );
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
  // Who the customer is decides what they pay. The walk-in default names no
  // customer and so no list: it pays the shelf price, like everyone unassigned.
  const priceList = customerChannel(customers.find((c) => c.id === customerId));
  const priceChannel = priceList?.code;

  /**
   * Putting a different person on the counter changes what the sale costs, so the
   * name and the repriced cart are set together — in the handler that caused it, not
   * in an effect, so React renders once with the answer. Lines the till priced from
   * a list move; a price the cashier typed stays (see `setPrice`), and the number
   * that moved is said out loud, because a total that shifted silently is an
   * argument at the drawer.
   *
   * A recalled held sale is deliberately not repriced: those lines were priced for
   * the customer the sale was held under, and re-deriving them now would move
   * numbers the operator had already agreed.
   */
  function chooseCustomer(name: string) {
    setCustomerName(name);
    if (cart.length === 0) return;
    const list = customerChannel(customers.find((c) => c.name === (name || till?.defaultCustomerName)));
    const { lines, changed } = repriceLines(cart, list?.code);
    if (changed === 0) return;
    setCart(lines);
    flash(`${changed} price${changed === 1 ? "" : "s"} now at ${list?.name ?? "the shelf price"}.`);
  }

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
            ? { label: "Shift not opened", hint: "Open the dots menu (top right) and count the float in before selling." }
            : customerRequired && !customerName
              ? { label: "Customer required", hint: "Attach a customer to this sale." }
              : null;

  /**
   * One key per payment attempt. Reopening the pad is a new attempt and gets a
   * new key; a second tap on a slow tablet reuses this one, so the sale is
   * written once and the cashier still gets the receipt.
   */
  const saleKeyRef = React.useRef<string | null>(null);

  function openPayment(method?: string) {
    setPayMethod(method ?? activeMethod?.name ?? "");
    setPayOpen(true);
    setReceived(totals.total.toFixed(2));
    saleKeyRef.current = newSaleKey();
  }

  async function completeSale() {
    // The guard is the only thing standing between a slow tablet and a
    // duplicated charge; the idempotency key is what makes it hold if the guard
    // is bypassed by a reload.
    if (!till || blocker || cart.length === 0 || completing) return;
    const tendered = isCashTender ? Number(received) || totals.total : totals.total;
    if (isCashTender && tendered < totals.total) return;

    setCompleting(true);
    try {
      // Number and names come from the till's own settings: the receipt sequence
      // belongs to this register, not to a global counter.
      const receiptNo = nextReceiptNumber(till.id);
      const sale = recordPosSale({
        idempotencyKey: saleKeyRef.current ?? undefined,
        terminal: till,
        receiptNo,
        lines: cart,
        totals,
        customerName: effectiveCustomer,
        customerId,
        cashierName,
        method: activeMethod?.name ?? "Cash",
        // Which list the line prices came from. Recorded, not derived later: the
        // list can be renamed or retired tomorrow and this sale must still say what
        // it was actually charged at.
        priceChannel,
      });
      // A replay comes back with the number it was first written under. Taking a
      // new one and printing a second paper for the same money is exactly what
      // the key exists to prevent, so the receipt is only issued for a new sale.
      const replayed = sale.receiptNo !== receiptNo;

      // Issue the printable receipt before the cart is cleared. It stores its own
      // lines, prices and footer text, so a price or policy change afterwards cannot
      // rewrite a receipt that has already left the counter.
      const doc = replayed
        ? null
        : issueDocument({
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
      if (doc && till.printOnSale) window.open(printPath(doc.id), "_blank", "noopener");

      saleKeyRef.current = null;
      setCart([]);
      setPayOpen(false);
      setReceived("");
      setCustomerName("");
      setLastSale({ total: totals.total, change: isCashTender ? change : 0 });
      setTimeout(() => setLastSale(null), 5000);
      if (replayed) flash(`${sale.receiptNo} was already recorded — nothing was charged twice.`);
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

  // Nobody is behind the counter until they have logged in. Everything below
  // assumes an operator and a fixed counter, so the gate comes first.
  if (!operator) {
    return <PosLoginPanel />;
  }

  // A till is not a fallback here: without the counter the session opened there
  // is no tax rate, no drawer and no receipt sequence, so the screen stops
  // instead of guessing another one. Only locking the session gets out of it.
  if (!till || !tillAvailable) {
    return (
      <Card className="mx-auto max-w-md gap-4 py-8 text-center">
        <CardContent className="flex flex-col items-center gap-3">
          <VaultIcon className="size-8 text-muted-foreground" />
          <div>
            <CardTitle className="text-base">This counter is not available</CardTitle>
            <p className="mt-1 text-sm text-muted-foreground">
              The counter {operator.staffName} logged in at has been disabled or removed. Nothing can be sold
              here until a manager fixes it in POS setup — the screen will not pick another counter for you.
            </p>
          </div>
        </CardContent>
        <CardFooter className="justify-center">
          <Button variant="outline" onClick={() => lockPos()}>
            Lock and sign out
          </Button>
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
                if (e.key !== "Enter" || !till.enterAddsFirst || visible.length === 0) return;
                e.preventDefault();
                addToCart(visible[0].id);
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

          {/* The counter and the person are facts of the login, not choices on
              this screen. A sale is attributed to the session's operator and
              booked to their warehouse, and neither moves until they sign out. */}
          <div className="flex items-center gap-2 rounded-lg border bg-card px-3 py-1.5">
            <VaultIcon className="size-4 text-muted-foreground" />
            <div className="leading-tight">
              <div className="text-sm font-medium">{till.name}</div>
              <div className="text-[11px] text-muted-foreground">
                {till.branchName} · {operator.branchName}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 rounded-lg border bg-card px-3 py-1.5">
            <UserRoundIcon className="size-4 text-muted-foreground" />
            <div className="leading-tight">
              <div className="text-sm font-medium">{operator.staffName}</div>
              <div className="text-[11px] text-muted-foreground">
                {operator.role}
                {operator.posUserId ? ` · ID ${operator.posUserId}` : ""}
              </div>
            </div>
          </div>

          {/* Everything that is not selling lives behind the dots: drawer moves,
              voids, the display and the way out. A counter screen has to stay
              spartan — every extra button is a tap the customer waits for. */}
          <DropdownMenu>
            <DropdownMenuTrigger
              render={<Button variant="outline" size="icon" aria-label="Counter options" />}
            >
              <MoreHorizontalIcon />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-56">
              <DropdownMenuLabel>
                {session?.status === "open"
                  ? `Shift open · ${money(expectedCash(session))} expected`
                  : "No shift open"}
              </DropdownMenuLabel>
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
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={fullScreen.toggle}>
                {fullScreen.active ? <MinimizeIcon /> : <MaximizeIcon />}
                {fullScreen.active ? "Exit full screen" : "Full screen"}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onClick={() => setLockOpen(true)}>
                <LogOutIcon />
                Lock and sign out
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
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
          {visible.map((p) => {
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
          {visible.length === 0 && (
            <div className="col-span-full py-16 text-center text-sm text-muted-foreground">
              No products match your search.
            </div>
          )}
          {hasMore && (
            // The grid never grows past a page. Saying so is better than letting a
            // cashier scroll a list that silently stops.
            <div className="col-span-full rounded-lg border border-dashed py-2 text-center text-xs text-muted-foreground">
              Showing the first {visible.length} matches — type more of the name, SKU or barcode to narrow it.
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
            {/* Shift operations live in the dots menu at the top of the
                screen; the cart header keeps only the selling actions. */}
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
                onClick={() => openPayment(m.name)}
              >
                {m.name}
              </Button>
            ))}
          </div>
          <Button
            className="w-full"
            size="lg"
            disabled={cart.length === 0 || Boolean(blocker)}
            onClick={() => openPayment()}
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
              chooseCustomer(name);
              setCustomerOpen(false);
            }}
            onCashSale={() => {
              // "Cash sale" means nobody is on the paper, so the cart goes back to
              // shelf prices with the name.
              chooseCustomer("");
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

      {/* Lock the counter */}
      <Dialog open={lockOpen} onOpenChange={setLockOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <LockKeyholeIcon className="size-4" />
              Lock the counter
            </DialogTitle>
            <DialogDescription>
              The session ends and the login gate comes back up with it. Your basket and your holds are kept,
              but an open shift stays open under your name — close the shift first if you are done for the day.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setLockOpen(false)}>Cancel</Button>
            <Button
              variant="destructive"
              onClick={() => {
                setLockOpen(false);
                lockPos();
              }}
            >
              Lock and sign out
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
 * A key for one payment attempt. Lives outside the component so it is not
 * mistaken for render-time work: it is only ever called from a click.
 */
function newSaleKey(): string {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `sale-${Date.now()}-${Math.random().toString(36).slice(2)}`;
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
  // Stops at the handful the picker shows. A shop with 200,000 customers must not
  // filter the whole book to fill an eight-row list; the API does this with a
  // trigram index and the same LIMIT.
  const matches = React.useMemo(() => {
    const found: typeof customers = [];
    for (const c of customers) {
      if (q && !c.name.toLowerCase().includes(q) && !c.phone.includes(q)) continue;
      found.push(c);
      if (found.length === 8) break;
    }
    return found;
  }, [customers, q]);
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
