"use client";

import { PRODUCT_TABS, type FormTab } from "@/components/forms/product-fields";

/** Tab heading + hint, shared by the product form and the product view. */
export function SectionIntro({ tab }: { tab: FormTab }) {
  const meta = PRODUCT_TABS.find((t) => t.value === tab);
  if (!meta) return null;
  return (
    <div>
      <h3 className="text-sm font-medium">{meta.title}</h3>
      <p className="text-xs text-muted-foreground">{meta.hint}</p>
    </div>
  );
}
