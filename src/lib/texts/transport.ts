import { randomBytes } from "node:crypto"
import twilio from "twilio"
import { maskTextNumber } from "./phone-numbers"

// The only place a text leaves the app. Live Twilio is used on the production site only; every
// other copy (local, previews, staging) logs the text instead, unless SMS_TRANSPORT says otherwise.

export type TextTransportMode = "live" | "log-only"

export type TwilioCredentials = { accountSid: string; authToken: string }

export type TextTransportResult<T> = ({ ok: true } & T) | { ok: false; error: string; code: string | null }

export type TextTransport = {
  mode: TextTransportMode
  checkAccount(credentials: TwilioCredentials): Promise<TextTransportResult<{ label: string; type: string; status: string }>>
  findNumber(credentials: TwilioCredentials, phoneNumber: string): Promise<TextTransportResult<{ sid: string; smsUrl: string | null }>>
  setInboundUrl(credentials: TwilioCredentials, numberSid: string, url: string): Promise<TextTransportResult<object>>
  send(
    credentials: TwilioCredentials,
    message: { from: string; to: string; body: string; statusCallback: string | null }
  ): Promise<TextTransportResult<{ sid: string; status: string; segments: number | null }>>
}

export function resolveTextTransportMode(env: Record<string, string | undefined> = process.env): TextTransportMode {
  const override = env.SMS_TRANSPORT?.trim().toLowerCase()
  if (override === "log") return "log-only"
  if (override === "twilio") return "live"
  return env.VERCEL_ENV === "production" ? "live" : "log-only"
}

export const TWILIO_ACCOUNT_SID_PATTERN = /^AC[0-9a-f]{32}$/i

function describeTwilioError(error: unknown) {
  const code = typeof error === "object" && error && "code" in error ? String((error as { code: unknown }).code ?? "") : ""
  const status = typeof error === "object" && error && "status" in error ? Number((error as { status: unknown }).status) : 0
  const message = error instanceof Error ? error.message : "Twilio did not answer"
  if (status === 401 || code === "20003") return { error: "Twilio didn't accept the Account SID and Auth Token.", code: code || "20003" }
  if (code === "21610") return { error: "This person has replied STOP to the studio's number.", code }
  if (code === "21211" || code === "21614") return { error: "Twilio says this number can't take texts.", code }
  if (code === "21408") return { error: "Texting this country isn't switched on in the studio's Twilio account (Messaging > Settings > Geo permissions).", code }
  if (code === "21606" || code === "21212" || code === "21659" || code === "21660") {
    return { error: "Twilio won't send from this sender. Check the number is in the studio's Twilio account, or that the sender name is allowed.", code }
  }
  if (code === "21608") return { error: "This is a Twilio trial account, which can only text numbers verified in Twilio.", code }
  return { error: `Twilio error${code ? ` ${code}` : ""}: ${message}`, code: code || null }
}

function liveTransport(): TextTransport {
  const client = (credentials: TwilioCredentials) => twilio(credentials.accountSid, credentials.authToken)
  return {
    mode: "live",
    async checkAccount(credentials) {
      try {
        const account = await client(credentials).api.v2010.accounts(credentials.accountSid).fetch()
        return { ok: true, label: account.friendlyName, type: String(account.type), status: String(account.status) }
      } catch (error) {
        return { ok: false, ...describeTwilioError(error) }
      }
    },
    async findNumber(credentials, phoneNumber) {
      try {
        const [number] = await client(credentials).incomingPhoneNumbers.list({ phoneNumber, limit: 1 })
        if (!number) return { ok: false, error: "That number isn't in this Twilio account.", code: null }
        return { ok: true, sid: number.sid, smsUrl: number.smsUrl || null }
      } catch (error) {
        return { ok: false, ...describeTwilioError(error) }
      }
    },
    async setInboundUrl(credentials, numberSid, url) {
      try {
        await client(credentials).incomingPhoneNumbers(numberSid).update({ smsUrl: url, smsMethod: "POST" })
        return { ok: true }
      } catch (error) {
        return { ok: false, ...describeTwilioError(error) }
      }
    },
    async send(credentials, message) {
      try {
        const sent = await client(credentials).messages.create({
          from: message.from,
          to: message.to,
          body: message.body,
          smartEncoded: true,
          ...(message.statusCallback ? { statusCallback: message.statusCallback } : {}),
        })
        const segments = Number.parseInt(String(sent.numSegments ?? ""), 10)
        return { ok: true, sid: sent.sid, status: String(sent.status || "queued"), segments: Number.isFinite(segments) ? segments : null }
      } catch (error) {
        return { ok: false, ...describeTwilioError(error) }
      }
    },
  }
}

function logOnlyTransport(): TextTransport {
  return {
    mode: "log-only",
    async checkAccount(credentials) {
      if (!TWILIO_ACCOUNT_SID_PATTERN.test(credentials.accountSid) || !credentials.authToken.trim()) {
        return { ok: false, error: "Twilio didn't accept the Account SID and Auth Token.", code: "20003" }
      }
      return { ok: true, label: "Test account (texts are only logged)", type: "Full", status: "active" }
    },
    async findNumber() {
      return { ok: true, sid: `PN${randomBytes(16).toString("hex")}`, smsUrl: null }
    },
    async setInboundUrl() {
      return { ok: true }
    },
    async send(_credentials, message) {
      console.log("[TEXT NOT SENT - LOG ONLY]", { from: message.from, to: maskTextNumber(message.to), body: message.body })
      return { ok: true, sid: `SMlog${randomBytes(15).toString("hex")}`, status: "sent", segments: null }
    },
  }
}

let transportOverride: TextTransport | null = null

/** Tests swap in their own transport; nothing else should call this. */
export function setTextTransportForTests(transport: TextTransport | null) {
  transportOverride = transport
}

export function getTextTransport(): TextTransport {
  if (transportOverride) return transportOverride
  return resolveTextTransportMode() === "live" ? liveTransport() : logOnlyTransport()
}
