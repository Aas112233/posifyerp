"use client";

import { SegmentForm } from "@/components/forms/customers-forms";
import { segmentsStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { PlusIcon, FilterIcon } from "lucide-react";


export default function Page() {
  const segments = useCollection(segmentsStore);
  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Customer Segments"
        description="Dynamic customer lists built from rules."
        actions={
          <Button>
            <PlusIcon />
            New segment
          </Button>
        }
      />
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        {segments.map((s) => (
          <Card key={s.id} className="gap-2">
            <CardHeader className="space-y-0 pb-0">
              <CardTitle className="flex items-center justify-between text-sm">
                <span className="flex items-center gap-2">
                  <FilterIcon className="size-3.5 text-muted-foreground" />
                  {s.name}
                </span>
                <Badge variant="secondary">{s.count}</Badge>
              </CardTitle>
            </CardHeader>
            <CardContent>
              <CardDescription>{s.rule}</CardDescription>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
