import { fetch as expoFetch } from "expo/fetch"
import { mobileConfig } from "@/src/lib/config"
import { createLineSplitter, createUtf8Decoder, parseStreamLine, type BreezeStreamEvent } from "@/src/components/staff/breeze-logic"

/**
 * How asking Breeze ended, from the phone's side:
 * - ended: a "done" or "error" line arrived; the answer is complete.
 * - refused: the server said no before starting (its words are in `message`).
 * - dropped: the line broke before the end. The job may still be running; check the chat again.
 * - stopped: we stopped listening on purpose (the owner left). The server sends a notification when it ends.
 */
export type BreezeAskResult =
  | { kind: "ended" }
  | { kind: "refused"; message: string }
  | { kind: "dropped" }
  | { kind: "stopped" }

/** No bytes for this long = the line is stuck; stop and check the chat instead. */
const QUIET_LIMIT_MS = 120_000

const FALLBACK_ERROR = "Something went wrong. Please try again."

/**
 * Asks Breeze one question and passes each line of the answer to `onEvent` as it arrives.
 * React Native's own fetch can't read an answer bit by bit, so this uses Expo's fetch (which can),
 * and falls back to XMLHttpRequest's progress events if Expo's isn't there.
 */
export async function askBreeze(params: {
  token: string
  question: string
  conversationId: string
  onEvent: (event: BreezeStreamEvent) => void
  signal: AbortSignal
}): Promise<BreezeAskResult> {
  if (typeof expoFetch === "function") return askWithExpoFetch(params)
  return askWithXhr(params)
}

function requestParts(token: string, question: string, conversationId: string) {
  return {
    url: `${mobileConfig.apiBaseUrl}/api/mobile/breeze/chat`,
    headers: { "Content-Type": "application/json", Accept: "application/x-ndjson", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ question, conversationId }),
  }
}

function errorText(payload: unknown) {
  const error = (payload as { error?: unknown } | null)?.error
  return typeof error === "string" && error.trim() ? error : FALLBACK_ERROR
}

async function askWithExpoFetch({ token, question, conversationId, onEvent, signal }: Parameters<typeof askBreeze>[0]): Promise<BreezeAskResult> {
  const { url, headers, body } = requestParts(token, question, conversationId)
  // Our own stop switch, so a stuck line can be cut as well as the owner leaving.
  const controller = new AbortController()
  const stopFromOutside = () => controller.abort()
  if (signal.aborted) return { kind: "stopped" }
  signal.addEventListener("abort", stopFromOutside)
  let quiet: ReturnType<typeof setTimeout> | null = null
  const watch = () => {
    if (quiet) clearTimeout(quiet)
    quiet = setTimeout(() => controller.abort(), QUIET_LIMIT_MS)
  }
  let ended = false
  const handle = (line: string) => {
    const event = parseStreamLine(line)
    if (!event) return
    if (event.t === "done" || event.t === "error") ended = true
    onEvent(event)
  }

  try {
    watch()
    const response = await expoFetch(url, { method: "POST", headers, body, signal: controller.signal })
    const type = response.headers.get("content-type") || ""
    if (!response.ok || !type.includes("ndjson")) {
      const payload = await response.json().catch(() => null)
      return { kind: "refused", message: errorText(payload) }
    }
    const lines = createLineSplitter()
    const reader = response.body?.getReader?.()
    if (!reader) {
      // No way to read it bit by bit here: wait for the whole answer instead.
      lines.push(await response.text()).forEach(handle)
      lines.end().forEach(handle)
      return ended ? { kind: "ended" } : { kind: "dropped" }
    }
    const decode = createUtf8Decoder()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      watch()
      if (value) lines.push(decode(value)).forEach(handle)
    }
    lines.end().forEach(handle)
    return ended ? { kind: "ended" } : { kind: "dropped" }
  } catch {
    if (signal.aborted) return { kind: "stopped" }
    // A broken or stuck line: the job may still be running, so the chat is checked again.
    return ended ? { kind: "ended" } : { kind: "dropped" }
  } finally {
    if (quiet) clearTimeout(quiet)
    signal.removeEventListener("abort", stopFromOutside)
  }
}

function askWithXhr({ token, question, conversationId, onEvent, signal }: Parameters<typeof askBreeze>[0]): Promise<BreezeAskResult> {
  const { url, headers, body } = requestParts(token, question, conversationId)
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve({ kind: "stopped" })
      return
    }
    const xhr = new XMLHttpRequest()
    const lines = createLineSplitter()
    let seen = 0
    let ended = false
    let settled = false
    const finish = (result: BreezeAskResult) => {
      if (settled) return
      settled = true
      signal.removeEventListener("abort", stop)
      resolve(result)
    }
    const stop = () => {
      xhr.abort()
      finish({ kind: "stopped" })
    }
    const take = () => {
      if (xhr.status !== 200) return
      const text = xhr.responseText || ""
      if (text.length <= seen) return
      const chunk = text.slice(seen)
      seen = text.length
      lines.push(chunk).forEach((line) => {
        const event = parseStreamLine(line)
        if (!event) return
        if (event.t === "done" || event.t === "error") ended = true
        onEvent(event)
      })
    }
    signal.addEventListener("abort", stop)
    xhr.open("POST", url)
    Object.entries(headers).forEach(([name, value]) => xhr.setRequestHeader(name, value))
    xhr.onprogress = take
    xhr.onload = () => {
      if (xhr.status !== 200 || !(xhr.getResponseHeader("content-type") || "").includes("ndjson")) {
        let payload: unknown = null
        try { payload = JSON.parse(xhr.responseText || "null") } catch { payload = null }
        finish({ kind: "refused", message: errorText(payload) })
        return
      }
      take()
      lines.end().forEach((line) => {
        const event = parseStreamLine(line)
        if (!event) return
        if (event.t === "done" || event.t === "error") ended = true
        onEvent(event)
      })
      finish(ended ? { kind: "ended" } : { kind: "dropped" })
    }
    xhr.onerror = () => finish(ended ? { kind: "ended" } : { kind: "dropped" })
    xhr.ontimeout = () => finish({ kind: "dropped" })
    xhr.send(body)
  })
}
