import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { verifyMarketingOptOutToken } from "@/lib/marketing/opt-out"

type VerifiedMarketingOptOut = NonNullable<ReturnType<typeof verifyMarketingOptOutToken>>

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

function htmlResponse(params: {
  title: string
  message: string
  status?: number
  confirmation?: {
    token: string
    buttonLabel: string
  }
}) {
  const safeTitle = escapeHtml(params.title)
  const safeMessage = escapeHtml(params.message)
  const confirmation = params.confirmation
    ? `<form method="post" action="/api/marketing/opt-out?token=${encodeURIComponent(params.confirmation.token)}">
        <input type="hidden" name="token" value="${escapeHtml(params.confirmation.token)}" />
        <button type="submit">${escapeHtml(params.confirmation.buttonLabel)}</button>
      </form>`
    : ""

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
      form { margin-top: 24px; }
      button { appearance: none; border: 0; border-radius: 8px; background: #111827; color: white; cursor: pointer; font: inherit; font-weight: 600; padding: 12px 18px; }
      button:hover { background: #1f2937; }
      button:focus-visible { outline: 3px solid #c4b5fd; outline-offset: 2px; }
    </style>
  </head>
  <body>
    <main><section><h1>${safeTitle}</h1><p>${safeMessage}</p>${confirmation}</section></main>
  </body>
</html>`,
    {
      status: params.status || 200,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        "x-robots-tag": "noindex, nofollow",
      },
    }
  )
}

function channelLabel(channel: VerifiedMarketingOptOut["channel"]) {
  if (channel === "EMAIL") return "email marketing"
  if (channel === "SMS") return "SMS marketing"
  return "marketing"
}

async function findOptOutClient(decoded: VerifiedMarketingOptOut) {
  return db.client.findFirst({
    where: {
      id: decoded.clientId,
      studioId: decoded.studioId,
      ...(decoded.email ? { email: { equals: decoded.email, mode: "insensitive" as const } } : {}),
    },
    select: {
      id: true,
      firstName: true,
      marketingEmailOptIn: true,
      marketingSmsOptIn: true,
      studio: {
        select: {
          name: true,
        },
      },
    },
  })
}

function isAlreadyOptedOut(
  channel: VerifiedMarketingOptOut["channel"],
  client: { marketingEmailOptIn: boolean; marketingSmsOptIn: boolean }
) {
  if (channel === "EMAIL") return !client.marketingEmailOptIn
  if (channel === "SMS") return !client.marketingSmsOptIn
  return !client.marketingEmailOptIn && !client.marketingSmsOptIn
}

async function tokenFromPostRequest(request: NextRequest) {
  const queryToken = request.nextUrl.searchParams.get("token")
  if (queryToken) return queryToken

  const contentType = request.headers.get("content-type") || ""
  if (!contentType.includes("application/x-www-form-urlencoded") && !contentType.includes("multipart/form-data")) {
    return null
  }

  try {
    const formData = await request.formData()
    const formToken = formData.get("token")
    return typeof formToken === "string" ? formToken : null
  } catch {
    return null
  }
}

export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get("token")
  const decoded = verifyMarketingOptOutToken(token)

  if (!decoded || !token) {
    return htmlResponse({
      title: "Link expired",
      message: "This opt-out link is invalid or expired. Please contact the studio to update your preferences.",
      status: 400,
    })
  }

  const client = await findOptOutClient(decoded)
  if (!client) {
    return htmlResponse({
      title: "Preferences not found",
      message: "We could not find the matching client record for this opt-out link.",
      status: 404,
    })
  }

  const label = channelLabel(decoded.channel)
  if (isAlreadyOptedOut(decoded.channel, client)) {
    return htmlResponse({
      title: "Already opted out",
      message: `${client.firstName}, you are already opted out of ${label} from ${client.studio.name}.`,
    })
  }

  return htmlResponse({
    title: "Confirm your opt-out",
    message: `${client.firstName}, confirm that you no longer want to receive ${label} from ${client.studio.name}.`,
    confirmation: {
      token,
      buttonLabel: `Opt out of ${label}`,
    },
  })
}

export async function POST(request: NextRequest) {
  const token = await tokenFromPostRequest(request)
  const decoded = verifyMarketingOptOutToken(token)

  if (!decoded) {
    return htmlResponse({
      title: "Link expired",
      message: "This opt-out link is invalid or expired. Please contact the studio to update your preferences.",
      status: 400,
    })
  }

  const client = await findOptOutClient(decoded)
  if (!client) {
    return htmlResponse({
      title: "Preferences not found",
      message: "We could not find the matching client record for this opt-out link.",
      status: 404,
    })
  }

  const alreadyOptedOut = isAlreadyOptedOut(decoded.channel, client)
  if (!alreadyOptedOut) {
    await db.client.update({
      where: { id: client.id },
      data: {
        ...(decoded.channel === "EMAIL" || decoded.channel === "ALL" ? { marketingEmailOptIn: false } : {}),
        ...(decoded.channel === "SMS" || decoded.channel === "ALL" ? { marketingSmsOptIn: false } : {}),
        marketingConsentSource: "OPT_OUT_LINK",
        marketingConsentUpdatedAt: new Date(),
      },
    })
  }

  const label = channelLabel(decoded.channel)
  return htmlResponse({
    title: alreadyOptedOut ? "Already opted out" : "You are opted out",
    message: `${client.firstName}, you will no longer receive ${label} from ${client.studio.name}.`,
  })
}
