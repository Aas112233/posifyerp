"use client";

// The print surface. It lives outside the (app) group on purpose: it must render
// without the sidebar, header or toaster, so the only thing on the paper is the
// document. Opening it marks the document as printed, which is what lets a reprint
// carry the "Duplicate" label.

import * as React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { PrinterIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Printable } from "@/components/print/printable";
import { documentsStore, markPrinted, PAPER_WIDTH } from "@/lib/data/printing";
import { useCollection } from "@/lib/data/store";

function PrintView() {
  const params = useParams<{ id: string }>();
  const documents = useCollection(documentsStore);
  const doc = documents.find((d) => d.id === params.id);
  const marked = React.useRef<string | null>(null);

  React.useEffect(() => {
    if (!doc || marked.current === doc.id) return;
    marked.current = doc.id;
    markPrinted(doc.id);
    // The paper width comes from the document's own format, so a 58mm roll issued
    // before the till was moved to 80mm still prints correctly.
    document.documentElement.style.setProperty("--print-width", `${PAPER_WIDTH[doc.format]}mm`);
    const timer = window.setTimeout(() => window.print(), 250);
    return () => window.clearTimeout(timer);
  }, [doc]);

  if (!doc) {
    return (
      <main className="grid min-h-svh place-content-center gap-3 p-8 text-center">
        <p className="font-medium">This document is no longer available.</p>
        <p className="text-sm text-muted-foreground">
          Issued documents live in the app&apos;s memory until the backend lands, so a print link
          does not survive a reload.
        </p>
        {/* Base UI swaps the rendered element with `render`, not Radix's asChild. */}
        <Button className="justify-center" render={<Link href="/pos" />}>
          Back to the till
        </Button>
      </main>
    );
  }

  return (
    <main className="bg-muted/40 p-6 print:bg-transparent print:p-0">
      <div className="mx-auto mb-4 flex w-[72mm] max-w-full items-center justify-between gap-2 print:hidden">
        <Button size="sm" onClick={() => window.print()}>
          <PrinterIcon />
          Print
        </Button>
        <Button size="sm" variant="outline" className="ms-auto" render={<Link href="/pos" />}>
          Close
        </Button>
      </div>
      {/* The print stylesheet isolates this subtree, so the app's chrome never
          reaches the paper. */}
      <div data-print-sheet>
        <Printable doc={doc} />
      </div>
    </main>
  );
}

export default function PrintPage() {
  // useParams() only holds a value at runtime, so the route is streamed instead of
  // prerendered: Next 16 blocks a client page that reads URL data during build.
  return (
    <React.Suspense
      fallback={
        <main className="grid min-h-svh place-content-center text-sm text-muted-foreground">
          Preparing document…
        </main>
      }
    >
      <PrintView />
    </React.Suspense>
  );
}
