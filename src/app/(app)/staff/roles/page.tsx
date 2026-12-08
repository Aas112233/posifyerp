"use client";

import { RoleForm } from "@/components/forms/hr-forms";
import { rolesStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { roles } from "@/lib/data/mock";

export default function Page() {
  const roles = useCollection(rolesStore);
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Roles" description="What each kind of staff member can see and do." actions={<RoleForm />} />
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {roles.map((r) => (
          <Card key={r.id} className="gap-2">
            <CardHeader className="space-y-0 pb-0">
              <CardTitle className="flex items-center justify-between text-sm">
                {r.name}
                <Badge variant="secondary">{r.staffCount} staff</Badge>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              <CardDescription>{r.description}</CardDescription>
              <div className="flex flex-wrap gap-1">
                {r.permissions.slice(0, 5).map((p) => (
                  <Badge key={p} variant="outline" className="font-mono text-[10px]">
                    {p}
                  </Badge>
                ))}
                {r.permissions.length > 5 && (
                  <Badge variant="outline" className="text-[10px]">
                    +{r.permissions.length - 5} more
                  </Badge>
                )}
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
