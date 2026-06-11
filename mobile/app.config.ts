import type { ExpoConfig } from "expo/config"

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

const studioSubdomain = sanitizeSegment(process.env.EXPO_PUBLIC_STUDIO_SUBDOMAIN || "template", "template")
const nativeStudioSegment = nativeIdentifierSegment(studioSubdomain, "studio")
const studioName = process.env.EXPO_PUBLIC_STUDIO_NAME || "Current Studio"
const primaryColor = process.env.EXPO_PUBLIC_BRAND_PRIMARY || "#7c3aed"
const apiBaseUrl = process.env.EXPO_PUBLIC_API_BASE_URL || "https://www.thecurrent.app"
const appSlug = sanitizeSegment(process.env.EXPO_PUBLIC_APP_SLUG || `current-${studioSubdomain}`, "current-studio")
const appScheme = sanitizeSegment(process.env.EXPO_PUBLIC_APP_SCHEME || appSlug, "current-studio")

const iosBundleIdentifier =
  process.env.IOS_BUNDLE_IDENTIFIER || `app.current.studio.${nativeStudioSegment}`
const androidPackage =
  process.env.ANDROID_PACKAGE || `app.current.studio.${nativeStudioSegment}`

const config: ExpoConfig = {
  name: studioName,
  slug: appSlug,
  version: "1.0.0",
  orientation: "portrait",
  icon: "./assets/images/icon.png",
  scheme: appScheme,
  userInterfaceStyle: "automatic",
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
    adaptiveIcon: {
      backgroundColor: "#E6F4FE",
      foregroundImage: "./assets/images/android-icon-foreground.png",
      backgroundImage: "./assets/images/android-icon-background.png",
      monochromeImage: "./assets/images/android-icon-monochrome.png",
    },
    edgeToEdgeEnabled: true,
    predictiveBackGestureEnabled: false,
  },
  web: {
    output: "static",
    favicon: "./assets/images/favicon.png",
  },
  plugins: [
    "expo-router",
    "expo-secure-store",
    "expo-notifications",
    [
      "expo-splash-screen",
      {
        image: "./assets/images/splash-icon.png",
        imageWidth: 200,
        resizeMode: "contain",
        backgroundColor: "#ffffff",
        dark: {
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
    eas: {
      projectId: process.env.EXPO_PROJECT_ID || "",
    },
  },
}

export default config
