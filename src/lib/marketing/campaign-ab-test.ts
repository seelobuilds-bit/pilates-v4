// A/B test for email campaigns: a second version (subject, words, offer link). When the campaign
// is queued, the recipients are shuffled and half get each version. Pure, so the builder, the
// API and the queue share the same rules.

export type CampaignVersion = "A" | "B"

export type CampaignAbFields = {
  abTestEnabled: boolean
  variantBSubject: string | null
  variantBBody: string | null
  variantBHtmlBody: string | null
}

type CampaignContent = { subject: string | null; body: string; htmlBody: string | null }

/** An email campaign with a usable version B. */
export function campaignRunsAbTest(campaign: { channel: string } & Partial<CampaignAbFields>) {
  return Boolean(
    campaign.channel === "EMAIL" &&
      campaign.abTestEnabled &&
      campaign.variantBSubject?.trim() &&
      campaign.variantBBody?.trim()
  )
}

/** The subject and message a recipient of this version gets. */
export function campaignVersionContent<T extends CampaignContent & Partial<CampaignAbFields>>(campaign: T, version: CampaignVersion | null): T {
  if (version !== "B") return campaign
  return {
    ...campaign,
    subject: campaign.variantBSubject ?? campaign.subject,
    body: campaign.variantBBody ?? campaign.body,
    htmlBody: campaign.variantBHtmlBody ?? null,
  }
}

/**
 * Reads the A/B fields sent by the builder. Texts have no A/B test. Switched on, version B needs a
 * subject and a message. Returns null fields when the test is off, so an old version B is cleared.
 */
export function parseCampaignAbFields(
  body: Record<string, unknown>,
  channel: string
): { ok: true; fields: CampaignAbFields } | { ok: false; error: string } {
  const enabled = channel === "EMAIL" && body.abTestEnabled === true
  if (!enabled) {
    return { ok: true, fields: { abTestEnabled: false, variantBSubject: null, variantBBody: null, variantBHtmlBody: null } }
  }
  const subject = typeof body.variantBSubject === "string" ? body.variantBSubject.trim() : ""
  const message = typeof body.variantBBody === "string" ? body.variantBBody.trim() : ""
  const html = typeof body.variantBHtmlBody === "string" ? body.variantBHtmlBody.trim() : ""
  if (!subject || !message) {
    return { ok: false, error: "Version B needs a subject and a message, or switch the A/B test off" }
  }
  return { ok: true, fields: { abTestEnabled: true, variantBSubject: subject, variantBBody: message, variantBHtmlBody: html || null } }
}

/**
 * Half the recipients get each version, picked at random (an odd one out gets A). Shuffled with
 * Fisher-Yates so the split doesn't follow sign-up order or names.
 */
export function assignCampaignVersions<T>(items: readonly T[], random: () => number = Math.random): Array<{ item: T; version: CampaignVersion }> {
  const order = items.map((_, index) => index)
  for (let index = order.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1))
    ;[order[index], order[swap]] = [order[swap], order[index]]
  }
  const half = Math.ceil(items.length / 2)
  const versionByIndex = new Map(order.map((itemIndex, position) => [itemIndex, position < half ? "A" : "B"] as const))
  return items.map((item, index) => ({ item, version: versionByIndex.get(index) as CampaignVersion }))
}
