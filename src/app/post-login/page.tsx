import { redirect } from "next/navigation"
import { getSession } from "@/lib/session"
import { returnPathForRole } from "@/lib/sign-in-return"

export default async function PostLoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const session = await getSession()

  if (!session?.user) {
    redirect("/login")
  }

  if (session.user.isDemoSession) {
    redirect("/demo")
  }

  // Someone whose sign-in ended goes back to the page they were on, but only a page inside
  // their own dashboard: anything else is ignored and they land on their home page as usual.
  const next = (await searchParams).next
  const returnTo = returnPathForRole(Array.isArray(next) ? next[0] : next, session.user.role)
  if (returnTo) {
    redirect(returnTo)
  }

  if (session.user.role === "HQ_ADMIN") {
    redirect("/hq")
  }

  if (session.user.role === "SALES_AGENT") {
    redirect("/sales")
  }

  if (session.user.role === "OWNER") {
    redirect("/studio")
  }

  if (session.user.role === "TEACHER") {
    redirect("/teacher")
  }

  redirect("/")
}
