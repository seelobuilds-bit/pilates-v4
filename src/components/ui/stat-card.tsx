import * as React from "react"
import Link from "next/link"
import { cn } from "@/lib/utils"

/**
 * StatCard – one number with its label, the same on every dashboard.
 * The value keeps its figures aligned (tabular numbers) and never wraps mid-number.
 */

const toneClass = {
  neutral: "bg-gray-100 text-gray-600",
  brand: "bg-violet-50 text-violet-600",
  success: "bg-emerald-50 text-emerald-700",
  warning: "bg-amber-50 text-amber-700",
  danger: "bg-red-50 text-red-700",
  info: "bg-blue-50 text-blue-700",
} as const

export interface StatCardProps extends Omit<React.HTMLAttributes<HTMLDivElement>, "title"> {
  label: React.ReactNode
  value: React.ReactNode
  /** Small line under the value, e.g. "+9 in period". */
  hint?: React.ReactNode
  icon?: React.ReactNode
  tone?: keyof typeof toneClass
  /** Makes the whole card a link. */
  href?: string
}

function StatCard({ label, value, hint, icon, tone = "neutral", href, className, ...props }: StatCardProps) {
  const body = (
    <>
      <div className="flex items-start justify-between gap-3">
        <p className="min-w-0 text-sm font-medium text-gray-500">{label}</p>
        {icon ? (
          <span
            aria-hidden="true"
            className={cn(
              "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg [&_svg]:h-[18px] [&_svg]:w-[18px]",
              toneClass[tone]
            )}
          >
            {icon}
          </span>
        ) : null}
      </div>
      <p className="mt-2 break-words text-2xl font-semibold leading-tight tracking-tight text-gray-900 tabular-nums">
        {value}
      </p>
      {hint ? <p className="mt-1 text-xs leading-relaxed text-gray-500">{hint}</p> : null}
    </>
  )

  const classes = cn(
    "block rounded-xl border border-gray-200 bg-white p-4 shadow-sm sm:p-5",
    href &&
      "transition-colors hover:border-gray-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
    className
  )

  if (href) {
    return (
      <Link href={href} className={classes}>
        {body}
      </Link>
    )
  }

  return (
    <div className={classes} {...props}>
      {body}
    </div>
  )
}

/** Even grid for a row of StatCards: two per row on phones, four on desktop. */
function StatGrid({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4", className)} {...props} />
}

export { StatCard, StatGrid }
