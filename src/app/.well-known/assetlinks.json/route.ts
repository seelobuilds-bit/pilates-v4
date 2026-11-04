import { NextResponse } from "next/server"
import { buildAndroidAssetLinks } from "@/lib/app-links"

// Android phones read this file to check that a studio app may open thecurrent.app links, so a
// scanned QR code opens the app when it is installed. See src/lib/app-links.ts.

export const dynamic = "force-static"

export function GET() {
  return NextResponse.json(buildAndroidAssetLinks(), {
    headers: { "content-type": "application/json", "cache-control": "public, max-age=3600" },
  })
}
