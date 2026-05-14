import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { verifyMarketingOptOutToken } from "@/lib/marketing/opt-out"

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

function htmlResponse(title: string, message: string, status = 200) {
  const safeTitle = escapeHtml(title)
  const safeMessage = escapeHtml(message)

  return new NextResponse(
    `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${safeTitle}</title>
    <style>
      body { margin: 0; font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #f8fafc; color: #111827; }
      main { min-height: 100vh; display: grid; place-items: center; padding: 24px; }
      section { width: 100%; max-width: 520px; border: 1px solid #e5e7eb; border-radius: 8px; background: white; padding: 28px; box-shadow: 0 12px 30px rgba(15, 23, 42, 0.08); }
      h1 { margin: 0 0 10px; font-size: 24px; line-height: 1.2; }
      p { margin: 0; color: #4b5563; line-height: 1.6; }
    </style>
  </head>
  <body>
    <main><section><h1>${safeTitle}</h1><p>${safeMessage}</p></section></main>
  </body>
</html>`,
    {
      status,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
      },
    }
  )
}

export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get("token")
  const decoded = verifyMarketingOptOutToken(token)

  if (!decoded) {
    return htmlResponse("Link expired", "This opt-out link is invalid or expired. Please contact the studio to update your preferences.", 400)
  }

  const client = await db.client.findFirst({
    where: {
      id: decoded.clientId,
      studioId: decoded.studioId,
      ...(decoded.email ? { email: { equals: decoded.email, mode: "insensitive" } } : {}),
    },
    select: {
      id: true,
      firstName: true,
      studio: {
        select: {
          name: true,
        },
      },
    },
  })

  if (!client) {
    return htmlResponse("Preferences not found", "We could not find the matching client record for this opt-out link.", 404)
  }

  await db.client.update({
    where: { id: client.id },
    data: {
      ...(decoded.channel === "EMAIL" || decoded.channel === "ALL" ? { marketingEmailOptIn: false } : {}),
      ...(decoded.channel === "SMS" || decoded.channel === "ALL" ? { marketingSmsOptIn: false } : {}),
      marketingConsentSource: "CLIENT_PROFILE",
      marketingConsentUpdatedAt: new Date(),
    },
  })

  const channelLabel =
    decoded.channel === "EMAIL"
      ? "email marketing"
      : decoded.channel === "SMS"
        ? "SMS marketing"
        : "marketing"

  return htmlResponse(
    "You are opted out",
    `${client.firstName}, you will no longer receive ${channelLabel} from ${client.studio.name}.`
  )
}
