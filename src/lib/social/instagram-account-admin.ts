import { Prisma, SocialPlatform } from "@prisma/client"
import { db } from "@/lib/db"
import { resolveStoryTransportMode, subscribeAccountToMessages, unsubscribeAccountFromMessages } from "@/lib/instagram-stories/graph"

// Server-side housekeeping for connected Instagram accounts: remembering login ids, turning
// replies (the webhook subscription) on and off, and what Meta's Deauthorize and Data deletion
// callbacks remove. Every Graph call here is best-effort: a failure never blocks the owner.

function isMissingTable(error: unknown) {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false
  if (error.code === "P2021" || error.code === "P2022") return true
  return error.code === "P2010" && (error.meta?.code === "42P01" || error.meta?.code === "42703")
}

/** Real Instagram logins only: accounts made in simulated mode carry a stand-in token. */
export function isUsableInstagramToken(accessToken: string | null | undefined) {
  return Boolean(accessToken) && accessToken !== "mock_token"
}

/** Remembers the other ids Instagram used for this account at login. Skipped until the SQL is run. */
export async function saveInstagramLoginIds(platformUserId: string, loginUserIds: string[] | undefined) {
  const ids = [...new Set((loginUserIds ?? []).map((id) => String(id).trim()).filter((id) => id && id !== platformUserId))]
  for (const loginUserId of ids) {
    try {
      await db.instagramLoginId.upsert({
        where: { loginUserId },
        create: { loginUserId, platformUserId },
        update: { platformUserId },
      })
    } catch (error) {
      if (isMissingTable(error)) return
      console.warn("[instagram-connect] Could not save an Instagram login id", { error: error instanceof Error ? error.message : error })
    }
  }
}

/**
 * Only the production site changes anything in Instagram, like the auto stories. A staging or local
 * copy that connects (or disconnects) the same Instagram account must never switch live replies off.
 */
export function instagramChangesAllowed(env: Record<string, string | undefined> = process.env) {
  return resolveStoryTransportMode(env) === "live"
}

/** Turns on replies: Meta only sends DMs and story replies for accounts subscribed to "messages". */
export async function subscribeInstagramReplies(accessToken: string) {
  if (!instagramChangesAllowed() || !isUsableInstagramToken(accessToken)) return false
  const result = await subscribeAccountToMessages(accessToken)
  return result.ok
}

/** Best-effort: the login itself is removed either way, which also stops CURRENT acting on anything that arrives. */
export async function unsubscribeInstagramReplies(accessToken: string) {
  if (!instagramChangesAllowed() || !isUsableInstagramToken(accessToken)) return false
  const result = await unsubscribeAccountFromMessages(accessToken)
  return result.ok
}

/** Records whether the studio's replies are switched on (the Auto stories settings keep this date). */
export async function setStudioRepliesReady(studioId: string, at: Date | null) {
  try {
    if (at) {
      await db.instagramStorySettings.upsert({ where: { studioId }, create: { studioId, repliesReadyAt: at }, update: { repliesReadyAt: at } })
    } else {
      await db.instagramStorySettings.updateMany({ where: { studioId }, data: { repliesReadyAt: null } })
    }
  } catch (error) {
    if (!isMissingTable(error)) console.warn("[instagram-connect] Could not record the replies state", { studioId })
  }
}

export async function loadStudioRepliesReady(studioIds: string[]) {
  if (studioIds.length === 0) return new Map<string, Date | null>()
  try {
    const rows = await db.instagramStorySettings.findMany({ where: { studioId: { in: studioIds } }, select: { studioId: true, repliesReadyAt: true } })
    return new Map(rows.map((row) => [row.studioId, row.repliesReadyAt]))
  } catch (error) {
    if (isMissingTable(error)) return new Map<string, Date | null>()
    throw error
  }
}

/** Every Instagram connection Meta could mean by this id (professional id, or the id given at login). */
async function findAccountsForMetaUser(metaUserId: string) {
  const platformUserIds = new Set([metaUserId])
  try {
    const mapped = await db.instagramLoginId.findMany({ where: { loginUserId: metaUserId }, select: { platformUserId: true } })
    for (const row of mapped) platformUserIds.add(row.platformUserId)
  } catch (error) {
    if (!isMissingTable(error)) throw error
  }
  const accounts = await db.socialMediaAccount.findMany({
    where: { platform: SocialPlatform.INSTAGRAM, platformUserId: { in: [...platformUserIds] } },
    select: { id: true, platformUserId: true, studioId: true, teacherId: true },
  })
  return { accounts, platformUserIds: [...platformUserIds] }
}

async function clearRepliesFor(accounts: Array<{ studioId: string | null; teacherId: string | null }>) {
  const studioIds = [...new Set(accounts.filter((account) => account.studioId && !account.teacherId).map((account) => account.studioId as string))]
  for (const studioId of studioIds) await setStudioRepliesReady(studioId, null)
}

/**
 * Meta's Deauthorize callback: the person removed CURRENT from their Instagram. Their login is
 * wiped and the connection marked as ended; flows and history stay so a reconnect picks them up.
 */
export async function deauthorizeInstagramUser(metaUserId: string, now = new Date()) {
  const { accounts } = await findAccountsForMetaUser(metaUserId)
  if (accounts.length === 0) return { updated: 0 }
  const result = await db.socialMediaAccount.updateMany({
    where: { id: { in: accounts.map((account) => account.id) } },
    data: { accessToken: "", refreshToken: null, tokenExpiresAt: now, isActive: false },
  })
  await clearRepliesFor(accounts)
  return { updated: result.count }
}

/**
 * Meta's Data deletion callback: remove everything CURRENT stored about this Instagram account.
 * Deleting the connection also removes its automation flows, their history and the DMs CURRENT saved
 * for it (database cascade); tracking links keep working without the account. Story records keep
 * the class details but lose their Instagram ids, and anything this person sent other studios
 * (messages, story replies, flow triggers) under the same id is removed too.
 */
export async function deleteInstagramUserData(metaUserId: string) {
  const { accounts, platformUserIds } = await findAccountsForMetaUser(metaUserId)
  const accountIds = accounts.map((account) => account.id)
  let removed = 0
  if (accountIds.length > 0) {
    await db.instagramStoryPost.updateMany({
      where: { accountId: { in: accountIds } },
      data: { accountId: null, containerId: null, mediaId: null },
    })
    const result = await db.socialMediaAccount.deleteMany({ where: { id: { in: accountIds } } })
    removed = result.count
    await clearRepliesFor(accounts)
  }
  await db.socialMediaMessage.deleteMany({ where: { platform: SocialPlatform.INSTAGRAM, platformUserId: { in: platformUserIds } } })
  await db.socialMediaFlowEvent.deleteMany({ where: { platformUserId: { in: platformUserIds }, flow: { account: { platform: SocialPlatform.INSTAGRAM } } } })
  await db.instagramStoryReply.deleteMany({ where: { platformUserId: { in: platformUserIds } } })
  try {
    await db.instagramLoginId.deleteMany({
      where: { OR: [{ loginUserId: metaUserId }, { platformUserId: { in: platformUserIds } }] },
    })
  } catch (error) {
    if (!isMissingTable(error)) throw error
  }
  return { removed }
}
