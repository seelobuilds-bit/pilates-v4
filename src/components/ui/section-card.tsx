import * as React from "react"
import { cn } from "@/lib/utils"
import { DASH_CARD_CLASS } from "@/components/ui/dash-card"
import { IconTile } from "@/components/ui/icon-tile"

/**
 * SectionCard – a panel with a standard header: icon, title, one line of plain words and, on the
 * right, a link or button. The same panel for every list or block on a dashboard page.
 */
export interface SectionCardProps extends Omit<React.HTMLAttributes<HTMLElement>, "title"> {
  title: React.ReactNode
  description?: React.ReactNode
  icon?: React.ReactNode
  /** A link or button at the right of the header, e.g. "View full schedule". */
  action?: React.ReactNode
}

function SectionCard({ title, description, icon, action, className, children, ...props }: SectionCardProps) {
  return (
    <section className={cn(DASH_CARD_CLASS, "p-5 sm:p-6", className)} {...props}>
      <div className="mb-4 flex items-center justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          {icon ? <IconTile>{icon}</IconTile> : null}
          <div className="min-w-0">
            <h2 className="truncate font-semibold tracking-[0.01em] text-gray-900">{title}</h2>
            {description ? <p className="truncate text-sm text-gray-500">{description}</p> : null}
          </div>
        </div>
        {action ? <div className="flex shrink-0 items-center gap-2 text-sm">{action}</div> : null}
      </div>
      {children}
    </section>
  )
}

/** The look of a "View all" style link in a SectionCard header. */
export const SECTION_LINK_CLASS =
  "inline-flex items-center gap-1 rounded text-sm font-medium text-studio-deep hover:text-studio-deep-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"

export { SectionCard }
