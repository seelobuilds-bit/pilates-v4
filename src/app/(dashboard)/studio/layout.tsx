import { redirect } from "next/navigation"
import { getSession } from "@/lib/session"
import { signInPathForCurrentPage } from "@/lib/sign-in-redirect"

export default async function StudioLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const session = await getSession()

  if (session?.user?.role === "HQ_ADMIN") {
    redirect("/hq/studios")
  }

  if (!session?.user || session.user.role !== "OWNER") {
    redirect(await signInPathForCurrentPage())
  }

  if (session.user.isDemoSession) {
    redirect("/demo")
  }

  return <>{children}</>
}
