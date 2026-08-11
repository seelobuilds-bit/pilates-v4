"use client"

import type { Session } from "next-auth"
import { SessionProvider } from "next-auth/react"
import { DashboardApiCache } from "@/components/dashboard-api-cache"

export function Providers({
  children,
  session,
}: {
  children: React.ReactNode
  session?: Session | null
}) {
  const user = session?.user as
    | {
        email?: string | null
        role?: string | null
        studioId?: string | null
        supportAccess?: { sessionId?: string | null }
      }
    | undefined
  const cacheNamespace = [user?.role, user?.studioId, user?.email, user?.supportAccess?.sessionId]
    .filter(Boolean)
    .join(":") || "anonymous"

  return (
    <SessionProvider
      session={session}
      refetchOnWindowFocus={user?.supportAccess ? false : true}
    >
      <DashboardApiCache namespace={cacheNamespace} />
      {children}
    </SessionProvider>
  )
}
