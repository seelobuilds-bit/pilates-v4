import { getServerSession } from "next-auth"
import { cache } from "react"
import { authOptions } from "./auth"

export const getSession = cache(async function getSession() {
  return getServerSession(authOptions)
})

export async function getCurrentUser() {
  const session = await getSession()
  return session?.user
}
