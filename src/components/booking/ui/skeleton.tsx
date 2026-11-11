import { cx } from "@/components/booking/ui/tokens"

/** A grey placeholder block shown while something loads. Size it with className (h-*, w-*). */
export function BookingSkeleton({ className }: { className?: string }) {
  return <div aria-hidden="true" className={cx("animate-pulse rounded-md bg-gray-200/80", className)} />
}

/**
 * Placeholder for a list of cards (locations, classes, times, bookings). Reserving the space the
 * real list will take stops the page jumping when it arrives.
 */
export function BookingSkeletonList({
  rows = 3,
  label = "Loading",
  className,
}: {
  rows?: number
  /** Read out by screen readers. */
  label?: string
  className?: string
}) {
  return (
    <div role="status" aria-label={label} className={cx("space-y-3", className)}>
      {Array.from({ length: rows }).map((_, index) => (
        <div key={index} className="rounded-2xl border border-gray-200 bg-white p-4">
          <BookingSkeleton className="h-4 w-2/5" />
          <BookingSkeleton className="mt-3 h-3 w-3/5" />
        </div>
      ))}
      <span className="sr-only">{label}</span>
    </div>
  )
}

/** Placeholder for a few lines of text. */
export function BookingSkeletonText({ lines = 3, className }: { lines?: number; className?: string }) {
  return (
    <div aria-hidden="true" className={cx("space-y-2", className)}>
      {Array.from({ length: lines }).map((_, index) => (
        <BookingSkeleton key={index} className={cx("h-3", index === lines - 1 ? "w-2/3" : "w-full")} />
      ))}
    </div>
  )
}
