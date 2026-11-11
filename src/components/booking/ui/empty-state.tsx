import type { ReactNode } from "react"
import { cx } from "@/components/booking/ui/tokens"

/**
 * What a customer sees when a list has nothing in it yet: a soft icon, one line saying what is
 * missing, and the one thing they can do about it.
 */
export function BookingEmptyState({
  icon,
  title,
  children,
  action,
  className,
}: {
  /** A lucide icon element, e.g. <Calendar />. Sized and coloured here. */
  icon?: ReactNode
  title: ReactNode
  children?: ReactNode
  /** Usually one button or link. */
  action?: ReactNode
  className?: string
}) {
  return (
    <div className={cx("flex flex-col items-center px-4 py-10 text-center", className)}>
      {icon ? (
        <div
          aria-hidden="true"
          className="mb-4 flex h-14 w-14 items-center justify-center rounded-full [&>svg]:h-6 [&>svg]:w-6"
          style={{ backgroundColor: "var(--studio-50, #f3f4f6)", color: "var(--studio-accent, #6b7280)" }}
        >
          {icon}
        </div>
      ) : null}
      <p className="text-base font-semibold text-gray-900">{title}</p>
      {children ? <div className="mt-1 max-w-sm text-sm text-gray-500">{children}</div> : null}
      {action ? <div className="mt-5 flex w-full max-w-xs flex-col items-stretch gap-2">{action}</div> : null}
    </div>
  )
}
