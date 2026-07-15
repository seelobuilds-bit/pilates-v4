import { db } from "@/lib/db"
import { domainToASCII } from "node:url"

export const FALLBACK_EMAIL_DOMAIN = process.env.FALLBACK_EMAIL_DOMAIN || "notify.thecurrent.app"
export const REPLY_EMAIL_DOMAIN = process.env.REPLY_EMAIL_DOMAIN || "notify.thecurrent.app"

const EMAIL_CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/
const EMAIL_LOCAL_PART = /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~.-]+$/

type ValidationResult<T> =
  | { success: true; value: T }
  | { success: false; error: string }

export interface NormalizedStudioEmailConfigInput {
  fromName: string
  fromEmail: string | null
  replyToEmail: string | null
  domain: string | null
}

function validLocalPart(value: string): boolean {
  return (
    value.length > 0 &&
    value.length <= 64 &&
    EMAIL_LOCAL_PART.test(value) &&
    !value.startsWith(".") &&
    !value.endsWith(".") &&
    !value.includes("..")
  )
}

export function normalizeStudioEmailDomain(value: unknown): ValidationResult<string | null> {
  if (value === null || value === undefined || value === "") {
    return { success: true, value: null }
  }

  if (typeof value !== "string") {
    return { success: false, error: "Domain must be a valid domain name" }
  }

  const candidate = value.trim().toLowerCase()
  if (
    !candidate ||
    candidate.endsWith(".") ||
    EMAIL_CONTROL_CHARACTERS.test(candidate) ||
    candidate.includes("://") ||
    /[\s/@:?#\\]/.test(candidate)
  ) {
    return { success: false, error: "Domain must be entered without a protocol, path, port, or trailing dot" }
  }

  const asciiDomain = domainToASCII(candidate).toLowerCase()
  const labels = asciiDomain.split(".")
  const isValid =
    asciiDomain.length > 0 &&
    asciiDomain.length <= 253 &&
    labels.length >= 2 &&
    labels.every(
      (label) =>
        label.length > 0 &&
        label.length <= 63 &&
        /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label)
    )

  if (!isValid) {
    return { success: false, error: "Domain must be a valid public domain name" }
  }

  return { success: true, value: asciiDomain }
}

function normalizeSenderLocalPart(
  value: unknown,
  expectedDomain: string | null
): ValidationResult<string | null> {
  if (value === null || value === undefined || value === "") {
    return { success: true, value: null }
  }

  if (typeof value !== "string") {
    return { success: false, error: "From address must be a valid email local part" }
  }

  const candidate = value.trim()
  if (!candidate || EMAIL_CONTROL_CHARACTERS.test(candidate) || /[<>]/.test(candidate)) {
    return { success: false, error: "From address contains invalid characters" }
  }

  const atIndex = candidate.lastIndexOf("@")
  let localPart = candidate

  // Accept a legacy full address only when it belongs to this exact studio domain,
  // then store just the local part. New UI input is already local-part only.
  if (atIndex >= 0) {
    if (atIndex === 0 || atIndex !== candidate.indexOf("@") || !expectedDomain) {
      return { success: false, error: "From address must use the studio's configured domain" }
    }

    const suppliedDomain = normalizeStudioEmailDomain(candidate.slice(atIndex + 1))
    if (!suppliedDomain.success || suppliedDomain.value !== expectedDomain) {
      return { success: false, error: "From address must use the studio's configured domain" }
    }
    localPart = candidate.slice(0, atIndex)
  }

  if (!validLocalPart(localPart)) {
    return { success: false, error: "From address must be a valid email local part" }
  }

  return { success: true, value: localPart }
}

export function normalizeStandaloneEmailAddress(value: unknown): ValidationResult<string | null> {
  if (value === null || value === undefined || value === "") {
    return { success: true, value: null }
  }

  if (typeof value !== "string") {
    return { success: false, error: "Reply-to address must be a valid email address" }
  }

  const candidate = value.trim()
  if (EMAIL_CONTROL_CHARACTERS.test(candidate) || /[<>\s]/.test(candidate)) {
    return { success: false, error: "Reply-to address must be a valid email address" }
  }

  const atIndex = candidate.lastIndexOf("@")
  if (atIndex <= 0 || atIndex !== candidate.indexOf("@")) {
    return { success: false, error: "Reply-to address must be a valid email address" }
  }

  const localPart = candidate.slice(0, atIndex)
  const domain = normalizeStudioEmailDomain(candidate.slice(atIndex + 1))
  if (!validLocalPart(localPart) || !domain.success || !domain.value) {
    return { success: false, error: "Reply-to address must be a valid email address" }
  }

  return { success: true, value: `${localPart}@${domain.value}` }
}

export function validateStudioEmailConfigInput(input: {
  fromName: unknown
  fromEmail: unknown
  replyToEmail: unknown
  domain: unknown
}): ValidationResult<NormalizedStudioEmailConfigInput> {
  if (typeof input.fromName !== "string") {
    return { success: false, error: "From name is required" }
  }

  const fromName = input.fromName.trim()
  if (
    !fromName ||
    fromName.length > 120 ||
    EMAIL_CONTROL_CHARACTERS.test(fromName) ||
    /[<>]/.test(fromName)
  ) {
    return { success: false, error: "From name must be between 1 and 120 characters" }
  }

  const domain = normalizeStudioEmailDomain(input.domain)
  if (!domain.success) return domain

  const fromEmail = normalizeSenderLocalPart(input.fromEmail, domain.value)
  if (!fromEmail.success) return fromEmail

  const replyToEmail = normalizeStandaloneEmailAddress(input.replyToEmail)
  if (!replyToEmail.success) return replyToEmail

  return {
    success: true,
    value: {
      fromName,
      fromEmail: fromEmail.value,
      replyToEmail: replyToEmail.value,
      domain: domain.value,
    },
  }
}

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

export function resolveVerifiedFromEmail(config: {
  domain: string | null
  fromEmail: string | null
}): string | null {
  const domain = normalizeStudioEmailDomain(config.domain)
  if (!domain.success || !domain.value) return null

  const localPart = normalizeSenderLocalPart(config.fromEmail, domain.value)
  if (!localPart.success) return null

  return `${localPart.value || "hello"}@${domain.value}`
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
  const verifiedFromEmail = config ? resolveVerifiedFromEmail(config) : null
  const replyTo = normalizeStandaloneEmailAddress(config?.replyToEmail)
  const hasVerifiedCustomDomain =
    !!config &&
    !config.useFallback &&
    config.domainStatus === "verified" &&
    !!config.verifiedAt &&
    !!config.domain &&
    !!config.resendDomainId &&
    !!verifiedFromEmail

  if (!hasVerifiedCustomDomain) {
    return {
      from: formatFromAddress(config?.fromName || studio.name, `${studio.subdomain}@${FALLBACK_EMAIL_DOMAIN}`),
      replyDomain: FALLBACK_EMAIL_DOMAIN,
      staticReplyTo: replyTo.success ? replyTo.value || undefined : undefined,
      usesFallback: true,
    }
  }

  return {
    from: formatFromAddress(config.fromName || studio.name, verifiedFromEmail!),
    replyDomain: verifiedFromEmail!.slice(verifiedFromEmail!.lastIndexOf("@") + 1),
    staticReplyTo: replyTo.success ? replyTo.value || undefined : undefined,
    usesFallback: false,
  }
}
