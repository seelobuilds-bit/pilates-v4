import * as React from "react"
import { cn } from "@/lib/utils"
import { IconTile } from "@/components/ui/icon-tile"

/**
 * StatCard – one figure with its label, an optional line underneath, and an optional icon.
 * The same card for every figure on every dashboard page.
 */
export interface StatCardProps extends Omit<React.HTMLAttributes<HTMLDivElement>, "title"> {
  label: React.ReactNode
  value: React.ReactNode
  /** One short line under the figure, e.g. "+4% vs previous 30 days". */
  hint?: React.ReactNode
  icon?: React.ReactNode
}

function StatCard({ label, value, hint, icon, className, ...props }: StatCardProps) {
  return (
    <div className={cn("rounded-lg border border-[#d7d2ca] bg-white p-5 shadow-sm", className)} {...props}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="mb-1 text-sm text-gray-500">{label}</p>
          <p className="text-xl font-bold text-gray-900 sm:text-2xl">{value}</p>
          {hint ? <p className="mt-1.5 text-sm text-gray-500">{hint}</p> : null}
        </div>
        {icon ? <IconTile size="lg">{icon}</IconTile> : null}
      </div>
    </div>
  )
}

export { StatCard }
