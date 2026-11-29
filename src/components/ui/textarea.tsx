import * as React from "react"

import { cn } from "@/lib/utils"

export type TextareaProps = React.TextareaHTMLAttributes<HTMLTextAreaElement> & {
  "data-ai-surface"?: boolean | "true" | "false"
}

const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ className, style, ...props }, ref) => {
      const isAiSurface = props["data-ai-surface"] === true || props["data-ai-surface"] === "true"

      return (
        <textarea
          data-ui="textarea"
          className={cn(
            "flex min-h-[96px] w-full appearance-none app-field rounded-md border border-input/95 !bg-field/82 px-4 py-3 text-sm text-foreground ring-offset-background [-webkit-appearance:none] [-webkit-text-fill-color:hsl(var(--foreground))] transition-all duration-200 hover:!bg-field/92 focus-visible:border-primary/70 focus-visible:!bg-field/95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/35 focus-visible:ring-offset-0 disabled:cursor-not-allowed disabled:opacity-50",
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
Textarea.displayName = "Textarea"

export { Textarea }
