import * as React from "react"
import { cn } from "@/lib/utils"

/**
 * Loading placeholders. They hold the page's shape while data loads so the layout
 * does not jump, and they stop moving for people who ask for reduced motion.
 */

function Skeleton({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      aria-hidden="true"
      className={cn("animate-pulse rounded-md bg-gray-200 motion-reduce:animate-none", className)}
      {...props}
    />
  )
}

/** Title + subtitle + optional button, the same shape as PageHeader. */
function PageHeaderSkeleton({ withAction = true }: { withAction?: boolean }) {
  return (
    <div className="mb-5 flex items-start justify-between gap-4 sm:mb-6">
      <div className="space-y-2">
        <Skeleton className="h-7 w-44 sm:w-56" />
        <Skeleton className="h-4 w-32 sm:w-40" />
      </div>
      {withAction ? <Skeleton className="hidden h-10 w-32 sm:block" /> : null}
    </div>
  )
}

function StatGridSkeleton({ count = 4 }: { count?: number }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
      {Array.from({ length: count }).map((_, index) => (
        <div key={index} className="rounded-xl border border-gray-200 bg-white p-4">
          <Skeleton className="h-3.5 w-20" />
          <Skeleton className="mt-3 h-7 w-24" />
        </div>
      ))}
    </div>
  )
}

function ListSkeleton({ rows = 6, withAvatar = true }: { rows?: number; withAvatar?: boolean }) {
  return (
    <div className="divide-y divide-gray-100 overflow-hidden rounded-xl border border-gray-200 bg-white">
      {Array.from({ length: rows }).map((_, index) => (
        <div key={index} className="flex items-center gap-3 px-4 py-3.5">
          {withAvatar ? <Skeleton className="h-9 w-9 shrink-0 rounded-full" /> : null}
          <div className="min-w-0 flex-1 space-y-2">
            <Skeleton className="h-4 w-2/5" />
            <Skeleton className="h-3 w-3/5" />
          </div>
          <Skeleton className="hidden h-6 w-16 rounded-full sm:block" />
        </div>
      ))}
    </div>
  )
}

function CardGridSkeleton({ count = 6 }: { count?: number }) {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {Array.from({ length: count }).map((_, index) => (
        <div key={index} className="rounded-xl border border-gray-200 bg-white p-5">
          <Skeleton className="h-5 w-1/2" />
          <Skeleton className="mt-3 h-3.5 w-full" />
          <Skeleton className="mt-2 h-3.5 w-4/5" />
          <Skeleton className="mt-5 h-9 w-28" />
        </div>
      ))}
    </div>
  )
}

/** A whole page: header, stat row and a list. Use for route-level loading.tsx files. */
function PageSkeleton({
  stats = true,
  variant = "list",
  label = "Loading",
}: {
  stats?: boolean
  variant?: "list" | "cards"
  label?: string
}) {
  return (
    <div className="min-h-full px-4 py-5 sm:px-6 sm:py-6 lg:px-8 lg:py-8" role="status" aria-live="polite">
      <span className="sr-only">{label}…</span>
      <PageHeaderSkeleton />
      <div className="space-y-5">
        {stats ? <StatGridSkeleton /> : null}
        {variant === "cards" ? <CardGridSkeleton /> : <ListSkeleton />}
      </div>
    </div>
  )
}

export { Skeleton, PageHeaderSkeleton, StatGridSkeleton, ListSkeleton, CardGridSkeleton, PageSkeleton }
