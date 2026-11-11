"use client"

import * as React from "react"

/**
 * Pop-ups (dialogs, menus, select lists, sheets, toasts) are drawn at the end of <body>,
 * outside the dashboard frame, so they used to miss the studio's colours and the dashboard
 * theme. A layout can wrap its children in <PortalScopeProvider> to hand those pop-ups the
 * same class names and CSS variables as the page they belong to.
 *
 * Without a provider nothing changes: pop-ups render exactly as before.
 */

export type PortalScope = {
  className?: string
  style?: React.CSSProperties
}

const PortalScopeContext = React.createContext<PortalScope | null>(null)

export function PortalScopeProvider({
  className,
  style,
  children,
}: PortalScope & { children: React.ReactNode }) {
  const value = React.useMemo(() => ({ className, style }), [className, style])
  return <PortalScopeContext.Provider value={value}>{children}</PortalScopeContext.Provider>
}

export function usePortalScope() {
  return React.useContext(PortalScopeContext)
}

/**
 * Wraps portalled content in a zero-size element that carries the page's theme.
 * `display: contents` keeps it out of layout, so fixed and popper positioning are unaffected.
 */
export function PortalScopeFrame({ children }: { children: React.ReactNode }) {
  const scope = usePortalScope()
  if (!scope || (!scope.className && !scope.style)) return <>{children}</>
  return (
    <div className={scope.className} style={{ ...scope.style, display: "contents" }} data-portal-scope="">
      {children}
    </div>
  )
}
