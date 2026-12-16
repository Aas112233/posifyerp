"use client"

// The honest placeholder for a module that has no server side yet.
//
// WHY THIS EXISTS RATHER THAN A SEED
//   The alternative was to keep the demo's seeded rows on screen. Those rows are a fiction:
//   they look like records, they sort and total like records, and an operator will make a
//   decision on one. A page that says "this is not on the server yet" costs a little
//   credibility and tells the truth; a page of invented balances costs the shop real money.
//
// WHAT IT IS NOT
//   It is not a permanent state, and it is not a stub that returns empty data. An empty list
//   would read as "you have no records", which is a different and equally false claim. The
//   only thing this component asserts is that the screen is not wired yet.

import * as React from "react"
import { DatabaseIcon } from "lucide-react"
import { PageHeader } from "@/components/layout/page-header"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"

export function ModulePending({
  title,
  description,
  /** Where the data would come from, e.g. `accounts`, `journal_entries`. */
  tables,
  /** What the next person has to build, in one sentence. */
  needs,
  /**
   * Why the screen is pending, which changes the wording:
   *   `no-endpoint` — the module has no service or route at all;
   *   `rebuilding`  — the endpoints exist and are verified, but this screen still reads the
   *                   deleted demo store, so it is being rebuilt onto them. Saying so matters:
   *                   "not on the server yet" would be false for these, and a reader would
   *                   conclude the backend is missing when it is not.
   */
  stage = "no-endpoint",
}: {
  title: string
  description?: string
  tables?: string[]
  needs?: string
  stage?: "no-endpoint" | "rebuilding"
}) {
  const rebuilding = stage === "rebuilding"
  const heading = rebuilding ? "This screen is being rebuilt on the API" : "This screen is not on the server yet"
  const badge = rebuilding ? "screen pending" : "no endpoint"
  const body = rebuilding
    ? "The endpoints behind this screen exist and are verified; the screen itself still read the deleted demo store, so it is being rewired onto them. Nothing is shown rather than showing a stale copy of records the server owns."
    : "Nothing is shown here because there is nothing to show: the demo data this page used to render was invented in the browser and has been removed. The screen will appear once the module has a service and a route behind it."

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={title} description={description} />
      <Card>
        <CardContent className="flex flex-col items-start gap-4 py-10">
          <span className="flex size-10 items-center justify-center rounded-xl border bg-muted text-muted-foreground">
            <DatabaseIcon className="size-5" />
          </span>
          <div className="grid gap-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-medium">{heading}</h2>
              <Badge variant="outline">{badge}</Badge>
            </div>
            <p className="max-w-xl text-sm text-muted-foreground">{body}</p>
          </div>
          {(tables?.length ?? 0) > 0 && (
            <div className="grid gap-1.5">
              <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                Tables that already exist
              </p>
              <div className="flex flex-wrap gap-1.5">
                {tables!.map((table) => (
                  <code key={table} className="rounded-md border bg-muted/50 px-1.5 py-0.5 text-xs">
                    {table}
                  </code>
                ))}
              </div>
            </div>
          )}
          {needs && (
            <p className="max-w-xl text-sm text-muted-foreground">
              <span className="font-medium text-foreground">To finish it: </span>
              {needs}
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
