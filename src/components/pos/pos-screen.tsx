"use client";

// The counter itself.
//
// WHAT CHANGED AND WHY
//   This screen used to price, stock and record a sale from a client-side catalogue, a client-side
//   drawer and a client-side receipt sequence. Every one of those is now a fact of the database:
//   the terminal and its open drawer come from `GET /api/v1/pos/context`, the grid comes from
//   `GET /api/v1/pos/catalog`, and the sale is written by `POST /api/v1/sales`, which derives the
//   price, the tax, the branch, the staff member and the receipt number itself.
//
//   That means the browser can no longer *say* what a sale is worth. It can show a preview, ask
//   for tenders that add up to it, and then print what the server answered — nothing else. A
//   total the browser computed is a suggestion; the server's receipt is the document.
//
// WHAT IS STILL LOCAL, AND WHY
//   The operator's PIN session (`pos-session`) and the cart itself. The cart is the cashier's
//   working state, not a record: it disappears with the sale, or with the tab, and it never
//   claims to be a sale.
//
// WHAT IS DELIBERATELY NOT HERE
//   Shift open/close, cash in/out, held carts, the customer and receipt reprinting are all server
//   calls now (`pos-till-ops.tsx` and `lib/pos/api.ts`). What is still client-side is the cart being
//   rung up and this browser's PIN session. Voiding a finished sale lives on the receipts screen.
//   Their buttons are rendered disabled with the reason, because a button that writes into a
//   client-side collection nothing reads is worse than a button that says "not connected".

