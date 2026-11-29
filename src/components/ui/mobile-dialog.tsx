import * as React from "react"
import * as DialogPrimitive from "@radix-ui/react-dialog"
import { X } from "lucide-react"
import { useIsMobile } from "@/hooks/use-mobile"
import { cn } from "@/lib/utils"

const MobileDialog = DialogPrimitive.Root

const MobileDialogTrigger = DialogPrimitive.Trigger

const MobileDialogPortal = DialogPrimitive.Portal

const MobileDialogClose = DialogPrimitive.Close

const MobileDialogOverlay = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Overlay
    data-ui="scrim"
    ref={ref}
    className={cn(
      "fixed inset-0 z-50 bg-black/80 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0",
      className
    )}
    {...props}
  />
))
MobileDialogOverlay.displayName = DialogPrimitive.Overlay.displayName

interface MobileDialogContentProps extends React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> {
  /** Phone forms: the sheet takes the full height, the header and footer stay fixed and only MobileDialogBody scrolls. */
  fullHeight?: boolean
}

const MobileDialogContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  MobileDialogContentProps
>(({ className, children, fullHeight = false, ...props }, ref) => {
  const isMobile = useIsMobile()
  
  return (
    <MobileDialogPortal>
      <MobileDialogOverlay />
      <DialogPrimitive.Content
        ref={ref}
        data-ui={isMobile ? "mobile-sheet" : "dialog"}
        data-mobile-form={isMobile && fullHeight ? "true" : undefined}
        className={cn(
          "workspace-dialog-surface panel-surface-floating fixed z-50 w-full gap-4 text-foreground duration-200 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0",
          isMobile && fullHeight ? "flex flex-col" : "grid",
          // Mobile: Full screen bottom sheet
          isMobile ? [
            "bottom-0 left-0 right-0 top-auto rounded-t-2xl px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-5",
            fullHeight
              ? "h-[calc(100dvh-env(safe-area-inset-top)-0.75rem)] max-h-[calc(100dvh-env(safe-area-inset-top)-0.75rem)] overflow-hidden"
              : "max-h-[min(88dvh,760px)] overflow-y-auto overscroll-contain",
            "data-[state=closed]:slide-out-to-bottom data-[state=open]:slide-in-from-bottom"
          ] : [
            // Desktop: Centered dialog  
            "left-[50%] top-[50%] max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] max-w-lg translate-x-[-50%] translate-y-[-50%] overflow-y-auto overscroll-contain rounded-2xl p-[var(--app-sheet-padding,1rem)]",
            "data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95"
          ],
          className
        )}
        {...props}
      >
        {children}
        <DialogPrimitive.Close data-ui="dialog-close" className={cn(
          "absolute right-4 top-4 flex size-11 items-center justify-center rounded-full bg-secondary text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none"
        )}>
          <X className={isMobile ? "h-6 w-6" : "h-4 w-4"} />
          <span className="sr-only">Close</span>
        </DialogPrimitive.Close>
      </DialogPrimitive.Content>
    </MobileDialogPortal>
  )
})
MobileDialogContent.displayName = DialogPrimitive.Content.displayName

const MobileDialogHeader = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) => {
  const isMobile = useIsMobile()
  
  return (
    <div
      className={cn(
        "app-dialog-header flex flex-col gap-2 text-left",
        isMobile && "pb-4 border-b border-border",
        className
      )}
      {...props}
    />
  )
}
MobileDialogHeader.displayName = "MobileDialogHeader"

/** The only scrolling region of a full-height phone form; on desktop it is a plain block. */
const MobileDialogBody = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div data-mobile-form-body="true" className={cn("min-h-0 flex-1 overflow-y-auto overscroll-contain", className)} {...props} />
)
MobileDialogBody.displayName = "MobileDialogBody"

const MobileDialogFooter = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) => {
  const isMobile = useIsMobile()
  
  return (
      <div data-mobile-form-footer={isMobile ? "true" : undefined} className={cn(
        "app-dialog-footer flex gap-3",
        isMobile ? "mt-4 shrink-0 flex-row [&>*]:min-h-11 [&>*]:flex-1" : "flex-col-reverse sm:flex-row sm:justify-end",
        className
      )}
      {...props}
    />
  )
}
MobileDialogFooter.displayName = "MobileDialogFooter"

const MobileDialogTitle = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(({ className, ...props }, ref) => {
  const isMobile = useIsMobile()
  
  return (
    <DialogPrimitive.Title
      ref={ref}
      className={cn(
        "font-semibold leading-none tracking-tight",
        isMobile ? "text-xl" : "text-lg",
        className
      )}
      {...props}
    />
  )
})
MobileDialogTitle.displayName = DialogPrimitive.Title.displayName

const MobileDialogDescription = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Description
    ref={ref}
    className={cn("text-sm text-muted-foreground", className)}
    {...props}
  />
))
MobileDialogDescription.displayName = DialogPrimitive.Description.displayName

export {
  MobileDialog,
  MobileDialogPortal,
  MobileDialogOverlay,
  MobileDialogClose,
  MobileDialogTrigger,
  MobileDialogContent,
  MobileDialogHeader,
  MobileDialogBody,
  MobileDialogFooter,
  MobileDialogTitle,
  MobileDialogDescription,
}
