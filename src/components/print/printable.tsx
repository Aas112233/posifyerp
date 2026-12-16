"use client";

// One document, two papers. A till receipt is 80mm of monospace with no ceremony;
// an A4 sheet is an itemised document with a signature block. Both render the
// stored row only — nothing here looks up a product, a customer or the current
// settings, because a document that was already issued must not change.

import * as React from "react";
import { cn, formatCurrency } from "@/lib/utils";
import type { PosPrintFlags, PrintDocument } from "@/types";
/**
 * Which layout a paper size gets. A pure function of the format name: the till used to answer
 * this from a client-side terminal row, so a reprint of yesterday's receipt could change
 * layout because somebody edited a till this morning. The document carries its own `format`;
 * that is the only input.
 */
function isThermal(format: PrintDocument["format"]): boolean {
  return format === "thermal-80" || format === "thermal-58";
}

/**
 * The switches a document issued before tills had per-counter print settings falls back to.
 *
 * Deliberately NOT "the current till's settings": a document that already left the counter
 * must not change shape because a setting moved today. The plain variant - name, address,
 * lines and totals, no logo, no TIN block, no barcode - is the conservative reading of an old
 * paper, and it is a constant so it cannot drift with a screen.
 *
 * TODO(backend): once the print DTO carries `printFlags` for every document kind, this
 * fallback is dead code and goes with it.
 */
const LEGACY_PRINT_FLAGS: PosPrintFlags = {
  logo: false,
  tin: false,
  taxLines: true,
  sku: false,
  cashier: false,
  barcode: false,
};

const money = (value: number) => formatCurrency(value);

/**
 * A visual barcode, not a scannable one: the bars are decorative until a symbology
 * encoder is added. The human-readable number underneath is what a cashier types,
 * so the receipt is still usable for returns today.
 */
function Barcode({ value }: { value: string }) {
  return (
    <div className="mt-2 text-center">
      <div
        aria-hidden
        className="mx-auto h-9 w-40"
        style={{
          backgroundImage:
            "repeating-linear-gradient(90deg, #000 0 2px, #fff 2px 4px, #000 4px 5px, #fff 5px 8px)",
        }}
      />
      <div className="mt-0.5 text-[10px] tracking-[0.2em]">{value}</div>
    </div>
  );
}

