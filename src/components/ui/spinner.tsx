import * as React from "react"
import { cn } from "@/lib/utils"

/**
 * Spinner      – the one small spinner used inside buttons and panels.
 * LoadingState – a centred spinner with a short label for a panel or page that is loading.
 */

const sizeClass = {
  sm: "h-4 w-4 border-2",
  md: "h-6 w-6 border-2",
  lg: "h-8 w-8 border-[3px]",
} as const

export interface SpinnerProps extends React.HTMLAttributes<HTMLSpanElement> {
  size?: keyof typeof sizeClass
  /** Read out by screen readers. Pass "" when a visible label sits next to the spinner. */
  label?: string
}

function Spinner({ size = "md", label = "Loading", className, ...props }: SpinnerProps) {
  return (
    <span role={label ? "status" : undefined} className={cn("inline-flex", className)} {...props}>
      <span
        aria-hidden="true"
        className={cn(
          "inline-block animate-spin rounded-full border-gray-300 border-t-violet-600 motion-reduce:animate-[spin_1.5s_linear_infinite]",
          sizeClass[size]
        )}
      />
      {label ? <span className="sr-only">{label}</span> : null}
    </span>
  )
}

export interface LoadingStateProps extends React.HTMLAttributes<HTMLDivElement> {
  label?: string
  /** "page" fills most of the screen; "panel" suits a card or tab. */
  size?: "panel" | "page"
}

function LoadingState({ label = "Loading…", size = "panel", className, ...props }: LoadingStateProps) {
  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        "flex flex-col items-center justify-center gap-3 text-center",
        size === "page" ? "min-h-[60vh] px-4" : "px-4 py-12",
        className
      )}
      {...props}
    >
      <Spinner size={size === "page" ? "lg" : "md"} label="" />
      <p className="text-sm text-gray-500">{label}</p>
    </div>
  )
}

export { Spinner, LoadingState }
