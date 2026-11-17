import { after } from "next/server"
import { db } from "@/lib/db"
import { parseApnsPushToken, sendApnsNotifications, type ApnsMessage, type ApnsPushToken } from "@/lib/apns"
import { isPrismaMissingColumnError, type MobilePushCategory } from "@/lib/mobile-push-categories"

const EXPO_PUSH_SEND_URL = "https://exp.host/--/api/v2/push/send"
const EXPO_PUSH_ACCESS_TOKEN = String(process.env.EXPO_PUSH_ACCESS_TOKEN || "").trim()
const EXPO_MAX_BATCH = 100
const EXPO_REQUEST_TIMEOUT_MS = 15_000
const IPHONE_BACKGROUND_DEADLINE_MS = 10_000

type PushRole = "OWNER" | "TEACHER" | "CLIENT"

type PushTarget = {
  studioId: string
  userIds?: string[]
  clientIds?: string[]
  roles?: PushRole[]
  category?: MobilePushCategory
  /** Members only: skip the phones of members whose account has been made inactive. */
  activeClientsOnly?: boolean
}

export interface SendMobilePushParams extends PushTarget {
  title: string
  body: string
  data?: Record<string, unknown>
  /**
   * True: wait for Apple's answers and count iPhones in the result (announcements need the tally).
   * Otherwise iPhones are sent after the reply has gone out, so a booking or a message never
   * waits for Apple; the result then counts the Android phones only.
   */
  waitForIphones?: boolean
}

export interface SendMobilePushResult {
  attempted: number
  sent: number
  failed: number
  disabled: number
}

/**
 * Splits registered tokens by where they are sent: iPhones register an "apns:..." string and go
 * straight to Apple (see apns.ts); everything else is an Expo token (the Android apps).
 */
export function splitPushTokens(tokens: string[]) {
  const expo: string[] = []
  const apns: ApnsPushToken[] = []
  for (const token of tokens) {
    const parsed = parseApnsPushToken(token)
    if (parsed) apns.push(parsed)
    else if (!token.startsWith("apns:")) expo.push(token)
  }
  return { expo, apns }
}

function uniq(values: (string | null | undefined)[]) {
  return Array.from(new Set(values.filter((value): value is string => Boolean(value && value.trim()))))
}

function chunkArray<T>(items: T[], size: number) {
  const chunks: T[][] = []
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size))
  }
  return chunks
}

function clipPushText(value: string, max = 180) {
  const normalized = value.replace(/\s+/g, " ").trim()
  if (normalized.length <= max) return normalized
  return `${normalized.slice(0, max - 1)}…`
}

function isCategoryEnabledForDevice(
  notificationCategories: MobilePushCategory[] | null | undefined,
  category?: MobilePushCategory
) {
  if (!category) {
    return true
  }

  if (!Array.isArray(notificationCategories)) {
    // Backwards-safe behavior for legacy rows.
    return true
  }

  return notificationCategories.includes(category)
}

async function findTokens(target: PushTarget) {
  const userIds = uniq(target.userIds || [])
  const clientIds = uniq(target.clientIds || [])

  if (userIds.length === 0 && clientIds.length === 0 && (!target.roles || target.roles.length === 0)) {
    return []
  }

  const where = {
    studioId: target.studioId,
    isEnabled: true,
    ...(target.activeClientsOnly ? { client: { isActive: true } } : {}),
    ...(target.roles && target.roles.length > 0 ? { role: { in: target.roles } } : {}),
    ...(
      userIds.length > 0 && clientIds.length > 0
        ? {
            OR: [
              { userId: { in: userIds } },
              { clientId: { in: clientIds } },
            ],
          }
        : {}
    ),
    ...(userIds.length > 0 && clientIds.length === 0 ? { userId: { in: userIds } } : {}),
    ...(clientIds.length > 0 && userIds.length === 0 ? { clientId: { in: clientIds } } : {}),
  }

  try {
    const devices = await db.mobilePushDevice.findMany({
      where,
      select: {
        expoPushToken: true,
        notificationCategories: true,
      },
    })

    return devices.filter((device) => isCategoryEnabledForDevice(device.notificationCategories, target.category))
  } catch (error) {
    if (!isPrismaMissingColumnError(error)) {
      throw error
    }

    // Rollout-safe fallback while DB schema updates catch up.
    return db.mobilePushDevice.findMany({
      where,
      select: {
        expoPushToken: true,
      },
    })
  }
}

