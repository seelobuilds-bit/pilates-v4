"use client"

import { useSession } from "next-auth/react"
import { redirect } from "next/navigation"
import { PageSkeleton } from "@/components/ui/skeleton"

export default function TeacherLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const { data: session, status } = useSession()

  if (status === "loading") {
    return <PageSkeleton />
  }

  if (!session?.user || session.user.role !== "TEACHER") {
    redirect("/login")
  }

  return <>{children}</>
}
