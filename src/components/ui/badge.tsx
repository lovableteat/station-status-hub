import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

const badgeVariants = cva(
  "app-badge inline-flex items-center gap-1 border px-2.5 py-1 text-[11px] font-semibold leading-none tracking-[0.03em] transition-colors focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-0",
  {
    variants: {
      variant: {
        default: "app-badge-default bg-badge-default",
        neutral: "app-badge-neutral",
        secondary: "app-badge-secondary",
        outline: "app-badge-outline",
        success: "border-success/35 text-success",
        warning: "border-warning/35 text-warning",
        danger: "border-danger/35 text-danger",
        destructive: "app-badge-destructive",
        info: "border-info/35 text-info",
        primary: "border-primary/35 text-primary",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

export interface BadgeProps
  extends React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, ...props }: BadgeProps) {
  return (
    <div className={cn(badgeVariants({ variant }), className)} {...props} />
  )
}

export { Badge, badgeVariants }
