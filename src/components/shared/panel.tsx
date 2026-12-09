import * as React from "react";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";

/**
 * Shared shell for data panels (dashboard cards, report screens) so every
 * panel keeps the same padding, heading rhythm and elevation.
 */
export function Panel({ className, ...props }: React.ComponentProps<typeof Card>) {
  return <Card className={cn("card-hover gap-0 py-0", className)} {...props} />;
}

export function PanelHeader({
  title,
  description,
  icon,
  badge,
  action,
  className,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  icon?: React.ReactNode;
  badge?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-wrap items-start justify-between gap-3 px-5 pt-5", className)}>
      <div className="min-w-0 space-y-1">
        <div className="flex items-center gap-2">
          {icon ? (
            <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
              {icon}
            </span>
          ) : null}
          <h2 className="text-[15px] leading-tight font-semibold tracking-tight">{title}</h2>
          {badge}
        </div>
        {description ? (
          <p className="text-[12.5px] leading-relaxed text-muted-foreground">{description}</p>
        ) : null}
      </div>
      {action ? <div className="flex shrink-0 items-center gap-2">{action}</div> : null}
    </div>
  );
}

export function PanelBody({ className, ...props }: React.ComponentProps<"div">) {
  return <div className={cn("p-5", className)} {...props} />;
}

export function PanelDivider() {
  return <div className="mx-5 h-px bg-border/70" />;
}
