import { db } from "@/lib/db"

export const FALLBACK_EMAIL_DOMAIN = process.env.FALLBACK_EMAIL_DOMAIN || "notify.thecurrent.app"
export const REPLY_EMAIL_DOMAIN = process.env.REPLY_EMAIL_DOMAIN || "notify.thecurrent.app"

export function sanitizeEmailDisplayName(name: string | null | undefined): string {
  if (!name) return ""
  return name
    .replace(/[\r\n]/g, " ")
    .replace(/[<>"]/g, "")
    .replace(/\s+/g, " ")
    .trim()
}

export function formatFromAddress(name: string | null | undefined, email: string): string {
  const cleanedEmail = email.trim()
  const cleanedName = sanitizeEmailDisplayName(name)
  if (!cleanedName) return cleanedEmail
  return `${cleanedName} <${cleanedEmail}>`
}

function resolveVerifiedFromEmail(config: { domain: string | null; fromEmail: string | null }): string {
  if (config.fromEmail?.includes("@")) {
    return config.fromEmail
  }

  return `${config.fromEmail || "hello"}@${config.domain}`
}

export async function getStudioEmailRouting(studioId: string): Promise<{
  from: string
  replyDomain: string
  staticReplyTo?: string
  usesFallback: boolean
}> {
  const studio = await db.studio.findUnique({
    where: { id: studioId },
    include: { emailConfig: true },
  })

  if (!studio) {
    return {
      from: formatFromAddress("Current", `hello@${FALLBACK_EMAIL_DOMAIN}`),
      replyDomain: FALLBACK_EMAIL_DOMAIN,
      usesFallback: true,
    }
  }

  const config = studio.emailConfig
  const hasVerifiedCustomDomain =
    !!config &&
    !config.useFallback &&
    config.domainStatus === "verified" &&
    !!config.verifiedAt &&
    !!config.domain &&
    !!config.resendDomainId

  if (!hasVerifiedCustomDomain) {
    return {
      from: formatFromAddress(config?.fromName || studio.name, `${studio.subdomain}@${FALLBACK_EMAIL_DOMAIN}`),
      replyDomain: FALLBACK_EMAIL_DOMAIN,
      staticReplyTo: config?.replyToEmail || undefined,
      usesFallback: true,
    }
  }

  return {
    from: formatFromAddress(config.fromName || studio.name, resolveVerifiedFromEmail(config)),
    replyDomain: config.domain!,
    staticReplyTo: config.replyToEmail || undefined,
    usesFallback: false,
  }
}
