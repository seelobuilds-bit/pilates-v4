import { NextResponse } from "next/server"
import { buildAppleAppSiteAssociation } from "@/lib/app-links"

// iPhones read this file (through Apple's servers) to learn which studio app may open which links,
// so a scanned QR code opens the app when it is installed. It must be JSON, at this exact address,
// with no redirect. See src/lib/app-links.ts.

export const dynamic = "force-static"

export function GET() {
  return NextResponse.json(buildAppleAppSiteAssociation(), {
    headers: { "content-type": "application/json", "cache-control": "public, max-age=3600" },
  })
}
