import * as React from "react"
import Link from "next/link"
import { ArrowUpRight } from "lucide-react"
import { cn } from "@/lib/utils"
import { DASH_CARD_CLASS, DASH_CARD_INTERACTIVE_CLASS, DASH_ENTER_CLASS, dashEnterStyle } from "@/components/ui/dash-card"
import { IconTile } from "@/components/ui/icon-tile"

/**
 * StatCard – one figure: a clear label, the number, and one quiet line underneath.
 * The same card for every figure on every dashboard page. Give it an href and the whole card
 * opens the page behind the figure (it lifts a little on hover to show it can be clicked).
 */
export interface StatCardProps {
  label: React.ReactNode
  value: React.ReactNode
  /** One short line under the figure, e.g. "+4% vs previous 30 days". */
  hint?: React.ReactNode
  icon?: React.ReactNode
  /** Where the figure comes from; makes the whole card a link. */
  href?: string
  /** Place in its row (0, 1, 2 …): the cards rise in one after the other. */
  index?: number
  className?: string
}

function StatCard({ label, value, hint, icon, href, index, className }: StatCardProps) {
  const entering = typeof index === "number"
  const body = (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <p className="flex items-center gap-1 text-sm font-medium text-gray-600">
          {label}
          {href ? <ArrowUpRight className="h-3.5 w-3.5 text-gray-400" aria-hidden="true" /> : null}
        </p>
        <p className="mt-2 text-3xl font-semibold leading-none tracking-tight tabular-nums text-gray-900">{value}</p>
        {hint ? <p className="mt-2 text-sm text-gray-500">{hint}</p> : null}
      </div>
      {icon ? <IconTile size="lg">{icon}</IconTile> : null}
    </div>
  )
  const classes = cn(
    href ? DASH_CARD_INTERACTIVE_CLASS : DASH_CARD_CLASS,
    entering && DASH_ENTER_CLASS,
    "block p-5",
    href && "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
    className
  )
  const style = entering ? dashEnterStyle(index) : undefined
  return href ? (
    <Link href={href} className={classes} style={style}>
      {body}
    </Link>
  ) : (
    <div className={classes} style={style}>
      {body}
    </div>
  )
}

export { StatCard }
