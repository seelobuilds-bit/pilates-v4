import { NextResponse } from "next/server"
import { verifySignedFormEvidenceInput } from "@/lib/form-evidence"

const JSON_HEADERS = {
  "Cache-Control": "no-store, max-age=0",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, noarchive",
}

export async function POST(request: Request) {
  try {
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
