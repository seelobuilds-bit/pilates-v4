import type { ExpoConfig } from "expo/config"

const { resolveAndroidRelease } = require("./scripts/android-release-config.cjs")
const androidRelease = resolveAndroidRelease()

function sanitizeSegment(value: string, fallback: string) {
  const normalized = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")

  return normalized || fallback
}

function nativeIdentifierSegment(value: string, fallback: string) {
  const compact = sanitizeSegment(value, fallback).replace(/-/g, "")
  return /^[a-z]/.test(compact) ? compact : `${fallback}${compact}`
}

const studioSubdomain = androidRelease?.studio || sanitizeSegment(process.env.EXPO_PUBLIC_STUDIO_SUBDOMAIN || "template", "template")
const nativeStudioSegment = nativeIdentifierSegment(studioSubdomain, "studio")
const studioName = androidRelease?.runtimeDisplayName || process.env.EXPO_PUBLIC_STUDIO_NAME || "Current Studio"
const primaryColor = androidRelease?.primaryColor || process.env.EXPO_PUBLIC_BRAND_PRIMARY || "#7c3aed"
const apiBaseUrl = androidRelease?.baseURL || process.env.EXPO_PUBLIC_API_BASE_URL || "https://www.thecurrent.app"
// QR codes print www.thecurrent.app/{studio}/q/{code}; this app opens only its own studio's codes.
// The website proves the link belongs to this app with /.well-known/assetlinks.json (src/lib/app-links.ts).
const appLinkHost = new URL(apiBaseUrl).host

const iosBundleIdentifier =
  process.env.IOS_BUNDLE_IDENTIFIER || `app.current.studio.${nativeStudioSegment}`
const androidPackage =
  androidRelease?.package || process.env.ANDROID_PACKAGE || `app.current.studio.${nativeStudioSegment}`

const config: ExpoConfig = {
  name: androidRelease?.displayName || studioName,
  owner: androidRelease?.expoOwner,
  slug: `current-${studioSubdomain}`,
  version: androidRelease?.version || "1.1.0",
  orientation: "portrait",
  icon: androidRelease?.icon || "./assets/images/icon.png",
  scheme: androidRelease?.scheme || `current-${studioSubdomain}`,
  userInterfaceStyle: androidRelease ? "light" : "automatic",
  newArchEnabled: true,
  ios: {
    supportsTablet: true,
    bundleIdentifier: iosBundleIdentifier,
    config: {
      usesNonExemptEncryption: false,
    },
  },
  android: {
    package: androidPackage,
    versionCode: 1,
    googleServicesFile: process.env.GOOGLE_SERVICES_JSON,
    blockedPermissions: androidRelease ? [
      "android.permission.READ_EXTERNAL_STORAGE",
      "android.permission.WRITE_EXTERNAL_STORAGE",
      "android.permission.SYSTEM_ALERT_WINDOW",
      "android.permission.RECORD_AUDIO",
    ] : undefined,
    // Branded apps use the approved square artwork. Do not ship Expo's template icon.
    adaptiveIcon: androidRelease ? undefined : {
      backgroundColor: "#E6F4FE",
      foregroundImage: "./assets/images/android-icon-foreground.png",
      backgroundImage: "./assets/images/android-icon-background.png",
      monochromeImage: "./assets/images/android-icon-monochrome.png",
    },
    edgeToEdgeEnabled: true,
    predictiveBackGestureEnabled: false,
    intentFilters: [
      {
        action: "VIEW",
        autoVerify: true,
        data: [{ scheme: "https", host: appLinkHost, pathPrefix: `/${studioSubdomain}/q/` }],
        category: ["BROWSABLE", "DEFAULT"],
      },
    ],
  },
  web: {
    output: "static",
    favicon: "./assets/images/favicon.png",
  },
  plugins: [
    "expo-router",
    "expo-secure-store",
    "expo-notifications",
    "@react-native-community/datetimepicker",
    "expo-font",
    "expo-web-browser",
    ["@stripe/stripe-react-native", {}],
    // Owners: "Add a receipt" (Profile) takes a photo or picks one. Adds the CAMERA permission; no
    // microphone (photos only). Picking a photo uses the system photo picker, which needs no permission.
    [
      "expo-image-picker",
      {
        cameraPermission: "Take a photo of a receipt for your studio's accounts.",
        photosPermission: "Choose a photo of a receipt for your studio's accounts.",
        microphonePermission: false,
      },
    ],
    // ...and the camera is optional, so Google Play still offers the app to devices without one.
    "./scripts/with-optional-camera.cjs",
    [
      "expo-splash-screen",
      {
        image: androidRelease?.icon || "./assets/images/splash-icon.png",
        imageWidth: 200,
        resizeMode: "contain",
        backgroundColor: androidRelease?.splashBackgroundColor || "#ffffff",
        dark: androidRelease ? undefined : {
          backgroundColor: "#000000",
        },
      },
    ],
  ],
  experiments: {
    typedRoutes: true,
    reactCompiler: true,
  },
  extra: {
    studioSubdomain,
    studioName,
    primaryColor,
    apiBaseUrl,
    studioLocked: Boolean(androidRelease),
    urlScheme: androidRelease?.scheme || `current-${studioSubdomain}`,
    eas: {
      // "none" blanks an EXPO_PROJECT_ID inherited from the build host (eas.json refuses empty strings).
      projectId: androidRelease?.expoProjectId || (process.env.EXPO_PROJECT_ID === "none" ? "" : process.env.EXPO_PROJECT_ID) || "",
    },
  },
}

export default config
