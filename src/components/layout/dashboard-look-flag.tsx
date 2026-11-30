"use client"

import { createContext, useContext, useEffect, type ReactNode } from "react"

/** Which look of the owner's dashboard a studio is on: "simple" = the new menu, home and Settings. */
export type DashboardLook = "simple" | null

const DashboardLookContext = createContext<DashboardLook>(null)

/**
 * Tells every dashboard page which look the studio is on (null = today's look), so a page can
 * show its new-look pieces only where the "New menu and home page" switch is on.
 *
 * It also marks the page itself for studios on the new look: pop-ups (dialogs, menus) open at the
 * end of the page, outside the dashboard frame, so styles written for the frame never reach them.
 * globals.css uses the mark to give pop-up titles the dashboard's heading font. Studios on
 * today's look get no mark, so their pop-ups stay exactly as they are.
 */
export function DashboardLookFlag({ look, children }: { look: DashboardLook; children?: ReactNode }) {
  useEffect(() => {
    if (!look) return
    const root = document.documentElement
    root.setAttribute("data-dash-look", look)
    return () => root.removeAttribute("data-dash-look")
  }, [look])

  return <DashboardLookContext.Provider value={look}>{children}</DashboardLookContext.Provider>
}

/** The look of the dashboard around this component; null outside the dashboard and on today's look. */
export function useDashboardLook(): DashboardLook {
  return useContext(DashboardLookContext)
}
