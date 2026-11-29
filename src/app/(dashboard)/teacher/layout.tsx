"use client"

import { useSession } from "next-auth/react"
import { redirect, usePathname } from "next/navigation"
import { PageSkeleton } from "@/components/ui/skeleton"
import { buildSignInPath } from "@/lib/sign-in-return"

export default function TeacherLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const { data: session, status } = useSession()
  const pathname = usePathname()

  if (status === "loading") {
    return <PageSkeleton />
  }

  if (!session?.user || session.user.role !== "TEACHER") {
    // Back to the same page after signing in (a teacher's page only: the sign-in page checks).
    redirect(buildSignInPath({ returnTo: pathname }))
  }

  return <>{children}</>
}
