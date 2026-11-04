import { mobileConfig } from "@/src/lib/config"
import { incomingLinkHosts, parseIncomingLink, queueIncomingLink } from "@/src/lib/incoming-links"

// Expo Router calls this for every link the phone opens the app with, before it navigates.
// A scanned QR code for this studio is kept for useIncomingLinks() (which needs sign-in first for
// booking) and the app opens its home screen; every other link (e.g. the Stripe return) is untouched.
export function redirectSystemPath({ path }: { path: string; initial: boolean }) {
  try {
    const link = parseIncomingLink(path, {
      studioSubdomain: mobileConfig.studioSubdomain,
      hosts: incomingLinkHosts(mobileConfig.apiBaseUrl),
    })
    if (link) {
      queueIncomingLink(link)
      return "/"
    }
  } catch {
    // Never let a strange link stop the app from opening.
  }
  return path
}
