import Constants from "expo-constants"

const extra = Constants.expoConfig?.extra
const locked = extra?.studioLocked === true

export const mobileConfig = {
  apiBaseUrl: String((locked ? extra?.apiBaseUrl : process.env.EXPO_PUBLIC_API_BASE_URL) || extra?.apiBaseUrl || "https://www.thecurrent.app").replace(/\/$/, ""),
  studioSubdomain: String((locked ? extra?.studioSubdomain : process.env.EXPO_PUBLIC_STUDIO_SUBDOMAIN) || extra?.studioSubdomain || "").trim().toLowerCase(),
  studioName: String((locked ? extra?.studioName : process.env.EXPO_PUBLIC_STUDIO_NAME) || extra?.studioName || "Current Studio"),
  primaryColor: String((locked ? extra?.primaryColor : process.env.EXPO_PUBLIC_BRAND_PRIMARY) || extra?.primaryColor || "#7c3aed"),
  allowSubdomainOverride: !locked && String(process.env.EXPO_PUBLIC_ALLOW_SUBDOMAIN_OVERRIDE || "0").trim() === "1",
  urlScheme: String(extra?.urlScheme || "current-studio"),
}
