import { redirect } from "next/navigation"
import { getSession } from "@/lib/session"
import { signInPathForCurrentPage } from "@/lib/sign-in-redirect"

export default async function SalesLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const session = await getSession()

  if (!session?.user || session.user.role !== "SALES_AGENT") {
    redirect(await signInPathForCurrentPage())
  }

  return <>{children}</>
}













