import * as SecureStore from "expo-secure-store"
import { mobileConfig } from "@/src/lib/config"
import type { MobileStudioBrandingFoundation } from "@/src/types/mobile"

// The studio's look (logo, colours, name) kept on the phone, so the loading and sign-in screens open in the
// studio's own branding straight away instead of a plain or default look. Only this app's own studio is used.

const BRAND_CACHE_KEY = "current_mobile_brand_v1"

type CachedBrand = {
  subdomain: string
  branding: MobileStudioBrandingFoundation["branding"]
  appDisplayName: string
}

let lastWritten: string | null = null

function belongsHere(subdomain: string | null | undefined) {
  const value = String(subdomain || "").trim().toLowerCase()
  if (!value) return false
  return mobileConfig.allowSubdomainOverride || !mobileConfig.studioSubdomain || value === mobileConfig.studioSubdomain
}

// Phone storage takes small values only (about 2 KB each), and a logo can be stored as a long data link,
// so the remembered look is kept in pieces.
const PIECE = 1800
const MAX_PIECES = 40

async function readPieces() {
  const count = Number(await SecureStore.getItemAsync(`${BRAND_CACHE_KEY}_n`))
  if (!Number.isInteger(count) || count < 1 || count > MAX_PIECES) return null
  const pieces = await Promise.all(Array.from({ length: count }, (_, index) => SecureStore.getItemAsync(`${BRAND_CACHE_KEY}_${index}`)))
  return pieces.every((piece) => typeof piece === "string") ? pieces.join("") : null
}

async function writePieces(raw: string) {
  const pieces = Math.ceil(raw.length / PIECE)
  for (let index = 0; index < pieces; index += 1) {
    await SecureStore.setItemAsync(`${BRAND_CACHE_KEY}_${index}`, raw.slice(index * PIECE, (index + 1) * PIECE))
  }
  await SecureStore.setItemAsync(`${BRAND_CACHE_KEY}_n`, String(pieces))
}

export async function readBrandCache(): Promise<MobileStudioBrandingFoundation | null> {
  try {
    const raw = await readPieces()
    if (!raw) return null
    const cached = JSON.parse(raw) as CachedBrand
    if (!cached?.branding || !belongsHere(cached.subdomain)) return null
    lastWritten = raw
    return {
      branding: cached.branding,
      typography: { displayFontKey: "", bodyFontKey: "", displayFontFamily: "", bodyFontFamily: "", displayFontSourceUrl: null, bodyFontSourceUrl: null },
      app: {
        appDisplayName: cached.appDisplayName,
        supportEmail: null, supportUrl: null, privacyPolicyUrl: null, termsUrl: null, appStoreSubtitle: null, iconUrl: null, splashImageUrl: null,
      },
    } as unknown as MobileStudioBrandingFoundation
  } catch {
    return null
  }
}

/** Remembers the studio's look for next time (only when it changed). */
export function writeBrandCache(foundation: MobileStudioBrandingFoundation | null | undefined, subdomain: string | null | undefined) {
  if (!foundation?.branding || !belongsHere(subdomain)) return
  const value: CachedBrand = {
    subdomain: String(subdomain).trim().toLowerCase(),
    branding: foundation.branding,
    appDisplayName: foundation.app?.appDisplayName || "",
  }
  // A logo too big to keep is left out (the studio's name shows instead until the details arrive).
  const keep = (url: string | null) => (url && url.length <= PIECE * (MAX_PIECES - 4) ? url : null)
  value.branding = { ...value.branding, logoUrl: keep(value.branding.logoUrl), logoInverseUrl: null }
  const raw = JSON.stringify(value)
  if (raw === lastWritten || raw.length > PIECE * MAX_PIECES) return
  lastWritten = raw
  writePieces(raw).catch(() => undefined)
}
