"use client";

// POS management. The screen reads in one direction: the counters, then the one
// you picked — what it charges, who may run it, what it prints — then the people
// behind the keypad, then its trail.
//
// Everything shown is enforced by the till. A rule with nothing to drive does
// not get a row. The issues list exists because the failures that matter at a
// counter are silent ones: a duplicated receipt prefix, two counters on one
// drawer, an approval switch with no PIN behind it.

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  CopyIcon,
  ExternalLinkIcon,
  KeyRoundIcon,
  MoreHorizontalIcon,
  PowerIcon,
  PlusIcon,
  Trash2Icon,
  Undo2Icon,
} from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { DataTablePage, type Column } from "@/components/shared/data-table-page";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ApprovalPinDialog, PosUserDialog, PosTerminalForm } from "@/components/forms/pos-forms";
import { CompanyProfileForm } from "@/components/forms/printing-forms";
import { documentsStore, printPath } from "@/lib/data/printing";
import {
  createTerminal,
  expectedCash,
  holdsOf,
  isTerminalReady,
  posAuditStore,
  posHoldsStore,
  posTerminalsStore,
  staffAllowedOn,
  terminalIssues,
  updateTerminal,
} from "@/lib/data/pos";
import {
  auditPage,
  currentShiftFor,
  receiptsFor,
  shiftsFor,
} from "@/lib/data/pos-queries";
import {
  deletePosUser,
  posUserDeleteBlockers,
  revokePosUser,
  staffWithCounterAccess,
  staffWithoutCounterAccess,
  tillForStaff,
} from "@/lib/data/pos-session";
import { describeUsages } from "@/lib/data/relations";
import { PAGE, type Cursor } from "@/lib/data/paging";
import { branchesStore, registersStore, staffStore } from "@/lib/data/collections";
import { documentSettings } from "@/lib/data/documents";
import { useCollection } from "@/lib/data/store";
import type { PosAuditKind, PosTerminal, PrintDocument, PrintFormat } from "@/types";
import { cn, formatCurrency } from "@/lib/utils";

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

/** Voids and cash-outs are the entries a manager scans for; the rest read quiet. */
const AUDIT_TONE: Partial<Record<PosAuditKind, string>> = {
  void: "text-destructive",
  "cash-out": "text-amber-600 dark:text-amber-400",
};

const when = (iso?: string) =>
  iso ? new Date(iso).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "—";

const timeOnly = (iso: string) =>
  new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/** A label/value pair — the unit every settings panel is made of. */
function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1 text-sm">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span className="min-w-0 truncate text-right tabular-nums">{value}</span>
    </div>
  );
}

/** A titled column inside the detail panel. Hairline dividers come from the grid. */
function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex min-w-0 flex-col gap-3 bg-card p-4">
      <h2 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{title}</h2>
      <div className="flex min-w-0 flex-col">{children}</div>
    </section>
  );
}

/** Two-text leading status for a table cell: dot + word, no chrome. */
function StatusDot({ tone, children }: { tone: "ok" | "warn" | "stop" | "quiet"; children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs">
      <span
        className={cn(
          "size-1.5 shrink-0 rounded-full",
          tone === "ok" && "bg-emerald-500",
          tone === "warn" && "bg-amber-500",
          tone === "stop" && "bg-destructive",
          tone === "quiet" && "bg-muted-foreground/40",
        )}
      />
      {children}
    </span>
  );
}

