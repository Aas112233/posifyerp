"use client";

// Quotations — issue paper, sell it, or close it. Over `/api/v1/quotations*`.
//
// WHAT THE BROWSER MAY AND MAY NOT SAY
//   Creating a quote sends product ids, quantities and whole-line discounts. The prices,
//   subtotal, VAT and total come back from the server — a client that could type a promised
//   price is a shop that can promise any price.
//
//   Converting sends tenders only. The receipt's money is the server's answer, shown next to
//   the quote's promised total so a price that moved since the quote is VISIBLE at the
//   counter rather than a surprise in the day's figures.
//
// IDEMPOTENCY
//   One key per create, one per convert-intent, both reused across retries: a quote retried
//   is one quote; a convert retried replays the FIRST receipt (the sale claims the same key).

import * as React from "react";
import {
  BanIcon,
  CheckCircle2Icon,
  PlusIcon,
  ReceiptTextIcon,
  ScrollTextIcon,
  SearchIcon,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { StatusBadge } from "@/components/shared/status-badge";
import { DIALOG_SIZES } from "@/components/shared/dialog-sizes";
import { newIdempotencyKey } from "@/lib/api/client";
import { ApiClientError } from "@/lib/api/client";
import {
  convertQuotation,
  createQuotation,
  declineQuotation,
  getQuotation,
  listQuotations,
  type Quotation,
  type QuotationRow,
} from "@/lib/api/quotations";
import {
  getTillContext,
  searchCustomers,
  searchTillCatalog,
  type CustomerSummary,
  type TillProduct,
  type TillRegister,
  type TillTerminal,
} from "@/lib/pos/api";
import { formatMoneyString } from "@/lib/utils";
import { cn } from "@/lib/utils";

const words = (error: unknown, fallback: string): string =>
  error instanceof ApiClientError || error instanceof Error ? error.message : fallback;

/** The draft line before the server prices it — quantity and discount only. */
type DraftLine = {
  product: TillProduct;
  quantity: string;
  discount: string;
};

function CreateQuoteDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (next: boolean) => void;
  onCreated: (q: Quotation) => void;
}) {
  const [term, setTerm] = React.useState("");
  const [products, setProducts] = React.useState<TillProduct[]>([]);
  const [lines, setLines] = React.useState<DraftLine[]>([]);
  const [customer, setCustomer] = React.useState<CustomerSummary | null>(null);
  const [customerTerm, setCustomerTerm] = React.useState("");
  const [customerResults, setCustomerResults] = React.useState<CustomerSummary[]>([]);
  const [validUntil, setValidUntil] = React.useState("");
  const [note, setNote] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const keyRef = React.useRef<string | null>(null);

  // Search the catalogue the same way the till does — server-side, branch stock included.
  React.useEffect(() => {
    if (!open) return;
    const q = term.trim();
    if (q.length < 2) {
      setProducts([]);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      searchTillCatalog({ q, limit: 8, includeOutOfStock: true, signal: controller.signal })
        .then((page) => setProducts(page.rows))
        .catch((e) => {
          if (controller.signal.aborted || (e instanceof DOMException && e.name === "AbortError")) return;
          setProducts([]);
        });
    }, 200);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [term, open]);

  React.useEffect(() => {
    const q = customerTerm.trim();
    if (q.length < 2) {
      setCustomerResults([]);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      searchCustomers({ q, limit: 6, signal: controller.signal })
        .then(setCustomerResults)
        .catch(() => setCustomerResults([]));
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [customerTerm]);

  function addProduct(product: TillProduct) {
    setLines((current) =>
      current.some((l) => l.product.id === product.id)
        ? current
        : [...current, { product, quantity: "1", discount: "0" }],
    );
    setTerm("");
    setProducts([]);
  }

  async function submit() {
    if (lines.length === 0) {
      setError("A quote with no lines promises nothing.");
      return;
    }
    if (!keyRef.current) keyRef.current = newIdempotencyKey("quote-create");
    setBusy(true);
    setError(null);
    try {
      const created = await createQuotation({
        ...(customer ? { customerId: customer.id } : {}),
        ...(validUntil ? { validUntil } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
        lines: lines.map((l) => ({
          productId: l.product.id,
          quantity: Number(l.quantity),
          discount: Number(l.discount) || 0,
        })),
        idempotencyKey: keyRef.current,
      });
      keyRef.current = null;
      setLines([]);
      setCustomer(null);
      setNote("");
      onOpenChange(false);
      onCreated(created);
      toast.success(`${created.quoteNo} issued`);
    } catch (e) {
      setError(words(e, "The quote was not written."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={DIALOG_SIZES.document}>
        <DialogHeader>
          <DialogTitle>New quotation</DialogTitle>
          <DialogDescription>
            Prices come from the catalogue at issue; the shop promises that figure until the
            validity date, and nothing here reserves stock.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4 md:grid-cols-2">
          <div className="grid content-start gap-2">
            <span className="text-sm font-medium">Products</span>
            <div className="relative">
              <SearchIcon className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={term}
                onChange={(e) => setTerm(e.target.value)}
                placeholder="Type 2+ characters…"
                className="pl-8"
              />
            </div>
            <ul className="grid max-h-44 gap-1 overflow-y-auto">
              {products.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    className="flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left text-sm hover:bg-muted/60"
                    onClick={() => addProduct(p)}
                  >
                    <span className="min-w-0 truncate">{p.name}</span>
                    <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                      {formatMoneyString(p.price)} · {p.onHand.replace(/\.?0+$/, "")} on hand
                    </span>
                  </button>
                </li>
              ))}
            </ul>

            {lines.length > 0 && (
              <ul className="grid gap-1.5 border-t pt-2">
                {lines.map((l) => (
                  <li key={l.product.id} className="grid grid-cols-[1fr_4.5rem_5rem_1.75rem] items-center gap-2 text-sm">
                    <span className="min-w-0 truncate">{l.product.name}</span>
                    <Input
                      type="number"
                      min="0"
                      step="any"
                      className="h-8 text-right"
                      value={l.quantity}
                      onChange={(e) =>
                        setLines((cur) =>
                          cur.map((x) => (x.product.id === l.product.id ? { ...x, quantity: e.target.value } : x)),
                        )
                      }
                    />
                    <Input
                      type="number"
                      min="0"
                      step="any"
                      className="h-8 text-right"
                      value={l.discount}
                      title="Whole-line money off"
                      onChange={(e) =>
                        setLines((cur) =>
                          cur.map((x) => (x.product.id === l.product.id ? { ...x, discount: e.target.value } : x)),
                        )
                      }
                    />
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      aria-label={`Remove ${l.product.name}`}
                      onClick={() => setLines((cur) => cur.filter((x) => x.product.id !== l.product.id))}
                    >
                      ×
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="grid content-start gap-3">
            <div className="grid gap-2">
              <span className="text-sm font-medium">Customer (optional)</span>
              {customer ? (
                <div className="flex items-center justify-between rounded-lg border px-2.5 py-1.5 text-sm">
                  <span>{customer.name}</span>
                  <Button size="sm" variant="ghost" onClick={() => setCustomer(null)}>
                    Clear
                  </Button>
                </div>
              ) : (
                <>
                  <Input
                    value={customerTerm}
                    onChange={(e) => setCustomerTerm(e.target.value)}
                    placeholder="Search by name or phone…"
                  />
                  <ul className="grid gap-1">
                    {customerResults.map((c) => (
                      <li key={c.id}>
                        <button
                          type="button"
                          className="w-full rounded-lg border px-2.5 py-1.5 text-left text-sm hover:bg-muted/60"
                          onClick={() => {
                            setCustomer(c);
                            setCustomerTerm("");
                          }}
                        >
                          {c.name}
                          {c.phone ? ` · ${c.phone}` : ""}
                        </button>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
            <label className="grid gap-1.5 text-sm">
              Valid until
              <Input type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} />
              <span className="text-xs text-muted-foreground">Blank means 14 days from today.</span>
            </label>
            <label className="grid gap-1.5 text-sm">
              Note on the paper
              <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="e.g. delivery inside the week" />
            </label>
            {error && <p className="text-xs text-destructive">{error}</p>}
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} disabled={busy || lines.length === 0}>
            {busy ? "Issuing…" : "Issue quote"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Sell the quote: pick the till that takes the money, confirm the tender, get the receipt. */
function ConvertDialog({
  quotation,
  onOpenChange,
  onDone,
}: {
  quotation: Quotation | null;
  onOpenChange: (next: boolean) => void;
  onDone: (result: Awaited<ReturnType<typeof convertQuotation>>) => void;
}) {
  const [terminals, setTerminals] = React.useState<TillTerminal[]>([]);
  const [registers, setRegisters] = React.useState<Record<string, TillRegister>>({});
  const [terminalId, setTerminalId] = React.useState("");
  const [received, setReceived] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const keyRef = React.useRef<string | null>(null);

  React.useEffect(() => {
    if (!quotation) return;
    const controller = new AbortController();
    getTillContext({ signal: controller.signal })
      .then((ctx) => {
        setTerminals(ctx.terminals);
        setRegisters(ctx.openRegisters);
        const first = ctx.terminals.find((t) => ctx.openRegisters[t.id]) ?? ctx.terminals[0];
        if (first) setTerminalId(first.id);
      })
      .catch((e) => setError(words(e, "The tills could not be read.")));
    return () => controller.abort();
  }, [quotation]);

  const terminal = terminals.find((t) => t.id === terminalId);
  const register = registers[terminalId];

  async function submit() {
    if (!quotation || !terminal) return;
    const amount = Number(received || quotation.total);
    if (!Number.isFinite(amount) || amount <= 0) {
      setError("Enter the cash the customer handed over.");
      return;
    }
    if (!keyRef.current) keyRef.current = newIdempotencyKey("quote-convert");
    setBusy(true);
    setError(null);
    try {
      const result = await convertQuotation(
        quotation.id,
        {
          terminalId: terminal.id,
          ...(register ? { registerId: register.id } : {}),
          payments: [{ method: "cash", amount }],
        },
        keyRef.current,
      );
      keyRef.current = null;
      onOpenChange(false);
      onDone(result);
    } catch (e) {
      setError(words(e, "The sale was not written. The quote is still open."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={Boolean(quotation)} onOpenChange={onOpenChange}>
      <DialogContent className={DIALOG_SIZES.default}>
        <DialogHeader>
          <DialogTitle>Sell {quotation?.quoteNo}</DialogTitle>
          <DialogDescription>
            The quote promised {quotation ? formatMoneyString(quotation.total) : ""}. The receipt is
            priced from the catalogue now — any difference is shown before you confirm.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-3">
          <label className="grid gap-1.5 text-sm">
            Till
            <select
              className="h-9 rounded-lg border bg-background px-2 text-sm"
              value={terminalId}
              onChange={(e) => setTerminalId(e.target.value)}
            >
              {terminals.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                  {registers[t.id] ? "" : " — no open shift"}
                </option>
              ))}
            </select>
          </label>
          {terminal && !register && terminal.requireShift ? (
            <p className="rounded-lg bg-destructive/10 px-3 py-2 text-xs text-destructive">
              This till has no open shift, and it requires one. Open a shift at the counter first.
            </p>
          ) : null}
          <label className="grid gap-1.5 text-sm">
            Cash received
            <Input
              type="number"
              min="0"
              step="any"
              value={received}
              onChange={(e) => setReceived(e.target.value)}
              placeholder={quotation?.total}
            />
          </label>
          {error && <p className="text-xs text-destructive">{error}</p>}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} disabled={busy || !terminal || (terminal.requireShift && !register)}>
            {busy ? "Ring it up…" : "Convert to sale"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function QuotationsScreen() {
  const [rows, setRows] = React.useState<QuotationRow[]>([])
  const [cursor, setCursor] = React.useState<string | null>(null)
  const [status, setStatus] = React.useState("")
  const [query, setQuery] = React.useState("")
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)

  const [createOpen, setCreateOpen] = React.useState(false)
  const [detail, setDetail] = React.useState<Quotation | null>(null)
  const [convertFor, setConvertFor] = React.useState<Quotation | null>(null)
  const [converted, setConverted] = React.useState<Awaited<ReturnType<typeof convertQuotation>> | null>(null)

  const load = React.useCallback(
    async (mode: "reset" | "more") => {
      setLoading(true)
      setError(null)
      try {
        const page = await listQuotations({
          status: status || undefined,
          quote: query.trim() || undefined,
          cursor: mode === "more" ? cursor : null,
        })
        setRows((cur) => (mode === "more" ? [...cur, ...page.rows] : page.rows))
        setCursor(page.nextCursor)
      } catch (e) {
        setError(words(e, "The quote book could not be read."))
      } finally {
        setLoading(false)
      }
    },
    [status, query, cursor],
  )

  React.useEffect(() => {
    void load("reset")
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status])

  async function open(row: QuotationRow) {
    try {
      setDetail(await getQuotation(row.id))
      setConverted(null)
    } catch (e) {
      toast.error(words(e, "That quote could not be read."))
    }
  }

  async function decline(row: Quotation) {
    const reason = window.prompt(`Why is ${row.quoteNo} closing?`)
    if (!reason || reason.trim().length < 3) return
    try {
      await declineQuotation(row.id, reason.trim())
      toast.success(`${row.quoteNo} declined`)
      setDetail(null)
      void load("reset")
    } catch (e) {
      toast.error(words(e, "The quote is unchanged."))
    }
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,30rem)_1fr]">
      <Card className="py-0">
        <CardHeader className="flex flex-row items-center justify-between gap-2 border-b py-3">
          <CardTitle className="text-base">Quotations</CardTitle>
          <Button size="sm" onClick={() => setCreateOpen(true)}>
            <PlusIcon />
            New quote
          </Button>
        </CardHeader>
        <CardContent className="flex flex-col gap-2 p-3">
          <div className="flex gap-2">
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && void load("reset")}
              placeholder="Exact quote number, e.g. QT-000001"
            />
            <Button variant="outline" onClick={() => void load("reset")}>
              Find
            </Button>
          </div>
          <div className="flex flex-wrap gap-1.5 text-xs">
            {[
              ["", "All"],
              ["open", "Open"],
              ["converted", "Sold"],
              ["declined", "Declined"],
            ].map(([value, label]) => (
              <Button key={value || "all"} size="sm" variant={status === value ? "default" : "outline"} onClick={() => setStatus(value)}>
                {label}
              </Button>
            ))}
          </div>

          {error && <p className="text-xs text-destructive">{error}</p>}
          {loading && rows.length === 0 && <p className="py-8 text-center text-sm text-muted-foreground">Reading the quote book…</p>}
          {!loading && rows.length === 0 && !error && (
            <p className="py-8 text-center text-sm text-muted-foreground">
              {query ? `No quote "${query}" at this branch.` : "No quotations yet."}
            </p>
          )}
          <ul className="grid max-h-[65vh] gap-1 overflow-y-auto">
            {rows.map((row) => (
              <li key={row.id}>
                <button
                  type="button"
                  className={cn(
                    "w-full rounded-lg border px-3 py-2 text-left text-sm hover:bg-muted/60",
                    detail?.id === row.id && "border-primary bg-muted/60",
                  )}
                  onClick={() => void open(row)}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-medium">{row.quoteNo}</span>
                    <span className="flex items-center gap-1.5">
                      {row.expired && <Badge variant="outline">expired</Badge>}
                      <StatusBadge status={row.status} />
                    </span>
                  </div>
                  <div className="mt-0.5 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span className="truncate">
                      {row.customerName ?? "Walk-in"} · valid {row.validUntil ?? "—"} · {row.lineCount} line
                      {row.lineCount === 1 ? "" : "s"}
                    </span>
                    <span className="tabular-nums font-medium">{formatMoneyString(row.total)}</span>
                  </div>
                </button>
              </li>
            ))}
          </ul>
          {cursor && (
            <Button variant="outline" size="sm" onClick={() => void load("more")} disabled={loading}>
              Older quotes
            </Button>
          )}
        </CardContent>
      </Card>

      {!detail ? (
        <Card className="grid place-items-center py-24 text-center">
          <CardContent className="flex flex-col items-center gap-2 text-muted-foreground">
            <ScrollTextIcon className="size-8" />
            <p className="text-sm">Select a quote to see its lines, sell it, or close it with a reason.</p>
          </CardContent>
        </Card>
      ) : converted ? (
        <Card className="py-6">
          <CardContent className="grid gap-2 px-4 text-sm">
            <p className="flex items-center gap-2 font-medium text-green-600 dark:text-green-500">
              <CheckCircle2Icon className="size-4" /> {converted.receipt.receiptNo} — sold {detail.quoteNo}
            </p>
            <p className="text-muted-foreground">
              Promised {formatMoneyString(detail.total)} · receipt says {formatMoneyString(converted.receipt.total)}
              {detail.total !== converted.receipt.total ? " — catalogue prices moved after the quote" : ""}
            </p>
            <Button
              variant="outline"
              size="sm"
              className="mt-1 w-fit"
              onClick={() => {
                setConverted(null)
                void open(detail)
                void load("reset")
              }}
            >
              Back to the book
            </Button>
          </CardContent>
        </Card>
      ) : (
        <Card className="py-0">
          <CardHeader className="flex flex-row items-center justify-between gap-2 border-b py-3">
            <CardTitle className="text-base">
              {detail.quoteNo}
              <span className="ml-2 text-xs font-normal text-muted-foreground">
                {detail.customerName ?? "Walk-in"} · issued by {detail.staffName ?? "—"} · valid to {detail.validUntil ?? "—"}
              </span>
            </CardTitle>
            <StatusBadge status={detail.status} />
          </CardHeader>
          <CardContent className="p-0">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-xs text-muted-foreground">
                  <th className="px-4 py-2 font-medium">Item</th>
                  <th className="px-2 py-2 text-right font-medium">Qty</th>
                  <th className="px-2 py-2 text-right font-medium">Price</th>
                  <th className="px-2 py-2 text-right font-medium">Off</th>
                  <th className="px-4 py-2 text-right font-medium">Line</th>
                </tr>
              </thead>
              <tbody>
                {detail.lines.map((line) => (
                  <tr key={line.productId} className="border-b last:border-b-0">
                    <td className="max-w-[240px] truncate px-4 py-1.5">{line.name ?? line.productId.slice(0, 8)}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">
                      {Number(line.quantity)} {line.unitName ?? ""}
                    </td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{formatMoneyString(line.unitPrice)}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums text-muted-foreground">
                      {Number(line.discount) > 0 ? `−${formatMoneyString(line.discount)}` : "—"}
                    </td>
                    <td className="px-4 py-1.5 text-right tabular-nums font-medium">{formatMoneyString(line.lineTotal)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="grid gap-1 border-t px-4 py-3 text-sm">
              <div className="flex justify-between text-muted-foreground">
                <span>Goods (gross)</span>
                <span className="tabular-nums">{formatMoneyString(detail.subtotal)}</span>
              </div>
              <div className="flex justify-between text-muted-foreground">
                <span>Discounts</span>
                <span className="tabular-nums">−{formatMoneyString(detail.discount)}</span>
              </div>
              <div className="flex justify-between text-muted-foreground">
                <span>VAT {Number(detail.vatRate)}% {detail.taxInclusive ? "(in prices)" : "(added)"}</span>
                <span className="tabular-nums">{formatMoneyString(detail.tax)}</span>
              </div>
              <div className="flex justify-between font-semibold">
                <span>Total promised</span>
                <span className="tabular-nums">{formatMoneyString(detail.total)}</span>
              </div>
              {detail.note && <p className="mt-1 text-xs text-muted-foreground">{detail.note}</p>}
              {detail.status === "converted" && detail.convertedSaleNo && (
                <p className="mt-1 text-xs text-muted-foreground">Sold as {detail.convertedSaleNo}.</p>
              )}
              {detail.status === "declined" && detail.declinedReason && (
                <p className="mt-1 text-xs text-muted-foreground">Declined: {detail.declinedReason}</p>
              )}
            </div>

            {detail.status === "open" && !detail.expired && (
              <div className="flex gap-2 border-t px-4 py-3">
                <Button size="sm" onClick={() => setConvertFor(detail)}>
                  <ReceiptTextIcon />
                  Convert to sale
                </Button>
                <Button size="sm" variant="outline" onClick={() => void decline(detail)}>
                  <BanIcon />
                  Decline
                </Button>
              </div>
            )}
            {detail.status === "open" && detail.expired && (
              <p className="border-t px-4 py-3 text-xs text-muted-foreground">
                This quote ran past its validity. The server refuses to sell it; re-issue one at today's prices.
              </p>
            )}
          </CardContent>
        </Card>
      )}

      <CreateQuoteDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        onCreated={() => void load("reset")}
      />
      <ConvertDialog
        quotation={convertFor}
        onOpenChange={(next) => !next && setConvertFor(null)}
        onDone={(result) => {
          setConverted(result)
          setConvertFor(null)
        }}
      />
    </div>
  )
}