export async function sendMobilePushNotification(params: SendMobilePushParams): Promise<SendMobilePushResult> {
  const targetDevices = await findTokens(params)
  const { expo: tokens, apns: iphoneTokens } = splitPushTokens(uniq(targetDevices.map((device) => device.expoPushToken)))

  if (tokens.length === 0 && iphoneTokens.length === 0) {
    return { attempted: 0, sent: 0, failed: 0, disabled: 0 }
  }

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json",
  }

  if (EXPO_PUSH_ACCESS_TOKEN) {
    headers.Authorization = `Bearer ${EXPO_PUSH_ACCESS_TOKEN}`
  }

  let sent = 0
  let failed = 0
  const invalidTokens = new Set<string>()
  const body = clipPushText(params.body)
  const title = clipPushText(params.title, 80)

  for (const tokenBatch of chunkArray(tokens, EXPO_MAX_BATCH)) {
    const messages = tokenBatch.map((to) => ({
      to,
      sound: "default",
      title,
      body,
      data: params.data || {},
    }))

    try {
      const response = await fetch(EXPO_PUSH_SEND_URL, {
        method: "POST",
        headers,
        body: JSON.stringify(messages),
        signal: AbortSignal.timeout(EXPO_REQUEST_TIMEOUT_MS),
      })

      if (!response.ok) {
        failed += tokenBatch.length
        console.error("Expo push send failed", {
          status: response.status,
          statusText: response.statusText,
          studioId: params.studioId,
        })
        continue
      }

      const payload = (await response.json().catch(() => null)) as
        | {
            data?: Array<{
              status?: string
              details?: { error?: string }
            }>
          }
        | null

      const results = Array.isArray(payload?.data) ? payload.data : []
      for (let i = 0; i < tokenBatch.length; i += 1) {
        const token = tokenBatch[i]
        const result = results[i]

        if (result?.status === "ok") {
          sent += 1
          continue
        }

        failed += 1
        if (result?.details?.error === "DeviceNotRegistered") {
          invalidTokens.add(token)
        }
      }
    } catch (error) {
      failed += tokenBatch.length
      console.error("Expo push send error", {
        studioId: params.studioId,
        error,
      })
    }
  }

  const disableTokens = async (gone: string[]) => {
    if (gone.length === 0) return 0
    const result = await db.mobilePushDevice.updateMany({
      where: { studioId: params.studioId, expoPushToken: { in: gone } },
      data: { isEnabled: false, disabledAt: new Date() },
    })
    return result.count
  }

  // iPhones: straight to Apple. With no Apple push key they are skipped, not counted as failures.
  let iphonesTried = 0
  if (iphoneTokens.length > 0) {
    const message: ApnsMessage = { title, body, data: params.data }
    if (params.waitForIphones) {
      const apple = await sendApnsNotifications(iphoneTokens, message)
      if (!apple.skipped) {
        iphonesTried = iphoneTokens.length
        sent += apple.sent
        failed += apple.failed
        for (const gone of apple.goneTokens) invalidTokens.add(gone)
      }
    } else {
      // A booking or a message must not wait for Apple: send once the reply has gone out.
      const sendLater = async () => {
        try {
          const apple = await sendApnsNotifications(iphoneTokens, message, { deadlineMs: IPHONE_BACKGROUND_DEADLINE_MS })
          await disableTokens(apple.goneTokens)
        } catch (error) {
          console.error("iPhone push send error", { studioId: params.studioId, error })
        }
      }
      try {
        after(sendLater)
      } catch {
        // Not inside a web request (a script or a timer job): nothing is waiting, so send now.
        await sendLater()
      }
    }
  }

  const disabled = await disableTokens(Array.from(invalidTokens))

  return {
    attempted: tokens.length + iphonesTried,
    sent,
    failed,
    disabled,
  }
}
