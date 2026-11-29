import { redirect } from "next/navigation"
import { getSession } from "@/lib/session"
import { signInPathForCurrentPage } from "@/lib/sign-in-redirect"

export default async function HQLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const session = await getSession()

  if (session?.user?.supportAccess) {
    redirect("/studio")
  }

  if (!session?.user || session.user.role !== "HQ_ADMIN") {
    redirect(await signInPathForCurrentPage())
  }

  return <>{children}</>
}
