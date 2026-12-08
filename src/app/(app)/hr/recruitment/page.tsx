"use client";

import { JobOpeningForm } from "@/components/forms/hr-forms";
import { jobOpeningsStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { PlusIcon } from "lucide-react";



export default function Page() {
  const openings = useCollection(jobOpeningsStore);
  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Recruitment"
        description="Open positions and applicants."
        actions={<JobOpeningForm />}
      />
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {openings.map((o) => (
          <Card key={o.id} className="gap-2">
            <CardHeader className="space-y-0 pb-0">
              <CardTitle className="flex items-center justify-between text-sm">
                {o.title}
                <Badge variant={o.status === "open" ? "success" : "secondary"}>{o.status}</Badge>
              </CardTitle>
              <CardDescription>{o.branch}</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="text-sm text-muted-foreground">{o.applicants} applicants</div>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
