import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import { db } from "@/lib/db"
import { resolveMobileOwnerSession } from "@/lib/mobile-owner-session"
import { MOBILE_BREEZE_NO_STORE, breezeReportMessage } from "@/lib/mobile-breeze"

export const dynamic = "force-dynamic"

const Body = z.object({
  runId: z.string().regex(/^[a-z0-9]{10,40}$/),
  reason: z.enum(["wrong", "offensive", "unsafe", "other"]),
  note: z.string().trim().max(1000).optional(),
})

// POST: the owner flags one of Breeze's answers. It goes to the CURRENT team's support inbox
// (with the question and answer), so a person looks at it and Breeze can be improved.
export async function POST(request: NextRequest) {
  const check = await resolveMobileOwnerSession(request.headers.get("authorization"))
  if (!check.ok) return NextResponse.json({ error: "Unauthorized" }, { status: check.status, headers: MOBILE_BREEZE_NO_STORE })
  const parsed = Body.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "That didn't work. Please try again." }, { status: 400, headers: MOBILE_BREEZE_NO_STORE })
  const { runId, reason, note } = parsed.data
  const run = await db.studioAssistantRun
    .findFirst({ where: { id: runId, studioId: check.studioId, userId: check.userId }, select: { id: true, question: true, answer: true } })
    .catch(() => null)
  if (!run) return NextResponse.json({ error: "That answer can't be found." }, { status: 404, headers: MOBILE_BREEZE_NO_STORE })
  const name = [check.session.user.firstName, check.session.user.lastName].filter(Boolean).join(" ") || "Studio owner"
  await db.supportConversation.create({
    data: {
      subject: "Breeze answer reported",
      category: "breeze_report",
      tags: ["breeze", `breeze:${reason}`],
      priority: reason === "offensive" || reason === "unsafe" ? "HIGH" : "MEDIUM",
      studioId: check.studioId,
      userId: check.userId,
      unreadByHQ: true,
      messages: {
        create: {
          content: breezeReportMessage({ reason, note, question: run.question, answer: run.answer ?? "", runId: run.id }),
          senderType: "user",
          senderId: check.userId,
          senderName: name,
        },
      },
    },
  })
  return NextResponse.json({ ok: true }, { headers: MOBILE_BREEZE_NO_STORE })
}
