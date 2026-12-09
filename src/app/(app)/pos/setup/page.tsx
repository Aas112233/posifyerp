"use client";

// POS management. Two things live here on purpose: the counters themselves — what
// each one is allowed to do and who may stand behind it — and the paper that came
// out of them, so a rule can be changed and the result looked at on the same screen.
//
// Every rule shown here is one the till actually enforces. A rule with nothing to
// drive does not get a switch.

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  CopyIcon,
  ExternalLinkIcon,
  PowerIcon,
  PrinterIcon,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DataTablePage, type Column } from "@/components/shared/data-table-page";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { PosTerminalForm } from "@/components/forms/pos-forms";
import { CompanyProfileForm } from "@/components/forms/printing-forms";
import { documentsStore, printPath } from "@/lib/data/printing";
import { expectedCash, findSession, posTerminalsStore, staffAllowedOn } from "@/lib/data/pos";
import { registersStore } from "@/lib/data/collections";
import { documentSettings } from "@/lib/data/documents";
import { useCollection } from "@/lib/data/store";
import type { PosTerminal, PrintDocument, PrintFormat } from "@/types";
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

const when = (iso?: string) =>
  iso ? new Date(iso).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "—";

/** A label/value pair, the shape a settings panel is always made of. */
function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right tabular-nums">{value}</span>
    </div>
  );
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl border p-4">
      <h2 className="text-sm font-semibold">{title}</h2>
      <div className="mt-1">{children}</div>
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
  const taxLabel = documentSettings().taxLabel;
  const router = useRouter();

  // Which till the detail panels below are about. Derived rather than trusted: if
  // that till is deleted the page falls back to the first one instead of blanking.
  const [pickedId, setPickedId] = React.useState<string>("");
  const picked = tills.find((t) => t.id === pickedId) ?? tills[0];

  const docsOf = (terminalId: string) => documents.filter((d) => d.terminalId === terminalId);

  function duplicate(terminal: PosTerminal) {
    const names = new Set(tills.map((t) => t.name));
    let name = `${terminal.name} copy`;
    for (let i = 2; names.has(name); i += 1) name = `${terminal.name} copy ${i}`;
    posTerminalsStore.add({
      ...terminal,
      id: `pos-${Date.now()}`,
      name,
      // A copy starts its own paper trail; sharing a sequence would hand out
      // receipt numbers that already exist. It stays disabled until filled in.
      receiptNext: 1,
      registerId: "",
      active: false,
    });
    toast.success(`${name} created — set its drawer and receipt numbers, then enable it.`);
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
          {taxLabel} {t.taxRate}%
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
    { key: "rules", header: "Rules", cell: (t) => <RuleBadges terminal={t} /> },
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
  const session = picked ? findSession(sessions, picked) : undefined;
  const allowed = picked ? staffAllowedOn(picked) : [];
  const moves = session?.moves ?? [];
  const lastMove = moves[moves.length - 1];

  return (
    <>
      <DataTablePage
        title="POS setup"
        description={
          tills.filter((t) => t.active).length === tills.length
            ? `${tills.length} counters, all live. Each keeps its own paper, tax, drawer and receipt numbers.`
            : `${tills.filter((t) => t.active).length} of ${tills.length} counters are live; disabled ones keep their history.`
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
            onClick: (row) => posTerminalsStore.update(row.id, { active: !row.active }),
          },
          { label: "Duplicate", icon: CopyIcon, onClick: duplicate },
        ]}
      />

      {picked && (
        <>
          {/* Which counter the rest of this screen is about. */}
          <Tabs value={picked.id} onValueChange={(value) => setPickedId(String(value))}>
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
              <Button size="xs" variant="outline" className="mt-2" render={<Link href="/sales/register-sessions" />}>
                Register sessions
              </Button>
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
              <Row label="Stock" value={picked.allowNegativeStock ? "Selling past stock allowed" : "Stopped at stock on hand"} />
              <Row
                label="Scanner"
                value={
                  picked.enterAddsFirst
                    ? `Enter adds the top match${picked.clearSearchAfterAdd ? ", then clears the box" : ""}`
                    : "Enter only filters"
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
                  {tillDocs.map((d, i) => (
                    <TableRow key={d.id}>
                      <TableCell className="w-10 text-right text-xs tabular-nums text-muted-foreground">{i + 1}</TableCell>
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
            )}
          </div>
        </>
      )}
    </>
  );
}
