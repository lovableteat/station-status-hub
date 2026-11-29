import * as React from "react"

import { cn } from "@/lib/utils"

type InputProps = React.ComponentProps<"input"> & {
  "data-ai-surface"?: boolean | "true" | "false"
}

const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, type, style, ...props }, ref) => {
    const isAiSurface = props["data-ai-surface"] === true || props["data-ai-surface"] === "true"

    return (
      <input
        type={type}
        data-ui="input"
        className={cn(
          "flex h-11 w-full appearance-none app-field rounded-md border border-input/95 !bg-field/82 px-4 py-2.5 text-base text-foreground ring-offset-background [-webkit-appearance:none] [-webkit-text-fill-color:hsl(var(--foreground))] file:border-0 file:bg-transparent file:text-sm file:font-semibold file:text-foreground transition-all duration-200 hover:!bg-field/92 focus-visible:border-primary/70 focus-visible:!bg-field/95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/35 focus-visible:ring-offset-0 disabled:cursor-not-allowed disabled:opacity-50 md:text-sm",
          className
        )}
        style={
          isAiSurface
            ? style
            : {
                backgroundColor: "hsl(var(--app-field-surface))",
                color: "hsl(var(--foreground))",
                WebkitTextFillColor: "hsl(var(--foreground))",
                ...style,
              }
        }
        ref={ref}
        {...props}
      />
    )
  }
)
Input.displayName = "Input"

export { Input }
