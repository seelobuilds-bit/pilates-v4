import * as React from "react"
import { cn } from "@/lib/utils"

/**
 * IconTile – the small rounded square behind an icon on cards and section headers.
 * Every tile is the same colour: the studio's own, as a light tint behind a deep icon, so it
 * stays defined even for a pale studio colour. Colour is kept for meaning only (full, late, failed),
 * never to tell one section from another. To change the colour of every icon, change it here.
 */
export interface IconTileProps extends React.HTMLAttributes<HTMLDivElement> {
  size?: "sm" | "md" | "lg"
}

const tileSizes = {
  sm: "h-8 w-8 rounded-lg [&_svg]:h-4 [&_svg]:w-4",
  md: "h-10 w-10 rounded-lg [&_svg]:h-5 [&_svg]:w-5",
  lg: "h-11 w-11 rounded-xl [&_svg]:h-5 [&_svg]:w-5",
} as const

/** The classes for an icon that sits on its own, without a tile. */
export const ICON_ACCENT_CLASS = "text-studio-deep"

function IconTile({ size = "md", className, children, ...props }: IconTileProps) {
  return (
    <div
      aria-hidden="true"
      className={cn("flex shrink-0 items-center justify-center bg-studio-tint text-studio-deep", tileSizes[size], className)}
      {...props}
    >
      {children}
    </div>
  )
}

export { IconTile }
