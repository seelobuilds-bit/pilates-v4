import {
  AI_RECEIPT_SCHEMA,
  type AiReceiptReading,
  buildAiReceiptPrompt,
  decideReceipt,
  parseAiReceiptReply,
  RECEIPT_AI_IMAGE_MAX_BYTES,
  RECEIPT_AI_IMAGE_TYPES,
  readExifPhotoDate,
  type ReceiptDecision,
} from "./receipt-logic"

// Reads a receipt: the AI (Anthropic Messages API, plain fetch) when ANTHROPIC_API_KEY is set,
// else / as well the photo's own EXIF date. Never logs the file or the AI's reply, only statuses.

const ANTHROPIC_URL = "https://api.anthropic.com/v1/messages"
const DEFAULT_MODEL = "claude-sonnet-5-5"
const AI_TIMEOUT_MS = 20_000

export type AiAttempt =
  | { status: "read"; reading: AiReceiptReading; model: string }
  | { status: "skipped"; reason: "no_key" | "file_type" | "too_big" }
  | { status: "failed"; reason: string }

type AiFile = { bytes: Uint8Array; mimeType: string }

function aiContentBlock(file: AiFile) {
  const data = Buffer.from(file.bytes).toString("base64")
  if (file.mimeType === "application/pdf") {
    return { type: "document", source: { type: "base64", media_type: "application/pdf", data } }
  }
  return { type: "image", source: { type: "base64", media_type: file.mimeType, data } }
}

// If the model declines a receipt on safety grounds, the API retries it on another model itself.
const FALLBACK_BETA = "server-side-fallback-2026-07-01"

async function callAnthropic(body: Record<string, unknown>, apiKey: string, signal: AbortSignal, beta?: string) {
  return fetch(ANTHROPIC_URL, {
    method: "POST",
    headers: {
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
      ...(beta ? { "anthropic-beta": beta } : {}),
    },
    body: JSON.stringify(body),
    signal,
  })
}

/** Ask the AI to read one receipt. `file` is what the AI sees (it may be a smaller copy of a photo). */
export async function readReceiptWithAi(file: AiFile, today: string): Promise<AiAttempt> {
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim()
  if (!apiKey) return { status: "skipped", reason: "no_key" }
  if (file.mimeType !== "application/pdf" && !RECEIPT_AI_IMAGE_TYPES.has(file.mimeType)) return { status: "skipped", reason: "file_type" }
  if (file.mimeType !== "application/pdf" && file.bytes.length > RECEIPT_AI_IMAGE_MAX_BYTES) return { status: "skipped", reason: "too_big" }

  const model = process.env.ACCOUNTANCY_RECEIPT_MODEL?.trim() || DEFAULT_MODEL
  const request = {
    model,
    // Room for the model's own thinking plus the short JSON reply.
    max_tokens: 4000,
    messages: [{ role: "user", content: [aiContentBlock(file), { type: "text", text: buildAiReceiptPrompt(today) }] }],
  }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), AI_TIMEOUT_MS)
  try {
    let response = await callAnthropic(
      {
        ...request,
        fallbacks: "default",
        output_config: { effort: "low", format: { type: "json_schema", schema: AI_RECEIPT_SCHEMA } },
      },
      apiKey,
      controller.signal,
      FALLBACK_BETA
    )
    // A model that doesn't take structured output, effort or fallbacks (e.g. a custom
    // ACCOUNTANCY_RECEIPT_MODEL): ask again with the prompt alone; the reply is checked just as hard.
    if (response.status === 400) {
      const error = await response.text().catch(() => "")
      if (/output_config|format|effort|schema|fallback|beta/i.test(error)) response = await callAnthropic(request, apiKey, controller.signal)
      else return { status: "failed", reason: "http_400" }
    }
    if (!response.ok) {
      console.warn(`[accountancy] receipt reading failed (AI ${response.status})`)
      return { status: "failed", reason: `http_${response.status}` }
    }
    const reply = (await response.json().catch(() => null)) as {
      stop_reason?: string
      content?: Array<{ type?: string; text?: string }>
    } | null
    if (!reply || reply.stop_reason === "refusal" || reply.stop_reason === "max_tokens") {
      return { status: "failed", reason: reply?.stop_reason ?? "bad_reply" }
    }
    const text = (reply.content ?? []).filter((block) => block.type === "text").map((block) => block.text ?? "").join("")
    const reading = parseAiReceiptReply(text, today)
    if (!reading) return { status: "failed", reason: "bad_json" }
    return { status: "read", reading, model }
  } catch (error) {
    const reason = controller.signal.aborted ? "timeout" : "network"
    console.warn(`[accountancy] receipt reading failed (${reason}${error instanceof Error && !controller.signal.aborted ? `: ${error.name}` : ""})`)
    return { status: "failed", reason }
  } finally {
    clearTimeout(timer)
  }
}

export type ReceiptReadResult = ReceiptDecision & {
  details: { problems: ReceiptDecision["problems"]; ai: string; aiModel?: string; aiIgnored?: string[]; photoDate: string | null }
}

/**
 * Read a freshly uploaded receipt.
 * `readingCopy` is an optional smaller JPEG the phone made of a photo, for the AI only: it is how
 * big photos (over the AI's size limit) and iPhone HEIC photos (which the AI can't open) get read.
 */
export async function readReceipt(input: {
  bytes: Uint8Array
  mimeType: string
  readingCopy?: Uint8Array | null
  today: string
  uploadDate: string
  businessCurrencies: readonly string[]
}): Promise<ReceiptReadResult> {
  const aiFile =
    input.readingCopy && input.mimeType.startsWith("image/")
      ? { bytes: input.readingCopy, mimeType: "image/jpeg" }
      : { bytes: input.bytes, mimeType: input.mimeType }
  const ai = await readReceiptWithAi(aiFile, input.today)
  const photoDate = input.mimeType === "image/jpeg" ? readExifPhotoDate(input.bytes) : null
  const decision = decideReceipt({
    ai: ai.status === "read" ? ai.reading : null,
    aiFailed: ai.status === "failed",
    photoDate,
    uploadDate: input.uploadDate,
    today: input.today,
    businessCurrencies: input.businessCurrencies,
  })
  // HEIC and other files the AI can't look at always get a look from the owner.
  if (ai.status === "skipped" && ai.reason === "file_type" && decision.readStatus === "READ") {
    decision.readStatus = "NEEDS_CHECK"
  }
  return {
    ...decision,
    details: {
      problems: decision.problems,
      ai: ai.status === "read" ? "read" : ai.status === "skipped" ? `skipped:${ai.reason}` : `failed:${ai.reason}`,
      ...(ai.status === "read" ? { aiModel: ai.model, aiIgnored: ai.reading.ignored } : {}),
      photoDate,
    },
  }
}
