"use client"

import { useEffect } from "react"

/**
 * Pop-ups (dialogs, menus, date pickers) open at the end of the page, outside the dashboard frame
 * that carries the studio's colour, so their buttons fell back to CURRENT's red whatever the
 * studio's colour was. This hands the studio's colour to the page itself, where pop-ups can see it.
 *
 * It only sets the three accent colours the page-level styles read (--brand-accent and its strong
 * and soft shades). A studio on CURRENT's own red is skipped by the layout, so nothing at all
 * changes for it.
 */
export function DashboardPopupBrand({ accent, strong, soft }: { accent: string; strong: string; soft: string }) {
  useEffect(() => {
    const values: Record<string, string> = {
      "--brand-accent": accent,
      "--brand-accent-strong": strong,
      "--brand-accent-soft": soft,
    }
    const body = document.body
    for (const [name, value] of Object.entries(values)) body.style.setProperty(name, value)
    return () => {
      for (const name of Object.keys(values)) body.style.removeProperty(name)
    }
  }, [accent, strong, soft])

  return null
}
