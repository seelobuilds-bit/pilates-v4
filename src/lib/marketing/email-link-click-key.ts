import { createHash } from "node:crypto"

/** Same provider email, same link, same moment: the provider repeating a webhook stores one row. */
export function buildEmailLinkClickKey(params: { emailId: string; link: string; clickedAt: Date }) {
  return createHash("sha256")
    .update(`${params.emailId}\n${params.link}\n${params.clickedAt.toISOString()}`)
    .digest("hex")
}
