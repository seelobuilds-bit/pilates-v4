import * as React from "react"
import { AlertTriangle } from "lucide-react"
import { cn } from "@/lib/utils"

/**
 * EmptyState – what a list, table or panel shows when there is nothing in it yet.
 * ErrorState – what it shows when loading failed, with an optional retry.
 * Both are presentational only.
 */

export interface EmptyStateProps extends Omit<React.HTMLAttributes<HTMLDivElement>, "title"> {
  icon?: React.ReactNode
  title: React.ReactNode
  description?: React.ReactNode
  /** Primary (and optional secondary) button. */
  action?: React.ReactNode
  /** "card" draws a dashed frame for use on the page background; "plain" sits inside an existing card. */
  variant?: "plain" | "card"
  size?: "sm" | "md"
}

function EmptyState({
  icon,
  title,
  description,
  action,
  variant = "plain",
  size = "md",
  className,
  ...props
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center text-center",
        size === "sm" ? "px-4 py-8" : "px-6 py-12 sm:py-14",
        variant === "card" && "rounded-xl border border-dashed border-gray-300 bg-white",
        className
      )}
      {...props}
    >
      {icon ? (
        <div
          className={cn(
            "mb-3 flex items-center justify-center rounded-full bg-gray-100 text-gray-500 [&_svg]:h-5 [&_svg]:w-5",
            size === "sm" ? "h-10 w-10" : "h-12 w-12"
          )}
          aria-hidden="true"
        >
          {icon}
        </div>
      ) : null}
      <p className={cn("font-semibold text-gray-900", size === "sm" ? "text-sm" : "text-base")}>{title}</p>
      {description ? (
        <p className="mt-1 max-w-sm text-sm leading-relaxed text-gray-500">{description}</p>
      ) : null}
      {action ? <div className="mt-4 flex flex-wrap items-center justify-center gap-2">{action}</div> : null}
    </div>
  )
}

export interface ErrorStateProps extends Omit<React.HTMLAttributes<HTMLDivElement>, "title"> {
  title?: React.ReactNode
  description?: React.ReactNode
  /** Usually a "Try again" button. */
  action?: React.ReactNode
  size?: "sm" | "md"
}

function ErrorState({
  title = "Something went wrong",
  description = "Please try again. If it keeps happening, contact support.",
  action,
  size = "md",
  className,
  ...props
}: ErrorStateProps) {
  return (
    <div
      role="alert"
      className={cn(
        "flex flex-col items-center justify-center rounded-xl border border-red-200 bg-red-50 text-center",
        size === "sm" ? "px-4 py-6" : "px-6 py-10",
        className
      )}
      {...props}
    >
      <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-red-100 text-red-700" aria-hidden="true">
        <AlertTriangle className="h-5 w-5" />
      </div>
      <p className="text-sm font-semibold text-red-900">{title}</p>
      {description ? <p className="mt-1 max-w-sm text-sm leading-relaxed text-red-800">{description}</p> : null}
      {action ? <div className="mt-4 flex flex-wrap items-center justify-center gap-2">{action}</div> : null}
    </div>
  )
}

export { EmptyState, ErrorState }
