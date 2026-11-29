import * as React from "react"
import Link from "next/link"
import { ChevronLeft } from "lucide-react"
import { cn } from "@/lib/utils"

/**
 * PageShell – the standard frame of a dashboard page: the same side and top spacing everywhere.
 * PageHeader – the standard top of a page: title, one line of plain words, and its buttons.
 * Use both on every dashboard page so titles and buttons sit in the same place on each one.
 */

export interface PageShellProps extends React.HTMLAttributes<HTMLDivElement> {
  /** "narrow" keeps forms and settings to a readable width; "full" is for tables and boards. */
  width?: "full" | "narrow"
}

function PageShell({ width = "full", className, children, ...props }: PageShellProps) {
  return (
    <div className={cn("min-h-screen bg-gray-50/50 px-3 py-4 sm:px-4 sm:py-5 lg:p-8", className)} {...props}>
      {width === "narrow" ? <div className="max-w-3xl">{children}</div> : children}
    </div>
  )
}

export interface PageHeaderProps extends Omit<React.HTMLAttributes<HTMLDivElement>, "title"> {
  title: React.ReactNode
  description?: React.ReactNode
  /** Buttons on the right (they drop below the title on a phone). The main one goes last. */
  actions?: React.ReactNode
  /** A "back to ..." link above the title, for pages opened from another page. */
  back?: { href: string; label: string }
}

function PageHeader({ title, description, actions, back, className, children, ...props }: PageHeaderProps) {
  return (
    <div className={cn("mb-6", className)} {...props}>
      {back ? (
        <Link
          href={back.href}
          className="mb-2 inline-flex items-center gap-1 rounded text-sm font-medium text-gray-500 hover:text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          {back.label}
        </Link>
      ) : null}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold text-gray-900">{title}</h1>
          {description ? <p className="mt-1 text-gray-500">{description}</p> : null}
        </div>
        {actions ? <div className="flex min-w-0 flex-wrap items-center gap-2 sm:justify-end">{actions}</div> : null}
      </div>
      {children}
    </div>
  )
}

export { PageShell, PageHeader }
