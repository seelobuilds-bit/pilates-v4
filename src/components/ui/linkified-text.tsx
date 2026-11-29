import { Fragment, useMemo } from "react"
import { Link2 } from "lucide-react"
import { cn } from "@/lib/utils"
import { linkifyText, shortenLinksInText } from "@/lib/linkify"

// Shows message text with every web address as a short clickable link: a friendly label
// ("balancestudios.ie › book"), the full address on hover, opening in a new tab. Only http and
// https addresses become links. The text itself is never changed, only how it is shown.
// Rules: src/lib/linkify.ts. Safe to use anywhere plain text from customers or staff is shown.

type LinkifiedTextProps = {
  text: string | null | undefined
  /**
   * false shows the text exactly as before (for pages behind a switch that is off).
   * Defaults to true.
   */
  enabled?: boolean
  /**
   * false shows the short labels as plain words, for places that are already a button or link
   * themselves (conversation list rows): a link inside a button is not allowed.
   */
  interactive?: boolean
  className?: string
  linkClassName?: string
}

export function LinkifiedText({ text, enabled = true, interactive = true, className, linkClassName }: LinkifiedTextProps) {
  const segments = useMemo(() => (enabled ? linkifyText(text) : []), [enabled, text])

  if (!enabled || !segments.some((segment) => segment.kind === "link")) {
    return className ? <span className={className}>{text ?? ""}</span> : <>{text ?? ""}</>
  }

  const content = segments.map((segment, index) => {
    if (segment.kind === "text") return <Fragment key={index}>{segment.text}</Fragment>
    if (!interactive) {
      return (
        <span key={index} title={segment.href} className={linkClassName}>
          {segment.label}
        </span>
      )
    }
    return (
      <a
        key={index}
        href={segment.href}
        target="_blank"
        rel="noopener noreferrer nofollow"
        title={segment.href}
        className={cn(
          "inline-flex max-w-full items-baseline gap-0.5 break-all align-baseline font-medium underline decoration-1 underline-offset-2 hover:decoration-2",
          linkClassName
        )}
      >
        <Link2 aria-hidden="true" className="h-3.5 w-3.5 shrink-0 self-center opacity-70" />
        <span>{segment.label}</span>
        <span className="sr-only"> (opens in a new tab)</span>
      </a>
    )
  })

  return className ? <span className={className}>{content}</span> : <>{content}</>
}

/** Plain-text version for one-line previews and titles: addresses become their short labels. */
export function shortLinksText(text: string | null | undefined, enabled = true) {
  return enabled ? shortenLinksInText(text) : text ?? ""
}
