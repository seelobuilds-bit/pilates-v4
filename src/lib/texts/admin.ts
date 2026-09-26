import { db } from "@/lib/db"
import { getStudioFeatures } from "@/lib/studio-features/store"
import { loadStudioTextAccountForAdmin, recordTestTextResult, textWebhookUrl, validateTestTextNumber } from "./account"
import { textCredentialStorageReady } from "./credentials"
import {
  COUNTED_TEXT_STATUSES,
  TEXT_KINDS,
  TEXT_KIND_LABELS,
  TEXT_SKIP_LABELS,
  nextTextMonthStart,
  testTextVerifiesAccount,
  textMonthStart,
  type TextKind,
  type TextSkipReason,
} from "./logic"
import { maskTextNumber } from "./phone-numbers"
import { TEXT_NOT_SENT_MESSAGES, sendStudioText } from "./send"
import { resolveTextTransportMode } from "./transport"
import { TEXT_TEST_WORDING, renderTextTemplate } from "./wording"

// The Text messages box on CURRENT admin's Communications tab.

export async function loadStudioTextMonth(studioId: string, now = new Date()) {
  const from = textMonthStart(now)
  const rows = await db.studioTextMessage.groupBy({
    by: ["kind", "status", "skipReason"],
    where: { studioId, direction: "OUTBOUND", createdAt: { gte: from, lt: nextTextMonthStart(now) } },
    _count: { _all: true },
    _sum: { segments: true },
  })
  const counted = new Set<string>(COUNTED_TEXT_STATUSES)
  const byKind = Object.fromEntries(TEXT_KINDS.map((kind) => [kind, 0])) as Record<TextKind, number>
  const skipped: Partial<Record<TextSkipReason, number>> = {}
  let sent = 0
  let parts = 0
  let delivered = 0
  let failed = 0
  for (const row of rows) {
    const count = row._count._all
    if (counted.has(row.status)) {
      sent += count
      parts += row._sum.segments ?? 0
      if (row.kind in byKind) byKind[row.kind as TextKind] += count
      if (row.status === "DELIVERED") delivered += count
      if (row.status === "UNDELIVERED") failed += count
    } else if (row.status === "FAILED") {
      failed += count
    } else if (row.status === "SKIPPED" && row.skipReason) {
      const reason = row.skipReason as TextSkipReason
      skipped[reason] = (skipped[reason] ?? 0) + count
    }
  }
  return {
    month: from.toISOString(),
    sent,
    parts,
    delivered,
    failed,
    byKind: TEXT_KINDS.filter((kind) => byKind[kind] > 0).map((kind) => ({ kind, label: TEXT_KIND_LABELS[kind], count: byKind[kind] })),
    skipped: Object.entries(skipped).map(([reason, count]) => ({ reason, label: TEXT_SKIP_LABELS[reason as TextSkipReason] ?? reason, count })),
  }
}

export async function loadStudioTextsAdminView(studioId: string) {
  const [account, features, month] = await Promise.all([
    loadStudioTextAccountForAdmin(studioId),
    getStudioFeatures(studioId),
    loadStudioTextMonth(studioId),
  ])
  return {
    account,
    month,
    switches: {
      enabled: features["texts.enabled"] === true,
      bookingConfirmations: features["texts.bookingConfirmations"] === true,
      classReminders: features["texts.classReminders"] === true,
      reminderHoursBefore: Number(features["texts.reminderHoursBefore"]),
      waitlistSpots: features["texts.waitlistSpots"] === true,
      classCancelled: features["texts.classCancelled"] === true,
      marketing: features["texts.marketing"] === true,
    },
    inboundUrl: textWebhookUrl("inbound", studioId),
    liveSending: resolveTextTransportMode() === "live",
    secureStorageReady: textCredentialStorageReady(),
  }
}

export async function sendStudioTestText(studioId: string, rawTo: string) {
  const to = validateTestTextNumber(rawTo)
  const studio = await db.studio.findUnique({ where: { id: studioId }, select: { name: true } })
  const result = await sendStudioText({
    studioId,
    kind: "TEST",
    to,
    body: renderTextTemplate(TEXT_TEST_WORDING, { studioName: studio?.name || "your studio" }),
  })
  if (result.outcome === "not_sent") return { ok: false as const, error: result.message }
  if (result.outcome === "sent") {
    await recordTestTextResult(studioId, {
      to,
      ok: true,
      verifies: testTextVerifiesAccount({ ok: true, logOnly: result.logOnly }),
      sid: result.providerSid,
      status: result.logOnly ? "logged" : "sent",
    })
    return { ok: true as const, to: maskTextNumber(to), logOnly: result.logOnly }
  }
  const error =
    result.outcome === "failed"
      ? result.error
      : result.outcome === "skipped"
        ? TEXT_SKIP_LABELS[result.reason]
        : TEXT_NOT_SENT_MESSAGES.empty_text
  await recordTestTextResult(studioId, { to, ok: false, verifies: false, error })
  return { ok: false as const, error }
}
