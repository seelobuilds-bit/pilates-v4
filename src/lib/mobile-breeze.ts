import { after, NextResponse } from "next/server"
import { sendMobilePushNotification } from "@/lib/mobile-push"
import { resolveMobileOwnerSession, runAsMobileOwner } from "@/lib/mobile-owner-session"

// Breeze in the owner's phone app. Every /api/mobile/breeze route checks the owner's app login,
// then runs Breeze's own dashboard route as that owner (mobile-owner-session.ts). So the app gets
// exactly what the web panel gets: the same switch, studio wall, limits and Approve rules.

export const MOBILE_BREEZE_NO_STORE = { "Cache-Control": "private, no-store" } as const

export const BREEZE_FINISHED_PUSH_TYPE = "breeze_finished"

type OwnerIds = { studioId: string; userId: string }

export async function asMobileBreezeOwner(request: Request, work: (owner: OwnerIds) => Promise<Response>): Promise<Response> {
  const check = await resolveMobileOwnerSession(request.headers.get("authorization"))
  if (!check.ok) {
    return NextResponse.json({ error: check.status === 403 ? "Breeze is for the studio owner." : "Unauthorized" }, { status: check.status, headers: MOBILE_BREEZE_NO_STORE })
  }
  return runAsMobileOwner(check.session, () => work({ studioId: check.studioId, userId: check.userId }))
}

/** The app's address for a file Breeze made (the web panel's address, moved under /api/mobile/breeze). */
export function mobileBreezeFileUrl(url: string) {
  return url.startsWith("/api/studio/assistant/reports/") ? url.replace("/api/studio/assistant/", "/api/mobile/breeze/") : url
}

export function breezeFinishedPush(question: string) {
  const short = question.replace(/\s+/g, " ").trim()
  return {
    title: "Breeze has finished",
    body: short.length > 70 ? `“${short.slice(0, 67)}…” is ready to read.` : `“${short}” is ready to read.`,
  }
}

/**
 * Passes Breeze's answer through to the app line by line (one JSON object per line, as on the
 * web), moving file links to the app's addresses. If the app stops listening (the owner left
 * the chat or put the phone away), the job carries on as it does on the web, and when it ends
 * the owner gets a "Breeze has finished" notification that opens that chat.
 */
export function relayBreezeAnswer(source: Response, owner: OwnerIds, conversationId: string, question: string): Response {
  if (!source.body || !(source.headers.get("content-type") || "").includes("ndjson")) return source
  const reader = source.body.getReader()
  const decoder = new TextDecoder()
  const encoder = new TextEncoder()
  let listening = true
  let finished = false
  let notified: () => void = () => undefined
  const notifyDone = new Promise<void>((resolve) => {
    notified = resolve
  })
  after(() => notifyDone)

  const forward = (controller: ReadableStreamDefaultController<Uint8Array>, line: string) => {
    if (!line.trim()) return
    let out = line
    try {
      const event = JSON.parse(line) as { t?: string; status?: string; file?: { url?: string } }
      if (event.t === "file" && event.file?.url) {
        event.file.url = mobileBreezeFileUrl(event.file.url)
        out = JSON.stringify(event)
      }
      if (event.t === "done" && event.status !== "LIMIT") finished = true
    } catch {
      // Not ours to judge: pass it on as it came.
    }
    if (!listening) return
    try {
      controller.enqueue(encoder.encode(`${out}\n`))
    } catch {
      listening = false
    }
  }

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let buffer = ""
      try {
        for (;;) {
          const { value, done } = await reader.read()
          if (done) break
          buffer += decoder.decode(value, { stream: true })
          let newline = buffer.indexOf("\n")
          while (newline >= 0) {
            forward(controller, buffer.slice(0, newline))
            buffer = buffer.slice(newline + 1)
            newline = buffer.indexOf("\n")
          }
        }
        forward(controller, buffer)
      } catch {
        // The job records its own result; nothing more to pass on.
      } finally {
        if (listening) {
          try {
            controller.close()
          } catch {
            listening = false
          }
        }
        if (!listening && finished) {
          const push = breezeFinishedPush(question)
          await sendMobilePushNotification({
            studioId: owner.studioId,
            userIds: [owner.userId],
            roles: ["OWNER"],
            title: push.title,
            body: push.body,
            data: { type: BREEZE_FINISHED_PUSH_TYPE, conversationId },
            waitForIphones: true,
          }).catch((error) => console.error("[breeze] finished notification failed", error instanceof Error ? error.message : error))
        }
        notified()
      }
    },
    cancel() {
      // The app went away: keep reading so the job's last line is seen, then notify.
      listening = false
    },
  })

  return new Response(stream, { status: source.status, headers: source.headers })
}

const REPORT_REASONS: Record<string, string> = {
  wrong: "It's wrong",
  offensive: "It's offensive",
  unsafe: "It's harmful or unsafe",
  other: "Something else",
}

/** The support message the CURRENT team sees when an owner reports a Breeze answer. */
export function breezeReportMessage(input: { reason: string; note?: string; question: string; answer: string; runId: string }) {
  const answer = input.answer.length > 3000 ? `${input.answer.slice(0, 3000)}…` : input.answer
  return [
    `Breeze answer reported from the app: ${REPORT_REASONS[input.reason] ?? input.reason}.`,
    input.note ? `Owner's note: ${input.note}` : null,
    `Question: ${input.question}`,
    `Answer: ${answer || "(no text)"}`,
    `Run: ${input.runId}`,
  ]
    .filter(Boolean)
    .join("\n\n")
}
