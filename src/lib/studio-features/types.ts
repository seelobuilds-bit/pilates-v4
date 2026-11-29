// Per-studio feature switches and rules. CURRENT sets them per studio on the Features & rules tab.
// Each area of the app keeps its switches in its own file under ./areas, so work on one area
// never touches another area's list.

export type StudioFeatureArea = "timetable" | "booking" | "offers" | "marketing" | "texts" | "memberships" | "staff" | "instagram" | "vault" | "accounts" | "ads" | "dashboard" | "apps"

type FeatureBase = {
  /** Stable storage key, always "<area>.<name>". Never rename a key once it has been released. */
  key: string
  area: StudioFeatureArea
  /** Plain words for CURRENT admin. */
  label: string
  description: string
  /** Task Tracker references this switch answers, shown beside it. */
  refs?: readonly string[]
  /** True while the behaviour behind the switch is still being built: shown as coming, not editable. */
  planned?: boolean
}

export type BooleanStudioFeature = FeatureBase & { type: "boolean"; default: boolean }
export type ChoiceStudioFeature = FeatureBase & { type: "choice"; default: string; options: readonly { value: string; label: string }[] }
export type NumberStudioFeature = FeatureBase & { type: "number"; default: number; min: number; max: number; unit?: string }
export type TextStudioFeature = FeatureBase & { type: "text"; default: string; maxLength: number; placeholder?: string }

export type StudioFeatureDefinition = BooleanStudioFeature | ChoiceStudioFeature | NumberStudioFeature | TextStudioFeature
export type StudioFeatureValue = boolean | string | number
export type StudioFeatureValues = Record<string, StudioFeatureValue>
