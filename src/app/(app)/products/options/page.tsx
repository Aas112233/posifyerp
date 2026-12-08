"use client";

import { OptionTemplateForm } from "@/components/forms/catalog-forms";
import { optionTemplatesStore } from "@/lib/data/collections";
import { useCollection } from "@/lib/data/store";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { PlusIcon } from "lucide-react";



export default function Page() {
  const templates = useCollection(optionTemplatesStore);
  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Option Templates"
        description="Reusable variant options like size and color."
        actions={<OptionTemplateForm />}
      />
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {templates.map((t) => (
          <Card key={t.id} className="gap-2">
            <CardContent className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-medium">{t.name}</span>
                <Badge variant="secondary">{t.products} products</Badge>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {t.options.map((o) => (
                  <Badge key={o} variant="outline" className="text-xs">
                    {o}
                  </Badge>
                ))}
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