function Line({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={cn("flex justify-between gap-2", strong && "font-bold")}>
      <span>{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
}

export function Printable({ doc }: { doc: PrintDocument }) {
  // Which lines this paper carries came from the till that issued it. Documents
  // created before tills each had their own switches fall back to the live default
  // till, so an old receipt still prints rather than breaking.
  const flags: PosPrintFlags =
    doc.printFlags ?? LEGACY_PRINT_FLAGS;
  const thermal = isThermal(doc.format);
  const stamp = new Date(doc.at);
  const dateTime = `${stamp.toLocaleDateString()} ${stamp.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;

  if (thermal) {
    return (
      <div className="mx-auto w-[72mm] bg-white p-2 font-mono text-[11px] leading-[1.35] text-black">
        {flags.logo && (
          <div className="text-center text-[13px] font-bold uppercase">{doc.businessName}</div>
        )}
        <div className="text-center">{doc.businessAddress}</div>
        <div className="text-center">{doc.businessPhone}</div>
        {flags.tin && (
          <div className="text-center">
            TIN {doc.businessTin}
            {doc.businessVat ? ` · VAT ${doc.businessVat}` : ""}
          </div>
        )}
        <div className="my-1">{"-".repeat(42)}</div>
        <Line label="Receipt" value={doc.number} />
        <Line label="Date" value={dateTime} />
        {flags.cashier && <Line label="Served by" value={doc.cashierName} />}
        <Line label="Counter" value={doc.terminalName ? `${doc.branchName} · ${doc.terminalName}` : doc.branchName} />
        <div className="my-1">{"=".repeat(42)}</div>

        <table className="w-full border-collapse">
          <tbody>
            {doc.lines.map((line, i) => (
              <React.Fragment key={i}>
                <tr>
                  <td colSpan={3} className="pr-1">
                    {i + 1}. {line.description}
                  </td>
                </tr>
                {flags.sku && line.sku && (
                  <tr>
                    <td colSpan={3} className="pl-4 text-[10px]">
                      {line.sku}
                    </td>
                  </tr>
                )}
                <tr>
                  <td className="pl-4">
                    {line.quantity}
                    {line.unit ? ` ${line.unit}` : ""} × {money(line.price)}
                  </td>
                  <td className="w-6" />
                  <td className="text-right tabular-nums">{money(line.total)}</td>
                </tr>
              </React.Fragment>
            ))}
          </tbody>
        </table>

        <div className="my-1">{"=".repeat(42)}</div>
        <Line label="Subtotal" value={money(doc.subtotal)} />
        {doc.discount > 0 && <Line label="Discount" value={`-${money(doc.discount)}`} />}
        {flags.taxLines && (
          <Line
            label={`${doc.taxLabel} ${doc.taxRate}%${doc.taxInclusive ? " incl." : ""}`}
            value={money(doc.tax)}
          />
        )}
        {Boolean(doc.rounding) && <Line label="Rounding" value={money(doc.rounding ?? 0)} />}
        <Line label="TOTAL" value={money(doc.total)} strong />
        <Line label={doc.method} value={money(doc.paid)} />
        {doc.change > 0 && <Line label="Change" value={money(doc.change)} />}

        {flags.barcode && <Barcode value={doc.number} />}
        <div className="mt-2 text-center">{doc.headerText ?? ""}</div>
        {doc.returnPolicyText && <div className="mt-1 text-[10px]">{doc.returnPolicyText}</div>}
        <div className="mt-1 text-center text-[10px]">{doc.footer}</div>
        {doc.printCount > 0 && (
          <div className="mt-2 text-center text-[10px] uppercase">
            Duplicate · printed {doc.printCount}×
          </div>
        )}
      </div>
    );
  }

  // A4 document: header block, itemised table, totals and a signature line.
  return (
    <div className="mx-auto w-[180mm] bg-white p-0 text-[12px] text-black">
      <div className="flex items-start justify-between gap-8 border-b border-black/20 pb-4">
        <div>
          <div className="text-[18px] font-semibold">{doc.businessName}</div>
          <div className="text-muted-foreground">{doc.businessAddress}</div>
          <div className="text-muted-foreground">{doc.businessPhone}</div>
          <div className="text-muted-foreground">
            TIN {doc.businessTin}
            {doc.businessVat ? ` · VAT ${doc.businessVat}` : ""}
          </div>
        </div>
        <div className="text-right">
          <div className="text-[16px] font-semibold uppercase">Sales invoice</div>
          <div>No. {doc.number}</div>
          <div>{dateTime}</div>
          <div>{doc.branchName}</div>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-8">
        <div>
          <div className="text-[10px] uppercase tracking-[0.08em] text-muted-foreground">
            Bill to
          </div>
          <div className="font-medium">{doc.partyName}</div>
        </div>
        <div className="text-right">
          <div className="text-[10px] uppercase tracking-[0.08em] text-muted-foreground">
            Served by
          </div>
          <div>{doc.cashierName}</div>
          <div className="mt-1 text-[10px] uppercase tracking-[0.08em] text-muted-foreground">
            Paid by
          </div>
          <div>{doc.method}</div>
        </div>
      </div>

      <table className="mt-4 w-full border-collapse text-[11px]">
        <thead>
          <tr className="border-y border-black/20 text-left">
            <th className="w-8 py-1">#</th>
            <th>Item</th>
            <th className="w-16 text-right">Qty</th>
            <th className="w-24 text-right">Unit price</th>
            <th className="w-24 text-right">Discount</th>
            <th className="w-24 text-right">Amount</th>
          </tr>
        </thead>
        <tbody>
          {doc.lines.map((line, i) => (
            <tr key={i} className="border-b border-black/10 align-top">
              <td className="py-1 tabular-nums">{i + 1}</td>
              <td>
                {line.description}
                {line.sku && <div className="text-[10px] text-muted-foreground">{line.sku}</div>}
              </td>
              <td className="text-right tabular-nums">
                {line.quantity}
                {line.unit ? ` ${line.unit}` : ""}
              </td>
              <td className="text-right tabular-nums">{money(line.price)}</td>
              <td className="text-right tabular-nums">
                {line.discount ? money(line.discount) : "—"}
              </td>
              <td className="text-right tabular-nums">{money(line.total)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="mt-3 flex justify-end">
        <div className="w-64 space-y-0.5">
          <div className="flex justify-between">
            <span>Subtotal</span>
            <span className="tabular-nums">{money(doc.subtotal)}</span>
          </div>
          {doc.discount > 0 && (
            <div className="flex justify-between">
              <span>Discount</span>
              <span className="tabular-nums">-{money(doc.discount)}</span>
            </div>
          )}
          <div className="flex justify-between">
            <span>
              {doc.taxLabel} ({doc.taxRate}%{doc.taxInclusive ? ", included" : ""})
            </span>
            <span className="tabular-nums">{money(doc.tax)}</span>
          </div>
          {Boolean(doc.rounding) && (
            <div className="flex justify-between">
              <span>Rounding</span>
              <span className="tabular-nums">{money(doc.rounding ?? 0)}</span>
            </div>
          )}
          <div className="flex justify-between border-t border-black/20 pt-1 text-[13px] font-semibold">
            <span>Total</span>
            <span className="tabular-nums">{money(doc.total)}</span>
          </div>
          <div className="flex justify-between text-muted-foreground">
            <span>Paid · {doc.method}</span>
            <span className="tabular-nums">{money(doc.paid)}</span>
          </div>
        </div>
      </div>

      <div className="mt-8 flex items-end justify-between gap-8">
        <div className="max-w-[90mm] text-[10px] text-muted-foreground">{doc.footer}</div>
        <div className="w-56 border-t border-black/40 pt-1 text-center text-[10px] text-muted-foreground">
          Authorised signature
        </div>
      </div>
      {doc.printCount > 0 && (
        <div className="mt-4 text-[10px] uppercase text-muted-foreground">
          Duplicate · printed {doc.printCount}×
        </div>
      )}
    </div>
  );
}