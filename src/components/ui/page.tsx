import * as React from "react"
import Link from "next/link"
import { ArrowLeft } from "lucide-react"
import { cn } from "@/lib/utils"

/**
 * Standard staff-dashboard page frame.
 *
 * PageShell   – the outer padding and (optional) reading width for a page.
 * PageHeader  – back link, title, description and actions, laid out the same on every page.
 * PageSection – a titled block inside a page.
 *
 * These only set layout and type. They add no data fetching and no behaviour.
 */

const widthClass = {
  full: "",
  wide: "mx-auto w-full max-w-7xl",
  default: "mx-auto w-full max-w-6xl",
  narrow: "mx-auto w-full max-w-4xl",
  form: "mx-auto w-full max-w-2xl",
} as const

export type PageWidth = keyof typeof widthClass

export interface PageShellProps extends React.HTMLAttributes<HTMLDivElement> {
  /** Reading width. "full" (default) uses all the room next to the sidebar. */
  width?: PageWidth
}

const PageShell = React.forwardRef<HTMLDivElement, PageShellProps>(
  ({ className, width = "full", children, ...props }, ref) => (
    <div ref={ref} className={cn("dash-page px-4 py-5 sm:px-6 sm:py-6 lg:px-8 lg:py-8", className)} {...props}>
      {width === "full" ? children : <div className={widthClass[width]}>{children}</div>}
    </div>
  )
)
PageShell.displayName = "PageShell"

export interface BackLinkProps {
  href: string
  /** Where the link goes, e.g. "Clients". Rendered as "Back to Clients". */
  label: string
  className?: string
}

function BackLink({ href, label, className }: BackLinkProps) {
  return (
    <Link
      href={href}
      className={cn(
        "dash-back-link -ml-2 mb-2 inline-flex min-h-10 items-center gap-2 rounded-lg px-2 text-sm font-medium text-gray-600 transition-colors hover:bg-gray-100 hover:text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        className
      )}
    >
      <ArrowLeft className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span>{label.toLowerCase().startsWith("back") ? label : `Back to ${label}`}</span>
    </Link>
  )
}

export interface PageHeaderProps extends Omit<React.HTMLAttributes<HTMLDivElement>, "title"> {
  title: React.ReactNode
  description?: React.ReactNode
  /** Back link shown above the title. */
  back?: BackLinkProps
  /** Small badges or status shown beside the title. */
  meta?: React.ReactNode
  /** Leading avatar or icon tile. */
  leading?: React.ReactNode
  /** Buttons on the right (they wrap under the title on phones). */
  actions?: React.ReactNode
}

function PageHeader({ title, description, back, meta, leading, actions, className, children, ...props }: PageHeaderProps) {
  return (
    <header className={cn("dash-page-header mb-5 sm:mb-6", className)} {...props}>
      {back ? <BackLink {...back} /> : null}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
        <div className="flex min-w-0 items-start gap-3">
          {leading ? <div className="shrink-0">{leading}</div> : null}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <h1 className="dash-page-title min-w-0 break-words text-[1.375rem] font-semibold leading-tight tracking-tight text-gray-900 sm:text-2xl">
                {title}
              </h1>
              {meta}
            </div>
            {description ? <p className="mt-1 text-sm leading-relaxed text-gray-500">{description}</p> : null}
          </div>
        </div>
        {actions ? (
          <div className="dash-page-actions flex shrink-0 flex-wrap items-center gap-2 sm:justify-end">{actions}</div>
        ) : null}
      </div>
      {children}
    </header>
  )
}

export interface PageSectionProps extends Omit<React.HTMLAttributes<HTMLElement>, "title"> {
  title?: React.ReactNode
  description?: React.ReactNode
  actions?: React.ReactNode
}

function PageSection({ title, description, actions, className, children, ...props }: PageSectionProps) {
  return (
    <section className={cn("space-y-3", className)} {...props}>
      {title || actions ? (
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div className="min-w-0">
            {title ? <h2 className="text-base font-semibold leading-snug text-gray-900">{title}</h2> : null}
            {description ? <p className="mt-0.5 text-sm text-gray-500">{description}</p> : null}
          </div>
          {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
        </div>
      ) : null}
      {children}
    </section>
  )
}

export { PageShell, PageHeader, PageSection, BackLink }
