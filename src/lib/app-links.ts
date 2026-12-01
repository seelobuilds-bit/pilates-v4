import { getAppBaseUrl } from "./studio-links"

// Links that open a studio's own phone app instead of the website (iPhone "Universal Links" and
// Android "App Links"). Both studios' apps share one web address, so each app only claims links
// that carry its own studio in the path: "/reformed/q/..." opens the Reformed app and
// "/riverflow/q/..." opens the Riverflow app. Anyone without the app gets the website as before.
//
// The phones check two small files on the website before they trust an app with a link:
//   /.well-known/apple-app-site-association (iPhone)  and  /.well-known/assetlinks.json (Android).
// Both are built from the list below. No database access here, so it can be tested on its own.

/** The address printed in QR codes and claimed by the apps. The bare domain only redirects here. */
export const APP_LINK_HOST = "www.thecurrent.app"

export type StudioPhoneApp = {
  /** The studio's address on the platform (thecurrent.app/{subdomain}). */
  subdomain: string
  /** Apple Team ID + bundle id, as Apple wants it in the association file. */
  iosAppId: string
  androidPackage: string
  /**
   * SHA-256 fingerprints of the certificates the Android app is signed with. Google re-signs apps
   * downloaded from Google Play with its own "app signing key", so that one MUST be here for
   * links to open the Play Store app. The upload key (EAS) is here too so test builds work.
   */
  androidSha256: string[]
}

const APPLE_TEAM_ID = "QD4897N7DH"

// Kept so a new studio app can be listed before its Google Play signing key is known: the
// placeholder is never published. Read the real one with the Play Developer API
// (GET applications/{package}/generatedApks/{versionCode} -> certificateSha256Hash) or from
// Play Console > the app > Test and release > App integrity > App signing.
export const PLAY_APP_SIGNING_KEY_MISSING = "PLAY_APP_SIGNING_SHA256_MISSING"

export const STUDIO_PHONE_APPS: readonly StudioPhoneApp[] = [
  {
    subdomain: "reformed",
    iosAppId: `${APPLE_TEAM_ID}.com.reformedpilates.app`,
    androidPackage: "com.reformedpilates.app",
    androidSha256: [
      // Google Play app signing key, read 1 Dec 2026 from the Play Developer API (generatedApks, code 10).
      "E8:A2:67:7A:FD:65:8D:AB:B7:7E:04:83:4C:E4:5E:BA:30:FB:49:BC:5D:A7:E1:31:C2:7A:3A:04:3C:B6:87:6C",
      // Upload key (EAS project seelo/current-reformed), read from the 29 Oct 2026 release bundle.
      "4B:ED:9A:EF:58:B6:F0:00:E3:5F:0A:95:0C:EC:19:8F:85:7A:9E:BF:CC:C5:BF:27:04:59:79:6B:0D:2A:4F:E8",
    ],
  },
  {
    subdomain: "riverflow",
    iosAppId: `${APPLE_TEAM_ID}.com.riverflowpilates.app`,
    androidPackage: "com.riverflowpilates.app",
    androidSha256: [
      // Google Play app signing key, read 1 Dec 2026 from the Play Developer API (generatedApks, codes 10 and 15).
      "36:8B:3F:E0:53:CE:A5:46:8C:9E:45:81:18:AA:45:58:15:2E:CA:BC:D1:5F:90:AE:0F:7D:3D:52:B5:F2:CF:59",
      // Upload key (EAS project seelo/current-riverflow), read from the 29 Oct 2026 release bundle.
      "C7:92:8B:E6:7F:8D:21:26:19:3C:9D:22:01:B9:39:5B:10:7C:20:F5:CE:35:9B:D6:AE:A2:C8:AF:8C:5E:52:04",
    ],
  },
]

const SHA256_FINGERPRINT = /^[0-9A-F]{2}(?::[0-9A-F]{2}){31}$/

/** The path inside a QR code for one studio: /{subdomain}/q/{shortCode}. */
export function studioQrLinkPath(subdomain: string, shortCode: string) {
  return `/${encodeURIComponent(subdomain)}/q/${encodeURIComponent(shortCode)}`
}

/** Paths each app opens. Only QR codes for now: booking page links stay on the website. */
export function appLinkPathPatterns(subdomain: string) {
  return [`/${subdomain}/q/*`]
}

/**
 * The web address links are built on. The bare thecurrent.app only redirects to www, and phones
 * refuse app links behind a redirect, so links for printing always use www on the live site.
 * Other addresses (staging, previews, local) are left alone.
 */
export function appLinkBaseUrl(base = getAppBaseUrl()) {
  try {
    const url = new URL(base)
    if (url.hostname === "thecurrent.app") url.hostname = APP_LINK_HOST
    return url.toString().replace(/\/+$/, "")
  } catch {
    return base
  }
}

/** apple-app-site-association: which iPhone app opens which paths on this website. */
export function buildAppleAppSiteAssociation(apps: readonly StudioPhoneApp[] = STUDIO_PHONE_APPS) {
  return {
    applinks: {
      details: apps.map((app) => ({
        appIDs: [app.iosAppId],
        components: appLinkPathPatterns(app.subdomain).map((path) => ({ "/": path, comment: `${app.subdomain} QR codes` })),
      })),
    },
  }
}

/** assetlinks.json: which Android apps (and signing keys) may open links on this website. */
export function buildAndroidAssetLinks(apps: readonly StudioPhoneApp[] = STUDIO_PHONE_APPS) {
  return apps
    .map((app) => ({ app, fingerprints: app.androidSha256.filter((value) => SHA256_FINGERPRINT.test(value)) }))
    .filter(({ fingerprints }) => fingerprints.length > 0)
    .map(({ app, fingerprints }) => ({
      relation: ["delegate_permission/common.handle_all_urls"],
      target: { namespace: "android_app", package_name: app.androidPackage, sha256_cert_fingerprints: fingerprints },
    }))
}

/** Apps whose Google Play signing key is still missing (shown in the check script and tests). */
export function appsMissingPlaySigningKey(apps: readonly StudioPhoneApp[] = STUDIO_PHONE_APPS) {
  return apps.filter((app) => app.androidSha256.includes(PLAY_APP_SIGNING_KEY_MISSING)).map((app) => app.subdomain)
}
