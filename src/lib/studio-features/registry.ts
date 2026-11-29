import { accountsFeatures } from "./areas/accounts"
import { adsFeatures } from "./areas/ads"
import { appsFeatures } from "./areas/apps"
import { bookingFeatures } from "./areas/booking"
import { dashboardFeatures } from "./areas/dashboard"
import { instagramFeatures } from "./areas/instagram"
import { marketingFeatures } from "./areas/marketing"
import { membershipsFeatures } from "./areas/memberships"
import { offersFeatures } from "./areas/offers"
import { staffFeatures } from "./areas/staff"
import { textsFeatures } from "./areas/texts"
import { timetableFeatures } from "./areas/timetable"
import { vaultFeatures } from "./areas/vault"
import type { StudioFeatureArea, StudioFeatureDefinition } from "./types"

export const STUDIO_FEATURE_AREAS: readonly { id: StudioFeatureArea; label: string; description: string }[] = [
  { id: "timetable", label: "Timetable", description: "Classes, repeating classes and what instructors see." },
  { id: "booking", label: "Booking page", description: "What customers see and choose when they book, on the website and in the apps." },
  { id: "offers", label: "Offers and vouchers", description: "Intro offers, special offer links, voucher codes, QR codes and refer a friend." },
  { id: "marketing", label: "Marketing", description: "Emails, customer groups and the sales that follow them." },
  { id: "texts", label: "Text messages", description: "Texts sent from the studio's own Twilio account." },
  { id: "memberships", label: "Memberships", description: "Pauses, restarts and renewals." },
  { id: "staff", label: "Staff tools", description: "The inbox and other tools for the studio team." },
  { id: "instagram", label: "Instagram", description: "Stories CURRENT posts on the studio's own Instagram account." },
  { id: "vault", label: "The Vault", description: "Videos the studio uploads for members to watch." },
  { id: "accounts", label: "Accounts", description: "Accounting in the Commerce menu and the monthly pack for the studio's accountant." },
  { id: "ads", label: "Ads", description: "Video clips the studio uploads and the ad edit plans written from them." },
  { id: "dashboard", label: "Menu and home page", description: "What the studio team sees first: the left menu and the home page." },
  { id: "apps", label: "Phone apps", description: "What members see in the studio's iPhone and Android apps." },
]

export const STUDIO_FEATURES = [
  ...timetableFeatures,
  ...bookingFeatures,
  ...offersFeatures,
  ...marketingFeatures,
  ...textsFeatures,
  ...membershipsFeatures,
  ...staffFeatures,
  ...instagramFeatures,
  ...vaultFeatures,
  ...accountsFeatures,
  ...adsFeatures,
  ...dashboardFeatures,
  ...appsFeatures,
] as const satisfies readonly StudioFeatureDefinition[]

type RegisteredFeature = (typeof STUDIO_FEATURES)[number]
export type StudioFeatureKey = RegisteredFeature["key"]
export type BooleanStudioFeatureKey = Extract<RegisteredFeature, { type: "boolean" }>["key"]
type FeatureFor<K extends StudioFeatureKey> = Extract<RegisteredFeature, { key: K }>
export type StudioFeatureValueFor<K extends StudioFeatureKey> =
  FeatureFor<K> extends { type: "boolean" } ? boolean
  : FeatureFor<K> extends { type: "number" } ? number
  : FeatureFor<K> extends { type: "choice"; options: readonly { value: infer V }[] } ? V
  : string

const featuresByKey = new Map<string, StudioFeatureDefinition>(STUDIO_FEATURES.map((feature) => [feature.key, feature]))

export function getStudioFeatureDefinition(key: string): StudioFeatureDefinition | undefined {
  return featuresByKey.get(key)
}

// Run by the regression test so a bad definition fails CI instead of the Features & rules tab.
export function validateStudioFeatureRegistry(features: readonly StudioFeatureDefinition[] = STUDIO_FEATURES) {
  const areas = new Set(STUDIO_FEATURE_AREAS.map((area) => area.id))
  const keys = new Set<string>()
  for (const feature of features) {
    const where = `Studio feature ${feature.key}`
    if (keys.has(feature.key)) throw new Error(`${where} is defined twice`)
    keys.add(feature.key)
    if (!areas.has(feature.area)) throw new Error(`${where} has an unknown area`)
    if (!new RegExp(`^${feature.area}\\.[a-z][A-Za-z0-9]*$`).test(feature.key)) throw new Error(`${where} must be named "${feature.area}.<name>"`)
    if (!feature.label.trim() || !feature.description.trim()) throw new Error(`${where} needs a label and a description`)
    if (feature.type === "choice") {
      if (feature.options.length < 2) throw new Error(`${where} needs at least two options`)
      if (new Set(feature.options.map((option) => option.value)).size !== feature.options.length) throw new Error(`${where} repeats an option`)
      if (!feature.options.some((option) => option.value === feature.default)) throw new Error(`${where} default is not one of its options`)
    }
    if (feature.type === "number") {
      if (!Number.isInteger(feature.min) || !Number.isInteger(feature.max) || feature.min > feature.max) throw new Error(`${where} has an invalid range`)
      if (!Number.isInteger(feature.default) || feature.default < feature.min || feature.default > feature.max) throw new Error(`${where} default is outside its range`)
    }
    if (feature.type === "text" && (feature.maxLength < 1 || feature.default.length > feature.maxLength)) throw new Error(`${where} default is too long`)
  }
}
