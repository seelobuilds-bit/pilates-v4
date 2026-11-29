"use client"

import Link from "next/link"
import { Settings2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useDashboardLook } from "@/components/layout/dashboard-look-flag"
import { cn } from "@/lib/utils"

/**
 * Small buttons that open the settings for the page they sit on (for example "Booking rules" on
 * the Classes page). Only studios on the new look see them; on today's look this draws nothing at
 * all, so the page is exactly as it was.
 */
export function SettingsShortcuts({
  links,
  className,
}: {
  links: readonly { href: string; label: string }[]
  className?: string
}) {
  if (useDashboardLook() !== "simple") return null
  return (
    <div className={cn("flex flex-wrap items-center gap-2", className)}>
      {links.map((link) => (
        <Button key={link.href} asChild variant="outline" size="sm" className="border-[#cfc8be] bg-white hover:bg-gray-50">
          <Link href={link.href}>
            <Settings2 className="mr-2 h-4 w-4" aria-hidden="true" />
            {link.label}
          </Link>
        </Button>
      ))}
    </div>
  )
}
