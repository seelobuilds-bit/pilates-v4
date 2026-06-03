import { db } from "@/lib/db"

const DEFAULT_LOCKED_STUDIO_SUBDOMAINS = ["reformed", "reformed-ukauseed1"] as const
const LOCKED_STUDIO_SUBDOMAINS_ENV = "OUTBOUND_COMMUNICATIONS_LOCKED_STUDIO_SUBDOMAINS"

type OutboundCommunicationLock = {
  locked: boolean
  reason?: "default_subdomain_lock" | "env_subdomain_lock" | "studio_config"
  subdomain?: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function normalizeSubdomain(value: string): string {
  return value.trim().toLowerCase()
}

function parseSubdomainList(value: string | undefined): {
  values: Set<string>
  source: "default_subdomain_lock" | "env_subdomain_lock"
} {
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase()

    if (normalized === "none" || normalized === "off" || normalized === "false") {
      return { values: new Set(), source: "env_subdomain_lock" }
    }

    return {
      values: new Set(
        value
          .split(",")
          .map(normalizeSubdomain)
          .filter(Boolean)
      ),
      source: "env_subdomain_lock",
    }
  }

  return {
    values: new Set(DEFAULT_LOCKED_STUDIO_SUBDOMAINS),
    source: "default_subdomain_lock",
  }
}

export function createBlockedOutboundMessageId(channel: "email" | "sms"): string {
  return `blocked_${channel}_${Date.now()}`
}

export async function getStudioOutboundCommunicationLock(
  studioId?: string | null
): Promise<OutboundCommunicationLock> {
  if (!studioId) {
    return { locked: false }
  }

  const studio = await db.studio.findUnique({
    where: { id: studioId },
    select: {
      subdomain: true,
      appConfig: {
        select: {
          featureVisibilityConfig: true,
        },
      },
    },
  })

  if (!studio) {
    return { locked: false }
  }

  const featureVisibilityConfig = studio.appConfig?.featureVisibilityConfig
  const lockedByStudioConfig =
    isRecord(featureVisibilityConfig) &&
    featureVisibilityConfig.outboundCommunicationsLocked === true

  if (lockedByStudioConfig) {
    return {
      locked: true,
      reason: "studio_config",
      subdomain: studio.subdomain,
    }
  }

  const { values: lockedSubdomains, source } = parseSubdomainList(
    process.env[LOCKED_STUDIO_SUBDOMAINS_ENV]
  )
  const subdomain = normalizeSubdomain(studio.subdomain)

  if (lockedSubdomains.has(subdomain)) {
    return {
      locked: true,
      reason: source,
      subdomain: studio.subdomain,
    }
  }

  return {
    locked: false,
    subdomain: studio.subdomain,
  }
}

