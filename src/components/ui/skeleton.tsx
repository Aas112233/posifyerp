import { cn } from "cn"

// `bg-skeleton`, not `bg-muted`: the two tokens sit 4 apart on the light theme (#e4e9f1 versus
// #f1f5f9 on a #f4f6fa page), so `bg-muted` rendered a placeholder that was the same colour as the
// wall behind it. Every loading screen in the app — the dashboard first — read as a blank area.
function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="skeleton"
      className={cn("animate-pulse rounded-md bg-skeleton", className)}
      {...props}
    />
  )
}

export { Skeleton }
