import * as React from "react"
import { cn } from "@/lib/utils"

/**
 * DashCard – the calm card every dashboard panel, figure and list sits in.
 *
 *   <DashCard>…</DashCard>                          a plain panel
 *   <DashCard interactive asChild><Link …/></DashCard>   lifts a little on hover (a card you can click)
 *   <DashCard enter index={2}>…</DashCard>          rises in, third in its group
 *
 * The look (radius, border, soft shadow) and the motion live in globals.css under ".dash-card",
 * so a page that cannot use the component can use the class names in DASH_CARD_CLASS instead.
 * Motion is switched off for anyone whose device asks for reduced motion.
 */
export const DASH_CARD_CLASS = "dash-card"
export const DASH_CARD_INTERACTIVE_CLASS = "dash-card dash-card-hover"
export const DASH_ENTER_CLASS = "dash-enter"

/** The inline style that staggers a group: pass each card its place in the group. */
export function dashEnterStyle(index: number): React.CSSProperties {
  return { "--dash-i": Math.min(index, 12) } as React.CSSProperties
}

export interface DashCardProps extends React.HTMLAttributes<HTMLDivElement> {
  /** A card that is itself a link or button: it lifts slightly on hover and focus. */
  interactive?: boolean
  /** Rise in gently when the page loads. */
  enter?: boolean
  /** Place in its group (0, 1, 2 …) so a row of cards arrives one after the other. */
  index?: number
  padded?: boolean
}

const DashCard = React.forwardRef<HTMLDivElement, DashCardProps>(
  ({ interactive = false, enter = false, index = 0, padded = true, className, style, ...props }, ref) => (
    <div
      ref={ref}
      className={cn(
        interactive ? DASH_CARD_INTERACTIVE_CLASS : DASH_CARD_CLASS,
        enter && DASH_ENTER_CLASS,
        padded && "p-5 sm:p-6",
        className
      )}
      style={enter ? { ...dashEnterStyle(index), ...style } : style}
      {...props}
    />
  )
)
DashCard.displayName = "DashCard"

export { DashCard }
