import fs from "node:fs"
import path from "node:path"
import { db } from "../src/lib/db"
import { parseLegacyIssueTracker } from "../src/lib/legacy-issue-tracker-import"

const APPLY = process.argv.includes("--apply")
const TRACKER_PATH = path.join(process.cwd(), "docs", "riverflow-reformed-improvement-plan-2026-08-27.md")
const STUDIO_SUBDOMAINS = {
  riverflow: process.env.RIVERFLOW_ISSUE_STUDIO_SUBDOMAIN || "riverflow",
  reformed: process.env.REFORMED_ISSUE_STUDIO_SUBDOMAIN || "reformed",
} as const

async function main() {
  const markdown = fs.readFileSync(TRACKER_PATH, "utf8")
  const items = parseLegacyIssueTracker(markdown)
  const studios = await db.studio.findMany({
    where: { subdomain: { in: Object.values(STUDIO_SUBDOMAINS) } },
    select: { id: true, name: true, subdomain: true },
  })
  const studiosBySubdomain = new Map(studios.map((studio) => [studio.subdomain, studio]))

  const missingStudios = Object.entries(STUDIO_SUBDOMAINS)
    .filter(([, subdomain]) => !studiosBySubdomain.has(subdomain))
    .map(([studioKey, subdomain]) => `${studioKey} (${subdomain})`)
  if (missingStudios.length) {
    throw new Error(`Studio lookup failed: ${missingStudios.join(", ")}. Override the matching *_ISSUE_STUDIO_SUBDOMAIN environment variable if needed.`)
  }

  let existingCount = 0
  let createCount = 0
  for (const item of items) {
    const subdomain = STUDIO_SUBDOMAINS[item.studioKey]
    const studio = studiosBySubdomain.get(subdomain)!
    const existing = await db.supportConversation.findFirst({
      where: {
        studioId: studio.id,
        tags: { has: item.reference },
      },
      select: { id: true },
    })
    if (existing) {
      existingCount += 1
      continue
    }

    createCount += 1
    if (!APPLY) continue

    await db.supportConversation.create({
      data: {
        studioId: studio.id,
        subject: item.subject,
        category: item.category,
        priority: item.priority,
        status: item.status,
        tags: item.tags,
        unreadByHQ: false,
        unreadByUser: item.status !== "RESOLVED" && item.status !== "CLOSED",
        resolvedAt: item.status === "RESOLVED" || item.status === "CLOSED" ? new Date() : null,
        messages: {
          create: {
            content: item.message,
            senderType: "hq",
            senderId: "legacy-riverflow-reformed-import",
            senderName: "CURRENT tracker import",
            isRead: false,
          },
        },
      },
    })
  }

  console.log(JSON.stringify({
    mode: APPLY ? "apply" : "dry-run",
    parsed: items.length,
    existing: existingCount,
    toCreate: createCount,
    created: APPLY ? createCount : 0,
    studioSubdomains: STUDIO_SUBDOMAINS,
  }, null, 2))
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(async () => {
    await db.$disconnect()
  })
