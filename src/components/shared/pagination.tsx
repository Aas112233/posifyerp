"use client";

// Shared pagination: "< Previous  1 … 8 [9] 10  Next >".
// Purely presentational — page math stays with the caller.

import * as React from "react";
import { ChevronLeftIcon, ChevronRightIcon, MoreHorizontalIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type PageItem = number | "ellipsis";

/** First/last always visible, one sibling on each side of the current page, "…" for gaps. */
function pageList(page: number, pageCount: number): PageItem[] {
  if (pageCount <= 7) return Array.from({ length: pageCount }, (_, i) => i + 1);

  const items: PageItem[] = [1];
  const start = Math.max(2, page - 1);
  const end = Math.min(pageCount - 1, page + 1);
  if (start > 2) items.push("ellipsis");
  for (let p = start; p <= end; p++) items.push(p);
  if (end < pageCount - 1) items.push("ellipsis");
  items.push(pageCount);
  return items;
}

export function Pagination({
  page,
  pageCount,
  onPageChange,
  className,
}: {
  page: number;
  pageCount: number;
  onPageChange: (page: number) => void;
  className?: string;
}) {
  return (
    <nav role="navigation" aria-label="Pagination" className={cn("flex items-center gap-1", className)}>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="gap-1 px-2"
        disabled={page <= 1}
        aria-label="Go to previous page"
        onClick={() => onPageChange(page - 1)}
      >
        <ChevronLeftIcon className="size-4" />
        <span className="max-sm:hidden">Previous</span>
      </Button>

      {pageList(page, pageCount).map((item, index) =>
        item === "ellipsis" ? (
          <span
            key={`ellipsis-${index}`}
            aria-hidden="true"
            className="flex size-8 items-center justify-center text-muted-foreground"
          >
            <MoreHorizontalIcon className="size-4" />
          </span>
        ) : (
          <Button
            key={item}
            type="button"
            variant={item === page ? "outline" : "ghost"}
            size="icon"
            aria-current={item === page ? "page" : undefined}
            aria-label={`Page ${item}`}
            className="size-8 rounded-lg text-sm font-medium"
            onClick={() => onPageChange(item)}
          >
            {item}
          </Button>
        ),
      )}

      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="gap-1 px-2"
        disabled={page >= pageCount}
        aria-label="Go to next page"
        onClick={() => onPageChange(page + 1)}
      >
        <span className="max-sm:hidden">Next</span>
        <ChevronRightIcon className="size-4" />
      </Button>
    </nav>
  );
}
