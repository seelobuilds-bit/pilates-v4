import { NextResponse } from "next/server"
import { verifySignedFormEvidenceInput } from "@/lib/form-evidence"
import { buildPublicRateLimitKey, checkPublicRateLimit, isSameOriginPost } from "@/lib/public-request-security"

const JSON_HEADERS = {
  "Cache-Control": "no-store, max-age=0",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, noarchive",
}

export async function POST(request: Request) {
  try {
    if (!isSameOriginPost(request)) {
      return NextResponse.json(
        { error: "Cross-origin evidence verification requests are not allowed." },
        { status: 403, headers: JSON_HEADERS }
      )
    }
    const rateLimit = checkPublicRateLimit({
      key: buildPublicRateLimitKey("form-evidence-verify", request),
      limit: 30,
      windowMs: 60_000,
    })
    if (!rateLimit.allowed) {
      return NextResponse.json(
        { error: "Too many evidence verification requests. Try again shortly." },
        {
          status: 429,
          headers: {
            ...JSON_HEADERS,
            "Retry-After": String(rateLimit.retryAfterSeconds),
          },
        }
      )
    }

    const body = await request.json().catch(() => null)
    if (!body || typeof body !== "object") {
      return NextResponse.json(
        { error: "Provide exported signed form evidence JSON to verify." },
        { status: 400, headers: JSON_HEADERS }
      )
    }

    const result = verifySignedFormEvidenceInput(body)
    if (!result.verification.expectedHash) {
      return NextResponse.json(
        { error: "Missing expected evidence hash.", verification: result.verification },
        { status: 400, headers: JSON_HEADERS }
      )
    }

    return NextResponse.json(
      {
        ok: result.verification.verified,
        verification: result.verification,
      },
      {
        status: result.verification.verified ? 200 : 422,
        headers: JSON_HEADERS,
      }
    )
  } catch (error) {
    console.error("Failed to verify signed form evidence:", error)
    return NextResponse.json(
      { error: "Failed to verify signed evidence." },
      { status: 500, headers: JSON_HEADERS }
    )
  }
}