export default function PosSetupPage() {
  const tills = useCollection(posTerminalsStore);
  const documents = useCollection(documentsStore);
  // The drawer column reads sessions, so it has to follow them: a shift opened at
  // the counter shows as open here without a reload.
  const sessions = useCollection(registersStore);
  const holds = useCollection(posHoldsStore);
  // The audit panel follows the log, so a void at the till appears here at once.
  const audit = useCollection(posAuditStore);
  const staff = useCollection(staffStore);
  const branches = useCollection(branchesStore);
  const taxLabel = documentSettings().taxLabel;
  const router = useRouter();

  // Which counter the detail panels are about. Derived rather than trusted: if
  // that counter is deleted the page falls back to the first one, not to blank.
  const [pickedId, setPickedId] = React.useState<string>("");
  const picked = tills.find((t) => t.id === pickedId) ?? tills[0];

  const [pinFor, setPinFor] = React.useState<string | null>(null);
  const [userDialog, setUserDialog] = React.useState<
    { mode: "create" } | { mode: "assign"; staffId: string } | null
  >(null);
  const [confirmPosUser, setConfirmPosUser] = React.useState<
    { kind: "revoke" | "delete"; staffId: string } | null
  >(null);
  // A stack of keyset cursors, not a page number. `null` is the first page; each
  // Next pushes the cursor the query handed back, Prev pops it.
  const [receiptCursors, setReceiptCursors] = React.useState<Cursor[]>([null]);

  function duplicate(terminal: PosTerminal) {
    const names = new Set(tills.map((t) => t.name));
    const prefixes = new Set(tills.map((t) => t.receiptPrefix.toUpperCase()));
    let name = `${terminal.name} copy`;
    for (let i = 2; names.has(name); i += 1) name = `${terminal.name} copy ${i}`;
    // A copy starts its own paper trail: a shared prefix or sequence would hand
    // out receipt numbers that already exist.
    let prefix = terminal.receiptPrefix.slice(0, 5);
    for (let i = 2; prefixes.has(prefix); i += 1) prefix = `${terminal.receiptPrefix.slice(0, 4)}${i}`;
    createTerminal({
      ...terminal,
      id: `pos-${Date.now()}`,
      name,
      receiptPrefix: prefix,
      receiptNext: 1,
      // Drawer and PIN are credentials of the original: the copy opens its own
      // drawer and starts with no approval code.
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

  /** Revoke clears the ID and PIN; delete removes the member. Both end any open session. */
  async function runPosUserAction() {
    if (!confirmPosUser) return;
    const member = staff.find((s) => s.id === confirmPosUser.staffId);
    if (!member) {
      setConfirmPosUser(null);
      return;
    }
    if (confirmPosUser.kind === "revoke") {
      const result = await revokePosUser({ staffId: member.id });
      setConfirmPosUser(null);
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success(`${member.name} can no longer sign in at the keypad.`);
      return;
    }
    const result = deletePosUser({ staffId: member.id });
    setConfirmPosUser(null);
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    toast.success(`${member.name} deleted.`);
  }

  const columns: Column<PosTerminal>[] = [
    {
      key: "name",
      header: "Counter",
      cell: (t) => (
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="truncate font-medium">{t.name}</span>
            <StatusDot tone={t.active ? "ok" : "quiet"}>{t.active ? "Live" : "Off"}</StatusDot>
          </div>
          <div className="truncate text-xs text-muted-foreground">{t.branchName}</div>
        </div>
      ),
      sortValue: (t) => t.name,
    },
    {
      key: "drawer",
      header: "Drawer",
      cell: (t) => {
        const shift = currentShiftFor(sessions, t);
        if (!shift) return <span className="text-xs text-muted-foreground">No drawer yet</span>;
        return (
          <span className="inline-flex items-baseline gap-1.5 text-xs">
            <span className={cn(shift.status === "open" ? "text-foreground" : "text-muted-foreground")}>
              {shift.status === "open" ? "Open" : "Closed"}
            </span>
            <span className="tabular-nums text-muted-foreground">
              {formatCurrency(expectedCash(shift))}
            </span>
          </span>
        );
      },
      sortValue: (t) => currentShiftFor(sessions, t)?.status ?? "none",
    },
    {
      key: "receipts",
      header: "Next receipt",
      align: "right",
      // The number, not a count of documents: counting two years of receipts on
      // every render is the kind of read that makes a page feel broken.
      cell: (t) => (
        <span className="font-mono text-xs">
          {t.receiptPrefix}-{String(t.receiptNext).padStart(5, "0")}
        </span>
      ),
      sortValue: (t) => t.receiptNext,
    },
    {
      key: "crew",
      header: "Crew",
      cell: (t) => (
        <span className="text-xs text-muted-foreground">
          {t.staffNames.length === 0 ? "Any active staff" : t.staffNames.join(", ")}
        </span>
      ),
      sortValue: (t) => t.staffNames.join(","),
    },
    {
      key: "health",
      header: "Health",
      cell: (t) => {
        const issues = terminalIssues(t, tills);
        const errors = issues.filter((i) => i.level === "error").length;
        if (issues.length === 0) return <StatusDot tone="ok">Ready</StatusDot>;
        return (
          <StatusDot tone={errors > 0 ? "stop" : "warn"}>
            {errors > 0 ? `${errors} blocking` : `${issues.length - errors} to tidy`}
          </StatusDot>
        );
      },
      sortValue: (t) => terminalIssues(t, tills).length,
    },
  ];

  // One page of receipts for the picked counter. The archive is never loaded:
  // two years of trading is millions of documents, and the register needs the
  // ten in front of the manager.
  const receiptPage = picked
    ? receiptsFor(documents, picked.id, receiptCursors[receiptCursors.length - 1] ?? null)
    : { rows: [] as PrintDocument[], nextCursor: null as Cursor };

  const shift = picked ? currentShiftFor(sessions, picked) : undefined;
  const history = picked ? shiftsFor(sessions, picked, PAGE.shifts) : [];
  const allowed = picked ? staffAllowedOn(picked) : [];
  const moves = shift?.moves ?? [];
  const lastMove = moves[moves.length - 1];
  const pickedHolds = picked ? holdsOf(picked, holds) : [];
  const pickedAudit = picked ? auditPage(audit, picked.id, null, PAGE.audit).rows : [];
  const pickedIssues = picked ? terminalIssues(picked, tills) : [];
  const blockingCount = pickedIssues.filter((i) => i.level === "error").length;

  const counterUsers = staffWithCounterAccess(staff);
  const others = staffWithoutCounterAccess(staff);
  const liveCount = tills.filter((t) => t.active).length;

  return (
    <>
      <DataTablePage
        title="POS setup"
        description={`${liveCount} of ${tills.length} counters live. Each keeps its own tax, drawer, crew and receipt numbers.`}
        searchPlaceholder="Search counters…"
        searchKeys={(t) => `${t.name} ${t.branchName} ${t.staffNames.join(" ")}`}
        columns={columns}
        rows={tills}
        collection={posTerminalsStore}
        editWithForm
        action={<PosTerminalForm />}
        toolbarExtra={<CompanyProfileForm trigger="Company details" />}
        rowLabel={(t) => t.name}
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
          { label: "Set approval PIN", onClick: (row) => setPinFor(row.id) },
          { label: "Duplicate", icon: CopyIcon, onClick: duplicate },
        ]}
      />

      {picked && (
        <>
          {/* Which counter the detail below is about. */}
          <Tabs
            value={picked.id}
            onValueChange={(value) => {
              setPickedId(String(value));
              // A cursor belongs to one counter's archive; carrying it across
              // would page another counter's receipts from the middle.
              setReceiptCursors([null]);
            }}
          >
            <TabsList variant="line" className="justify-start gap-1">
              {tills.map((t) => (
                <TabsTrigger key={t.id} value={t.id}>
                  {t.name}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>

          {pickedIssues.length > 0 && (
            <div className="rounded-xl border px-4 py-3">
              <div className="flex items-center gap-2 text-sm font-medium">
                <StatusDot tone={blockingCount > 0 ? "stop" : "warn"}>
                  {blockingCount > 0
                    ? `${blockingCount} blocking this counter`
                    : `${pickedIssues.length} to tidy up`}
                </StatusDot>
              </div>
              <ul className="mt-2 grid gap-1">
                {pickedIssues.map((issue) => (
                  <li key={issue.message} className="flex items-baseline gap-3 text-sm">
                    <span className="w-16 shrink-0 text-xs text-muted-foreground">
                      {issue.level === "error" ? "Blocking" : "Note"}
                    </span>
                    <span>{issue.message}</span>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-xs text-muted-foreground">
                Edit the counter in the table above to clear these.
              </p>
            </div>
          )}

          {/* The picked counter, in three columns: money, rules, paper. */}
          <div className="grid gap-px overflow-hidden rounded-xl border bg-border lg:grid-cols-3">
            <Section title="Drawer">
              {shift ? (
                <>
                  <Row
                    label="Status"
                    value={
                      <span>
                        {shift.status === "open" ? "Open" : "Closed"}
                        <span className="text-muted-foreground"> · {shift.branchName}</span>
                      </span>
                    }
                  />
                  <Row label="Opened by" value={`${shift.openedBy || "—"} · ${when(shift.openedAt)}`} />
                  <Row label="Float" value={formatCurrency(shift.float)} />
                  <Row label="Cash sales" value={formatCurrency(shift.cashSales)} />
                  <Row label="Expected in drawer" value={formatCurrency(expectedCash(shift))} />
                  {shift.closedAt && (
                    <>
                      <Row label="Closed by" value={`${shift.closedBy || "—"} · ${when(shift.closedAt)}`} />
                      <Row label="Counted" value={formatCurrency(shift.countedCash ?? 0)} />
                      <Row
                        label="Variance"
                        value={
                          <span className={shift.variance ? "font-medium text-destructive" : undefined}>
                            {formatCurrency(shift.variance ?? 0)}
                          </span>
                        }
                      />
                    </>
                  )}
                  {lastMove && (
                    <Row
                      label={lastMove.kind === "in" ? "Last cash in" : "Last cash out"}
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
                  No drawer yet. The first shift at this counter opens one with the{" "}
                  {formatCurrency(picked.openingCash)} float set here.
                </p>
              )}

              {history.length > 0 && (
                <div className="mt-2 border-t pt-2">
                  <div className="text-xs text-muted-foreground">Last shifts</div>
                  <ul className="mt-1 grid gap-1">
                    {history.slice(0, 3).map((row) => (
                      <li key={row.id} className="flex items-baseline justify-between gap-2 text-xs">
                        <span className="truncate text-muted-foreground">
                          {row.openedBy} · {when(row.openedAt)}
                        </span>
                        <span
                          className={cn(
                            "shrink-0 tabular-nums",
                            row.status === "closed" && row.variance
                              ? "text-destructive"
                              : row.status === "closed"
                                ? "text-muted-foreground"
                                : "text-foreground",
                          )}
                        >
                          {row.status === "open"
                            ? "open now"
                            : row.variance
                              ? `${row.variance > 0 ? "+" : ""}${formatCurrency(row.variance)}`
                              : "balanced"}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="mt-2 border-t pt-2 text-xs text-muted-foreground">
                <span className="tabular-nums">{pickedHolds.length}</span> held sale
                {pickedHolds.length === 1 ? "" : "s"} waiting ·{" "}
                <Link href="/sales/register-sessions" className="underline-offset-2 hover:underline">
                  register sessions
                </Link>
              </div>
            </Section>

            <Section title="Rules">
              <Row
                label="Crew"
                value={
                  picked.staffNames.length === 0
                    ? "Any active staff"
                    : allowed.length > 0
                      ? allowed.map((s) => s.name).join(", ")
                      : picked.staffNames.join(", ")
                }
              />
              <Row label="Shift" value={picked.requireShift ? "Open before selling" : "Any time"} />
              <Row
                label="Customer"
                value={
                  picked.requireCustomer
                    ? "Always required"
                    : picked.customerRequiredAbove > 0
                      ? `Above ${formatCurrency(picked.customerRequiredAbove)}`
                      : "Optional"
                }
              />
              <Row
                label="Discounts"
                value={picked.allowDiscount ? `Up to ${picked.maxDiscountPercent}% of a line` : "Off"}
              />
              <Row label="Price changes" value={picked.allowPriceChange ? "Allowed" : "Locked"} />
              <Row
                label="Stock"
                value={picked.allowNegativeStock ? "May sell past it" : "Stopped at branch stock"}
              />
              <Row
                label="Scanner"
                value={picked.enterAddsFirst ? "Enter adds top match" : "Enter only filters"}
              />
              <Row
                label="Tax"
                value={
                  picked.taxInclusive
                    ? `${taxLabel} ${picked.taxRate}% included`
                    : `${taxLabel} ${picked.taxRate}% added`
                }
              />
              <Row
                label="Rounding"
                value={picked.roundingIncrement > 0 ? `To ${picked.roundingIncrement}` : "None"}
              />
              <Row
                label="Held sales"
                value={
                  picked.holdExpiryMinutes > 0 ? `Expire after ${picked.holdExpiryMinutes} min` : "Kept until used"
                }
              />
            </Section>

            <Section title="Receipt & approval">
              <Row label="Paper" value={FORMAT_LABEL[picked.format]} />
              <Row label="Auto print" value={picked.printOnSale ? "Every sale" : "Manual"} />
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
                    .join(" · ") || "none optional"
                }
              />
              <Row
                label="Next number"
                value={`${picked.receiptPrefix}-${String(picked.receiptNext).padStart(5, "0")}`}
              />
              <Row
                label="Approval PIN"
                value={
                  picked.approvalPinHash ? (
                    <span className="text-emerald-600 dark:text-emerald-400">Set</span>
                  ) : (
                    <span className="text-destructive">Not set</span>
                  )
                }
              />
              <Row
                label="Approval on"
                value={picked.requireApproval ? "Voids, cash-outs, handovers" : "Switched off"}
              />
              <Row
                label="Void window"
                value={
                  picked.voidWindowMinutes > 0
                    ? `${picked.voidWindowMinutes} min unaided`
                    : "PIN for every void"
                }
              />
              <Row
                label="Cash out"
                value={
                  picked.cashOutLimit > 0
                    ? `Up to ${formatCurrency(picked.cashOutLimit)} free`
                    : "PIN for every cash-out"
                }
              />
              <div className="mt-2 border-t pt-2">
                <Button size="xs" variant="outline" onClick={() => setPinFor(picked.id)}>
                  {picked.approvalPinHash ? "Change approval PIN" : "Set approval PIN"}
                </Button>
              </div>
            </Section>
          </div>

          {/* Who the keypad lets in. Creating one is one dialog away, because the
              moment this page is needed is usually the moment nobody can sign in. */}
          <div className="rounded-xl border">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
              <div>
                <h2 className="text-sm font-semibold">Counter users</h2>
                <p className="text-xs text-muted-foreground">
                  Staff with a numeric ID and a PIN. Their warehouse decides which counters they can open.
                </p>
              </div>
              <Button size="sm" onClick={() => setUserDialog({ mode: "create" })}>
                <PlusIcon />
                New counter user
              </Button>
            </div>

            {counterUsers.length === 0 ? (
              <div className="px-4 py-3 text-sm">
                <StatusDot tone="warn">Nobody can sign in yet — create the first counter user below.</StatusDot>
              </div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="w-24">ID</TableHead>
                    <TableHead>Name</TableHead>
                    <TableHead>Warehouse</TableHead>
                    <TableHead>Counter</TableHead>
                    <TableHead className="w-40 text-right">PIN</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {counterUsers.map((member) => (
                    <TableRow key={member.id}>
                      <TableCell className="font-mono text-xs tabular-nums">{member.posUserId}</TableCell>
                      <TableCell>
                        <span className="font-medium">{member.name}</span>
                        <span className="text-xs text-muted-foreground"> · {member.role}</span>
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">
                        {branches.find((b) => b.id === member.branchId)?.name ?? "—"}
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">
                        {tillForStaff(member)?.name ?? "—"}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex items-center justify-end gap-3">
                          <span className="text-xs text-muted-foreground">PIN set</span>
                          <DropdownMenu>
                            <DropdownMenuTrigger
                              render={
                                <Button
                                  variant="ghost"
                                  size="icon-xs"
                                  aria-label={`Actions for ${member.name}`}
                                />
                              }
                            >
                              <MoreHorizontalIcon />
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="min-w-48">
                              <DropdownMenuItem
                                onClick={() => setUserDialog({ mode: "assign", staffId: member.id })}
                              >
                                <KeyRoundIcon />
                                Change PIN or ID
                              </DropdownMenuItem>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem
                                variant="destructive"
                                onClick={() => setConfirmPosUser({ kind: "revoke", staffId: member.id })}
                              >
                                <Undo2Icon />
                                Revoke access
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                variant="destructive"
                                onClick={() => setConfirmPosUser({ kind: "delete", staffId: member.id })}
                              >
                                <Trash2Icon />
                                Delete user
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}

            {others.length > 0 && (
              <div className="border-t">
                <div className="px-4 py-2 text-xs text-muted-foreground">
                  No counter access · showing {Math.min(others.length, 12)} of {others.length}
                </div>
                <ul className="divide-y">
                  {others.slice(0, 12).map((member) => (
                    <li key={member.id} className="flex items-center justify-between gap-3 px-4 py-2">
                      <div className="min-w-0 text-sm">
                        {member.name}
                        <span className="text-xs text-muted-foreground">
                          {" "}
                          · {member.role} ·{" "}
                          {branches.find((b) => b.id === member.branchId)?.name ?? "no warehouse"}
                          {member.status !== "active" ? ` · ${member.status}` : ""}
                        </span>
                      </div>
                      <Button
                        size="xs"
                        variant="ghost"
                        onClick={() => setUserDialog({ mode: "assign", staffId: member.id })}
                      >
                        Set up access
                      </Button>
                    </li>
                  ))}
                </ul>
                {others.length > 12 && (
                  <p className="px-4 py-2 text-xs text-muted-foreground">
                    {others.length - 12} more in the Staff module.
                  </p>
                )}
              </div>
            )}
          </div>

          {/* The counter's log. */}
          <div className="rounded-xl border">
            <div className="border-b px-4 py-3">
              <h2 className="text-sm font-semibold">Audit trail</h2>
              <p className="text-xs text-muted-foreground">
                Shifts, drawer moves, voids and configuration — append-only.
              </p>
            </div>
            {pickedAudit.length === 0 ? (
              <p className="px-4 py-8 text-center text-sm text-muted-foreground">
                Nothing logged yet. Opening a shift or taking a sale starts the trail.
              </p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="w-20">Time</TableHead>
                    <TableHead className="w-32">Event</TableHead>
                    <TableHead className="w-36">Who</TableHead>
                    <TableHead>Detail</TableHead>
                    <TableHead className="w-24 text-right">Amount</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {pickedAudit.map((event) => (
                    <TableRow key={event.id}>
                      <TableCell className="text-xs text-muted-foreground">{timeOnly(event.at)}</TableCell>
                      <TableCell className={cn("text-xs", AUDIT_TONE[event.kind])}>
                        {AUDIT_LABEL[event.kind]}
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

          <div className="rounded-xl border">
            <div className="border-b px-4 py-3">
              <h2 className="text-sm font-semibold">Receipts</h2>
              <p className="text-xs text-muted-foreground">
                A reprint repeats what was handed over, not the current prices.
              </p>
            </div>
            {receiptPage.rows.length === 0 ? (
              <p className="px-4 py-8 text-center text-sm text-muted-foreground">
                {receiptCursors.length > 1
                  ? "No more receipts on this counter."
                  : "Nothing printed from this counter yet."}
              </p>
            ) : (
              <>
                <Table>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead>Number</TableHead>
                      <TableHead>Customer</TableHead>
                      <TableHead>Issued</TableHead>
                      <TableHead className="text-right">Total</TableHead>
                      <TableHead className="w-28 text-right">Prints</TableHead>
                      <TableHead className="w-24" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {receiptPage.rows.map((doc) => (
                      <TableRow key={doc.id}>
                        <TableCell>
                          <span className="font-mono text-xs">{doc.number}</span>
                          <span className="ml-2 text-xs text-muted-foreground">{KIND_LABEL[doc.kind]}</span>
                        </TableCell>
                        <TableCell className="text-sm">{doc.partyName}</TableCell>
                        <TableCell className="text-xs text-muted-foreground">{when(doc.at)}</TableCell>
                        <TableCell className="text-right text-sm tabular-nums">
                          {formatCurrency(doc.total)}
                        </TableCell>
                        <TableCell className="text-right text-xs tabular-nums">
                          {doc.printCount ? doc.printCount : <span className="text-muted-foreground">—</span>}
                        </TableCell>
                        <TableCell className="text-right">
                          <Button
                            size="xs"
                            variant="outline"
                            onClick={() => window.open(printPath(doc.id), "_blank", "noopener")}
                          >
                            Print
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                <div className="flex items-center justify-between border-t px-4 py-2">
                  <p className="text-xs text-muted-foreground">Page {receiptCursors.length}</p>
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={receiptCursors.length === 1}
                      onClick={() => setReceiptCursors((stack) => stack.slice(0, -1))}
                    >
                      Previous
                    </Button>
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={!receiptPage.nextCursor}
                      onClick={() =>
                        setReceiptCursors((stack) =>
                          receiptPage.nextCursor ? [...stack, receiptPage.nextCursor] : stack,
                        )
                      }
                    >
                      Next
                    </Button>
                  </div>
                </div>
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

      {userDialog && (
        <PosUserDialog
          staff={userDialog.mode === "assign" ? staff.find((s) => s.id === userDialog.staffId) : undefined}
          open
          onOpenChange={(open) => !open && setUserDialog(null)}
        />
      )}

      {/* Revoke / delete a counter user. Revoke is instant and reverses at the
          keypad; delete is guarded by the same relations registry as every other
          delete in the app. */}
      {confirmPosUser &&
        (() => {
          const member = staff.find((s) => s.id === confirmPosUser.staffId);
          if (!member) return null;
          const revoking = confirmPosUser.kind === "revoke";
          const blockers = revoking ? [] : posUserDeleteBlockers(member);
          return (
            <AlertDialog open onOpenChange={(open) => !open && setConfirmPosUser(null)}>
              <AlertDialogContent>
                {revoking ? (
                  <>
                    <AlertDialogHeader>
                      <AlertDialogTitle>Revoke counter access for {member.name}?</AlertDialogTitle>
                      <AlertDialogDescription>
                        Their user ID and PIN are cleared immediately and any open session ends on the spot.
                        They stay in the Staff module, but they can no longer sign in at any keypad.
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>Cancel</AlertDialogCancel>
                      <AlertDialogAction variant="destructive" onClick={runPosUserAction}>
                        Revoke access
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </>
                ) : blockers.length > 0 ? (
                  <>
                    <AlertDialogHeader>
                      <AlertDialogTitle>{member.name} is still referenced</AlertDialogTitle>
                      <AlertDialogDescription>
                        Deleting would leave {describeUsages(blockers)} pointing at a member who no longer
                        exists. Remove them from those places first, or revoke access instead.
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <ul className="grid gap-1">
                      {blockers.map((usage) => (
                        <li key={usage.group} className="flex items-center justify-between gap-3 text-sm">
                          <span className="text-muted-foreground">{usage.group}</span>
                          <span className="font-medium tabular-nums">{usage.count}</span>
                        </li>
                      ))}
                    </ul>
                    <AlertDialogFooter>
                      <AlertDialogCancel>Close</AlertDialogCancel>
                    </AlertDialogFooter>
                  </>
                ) : (
                  <>
                    <AlertDialogHeader>
                      <AlertDialogTitle>Delete {member.name}?</AlertDialogTitle>
                      <AlertDialogDescription>
                        This removes the staff member and their counter credentials. Sales and shifts they
                        already took keep their name on the record.
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>Cancel</AlertDialogCancel>
                      <AlertDialogAction variant="destructive" onClick={runPosUserAction}>
                        Delete user
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </>
                )}
              </AlertDialogContent>
            </AlertDialog>
          );
        })()}
    </>
  );
}
