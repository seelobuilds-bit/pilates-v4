import type { ReactNode } from "react"
import { AlertCircle, AlertTriangle, CheckCircle2, Info } from "lucide-react"
import { cx } from "@/components/booking/ui/tokens"

export type BookingNoticeTone = "info" | "success" | "warning" | "error"

const toneStyles: Record<BookingNoticeTone, { box: string; icon: string; Icon: typeof Info }> = {
  info: { box: "border-gray-200 bg-white text-gray-700", icon: "text-gray-500", Icon: Info },
  success: { box: "border-emerald-200 bg-emerald-50 text-emerald-900", icon: "text-emerald-600", Icon: CheckCircle2 },
  warning: { box: "border-amber-200 bg-amber-50 text-amber-900", icon: "text-amber-600", Icon: AlertTriangle },
  error: { box: "border-red-200 bg-red-50 text-red-800", icon: "text-red-600", Icon: AlertCircle },
}

/**
 * One look for every message a customer sees inline: errors, confirmations, warnings and hints.
 * Errors are announced to screen readers straight away; the rest politely.
 */
export function BookingNotice({
  tone = "info",
  title,
  children,
  action,
  icon = true,
  className,
}: {
  tone?: BookingNoticeTone
  title?: ReactNode
  children?: ReactNode
  /** A button or link shown under the message (e.g. "Try again"). */
  action?: ReactNode
  /** Pass false to hide the icon in tight spots. */
  icon?: boolean
  className?: string
}) {
  const style = toneStyles[tone]
  const Icon = style.Icon
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={cx("flex items-start gap-3 rounded-xl border px-4 py-3 text-sm", style.box, className)}
    >
      {icon ? <Icon aria-hidden="true" className={cx("mt-0.5 h-4 w-4 shrink-0", style.icon)} /> : null}
      <div className="min-w-0 flex-1">
        {title ? <p className="font-semibold">{title}</p> : null}
        {children ? <div className={title ? "mt-0.5" : undefined}>{children}</div> : null}
        {action ? <div className="mt-2">{action}</div> : null}
      </div>
    </div>
  )
}