import * as React from "react";
import Link from "next/link";
import {
  AlertTriangleIcon,
  LockKeyholeIcon,
  LogOutIcon,
  MaximizeIcon,
  MinimizeIcon,
  MinusIcon,
  MoreHorizontalIcon,
  PlusIcon,
  ScanBarcodeIcon,
  SearchIcon,
  ShoppingBagIcon,
  Trash2Icon,
  UserRoundIcon,
  VaultIcon,
  XIcon,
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
import { PosLoginPanel } from "@/components/pos/pos-login-panel";
import { lockPos, usePosSession } from "@/lib/data/pos-session";
import { listCashMovements, printReceipt, type CashMovement, type HeldCart } from "@/lib/pos/api";
import {
  CashMoveDialog,
  CustomerDialog,
  HoldsDialog,
  ShiftCloseDialog,
  ShiftOpenDialog,
  parkCurrentCart,
} from "@/components/pos/pos-till-ops";
import { discountCeiling, posTotals, type PosTotals } from "@/lib/data/pos";
import {
  createSale,
  getTillContext,
  searchTillCatalog,
  TillError,
  type SaleReceipt,
  type Tender,
  type TillContext,
  type TillProduct,
} from "@/lib/pos/api";
import type { CartLine } from "@/types";
import { cn, currencySymbol, formatCurrency } from "@/lib/utils";
import { useFullScreen } from "@/hooks/use-fullscreen";

/** Why the counter will not take money, in the words a cashier can act on. */
type Blocker = { label: string; hint: string } | null;

/**
 * A cart line: the shared `CartLine` plus what the API told us about the product.
 *
 * `price` is a number because a preview has to add things up; `priceText` is the catalogue's own
 * decimal string and is what the screen actually shows. Nothing here is submitted — the sale body
 * carries a product id, a quantity and a discount, and the server looks the price up itself.
 */
type TillCartLine = CartLine & {
  priceText: string;
  unitId: string | null;
  onHand: string;
};

const NO_TOTALS: PosTotals = { gross: 0, lineDiscount: 0, net: 0, tax: 0, rounding: 0, total: 0 };

const TENDER_LABEL: Record<Tender, string> = {
  cash: "Cash",
  card: "Card",
  mobile_money: "Mobile money",
  bank_transfer: "Bank transfer",
  gift_card: "Gift card",
};

/** The tenders this screen can actually take. A gift card needs a card picker that does not exist yet. */
const OFFERED_TENDERS: Tender[] = ["cash", "card", "mobile_money", "bank_transfer"];

/**
 * A `numeric` amount from the server, rendered without turning it into a float.
 *
 * The digits are grouped and the fraction is padded; the value is never re-rounded, so the paper
 * and the database agree to the last cent. This is the only money formatter used on server figures.
 */
function moneyText(decimal: string): string {
  const negative = decimal.trim().startsWith("-");
  const [whole = "0", fraction = ""] = decimal.trim().replace(/^[-+]/, "").split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${negative ? "-" : ""}${currencySymbol()}${grouped}.${fraction.padEnd(2, "0").slice(0, 2)}`;
}

/** A base-unit quantity ("100.000") shown the way a shelf count is written ("100"). */
function qtyText(value: string): string {
  if (!value.includes(".")) return value;
  return value.replace(/\.?0+$/, "") || "0";
}

function toTillError(error: unknown): TillError {
  if (error instanceof TillError) return error;
  return new TillError({
    code: "UNEXPECTED",
    message: error instanceof Error ? error.message : "The counter could not reach the server.",
  });
}

function esc(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/**
 * The printed page, from the server's receipt payload.
 *
 * Markup is escaped line by line: a product called "3m <cable>" is ordinary data here and must not
 * become a tag inside a document this counter hands to the browser's print path.
 */
function receiptHtml(paper: Awaited<ReturnType<typeof printReceipt>>): string {
  const rows = paper.lines
    .map(
      (line) =>
        `<tr><td>${esc(line.name)}${paper.layout.showItemCode && line.sku ? ` <span class=sku>${esc(line.sku)}</span>` : ""}</td>` +
        `<td class=r>${esc(line.quantity)} × ${esc(line.unitPrice)}</td><td class=r>${esc(line.lineTotal)}</td></tr>`,
    )
    .join("");
  const paid = paper.payments
    .map((payment) => `<div class=row><span>${esc(payment.method)}</span><span class=r>${esc(payment.amount)}</span></div>`)
    .join("");
  const tax = paper.layout.showTaxLines
    ? `<div class=row><span>Tax ${esc(paper.totals.taxRate)}%</span><span class=r>${esc(paper.totals.tax)}</span></div>`
    : "";
  return (
    "<!doctype html><html><head><meta charset=utf-8><title>" + esc(paper.receiptNo) + "</title>" +
    "<style>body{font:12px/1.45 ui-monospace,monospace;width:" +
    (paper.layout.paperFormat === "receipt_58" ? "58mm" : "80mm") +
    ";margin:0 auto}h1{font-size:14px;margin:0 0 2px;text-align:center}" +
    ".row{display:flex;justify-content:space-between}table{width:100%;border-collapse:collapse}" +
    "td{padding:1px 0;vertical-align:top}.r{text-align:right;white-space:nowrap}" +
    ".sku{opacity:.6;font-size:10px}hr{border:0;border-top:1px dashed #999;margin:6px 0}" +
    ".void{font-weight:700;text-align:center;letter-spacing:1px}</style></head><body>" +
    (paper.layout.headerText ? `<div style="text-align:center">${esc(paper.layout.headerText)}</div>` : "") +
    `<h1>${esc(paper.branch.name)}</h1>` +
    (paper.branch.city ? `<div style="text-align:center">${esc(paper.branch.city)}</div>` : "") +
    `<div class=row><span>${esc(paper.receiptNo)}</span><span>${esc(paper.saleOn)}</span></div>` +
    (paper.layout.showCashier && paper.cashier ? `<div>By ${esc(paper.cashier)}${paper.terminal ? ` · ${esc(paper.terminal)}` : ""}</div>` : "") +
    (paper.customer.name ? `<div>${esc(paper.customer.name)}</div>` : "") +
    "<hr><table>" + rows + "</table><hr>" +
    `<div class=row><span>Total</span><span class=r><b>${esc(paper.totals.total)}</b></span></div>` +
    paid + tax +
    (paper.voided ? "<hr><div class=void>*** VOIDED ***</div>" : "") +
    (paper.layout.returnPolicy ? `<div style="margin-top:6px">${esc(paper.layout.returnPolicy)}</div>` : "") +
    (paper.layout.footerText ? `<div style="margin-top:6px;text-align:center">${esc(paper.layout.footerText)}</div>` : "") +
    "</body></html>"
  );
}

/** One key per intended sale. Minted when the cart is started, never per attempt. */
function newSaleKey(): string {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `sale-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function PosScreen() {
  // The operator is the PIN session this counter was opened with. The till itself is NOT read from
  // it: which terminal the shift is on is the server's answer (see the context effect below).
  const operator = usePosSession();

  const [context, setContext] = React.useState<TillContext | null>(null);
  const [contextError, setContextError] = React.useState<TillError | null>(null);
  const [loadingContext, setLoadingContext] = React.useState(true);
  // Bumped by Retry and by a completed sale, so the drawer figure follows the money.
  const [contextNonce, setContextNonce] = React.useState(0);

  const [query, setQuery] = React.useState("");
  const [results, setResults] = React.useState<TillProduct[]>([]);
  const [hasMore, setHasMore] = React.useState(false);
  const [catalogError, setCatalogError] = React.useState<TillError | null>(null);
  const [searching, setSearching] = React.useState(false);

  const [cart, setCart] = React.useState<TillCartLine[]>([]);
  // The sale's intent. Held across retries of the same cart; thrown away when the cart is emptied.
  const [cartKey, setCartKey] = React.useState<string | null>(null);

  const [payOpen, setPayOpen] = React.useState(false);
  const [tender, setTender] = React.useState<Tender>("cash");
  const [received, setReceived] = React.useState("");
  const [completing, setCompleting] = React.useState(false);
  const [payError, setPayError] = React.useState<TillError | null>(null);
  const [receipt, setReceipt] = React.useState<{ receipt: SaleReceipt; replayed: boolean; change: number } | null>(null);

  const [lockOpen, setLockOpen] = React.useState(false);
  const [notice, setNotice] = React.useState<string | null>(null);

  // Which counter-operations dialog is up. One piece of state, because two of these open at once
  // would mean two things asking for the operator's attention at a counter.
  const [ops, setOps] = React.useState<"none" | "open" | "cash" | "close" | "holds" | "customer">("none");
  const [printing, setPrinting] = React.useState(false);
  const [customer, setCustomer] = React.useState<{ id: string; name: string } | null>(null);
  const [movements, setMovements] = React.useState<CashMovement[]>([]);

  const searchRef = React.useRef<HTMLInputElement>(null);
  const fullScreen = useFullScreen();

  // ---- Context: which till is this, and is a drawer open on it -------------------------------

  React.useEffect(() => {
    if (!operator) return;
    const controller = new AbortController();
    let live = true;
    setLoadingContext(true);
    getTillContext({ signal: controller.signal })
      .then((next) => {
        if (!live) return;
        setContext(next);
        setContextError(null);
      })
      .catch((error) => {
        if (!live || controller.signal.aborted) return;
        setContextError(toTillError(error));
      })
      .finally(() => {
        if (live) setLoadingContext(false);
      });
    return () => {
      live = false;
      controller.abort();
    };
  }, [operator, contextNonce]);

  // More than one terminal on a branch is a choice the PIN sign-in endpoint will make; until it
  // does, the counter shows the first one the server reports rather than inventing a name.
  const till = context?.terminals[0];
  const drawer = till ? context?.openRegisters[till.id] : undefined;
  const cashierName = operator?.staffName ?? "";

  // ---- Catalogue -----------------------------------------------------------------------------

  const term = query.trim();

  React.useEffect(() => {
    if (!till) return;
    // Two characters is the contract's floor: a one-letter search is a wall of rows, and the
    // server refuses an unfiltered read outright. Saying so here avoids a 422 per keystroke.
    if (term.length < 2) {
      setResults([]);
      setHasMore(false);
      setCatalogError(null);
      setSearching(false);
      return;
    }

    const controller = new AbortController();
    setSearching(true);
    const timer = setTimeout(() => {
      searchTillCatalog({ q: term, limit: 30, signal: controller.signal })
        .then((page) => {
          if (controller.signal.aborted) return;
          setResults(page.rows);
          setHasMore(page.hasMore);
          setCatalogError(null);
        })
        .catch((error) => {
          if (controller.signal.aborted) return;
          // A refused search is reported with the server's message. An empty grid would look like
          // "no such product", which is a different and often false statement.
          setResults([]);
          setHasMore(false);
          setCatalogError(toTillError(error));
        })
        .finally(() => {
          if (!controller.signal.aborted) setSearching(false);
        });
    }, 200);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [term, till]);

  // ---- Cart ----------------------------------------------------------------------------------

  const preview = React.useMemo<PosTotals>(() => {
    if (!till) return NO_TOTALS;
    // `roundingIncrement: 0` is not an oversight. `POST /api/v1/sales` totals the lines at the
    // catalogue price and the terminal's rate and does not apply the drawer rounding, so a preview
    // that rounded would ask for a tender the server refuses as "not the total".
    return posTotals(
      { taxRate: Number(till.taxRate), taxInclusive: till.taxInclusive, roundingIncrement: 0 },
      cart,
    );
  }, [till, cart]);

  const isCash = tender === "cash";
  const tendered = isCash ? Number(received) || 0 : preview.total;
  const change = Math.max(0, tendered - preview.total);

  function flash(message: string) {
    setNotice(message);
    setTimeout(() => setNotice(null), 5000);
  }

  function clearCart() {
    setCart([]);
    // The intent is gone with the basket: a new basket is a new sale and must not reuse the key.
    setCartKey(null);
  }

  /** Park what is on the counter. Prices travel for display only; the sale re-prices itself. */
  async function holdCart() {
    if (!till || cart.length === 0) return;
    try {
      await parkCurrentCart({
        till,
        ...(customer ? { customerId: customer.id } : {}),
        lines: cart.map((line) => ({
          productId: line.productId,
          name: line.name,
          sku: line.sku,
          quantity: line.quantity,
          ...(line.unitId ? { unitId: line.unitId } : {}),
          unitPrice: line.priceText,
          discount: line.discount,
          lineTotal: (line.price * line.quantity - line.discount).toFixed(2),
        })),
      });
      clearCart();
      setCustomer(null);
      flash("Cart parked. Resume it from Held on this till.");
    } catch (error) {
      flash(toTillError(error).message);
    }
  }

  /**
   * A resumed cart carries the price it was parked with. `onHand` is a live figure the cart no
   * longer knows until the line is searched again, so it is left blank — display only, because
   * the server re-checks stock when the sale is created and that is the guard that counts.
   */
  function takeCart(held: HeldCart) {
    setCart(
      held.lines.map((line) => ({
        productId: line.productId,
        name: line.name,
        sku: line.sku ?? "",
        quantity: Number(line.quantity),
        price: Number(line.unitPrice),
        priceText: line.unitPrice,
        discount: Number(line.discount) || 0,
        unitId: line.unitId ?? null,
        onHand: "",
      })),
    );
    if (held.customerId) setCustomer({ id: held.customerId, name: held.customerName });
    flash(`Cart #${held.holdNumber} is back on the counter.`);
  }

  /**
   * Ask the server for the paper, then hand it to the browser's print path.
   *
   * The POST is the point: it writes the `reprint` row, so a receipt that reaches a customer twice
   * is on the record. The hidden iframe exists so the printer gets the receipt and not the whole
   * counter screen, and because a popup window is exactly what a kiosk browser blocks.
   */
  async function printTheReceipt() {
    if (!receipt) return;
    setPrinting(true);
    try {
      const paper = await printReceipt(receipt.receipt.id);
      const frame = document.createElement("iframe");
      frame.setAttribute("aria-hidden", "true");
      frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
      document.body.appendChild(frame);
      const doc = frame.contentDocument;
      if (doc) {
        doc.open();
        doc.write(receiptHtml(paper));
        doc.close();
        frame.contentWindow?.focus();
        frame.contentWindow?.print();
      }
      window.setTimeout(() => frame.remove(), 60_000);
      flash(`${paper.receiptNo} sent to the printer.`);
    } catch (error) {
      flash(toTillError(error).message);
    } finally {
      setPrinting(false);
    }
  }

  async function askToClose() {
    setOps("close");
    if (!drawer) return;
    try {
      setMovements(await listCashMovements({ registerId: drawer.id }));
    } catch {
      // The list is context for the count, not a precondition of it.
      setMovements([]);
    }
  }

  function canAddMore(product: TillProduct, goingIn: number): boolean {
    if (!till || till.allowNegativeStock) return true;
    const inCart = cart.find((l) => l.productId === product.id)?.quantity ?? 0;
    return inCart + goingIn <= Number(product.onHand);
  }

  function addToCart(product: TillProduct) {
    if (!till) return;
    if (!canAddMore(product, 1)) {
      flash(`${product.name}: ${qtyText(product.onHand)} on hand at this branch — the server would refuse this line.`);
      return;
    }
    setCart((current) => {
      const existing = current.find((l) => l.productId === product.id);
      if (existing) {
        return current.map((l) => (l.productId === product.id ? { ...l, quantity: l.quantity + 1 } : l));
      }
      return [
        ...current,
        {
          productId: product.id,
          name: product.name,
          sku: product.sku,
          // Display only: the server prices the line from its own catalogue row.
          priceText: product.price,
          price: Number(product.price),
          quantity: 1,
          discount: 0,
          unitId: null,
          onHand: product.onHand,
          priceSource: "shelf" as const,
        },
      ];
    });
    // One key per cart, minted when the sale starts and reused by every retry of it.
    setCartKey((key) => key ?? newSaleKey());
  }

  function setQty(productId: string, qty: number) {
    if (qty > 0) {
      const line = cart.find((l) => l.productId === productId);
      if (line && !till?.allowNegativeStock && qty > Number(line.onHand)) {
        flash(`${line.name}: only ${qtyText(line.onHand)} on hand at this branch.`);
        return;
      }
    }
    setCart((current) =>
      qty <= 0
        ? current.filter((l) => l.productId !== productId)
        : current.map((l) => (l.productId === productId ? { ...l, quantity: qty } : l)),
    );
  }

  /**
   * A line discount is whole-line money off and is submitted, because the contract accepts it.
   * It is capped at the till's own ceiling here so the cashier sees the limit instead of a 403
   * after the fact.
   */
  function setDiscount(productId: string, value: number) {
    if (!till?.allowDiscount) return;
    const line = cart.find((l) => l.productId === productId);
    if (!line) return;
    const ceiling = discountCeiling({ maxDiscountPercent: Number(till.maxDiscountPercent) }, line.price * line.quantity);
    const next = Math.max(0, Math.min(Number.isFinite(value) ? value : 0, ceiling));
    if (value > ceiling) flash(`Discount capped at ${till.maxDiscountPercent}% of the line.`);
    setCart((current) => current.map((l) => (l.productId === productId ? { ...l, discount: next } : l)));
  }

  /** Enter in the search box is the scanner path: an exact barcode first, then the top match. */
  async function submitScan() {
    const code = term;
    if (!till || code.length === 0) return;
    if (code.length >= 3) {
      try {
        const exact = await searchTillCatalog({ barcode: code, includeOutOfStock: false, limit: 1 });
        if (exact.rows.length > 0) {
          addToCart(exact.rows[0]);
          setQuery("");
          return;
        }
      } catch (error) {
        const failure = toTillError(error);
        if (failure.isForbidden || failure.isUnauthenticated) {
          setCatalogError(failure);
          return;
        }
      }
    }
    if (results.length > 0) {
      addToCart(results[0]);
      setQuery("");
    }
  }

  // ---- Taking the money ----------------------------------------------------------------------

  // One place decides whether money may be taken, so every CTA agrees on it.
  const blocker: Blocker =
    !till
      ? { label: "No counter available", hint: "The server reports no active terminal for this branch." }
      : cart.length === 0
        ? null
        : till.requireShift && !drawer
          ? {
              label: "No open drawer on this till",
              hint: "Open a shift from the counter menu and take the money in. The float is what the drawer is counted against at close.",
            }
          : null;

  function openPayment(method: Tender) {
    setTender(method);
    setPayError(null);
    setReceived(preview.total.toFixed(2));
    setPayOpen(true);
  }

  /**
   * The commit. Everything the server can derive is left to the server:
   *
   *   * no price, no line total, no tax, no receipt number — the body below cannot express one;
   *   * no branch and no staff id — both come from the session;
   *   * payments sum to the preview total (the server refuses anything else), and a cash tender
   *     names the open register, because cash has a drawer behind it.
   *
   * `cartKey` is the intent, not the attempt. A dropped response followed by a retry arrives with
   * the same key and comes back flagged `replayed` with the FIRST receipt, which is shown instead
   * of a second one being made.
   */
  async function completeSale() {
    if (!till || !operator || blocker || cart.length === 0 || completing) return;
    if (isCash && tendered < preview.total) return;

    const key = cartKey ?? newSaleKey();
    if (!cartKey) setCartKey(key);

    setCompleting(true);
    setPayError(null);
    try {
      const { receipt, replayed } = await createSale(
        {
          terminalId: till.id,
          // Cash is the tender that needs a drawer to go into; the server refuses cash without one.
          ...(drawer ? { registerId: drawer.id } : {}),
          ...(customer ? { customerId: customer.id } : {}),
          lines: cart.map((line) => ({
            productId: line.productId,
            quantity: line.quantity,
            ...(line.unitId ? { unitId: line.unitId } : {}),
            discount: line.discount,
          })),
          payments: [{ method: tender, amount: Number(preview.total.toFixed(2)) }],
        },
        key,
      );

      setReceipt({ receipt, replayed, change: isCash ? change : 0 });
      setPayOpen(false);
      clearCart();
      setReceived("");
      // The drawer moved: re-read the context so the expected cash follows the sale.
      setContextNonce((n) => n + 1);
      if (replayed) {
        flash(`${receipt.receiptNo} was already recorded — nothing was charged twice.`);
      }
    } catch (error) {
      // Every refusal keeps the basket: nothing was written on a 4xx, so the cashier can correct
      // the line or the tender and press again with the same key.
      setPayError(toTillError(error));
    } finally {
      setCompleting(false);
    }
  }

  // ---- Render --------------------------------------------------------------------------------

  // Nobody is behind the counter until they have opened it with their PIN.
  if (!operator) return <PosLoginPanel />;

  if (loadingContext && !context) {
    return (
      <Card className="mx-auto max-w-md gap-4 py-8 text-center">
        <CardContent className="text-sm text-muted-foreground">Reading this terminal from the server…</CardContent>
      </Card>
    );
  }

  if (contextError && !context) {
    return (
      <Card className="mx-auto max-w-md gap-4 py-8 text-center">
        <CardContent className="flex flex-col items-center gap-3">
          <AlertTriangleIcon className="size-8 text-destructive" />
          <div>
            <CardTitle className="text-base">The counter could not be loaded</CardTitle>
            {/* The server's own words: a 403 that names the grant, a 401 that means sign in again. */}
            <p className="mt-1 text-sm text-muted-foreground">{contextError.message}</p>
            {contextError.requestId ? (
              <p className="mt-1 font-mono text-[11px] text-muted-foreground">request {contextError.requestId}</p>
            ) : null}
          </div>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => setContextNonce((n) => n + 1)}>
              Try again
            </Button>
            {contextError.isUnauthenticated ? (
              <Button render={<Link href="/sign-in" />}>Sign in again</Button>
            ) : null}
          </div>
        </CardContent>
      </Card>
    );
  }

  if (!till) {
    return (
      <Card className="mx-auto max-w-md gap-4 py-8 text-center">
        <CardContent className="flex flex-col items-center gap-3">
          <VaultIcon className="size-8 text-muted-foreground" />
          <div>
            <CardTitle className="text-base">No counter is configured here</CardTitle>
            <p className="mt-1 text-sm text-muted-foreground">
              This branch has no active terminal, so there is nothing to sell from. Nothing is shown in its
              place — a counter with no terminal has no drawer, no tax rate and no receipt sequence.
            </p>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <div
      className={cn(
        "grid grid-cols-1 gap-4 lg:grid-cols-[1fr_380px]",
        fullScreen.active ? "fixed inset-0 z-30 h-svh overflow-hidden bg-background p-4" : "h-[calc(100svh-7.5rem)]",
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
                // A barcode gun sends the code then Enter. This is what makes the box a scanner.
                if (e.key !== "Enter") return;
                e.preventDefault();
                void submitScan();
              }}
              placeholder="Scan a barcode, or type 2+ characters of a name or SKU…"
              className="pl-9"
            />
          </div>
          <Button variant="outline" onClick={() => searchRef.current?.focus()} title="Focus the scan box">
            <ScanBarcodeIcon />
            Scan
          </Button>

          {/* The terminal is the server's answer, not a switcher. */}
          <div className="flex items-center gap-2 rounded-lg border bg-card px-3 py-1.5">
            <VaultIcon className="size-4 text-muted-foreground" />
            <div className="leading-tight">
              <div className="text-sm font-medium">{till.name}</div>
              <div className="text-[11px] text-muted-foreground">
                {till.receiptPrefix} · {drawer ? `drawer open` : till.requireShift ? "no drawer open" : "shift not required"}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 rounded-lg border bg-card px-3 py-1.5">
            <UserRoundIcon className="size-4 text-muted-foreground" />
            <div className="leading-tight">
              <div className="text-sm font-medium">{operator.staffName}</div>
              <div className="text-[11px] text-muted-foreground">{operator.role}</div>
            </div>
          </div>

          <DropdownMenu>
            <DropdownMenuTrigger
              render={<Button variant="outline" size="icon" aria-label="Counter options" />}
            >
              <MoreHorizontalIcon />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-64">
              <DropdownMenuLabel>
                {drawer ? `Drawer open · ${moneyText(drawer.expectedCash)} expected` : "No drawer open on this till"}
              </DropdownMenuLabel>
              {drawer ? (
                <>
                  <DropdownMenuItem onClick={() => setOps("cash")}>Cash in / cash out</DropdownMenuItem>
                  <DropdownMenuItem onClick={askToClose}>
                    <LockKeyholeIcon />
                    Close shift and count the drawer
                  </DropdownMenuItem>
                </>
              ) : (
                <DropdownMenuItem onClick={() => setOps("open")}>
                  <VaultIcon />
                  Open shift on this till
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onClick={() => setOps("holds")}>Held carts</DropdownMenuItem>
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

        <div className="grid min-h-0 flex-1 grid-cols-2 content-start gap-3 overflow-y-auto pb-2 sm:grid-cols-3 xl:grid-cols-4">
          {results.map((product) => {
            const left = Number(product.onHand);
            return (
              <button
                key={product.id}
                onClick={() => addToCart(product)}
                className="group flex flex-col rounded-xl border bg-card p-3 text-left transition-all hover:border-primary hover:shadow-sm"
              >
                <div className="mb-2 grid h-20 place-items-center rounded-lg bg-muted text-muted-foreground">
                  <ShoppingBagIcon className="size-7" />
                </div>
                <span className="line-clamp-2 min-h-9 text-sm font-medium leading-tight">{product.name}</span>
                <span className="mt-1 text-[11px] text-muted-foreground">{product.sku}</span>
                <span className="mt-1.5 flex items-center justify-between">
                  <span className="text-sm font-semibold tabular-nums">{moneyText(product.price)}</span>
                  {left <= 0 && (
                    <Badge variant="destructive" className="text-[10px]">
                      Out here
                    </Badge>
                  )}
                </span>
              </button>
            );
          })}

          {results.length === 0 && !catalogError && (
            <div className="col-span-full py-16 text-center text-sm text-muted-foreground">
              {term.length === 0
                ? "Scan a barcode or type at least two characters to find a product."
                : term.length < 2
                  ? "One more character — the catalogue search needs at least two."
                  : searching
                    ? "Searching…"
                    : `No product matches “${term}”. That is the answer from the catalogue, not an error.`}
            </div>
          )}

          {catalogError && (
            <div className="col-span-full flex items-start gap-2 rounded-lg bg-destructive/10 px-3 py-2 text-xs text-destructive">
              <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0" />
              <span>{catalogError.message}</span>
            </div>
          )}

          {hasMore && (
            <div className="col-span-full rounded-lg border border-dashed py-2 text-center text-xs text-muted-foreground">
              Showing the first {results.length} matches — type more of the name, SKU or barcode to narrow it.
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
            <Button
              variant="ghost"
              size="sm"
              disabled={cart.length === 0}
              title="Park this cart on the till and serve someone else"
              onClick={holdCart}
            >
              Hold
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setOps("holds")}>
              Held
            </Button>
          </div>
        </CardHeader>
        <CardContent className="min-h-0 flex-1 overflow-y-auto p-0">
          {cart.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 py-10 text-center text-muted-foreground">
              <ShoppingBagIcon className="size-8 opacity-40" />
              <p className="text-sm">Cart is empty. Tap a product to add it.</p>
            </div>
          ) : (
            <ul className="divide-y">
              {cart.map((line, index) => (
                <li key={line.productId} className="px-3 py-2">
                  <div className="flex items-start gap-2">
                    <span className="w-4 shrink-0 text-right text-[11px] tabular-nums text-muted-foreground">
                      {index + 1}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium">{line.name}</div>
                      <div className="text-[11px] text-muted-foreground">
                        {line.sku}
                        {!till.allowNegativeStock && line.onHand && ` · ${qtyText(line.onHand)} on hand`}
                      </div>
                    </div>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-6 text-muted-foreground"
                      onClick={() => setQty(line.productId, 0)}
                    >
                      <XIcon className="size-3.5" />
                    </Button>
                  </div>
                  <div className="mt-1.5 flex items-center gap-2 pl-6">
                    <span className="text-xs tabular-nums text-muted-foreground">{moneyText(line.priceText)} each</span>
                    <div className="ml-auto flex items-center gap-1">
                      <Button variant="outline" size="icon" className="size-6" onClick={() => setQty(line.productId, line.quantity - 1)}>
                        <MinusIcon className="size-3" />
                      </Button>
                      <span className="w-6 text-center text-sm tabular-nums">{line.quantity}</span>
                      <Button variant="outline" size="icon" className="size-6" onClick={() => setQty(line.productId, line.quantity + 1)}>
                        <PlusIcon className="size-3" />
                      </Button>
                    </div>
                    {till.allowDiscount && (
                      <Input
                        type="number"
                        step="0.01"
                        min="0"
                        value={line.discount || ""}
                        placeholder="Disc"
                        onChange={(e) => setDiscount(line.productId, Number(e.target.value))}
                        className="h-7 w-16 text-right text-sm tabular-nums"
                        title={`Up to ${till.maxDiscountPercent}% of this line`}
                      />
                    )}
                    <span className="w-16 text-right text-sm font-medium tabular-nums">
                      {formatCurrency(line.price * line.quantity - line.discount)}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
        <CardFooter className="flex-col gap-2 border-t p-4">
          <Button variant="outline" size="sm" className="w-full justify-start" onClick={() => setOps("customer")}>
            <UserRoundIcon />
            <span className="truncate">{customer ? customer.name : "Walk-in customer"}</span>
            {customer ? (
              <span className="ml-auto text-[10px] text-muted-foreground">change</span>
            ) : (
              <span className="ml-auto text-[10px] text-muted-foreground">attach</span>
            )}
          </Button>

          <div className="w-full space-y-1 text-sm">
            <div className="flex justify-between text-muted-foreground">
              <span>Subtotal</span>
              <span className="tabular-nums">{formatCurrency(preview.gross)}</span>
            </div>
            {preview.lineDiscount > 0 && (
              <div className="flex justify-between text-muted-foreground">
                <span>Discount</span>
                <span className="tabular-nums">-{formatCurrency(preview.lineDiscount)}</span>
              </div>
            )}
            <div className="flex justify-between text-muted-foreground">
              <span>
                Tax ({till.taxRate}%{till.taxInclusive ? " incl." : ""})
              </span>
              <span className="tabular-nums">{formatCurrency(preview.tax)}</span>
            </div>
            <Separator className="my-1.5" />
            <div className="flex justify-between text-base font-semibold">
              <span>Total</span>
              <span className="tabular-nums">{formatCurrency(preview.total)}</span>
            </div>
            {/* Said out loud, because it is the one number on this screen the browser decided. */}
            <p className="text-[10px] leading-snug text-muted-foreground">
              Preview only — the server prices the lines and issues the total on the receipt.
            </p>
          </div>

          {blocker && (
            <p className="w-full rounded-lg bg-warning/10 px-3 py-2 text-xs text-warning-foreground">
              {blocker.label} — {blocker.hint}
            </p>
          )}

          <div className="grid w-full grid-cols-2 gap-1.5 pt-1">
            {OFFERED_TENDERS.map((method) => (
              <Button
                key={method}
                variant="outline"
                size="sm"
                disabled={cart.length === 0 || Boolean(blocker)}
                onClick={() => openPayment(method)}
              >
                {TENDER_LABEL[method]}
              </Button>
            ))}
          </div>
          <Button
            className="w-full"
            size="lg"
            disabled={cart.length === 0 || Boolean(blocker)}
            onClick={() => openPayment("cash")}
          >
            Charge {formatCurrency(preview.total)}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="text-destructive"
            disabled={cart.length === 0}
            onClick={clearCart}
          >
            <Trash2Icon className="size-3.5" />
            Clear sale
          </Button>
        </CardFooter>
      </Card>

      {/* Payment */}
      <Dialog open={payOpen} onOpenChange={setPayOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Take payment</DialogTitle>
            <DialogDescription>
              {formatCurrency(preview.total)} preview · {till.name}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            <div className="grid grid-cols-2 gap-1.5">
              {OFFERED_TENDERS.map((method) => (
                <button
                  key={method}
                  onClick={() => {
                    setTender(method);
                    setPayError(null);
                  }}
                  className={cn(
                    "rounded-lg border px-3 py-2 text-sm font-medium transition-colors",
                    tender === method ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:border-primary/60",
                  )}
                >
                  {TENDER_LABEL[method]}
                </button>
              ))}
            </div>
            <p className="text-[11px] text-muted-foreground">
              Gift card tender is not offered: the contract needs the card it is spent from, and there is no card
              picker on this till yet.
            </p>

            {isCash ? (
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
                  <span className="font-semibold tabular-nums">{formatCurrency(change)}</span>
                </div>
                {drawer ? (
                  <p className="text-[11px] text-muted-foreground">
                    Cash goes into register {drawer.name} · {moneyText(drawer.expectedCash)} expected before this sale.
                  </p>
                ) : (
                  <p className="flex items-start gap-1.5 rounded-lg bg-warning/10 px-3 py-2 text-[11px] text-warning-foreground">
                    <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0" />
                    No drawer is open on this till, so the server will refuse a cash tender.
                  </p>
                )}
              </>
            ) : (
              <div className="rounded-lg border bg-muted/40 px-3 py-2 text-sm">
                <span className="text-muted-foreground">Charged to</span>{" "}
                <span className="font-medium">{TENDER_LABEL[tender]}</span>
                <span className="ml-2 text-muted-foreground">— no change to give.</span>
              </div>
            )}

            {payError && (
              <div className="flex items-start gap-1.5 rounded-lg bg-destructive/10 px-3 py-2 text-xs text-destructive">
                <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0" />
                <div>
                  {/* The server's message, verbatim: INSUFFICIENT_STOCK, PERIOD_CLOSED, a 403 that
                      names the grant, a 422 that says the tenders are not the total. */}
                  <p>{payError.message}</p>
                  {payError.retryable ? <p className="mt-1 opacity-80">Sending it again may work — the basket is unchanged.</p> : null}
                  {payError.requestId ? <p className="mt-1 font-mono text-[10px] opacity-80">request {payError.requestId}</p> : null}
                </div>
              </div>
            )}

            {till.quickAmounts.length > 0 && isCash && (
              <div className="flex flex-wrap gap-2">
                {till.quickAmounts.map((amount) => (
                  <Button
                    key={amount}
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setReceived(String((Number(received) || 0) + Number(amount)))}
                  >
                    +{moneyText(amount)}
                  </Button>
                ))}
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPayOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={completeSale}
              disabled={completing || (isCash && tendered < preview.total)}
            >
              {completing ? "Completing…" : "Complete sale"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* The server's receipt — the only place a sale total is stated as fact. */}
      <Dialog open={receipt !== null} onOpenChange={(open) => !open && setReceipt(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{receipt?.replayed ? "Already recorded" : "Sale recorded"}</DialogTitle>
            <DialogDescription>
              {receipt?.replayed
                ? "A retry of the same sale. This is the receipt the server issued the first time — nothing was charged twice."
                : "Written by the server: header, lines, stock, movements, drawer and receipt number, in one transaction."}
            </DialogDescription>
          </DialogHeader>
          {receipt && (
            <div className="grid gap-2 text-sm">
              <div className="flex items-center justify-between rounded-lg border bg-muted/40 px-3 py-2">
                <span className="font-mono text-base font-semibold">{receipt.receipt.receiptNo}</span>
                <span className="text-xs text-muted-foreground">{receipt.receipt.saleOn}</span>
              </div>
              <div className="flex justify-between text-muted-foreground">
                <span>Subtotal</span>
                <span className="tabular-nums">{moneyText(receipt.receipt.subtotal)}</span>
              </div>
              <div className="flex justify-between text-muted-foreground">
                <span>Discount</span>
                <span className="tabular-nums">{moneyText(receipt.receipt.discount)}</span>
              </div>
              <div className="flex justify-between text-muted-foreground">
                <span>Tax</span>
                <span className="tabular-nums">{moneyText(receipt.receipt.tax)}</span>
              </div>
              <Separator />
              <div className="flex justify-between text-base font-semibold">
                <span>Total</span>
                {/* The decimal string the database holds, grouped but never re-rounded. */}
                <span className="tabular-nums">{moneyText(receipt.receipt.total)}</span>
              </div>
              {receipt.receipt.payments.map((payment, index) => (
                <div key={index} className="flex justify-between text-xs text-muted-foreground">
                  <span>Paid · {TENDER_LABEL[payment.method as Tender] ?? payment.method}</span>
                  <span className="tabular-nums">{moneyText(payment.amount)}</span>
                </div>
              ))}
              {receipt.change > 0 && (
                <div className="flex justify-between text-xs text-muted-foreground">
                  <span>Change given</span>
                  <span className="tabular-nums">{formatCurrency(receipt.change)}</span>
                </div>
              )}
            </div>
          )}
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setReceipt(null)}>
              Close
            </Button>
            <Button
              variant="secondary"
              disabled={printing}
              title="Reprints are written to the counter log, so a receipt can be accounted for twice."
              onClick={printTheReceipt}
            >
              {printing ? "Sending…" : "Print"}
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
              The PIN session ends and the gate comes back up with it. The drawer is left open on
              purpose: a shift is closed by counting it, from the counter menu, not by locking the
              screen.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setLockOpen(false)}>
              Cancel
            </Button>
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

      {/* Counter operations: the drawer, the carts, the customer. */}
      {till && (
        <>
          <ShiftOpenDialog
            open={ops === "open"}
            onOpenChange={(next) => setOps(next ? "open" : "none")}
            till={till}
            onDone={() => {
              setContextNonce((n) => n + 1);
              flash("Shift open. The drawer figure is now counted against it.");
            }}
          />
          <ShiftCloseDialog
            open={ops === "close"}
            onOpenChange={(next) => setOps(next ? "close" : "none")}
            till={till}
            drawer={drawer}
            movements={movements}
            onDone={() => {
              setMovements([]);
              setContextNonce((n) => n + 1);
              flash("Shift closed and counted.");
            }}
          />
          <CashMoveDialog
            open={ops === "cash"}
            onOpenChange={(next) => setOps(next ? "cash" : "none")}
            drawer={drawer}
            onDone={() => setContextNonce((n) => n + 1)}
          />
          <HoldsDialog
            open={ops === "holds"}
            onOpenChange={(next) => setOps(next ? "holds" : "none")}
            till={till}
            onResume={takeCart}
            onDone={() => flash("Cart discarded.")}
          />
          <CustomerDialog
            open={ops === "customer"}
            onOpenChange={(next) => setOps(next ? "customer" : "none")}
            onPick={setCustomer}
            onClear={() => setCustomer(null)}
          />
        </>
      )}

      {notice && (
        <div className="fixed bottom-6 left-1/2 z-50 max-w-[92vw] -translate-x-1/2 rounded-full bg-primary px-4 py-2 text-center text-sm font-medium text-white shadow-lg">
          {notice}
        </div>
      )}
    </div>
  );
}
