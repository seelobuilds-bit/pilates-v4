import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { requireOwnerStudioAccess } from "@/lib/owner-auth"
import { isDemoStudioId } from "@/lib/demo-studio"
import { normalizeHexColor } from "@/lib/brand-color"
import { isStudioFeatureOn } from "@/lib/studio-features/store"
import { buildStudioPageBranding } from "@/components/booking/studio-page-branding"

// Settings > Branding > "Booking page look": the second colour and background colour of the
// studio's customer web pages. Only while CURRENT has switched on the studio's own look
// (`booking.studioBranding`); otherwise GET says it is off and PUT changes nothing.
// Stored with the studio's brand (StudioBrandingConfig), which the phone apps read too.

async function currentLook(studioId: string) {
  const [enabled, studio, brandingConfig] = await Promise.all([
    isStudioFeatureOn(studioId, "booking.studioBranding"),
    db.studio.findUnique({ where: { id: studioId }, select: { primaryColor: true } }),
    db.studioBrandingConfig.findUnique({
      where: { studioId },
      select: { primaryColorStrong: true, canvasColor: true, surfaceColor: true },
    }),
  ])
  const secondaryColor = normalizeHexColor(brandingConfig?.primaryColorStrong)
  const backgroundColor = normalizeHexColor(brandingConfig?.canvasColor)
  const used = buildStudioPageBranding({
    primaryColor: studio?.primaryColor,
    secondaryColor,
    backgroundColor,
    surfaceColor: brandingConfig?.surfaceColor,
  }).palette
  return {
    enabled,
    secondaryColor,
    backgroundColor,
    // What the pages actually use after the readability checks, so the form can say when a colour
    // was made lighter or darker.
    used,
  }
}

export async function GET() {
  const auth = await requireOwnerStudioAccess()
  if ("error" in auth) return auth.error
  return NextResponse.json(await currentLook(auth.studioId), { headers: { "Cache-Control": "no-store, max-age=0" } })
}

function readColour(value: unknown): { ok: true; value: string | null | undefined } | { ok: false } {
  if (value === undefined) return { ok: true, value: undefined }
  if (value === null || value === "") return { ok: true, value: null }
  const normalized = normalizeHexColor(String(value))
  return normalized ? { ok: true, value: normalized } : { ok: false }
}

export async function PUT(request: NextRequest) {
  const auth = await requireOwnerStudioAccess()
  if ("error" in auth) return auth.error
  if (await isDemoStudioId(auth.studioId)) {
    return NextResponse.json({ error: "The demo studio can't change its look." }, { status: 403 })
  }
  if (!(await isStudioFeatureOn(auth.studioId, "booking.studioBranding"))) {
    return NextResponse.json({ error: "Your booking page look isn't switched on yet. Ask CURRENT to turn it on." }, { status: 409 })
  }

  const body = await request.json().catch(() => null)
  const secondary = readColour(body?.secondaryColor)
  const background = readColour(body?.backgroundColor)
  if (!secondary.ok || !background.ok) {
    return NextResponse.json({ error: "Colours must look like #40644C." }, { status: 400 })
  }

  const data = {
    ...(secondary.value !== undefined && { primaryColorStrong: secondary.value }),
    ...(background.value !== undefined && { canvasColor: background.value }),
  }
  if (Object.keys(data).length > 0) {
    await db.studioBrandingConfig.upsert({
      where: { studioId: auth.studioId },
      create: { studioId: auth.studioId, ...data },
      update: data,
    })
  }
  return NextResponse.json(await currentLook(auth.studioId))
}
