import Link from "next/link";
import {
  ArrowRightIcon,
  CircleCheckIcon,
  FlameIcon,
  SparklesIcon,
  TriangleAlertIcon,
  TrendingDownIcon,
} from "lucide-react";
import { Panel, PanelBody, PanelHeader } from "@/components/dashboard/panel";
import { Badge } from "@/components/ui/badge";
import type { DashboardSnapshot, InsightTone } from "@/lib/data/dashboard-analytics";
import { cn } from "@/lib/utils";

const toneStyles: Record<
  InsightTone,
  { icon: typeof FlameIcon; chip: string; ring: string; label: string }
> = {
  critical: {
    icon: TriangleAlertIcon,
    chip: "bg-rose-500/10 text-rose-600 dark:text-rose-300",
    ring: "group-hover:border-rose-500/30",
    label: "Critical",
  },
  warning: {
    icon: TrendingDownIcon,
    chip: "bg-amber-500/10 text-amber-600 dark:text-amber-300",
    ring: "group-hover:border-amber-500/30",
    label: "Watch",
  },
  positive: {
    icon: CircleCheckIcon,
    chip: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-300",
    ring: "group-hover:border-emerald-500/30",
    label: "On track",
  },
  neutral: {
    icon: FlameIcon,
    chip: "bg-sky-500/10 text-sky-600 dark:text-sky-300",
    ring: "group-hover:border-sky-500/30",
    label: "Signal",
  },
};

export function InsightsPanel({ snapshot }: { snapshot: DashboardSnapshot }) {
  return (
    <Panel className="animate-rise">
      <PanelHeader
        icon={<SparklesIcon className="size-3.5" aria-hidden />}
        title="Needs your attention"
        description="Ranked signals from this period's trading"
        badge={
          <Badge variant="secondary" className="h-5 px-1.5 text-[10px]">
            {snapshot.insights.length}
          </Badge>
        }
      />
      <PanelBody className="flex flex-1 flex-col pt-3">
        <ul className="space-y-2">
          {snapshot.insights.map((insight) => {
            const style = toneStyles[insight.tone];
            const Icon = style.icon;
            return (
              <li key={insight.id}>
                <Link
                  href={insight.href}
                  className={cn(
                    "group flex gap-3 rounded-xl border border-border/70 bg-card/60 p-3 transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none",
                    style.ring
                  )}
                >
                  <span className={cn("grid size-8 shrink-0 place-items-center rounded-lg", style.chip)}>
                    <Icon className="size-4" aria-hidden />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-start justify-between gap-2">
                      <span className="text-[12.5px] font-medium leading-snug">{insight.title}</span>
                      <span className="shrink-0 rounded-md bg-muted px-1.5 py-0.5 text-[10.5px] font-medium text-muted-foreground tnum">
                        {insight.metric}
                      </span>
                    </span>
                    <span className="mt-1 block text-[11.5px] leading-relaxed text-muted-foreground">
                      {insight.detail}
                    </span>
                    <span className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-medium text-primary">
                      {insight.cta}
                      <ArrowRightIcon className="size-3 transition-transform group-hover:translate-x-0.5" aria-hidden />
                    </span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
        <p className="mt-auto pt-3 text-[11px] text-muted-foreground">
          Based on {snapshot.rangeLabel.toLowerCase()} for {snapshot.branchLabel.toLowerCase()}. Refresh after closing
          the day to re-rank.
        </p>
      </PanelBody>
    </Panel>
  );
}
