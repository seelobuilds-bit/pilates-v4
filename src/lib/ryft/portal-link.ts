import { isRyftApiError, type RyftClient } from "./client"
import type { RyftAccountAuthorization, RyftAccountLink } from "./types"

export type RyftPortalAccessLink = {
  url: string
  createdTimestamp: number | null
  expiresTimestamp: number | null
  mode: "authorize" | "onboarding"
}

function isNotRegisteredAccount(error: unknown) {
  if (!isRyftApiError(error)) return false
  if (error.status === 404) return true
  if (error.status !== 400) return false

  return error.errors.some((item) => {
    const code = typeof item.code === "string" ? item.code.toLowerCase() : ""
    const message = typeof item.message === "string" ? item.message.toLowerCase() : ""
    return (
      code === "not_found" &&
      (message.includes("not yet been registered") || message.includes("account-links"))
    )
  })
}

function normalizePortalLink(
  link: RyftAccountAuthorization | RyftAccountLink,
  mode: RyftPortalAccessLink["mode"],
): RyftPortalAccessLink {
  const url = new URL(link.url)
  if (url.protocol !== "https:") {
    throw new Error("Ryft returned an unsafe portal URL")
  }

  return {
    url: url.toString(),
    createdTimestamp: Number.isSafeInteger(link.createdTimestamp)
      ? link.createdTimestamp!
      : null,
    expiresTimestamp: Number.isSafeInteger(link.expiresTimestamp)
      ? link.expiresTimestamp!
      : null,
    mode,
  }
}

/**
 * Hosted accounts have two distinct portal-link stages:
 *
 * - registered users must receive an authorization/sign-in link;
 * - unregistered users must receive an account/onboarding link.
 *
 * Ryft recommends trying authorization first. A 404 is the documented signal
 * that the email is not registered and is the only failure that may fall back
 * to the onboarding-link API.
 */
export async function createHostedRyftPortalAccessLink(input: {
  client: RyftClient
  accountId: string
  email: string | null | undefined
  redirectUrl: string
}): Promise<RyftPortalAccessLink> {
  const email = input.email?.trim()

  if (email) {
    try {
      return normalizePortalLink(
        await input.client.accounts.authorize({
          email,
          redirectUrl: input.redirectUrl,
        }),
        "authorize",
      )
    } catch (error) {
      if (!isNotRegisteredAccount(error)) throw error
    }
  }

  return normalizePortalLink(
    await input.client.accountLinks.create({
      accountId: input.accountId,
      redirectUrl: input.redirectUrl,
    }),
    "onboarding",
  )
}
