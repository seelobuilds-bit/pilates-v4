import { headers } from "next/headers"
import { PAGE_PATH_HEADER, buildSignInPath } from "@/lib/sign-in-return"

/**
 * The sign-in address for the page being opened right now, carrying that page as the place to
 * come back to. Falls back to the plain sign-in page when the page's address is not known.
 */
export async function signInPathForCurrentPage(options: { ended?: boolean } = {}) {
  let returnTo: string | null = null
  try {
    returnTo = (await headers()).get(PAGE_PATH_HEADER)
  } catch {
    returnTo = null
  }
  return buildSignInPath({ returnTo, ended: options.ended })
}
