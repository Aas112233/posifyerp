"use client";

// POS management. Two things live here on purpose: the counters themselves — what
// each one is allowed to do and who may stand behind it — and the trail it leaves,
// so a rule can be changed and its effect read on the same screen.
//
// Every rule shown here is one the till actually enforces. A rule with nothing to
// drive does not get a switch. The health panel exists because the failures that
// matter at a counter are silent ones: a duplicated receipt prefix, two tills on
// one drawer, an approval switch with no PIN behind it.

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangleIcon,
  CopyIcon,
  ExternalLinkIcon,
  KeyRoundIcon,
  PowerIcon,
  PrinterIcon,
  ShieldCheckIcon,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DataTablePage, type Column } from "@/components/shared/data-table-page";
import { Pagination } from "@/components/shared/pagination";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ApprovalPinDialog, PosTerminalForm } from "@/components/forms/pos-forms";
import { CompanyProfileForm } from "@/components/forms/printing-forms";
import { documentsStore, printPath } from "@/lib/data/printing";
import {
  createTerminal,
  expectedCash,
  findSession,
  holdsOf,
  isTerminalReady,
  openSessionOf,
  posAuditStore,
  posHoldsStore,
  posTerminalsStore,
  sessionsOf,
  staffAllowedOn,
  terminalIssues,
  updateTerminal,
} from "@/lib/data/pos";
import { registersStore } from "@/lib/data/collections";
import { documentSettings } from "@/lib/data/documents";
import { useCollection } from "@/lib/data/store";
import type { PosAuditKind, PosTerminal, PrintDocument, PrintFormat } from "@/types";
import { formatCurrency } from "@/lib/utils";

const FORMAT_LABEL: Record<PrintFormat, string> = {
  "thermal-80": "Thermal 80 mm",
  "thermal-58": "Thermal 58 mm",
  a4: "A4 sheet",
};

const KIND_LABEL: Record<PrintDocument["kind"], string> = {
  "pos-receipt": "POS receipt",
  "sale-invoice": "Sales invoice",
  quotation: "Quotation",
  "purchase-order": "Purchase order",
  "purchase-invoice": "Purchase invoice",
  "payment-receipt": "Payment receipt",
};

const AUDIT_LABEL: Record<PosAuditKind, string> = {
  "shift-open": "Shift opened",
  "shift-close": "Shift closed",
  "cash-in": "Cash in",
  "cash-out": "Cash out",
  sale: "Sale",
  void: "Void",
  hold: "Held",
  resume: "Recalled",
  operator: "Operator",
  config: "Configuration",
  reprint: "Reprint",
};

/** A refund, a void and a drawer shortfall are the entries a manager scans for. */
const AUDIT_TONE: Partial<Record<PosAuditKind, "destructive" | "warning" | "secondary">> = {
  void: "destructive",
  "cash-out": "warning",
  "shift-close": "secondary",
};

const when = (iso?: string) =>
  iso ? new Date(iso).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "—";

const timeOnly = (iso: string) =>
  new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/** A label/value pair, the shape a settings panel is always made of. */
function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right tabular-nums">{value}</span>
    </div>
  );
}

function Card({ title, children, hint }: { title: string; children: React.ReactNode; hint?: React.ReactNode }) {
  return (
    <div className="rounded-xl border p-4">
      <h2 className="text-sm font-semibold">{title}</h2>
      {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
      <div className="mt-1">{children}</div>
    </div>
  );
}

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="rounded-xl border bg-card px-4 py-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-0.5 text-lg font-semibold tabular-nums">{value}</div>
      {note && <div className="text-[11px] text-muted-foreground">{note}</div>}
    </div>
  );
}

/**
 * The permissions worth seeing before someone is sent to the counter: what the
 * cashier may do, in one glanceable line instead of eight hidden switches.
 */
function RuleBadges({ terminal }: { terminal: PosTerminal }) {
  const rules = [
    terminal.requireShift && "Shift required",
    terminal.requireCustomer
      ? "Customer required"
      : terminal.customerRequiredAbove > 0
        ? `Customer above ${formatCurrency(terminal.customerRequiredAbove)}`
        : null,
    terminal.allowDiscount ? `Discount ≤${terminal.maxDiscountPercent}%` : "No discounts",
    terminal.allowPriceChange && "Price override",
    terminal.allowNegativeStock ? "Ignores stock" : "Stock enforced",
    terminal.enterAddsFirst && "Scanner enter",
    terminal.taxInclusive && "Tax inclusive",
    terminal.requireApproval && "PIN on overrides",
    !terminal.active && "Disabled",
  ].filter(Boolean) as string[];
  return (
    <div className="flex flex-wrap gap-1">
      {rules.map((rule) => (
        <Badge key={rule} variant="secondary" className="text-[10px]">
          {rule}
        </Badge>
      ))}
    </div>
  );
}

