"use client"

// Printing one stored receipt from the server's own payload.
//
// WHY THIS IS SHARED
//   Both the till (right after a sale) and the receipts screen (reprint) print the same
//   paper from the same `POST /api/v1/sales/:id/print` answer. A second copy of the markup
//   is how the counter's receipt and the reprint stop looking like the same document.
//
// MARKUP IS ESCAPED LINE BY LINE
//   A product called "3m <cable>" is ordinary data here and must not become a tag inside a
//   document this counter hands to the browser's print path.

import type { PrintedReceipt } from "@/lib/pos/api"

function esc(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
}

/** The printed page, from the server's receipt payload. */
export function receiptHtml(paper: PrintedReceipt): string {
  const rows = paper.lines
    .map(
      (line) =>
        `<tr><td>${esc(line.name)}${paper.layout.showItemCode && line.sku ? ` <span class=sku>${esc(line.sku)}</span>` : ""}</td>` +
        `<td class=r>${esc(line.quantity)} × ${esc(line.unitPrice)}</td><td class=r>${esc(line.lineTotal)}</td></tr>`,
    )
    .join("")
  const paid = paper.payments
    .map((payment) => `<div class=row><span>${esc(payment.method)}</span><span class=r>${esc(payment.amount)}</span></div>`)
    .join("")
  const tax = paper.layout.showTaxLines
    ? `<div class=row><span>Tax ${esc(paper.totals.taxRate)}%</span><span class=r>${esc(paper.totals.tax)}</span></div>`
    : ""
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
  )
}

/**
 * Hand the paper to the browser's print path through a hidden iframe.
 *
 * The iframe exists so the printer gets the receipt and not the whole screen, and because a
 * popup window is exactly what a kiosk browser blocks. The frame is removed after a minute
 * so a reprint does not accumulate hidden documents in the page.
 */
export function printReceiptPaper(paper: PrintedReceipt): void {
  const frame = document.createElement("iframe")
  frame.setAttribute("aria-hidden", "true")
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0"
  document.body.appendChild(frame)
  const doc = frame.contentDocument
  if (doc) {
    doc.open()
    doc.write(receiptHtml(paper))
    doc.close()
    frame.contentWindow?.focus()
    frame.contentWindow?.print()
  }
  window.setTimeout(() => frame.remove(), 60_000)
}
