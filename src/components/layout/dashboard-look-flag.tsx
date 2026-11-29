"use client"

import { useEffect } from "react"

/**
 * Pop-ups (dialogs, menus) open at the end of the page, outside the dashboard frame, so styles
 * written for the frame never reach them. For studios on the new look this marks the page itself,
 * and globals.css uses the mark to give pop-up titles the dashboard's heading font.
 * Studios on today's look get no mark, so their pop-ups stay exactly as they are.
 */
export function DashboardLookFlag({ look }: { look: "simple" | null }) {
  useEffect(() => {
    if (!look) return
    const root = document.documentElement
    root.setAttribute("data-dash-look", look)
    return () => root.removeAttribute("data-dash-look")
  }, [look])

  return null
}