export default function PosSetupPage() {
  const tills = useCollection(posTerminalsStore);
  const documents = useCollection(documentsStore);
  // The drawer column reads sessions, so it has to follow them: a shift opened at
  // the counter should show as open here without a reload.
  const sessions = useCollection(registersStore);
  const holds = useCollection(posHoldsStore);
  // The audit panel follows the log, so a void at the till appears here at once.
  const audit = useCollection(posAuditStore);
  const taxLabel = documentSettings().taxLabel;
  const router = useRouter();

  // Which till the detail panels below are about. Derived rather than trusted: if
  // that till is deleted the page falls back to the first one instead of blanking.
  const [pickedId, setPickedId] = React.useState<string>("");
  const picked = tills.find((t) => t.id === pickedId) ?? tills[0];

  const [pinFor, setPinFor] = React.useState<string | null>(null);
  const [receiptPage, setReceiptPage] = React.useState(1);

  /**
   * Documents indexed by counter once per change instead of filtering the whole
   * list for every row and every panel. A shop with 50,000 receipts would
   * otherwise scan the archive on each render.
   */
  const docsByTerminal = React.useMemo(() => {
    const map = new Map<string, PrintDocument[]>();
    for (const doc of documents) {
      if (!doc.terminalId) continue;
      const list = map.get(doc.terminalId);
      if (list) list.push(doc);
      else map.set(doc.terminalId, [doc]);
    }
    return map;
  }, [documents]);

  const docsOf = React.useCallback(
    (terminalId: string) => docsByTerminal.get(terminalId) ?? [],
    [docsByTerminal],
  );

  function duplicate(terminal: PosTerminal) {
    const names = new Set(tills.map((t) => t.name));
    const prefixes = new Set(tills.map((t) => t.receiptPrefix.toUpperCase()));
    let name = `${terminal.name} copy`;
    for (let i = 2; names.has(name); i += 1) name = `${terminal.name} copy ${i}`;
    // A copy starts its own paper trail. Sharing a prefix or a sequence would hand
    // out receipt numbers that already exist.
    let prefix = terminal.receiptPrefix.slice(0, 5);
    for (let i = 2; prefixes.has(prefix); i += 1) prefix = `${terminal.receiptPrefix.slice(0, 4)}${i}`;
    createTerminal({
      ...terminal,
      id: `pos-${Date.now()}`,
      name,
      receiptPrefix: prefix,
      receiptNext: 1,
      // A drawer and a PIN are both credentials of the original: the copy opens its
      // own drawer and starts with no approval code.
      registerId: "",
      approvalPinHash: "",
      approvalPinSalt: "",
      active: false,
    });
    toast.success(`${name} created — set its approval PIN, then enable it.`);
  }

  /** Enabling a counter that cannot reconcile its own money is the failure this blocks. */
  function toggleActive(terminal: PosTerminal) {
    if (terminal.active) {
      updateTerminal(terminal.id, { active: false });
      toast.success(`${terminal.name} disabled. Its receipts and shifts stay.`);
      return;
    }
    const blocking = terminalIssues(terminal, tills).filter((i) => i.level === "error");
    if (blocking.length > 0) {
      toast.error(`${terminal.name} cannot go live: ${blocking[0].message}`);
      return;
    }
    updateTerminal(terminal.id, { active: true });
    toast.success(`${terminal.name} is live.`);
  }

  const columns: Column<PosTerminal>[] = [
    {
      key: "name",
      header: "Till",
      cell: (t) => (
        <div>
          <span className="font-medium">{t.name}</span>
          <div className="text-xs text-muted-foreground">{t.branchName}</div>
        </div>
      ),
      sortValue: (t) => t.name,
    },
    {
      key: "paper",
      header: "Paper",
      cell: (t) => (
        <span className="text-xs">
          {FORMAT_LABEL[t.format]}
          <span className="text-muted-foreground"> · {t.printOnSale ? "auto print" : "manual print"}</span>
        </span>
      ),
      sortValue: (t) => t.format,
    },
    {
      key: "money",
      header: "At the counter",
      cell: (t) => (
        <span className="text-xs">
          {taxLabel} {t.taxRate}%{t.taxInclusive && <span className="text-muted-foreground"> incl.</span>}
          {t.roundingIncrement > 0 && <span className="text-muted-foreground"> · round {t.roundingIncrement}</span>}
          {t.quickAmounts.length > 0 && (
            <span className="text-muted-foreground"> · {t.quickAmounts.length} shortcuts</span>
          )}
        </span>
      ),
    },
    {
      key: "cashiers",
      header: "Cashiers",
      cell: (t) =>
        t.staffNames.length === 0 ? (
          <span className="text-xs text-muted-foreground">Any active staff</span>
        ) : (
          <span className="text-xs">{t.staffNames.join(", ")}</span>
        ),
      sortValue: (t) => t.staffNames.join(","),
    },
    {
      key: "drawer",
      header: "Drawer",
      cell: (t) => {
        const session = findSession(sessions, t);
        if (!session) return <span className="text-xs text-muted-foreground">No drawer yet</span>;
        return (
          <div className="flex items-center gap-1.5">
            <Badge variant={session.status === "open" ? "secondary" : "outline"} className="text-[10px]">
              {session.status === "open" ? "Open" : "Closed"}
            </Badge>
            <span className="text-xs tabular-nums text-muted-foreground">
              {formatCurrency(expectedCash(session))}
            </span>
          </div>
        );
      },
      sortValue: (t) => findSession(sessions, t)?.status ?? "none",
    },
    {
      key: "receipts",
      header: "Receipts",
      align: "right",
      cell: (t) => (
        <span className="font-mono text-xs">
          {t.receiptPrefix}-{String(t.receiptNext).padStart(5, "0")}
          <span className="ml-1 text-muted-foreground">({docsOf(t.id).length})</span>
        </span>
      ),
      sortValue: (t) => t.receiptNext,
    },
    {
      key: "health",
      header: "Health",
      cell: (t) => {
        const issues = terminalIssues(t, tills);
        const errors = issues.filter((i) => i.level === "error").length;
        const warnings = issues.length - errors;
        if (issues.length === 0) {
          return (
            <span className="inline-flex items-center gap-1 text-xs text-emerald-600 dark:text-emerald-400">
              <ShieldCheckIcon className="size-3.5" />
              Ready
            </span>
          );
        }
        return (
          <span className="inline-flex items-center gap-1 text-xs">
            <AlertTriangleIcon
              className={errors > 0 ? "size-3.5 text-destructive" : "size-3.5 text-amber-500"}
            />
            {errors > 0 ? `${errors} blocking` : `${warnings} note${warnings === 1 ? "" : "s"}`}
          </span>
        );
      },
      sortValue: (t) => terminalIssues(t, tills).length,
    },
    {
      key: "rules",
      header: "Rules",
      cell: (t) => <RuleBadges terminal={t} />,
    },
    {
      key: "active",
      header: "Status",
      cell: (t) =>
        t.active ? (
          <Badge variant="secondary" className="text-[10px]">Live</Badge>
        ) : (
          <Badge variant="outline" className="text-[10px]">Disabled</Badge>
        ),
      sortValue: (t) => String(t.active),
    },
  ];

  const tillDocs = picked ? docsOf(picked.id) : [];
  const receiptPageCount = Math.max(1, Math.ceil(tillDocs.length / 8));
  const receiptPageRows = tillDocs.slice((Math.min(receiptPage, receiptPageCount) - 1) * 8, Math.min(receiptPage, receiptPageCount) * 8);

  const history = picked ? sessionsOf(picked, sessions) : [];
  const session = picked ? openSessionOf(picked, sessions) ?? history[0] : undefined;
  const allowed = picked ? staffAllowedOn(picked) : [];
  const moves = session?.moves ?? [];
  const lastMove = moves[moves.length - 1];
  const pickedHolds = picked ? holdsOf(picked) : [];
  // Newest first, without sorting the whole log: the store appends, so the tail
  // is the most recent.
  const pickedAudit = picked
    ? audit.filter((e) => e.terminalId === picked.id).slice(-12).reverse()
    : [];
  const pickedIssues = picked ? terminalIssues(picked, tills) : [];

  const liveCount = tills.filter((t) => t.active).length;
  const openDrawers = tills
    .map((t) => openSessionOf(t, sessions))
    .filter((s): s is NonNullable<typeof s> => Boolean(s));
  const drawerCash = openDrawers.reduce((sum, s) => sum + expectedCash(s), 0);
  const heldCount = holds.length;

  return (
    <>
      <DataTablePage
        title="POS setup"
        description={
          liveCount === tills.length
            ? `${tills.length} counters, all live. Each keeps its own paper, tax, drawer and receipt numbers.`
            : `${liveCount} of ${tills.length} counters are live; disabled ones keep their history.`
        }
        searchPlaceholder="Search tills…"
        searchKeys={(t) => `${t.name} ${t.branchName} ${t.staffNames.join(" ")}`}
        columns={columns}
        rows={tills}
        collection={posTerminalsStore}
        editWithForm
        action={<PosTerminalForm />}
        toolbarExtra={<CompanyProfileForm trigger="Company details" />}
        rowLabel={(t) => t.name}
        summary={
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Stat label="Live counters" value={`${liveCount}`} note={`of ${tills.length} configured`} />
            <Stat
              label="Open drawers"
              value={`${openDrawers.length}`}
              note={openDrawers.length > 0 ? `${formatCurrency(drawerCash)} expected in them` : "No shift running"}
            />
            <Stat label="Held sales" value={`${heldCount}`} note="Parked baskets across all counters" />
            <Stat
              label="Audit entries"
              value={`${audit.length}`}
              note="Shifts, drawer moves, voids and configuration"
            />
          </div>
        }
        rowActions={(t) => [
          {
            label: "Open the till",
            icon: ExternalLinkIcon,
            onClick: () => router.push("/pos"),
            disabled: !t.active,
          },
          {
            label: t.active ? "Disable till" : "Enable till",
            icon: PowerIcon,
            onClick: (row) => toggleActive(row),
            disabled: !t.active && !isTerminalReady(t, tills),
          },
          { label: "Set approval PIN", icon: KeyRoundIcon, onClick: (row) => setPinFor(row.id) },
          { label: "Duplicate", icon: CopyIcon, onClick: duplicate },
        ]}
      />

      {picked && (
        <>
          {/* Which counter the rest of this screen is about. */}
          <Tabs
            value={picked.id}
            onValueChange={(value) => {
              setPickedId(String(value));
              setReceiptPage(1);
            }}
          >
            <TabsList variant="line" className="justify-start gap-1">
              {tills.map((t) => (
                <TabsTrigger key={t.id} value={t.id}>
                  {t.name}
                  <span className="rounded-full bg-muted px-1.5 text-xs tabular-nums text-muted-foreground">
                    {docsOf(t.id).length}
                  </span>
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>

          {/* What stands between this counter and clean money. */}
          {pickedIssues.length > 0 && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4">
              <h2 className="flex items-center gap-2 text-sm font-semibold">
                <AlertTriangleIcon className="size-4 text-amber-500" />
                Before this counter goes live
              </h2>
              <ul className="mt-2 grid gap-1.5">
                {pickedIssues.map((issue) => (
                  <li key={issue.message} className="flex items-start gap-2 text-sm">
                    <Badge
                      variant={issue.level === "error" ? "destructive" : "secondary"}
                      className="mt-0.5 shrink-0 text-[10px]"
                    >
                      {issue.level === "error" ? "Blocking" : "Note"}
                    </Badge>
                    <span className="text-muted-foreground">{issue.message}</span>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-xs text-muted-foreground">
                Edit the till in the table above to clear these. A counter with a blocking issue cannot be
                enabled, and the till refuses to sell on it.
              </p>
            </div>
          )}

          <div className="grid gap-3 lg:grid-cols-2">
            <Card title={`Drawer · ${session?.name ?? "no session yet"}`}>
              {session ? (
                <>
                  <Row label="Status" value={session.status === "open" ? "Open" : "Closed"} />
                  <Row label="Opened by" value={`${session.openedBy || "—"} · ${when(session.openedAt)}`} />
                  <Row label="Float" value={formatCurrency(session.float)} />
                  <Row label="Cash sales" value={formatCurrency(session.cashSales)} />
                  <Row label="Expected in the drawer" value={formatCurrency(expectedCash(session))} />
                  {session.closedAt && (
                    <>
                      <Row label="Closed by" value={`${session.closedBy || "—"} · ${when(session.closedAt)}`} />
                      <Row label="Counted" value={formatCurrency(session.countedCash ?? 0)} />
                      <Row
                        label="Variance"
                        value={
                          <span className={session.variance ? "font-medium text-destructive" : undefined}>
                            {formatCurrency(session.variance ?? 0)}
                          </span>
                        }
                      />
                    </>
                  )}
                  {lastMove && (
                    <Row
                      label={lastMove.kind === "in" ? "Cash in" : "Cash out"}
                      value={
                        <>
                          {formatCurrency(lastMove.amount)}
                          {lastMove.note ? <span className="text-muted-foreground"> · {lastMove.note}</span> : null}
                        </>
                      }
                    />
                  )}
                </>
              ) : (
                <p className="text-sm text-muted-foreground">
                  This counter has no drawer yet. Opening a shift at the till starts one under {picked.branchName},
                  with the {formatCurrency(picked.openingCash)} float set here.
                </p>
              )}
              <div className="mt-2 flex flex-wrap gap-1.5">
                <Button size="xs" variant="outline" render={<Link href="/sales/register-sessions" />}>
                  Register sessions
                </Button>
                {pickedHolds.length > 0 && (
                  <Badge variant="secondary" className="text-[11px]">
                    {pickedHolds.length} held sale{pickedHolds.length === 1 ? "" : "s"}
                  </Badge>
                )}
              </div>
            </Card>

            <Card title={`Shift history · ${history.length} recorded`}>
              {history.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No shift has run on this counter. Each one is kept as its own row, so a variance stays
                  attached to the person who counted it.
                </p>
              ) : (
                <ul className="divide-y">
                  {history.slice(0, 5).map((shift) => (
                    <li key={shift.id} className="flex items-center justify-between gap-2 py-1.5 text-sm">
                      <div className="min-w-0">
                        <div className="truncate">
                          {shift.openedBy}
                          <span className="text-muted-foreground"> · {when(shift.openedAt)}</span>
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          {shift.status === "open" ? "Open now" : `Closed ${when(shift.closedAt)}`} · float{" "}
                          {formatCurrency(shift.float)}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="text-xs tabular-nums">{formatCurrency(shift.countedCash ?? shift.expectedCash)}</div>
                        {shift.status === "closed" && (
                          <div
                            className={
                              shift.variance
                                ? "text-[11px] tabular-nums text-destructive"
                                : "text-[11px] tabular-nums text-emerald-600 dark:text-emerald-400"
                            }
                          >
                            {shift.variance ? `${shift.variance > 0 ? "+" : ""}${formatCurrency(shift.variance)}` : "balanced"}
                          </div>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <Card title={`Cashiers · ${allowed.length} may run this till`}>
              {picked.staffNames.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  Nobody is assigned, so any of the {allowed.length} active staff members can be picked at the
                  counter. Assign names to lock this till to its own crew.
                </p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {allowed.map((s) => (
                    <Badge key={s.id} variant="secondary" className="text-[11px]">
                      {s.name} · {s.role}
                    </Badge>
                  ))}
                  {picked.staffNames
                    .filter((name) => !allowed.some((s) => s.name === name))
                    .map((name) => (
                      // Assigned but no longer able to work: inactive or removed. Worth
                      // showing rather than dropping, so the gap is visible.
                      <Badge key={name} variant="outline" className="text-[11px] text-destructive">
                        {name} · unavailable
                      </Badge>
                    ))}
                </div>
              )}
              <p className="mt-2 text-xs text-muted-foreground">
                Opens with {picked.cashierName || "nobody"}. Change the crew in the till editor.
              </p>
            </Card>

            <Card title="Rules the till enforces">
              <Row label="Shift" value={picked.requireShift ? "Must be opened before selling" : "Selling allowed any time"} />
              <Row
                label="Customer"
                value={
                  picked.requireCustomer
                    ? "Required on every sale"
                    : picked.customerRequiredAbove > 0
                      ? `Required above ${formatCurrency(picked.customerRequiredAbove)}`
                      : "Optional"
                }
              />
              <Row
                label="Discounts"
                value={
                  picked.allowDiscount ? `Allowed, up to ${picked.maxDiscountPercent}% of a line` : "Not allowed at this counter"
                }
              />
              <Row label="Price changes" value={picked.allowPriceChange ? "Allowed" : "Locked to the catalog price"} />
              <Row label="Stock" value={picked.allowNegativeStock ? "Selling past stock allowed" : "Stopped at branch stock"} />
              <Row
                label="Scanner"
                value={
                  picked.enterAddsFirst
                    ? `Enter adds the top match${picked.clearSearchAfterAdd ? ", then clears the box" : ""}`
                    : "Enter only filters"
                }
              />
              <Row
                label="Tax"
                value={
                  picked.taxInclusive
                    ? `${taxLabel} ${picked.taxRate}% included in the price`
                    : `${taxLabel} ${picked.taxRate}% added to the total`
                }
              />
              <Row
                label="Total"
                value={
                  picked.roundingIncrement > 0
                    ? `Rounded to ${picked.roundingIncrement}`
                    : "Not rounded"
                }
              />
              <Row
                label="Held sales"
                value={
                  picked.holdExpiryMinutes > 0
                    ? `Expire after ${picked.holdExpiryMinutes} minutes`
                    : "Kept until recalled or discarded"
                }
              />
            </Card>

            <Card
              title="Approval and override"
              hint="The controls that stand between a cashier and money leaving without a sale."
            >
              <Row
                label="Approval PIN"
                value={
                  picked.approvalPinHash ? (
                    <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                      <ShieldCheckIcon className="size-3.5" />
                      Set
                    </span>
                  ) : (
                    <span className="text-destructive">Not set</span>
                  )
                }
              />
              <Row label="Required on" value={picked.requireApproval ? "Voids, cash-outs, handovers" : "Nothing — switched off"} />
              <Row
                label="Void window"
                value={
                  picked.voidWindowMinutes > 0
                    ? `${picked.voidWindowMinutes} min unaided, PIN after`
                    : "Every void needs the PIN"
                }
              />
              <Row
                label="Cash out"
                value={
                  picked.cashOutLimit > 0
                    ? `Up to ${formatCurrency(picked.cashOutLimit)} without approval`
                    : "Every cash-out needs approval"
                }
              />
              <div className="mt-2 flex flex-wrap gap-1.5">
                <Button size="xs" variant="outline" onClick={() => setPinFor(picked.id)}>
                  <KeyRoundIcon />
                  {picked.approvalPinHash ? "Change PIN" : "Set PIN"}
                </Button>
                <span className="text-[11px] text-muted-foreground">
                  Stored as a salted hash. The demo PIN on the main counter is 1234.
                </span>
              </div>
            </Card>

            <Card title="What comes off the printer">
              <Row label="Paper" value={FORMAT_LABEL[picked.format]} />
              <Row label="Auto print" value={picked.printOnSale ? "On every sale" : "Manual, from the receipt list"} />
              <Row
                label="Lines"
                value={
                  [
                    picked.showLogo && "name",
                    picked.showTin && "TIN",
                    picked.showTaxLines && "tax",
                    picked.showItemsCode && "SKU",
                    picked.showCashier && "cashier",
                    picked.showBarcode && "barcode",
                  ]
                    .filter(Boolean)
                    .join(" · ") || "nothing optional"
                }
              />
              <Row label="Next number" value={`${picked.receiptPrefix}-${String(picked.receiptNext).padStart(5, "0")}`} />
              <p className="mt-2 text-xs text-muted-foreground">
                {picked.header}
                {picked.footer ? ` — ${picked.footer}` : ""}
              </p>
              {picked.returnPolicy && (
                <p className="mt-1 text-xs text-muted-foreground">Policy: {picked.returnPolicy}</p>
              )}
            </Card>
          </div>

          {/* The counter's own log. */}
          <div className="mt-6 rounded-xl border">
            <div className="flex items-center justify-between gap-2 border-b px-4 py-3">
              <h2 className="text-sm font-semibold">
                Audit trail · {picked.name}
                <span className="ml-2 text-xs font-normal text-muted-foreground">
                  Append-only: shifts, drawer moves, voids, handovers and configuration.
                </span>
              </h2>
              <Badge variant="outline" className="text-[10px]">
                last {pickedAudit.length}
              </Badge>
            </div>
            {pickedAudit.length === 0 ? (
              <p className="px-4 py-8 text-center text-sm text-muted-foreground">
                Nothing logged yet. Opening a shift or taking a sale starts the trail.
              </p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="w-24">When</TableHead>
                    <TableHead className="w-32">Event</TableHead>
                    <TableHead>Who</TableHead>
                    <TableHead>Detail</TableHead>
                    <TableHead className="w-24 text-right">Amount</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {pickedAudit.map((event) => (
                    <TableRow key={event.id}>
                      <TableCell className="text-xs text-muted-foreground">{timeOnly(event.at)}</TableCell>
                      <TableCell>
                        <Badge variant={AUDIT_TONE[event.kind] ?? "outline"} className="text-[10px]">
                          {AUDIT_LABEL[event.kind]}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-sm">{event.actor}</TableCell>
                      <TableCell className="max-w-[360px] truncate text-xs text-muted-foreground">
                        {event.detail}
                      </TableCell>
                      <TableCell className="text-right text-xs tabular-nums">
                        {typeof event.amount === "number" ? formatCurrency(event.amount) : "—"}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </div>

          <div className="mt-6 rounded-xl border">
            <div className="flex items-center justify-between gap-2 border-b px-4 py-3">
              <h2 className="text-sm font-semibold">
                Printed on {picked.name}
                <span className="ml-2 text-xs font-normal text-muted-foreground">
                  A reprint repeats what was handed over, not the current prices.
                </span>
              </h2>
              <Badge variant="outline" className="text-[10px]">
                {tillDocs.length} document{tillDocs.length === 1 ? "" : "s"}
              </Badge>
            </div>
            {tillDocs.length === 0 ? (
              <p className="px-4 py-10 text-center text-sm text-muted-foreground">
                Nothing printed from this counter yet. Take a sale at the till and it will appear here.
              </p>
            ) : (
              <>
                <Table>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead className="w-10 text-right text-xs text-muted-foreground">#</TableHead>
                      <TableHead>Number</TableHead>
                      <TableHead>Customer</TableHead>
                      <TableHead>Cashier</TableHead>
                      <TableHead>Issued</TableHead>
                      <TableHead className="text-right">Total</TableHead>
                      <TableHead className="text-right">Prints</TableHead>
                      <TableHead className="w-24" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {receiptPageRows.map((d, i) => (
                      <TableRow key={d.id}>
                        <TableCell className="w-10 text-right text-xs tabular-nums text-muted-foreground">
                          {(Math.min(receiptPage, receiptPageCount) - 1) * 8 + i + 1}
                        </TableCell>
                        <TableCell>
                          <span className="font-mono text-xs">{d.number}</span>
                          <span className="ml-2 text-xs text-muted-foreground">{KIND_LABEL[d.kind]}</span>
                        </TableCell>
                        <TableCell className="text-sm">{d.partyName}</TableCell>
                        <TableCell className="text-sm">{d.cashierName}</TableCell>
                        <TableCell className="text-xs text-muted-foreground">{when(d.at)}</TableCell>
                        <TableCell className="text-right text-sm tabular-nums">{formatCurrency(d.total)}</TableCell>
                        <TableCell className="text-right text-xs tabular-nums">
                          {d.printCount ? String(d.printCount) : <span className="text-muted-foreground">Not yet</span>}
                        </TableCell>
                        <TableCell className="text-right">
                          <Button
                            size="xs"
                            variant="outline"
                            onClick={() => window.open(printPath(d.id), "_blank", "noopener")}
                          >
                            <PrinterIcon />
                            {d.printCount ? "Print again" : "Print"}
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                {receiptPageCount > 1 && (
                  <div className="flex items-center justify-between border-t px-4 py-2">
                    <p className="text-xs tabular-nums text-muted-foreground">
                      Page {Math.min(receiptPage, receiptPageCount)} of {receiptPageCount}
                    </p>
                    <Pagination
                      page={Math.min(receiptPage, receiptPageCount)}
                      pageCount={receiptPageCount}
                      onPageChange={setReceiptPage}
                    />
                  </div>
                )}
              </>
            )}
          </div>
        </>
      )}

      {pinFor && (
        <ApprovalPinDialog
          terminal={tills.find((t) => t.id === pinFor) ?? picked}
          open
          onOpenChange={(open) => !open && setPinFor(null)}
        />
      )}
    </>
  );
}
