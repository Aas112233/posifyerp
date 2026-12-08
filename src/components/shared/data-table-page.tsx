"use client";

import * as React from "react";
import { PlusIcon, SearchIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { PageHeader } from "@/components/layout/page-header";
import { cn } from "@/lib/utils";

export type Column<T> = {
  key: string;
  header: string;
  className?: string;
  align?: "left" | "right" | "center";
  cell: (row: T) => React.ReactNode;
  sortValue?: (row: T) => string | number;
};

export function DataTablePage<T extends { id: string }>({
  title,
  description,
  searchPlaceholder = "Search…",
  searchKeys,
  columns,
  rows,
  primaryAction,
  action,
  summary,
  emptyMessage = "Nothing here yet.",
  toolbarExtra,
}: {
  title: string;
  description?: string;
  searchPlaceholder?: string;
  searchKeys?: (row: T) => string;
  columns: Column<T>[];
  rows: T[];
  primaryAction?: { label: string; onClick?: () => void };
  action?: React.ReactNode;
  summary?: React.ReactNode;
  emptyMessage?: string;
  toolbarExtra?: React.ReactNode;
}) {
  const [query, setQuery] = React.useState("");
  const [sort, setSort] = React.useState<{ key: string; dir: 1 | -1 } | null>(null);

  const filtered = React.useMemo(() => {
    let out = rows;
    if (query && searchKeys) {
      const q = query.toLowerCase();
      out = out.filter((r) => searchKeys(r).toLowerCase().includes(q));
    }
    if (sort) {
      const col = columns.find((c) => c.key === sort.key);
      if (col?.sortValue) {
        out = [...out].sort((a, b) => {
          const va = col.sortValue!(a);
          const vb = col.sortValue!(b);
          if (typeof va === "number" && typeof vb === "number") return (va - vb) * sort.dir;
          return String(va).localeCompare(String(vb)) * sort.dir;
        });
      }
    }
    return out;
  }, [rows, query, sort, columns, searchKeys]);

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={title}
        description={description}
        actions={action ?? (primaryAction && (
          <Button onClick={primaryAction.onClick}>
            <PlusIcon />
            {primaryAction.label}
          </Button>
        ))}
      />
      {summary}
      <Card className="py-0 gap-0">
        <CardHeader className="flex flex-row items-center justify-between gap-2 border-b py-4">
          <CardTitle className="text-base">{title}</CardTitle>
          <div className="flex items-center gap-2">
            {toolbarExtra}
            {searchKeys && (
              <div className="relative">
                <SearchIcon className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={searchPlaceholder}
                  className="h-8 w-44 pl-8 md:w-56"
                />
              </div>
            )}
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {filtered.length === 0 ? (
            <div className="py-16 text-center text-sm text-muted-foreground">{emptyMessage}</div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  {columns.map((col) => (
                    <TableHead
                      key={col.key}
                      className={cn(
                        col.align === "right" && "text-right",
                        col.align === "center" && "text-center",
                        col.sortValue && "cursor-pointer select-none",
                        col.className
                      )}
                      onClick={
                        col.sortValue
                          ? () =>
                              setSort((s) =>
                                s?.key === col.key
                                  ? { key: col.key, dir: s.dir === 1 ? -1 : 1 }
                                  : { key: col.key, dir: 1 }
                              )
                          : undefined
                      }
                    >
                      {col.header}
                      {sort?.key === col.key && (sort.dir === 1 ? " ↑" : " ↓")}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((row) => (
                  <TableRow key={row.id}>
                    {columns.map((col) => (
                      <TableCell
                        key={col.key}
                        className={cn(
                          "max-w-[280px] truncate",
                          col.align === "right" && "text-right",
                          col.align === "center" && "text-center",
                          col.className
                        )}
                      >
                        {col.cell(row)}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
