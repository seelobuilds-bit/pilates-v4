// Shared class names for customer pages, so every page uses the same sizes, corners and spacing.
// Presentation only. Colours come from the studio brand layer (see ../booking-brand-style.tsx):
//   var(--studio-600)        the studio colour, for fills
//   var(--studio-on-primary) text on a studio-coloured fill
//   var(--studio-ink)        the studio colour as readable text on white
//   var(--studio-accent)     the studio colour for icons and borders on white

/** Smallest comfortable touch target (44px). Add to any link or button a thumb has to hit. */
export const tapTarget = "min-h-11"

/** Square icon-only button (44px), e.g. close, back, remove. Always give it an aria-label. */
export const iconButton =
  "inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-900"

/** The one main action of a step or page. Full width on phones. */
export const primaryAction = "h-12 w-full rounded-xl text-base font-semibold"

/** A secondary action sitting next to or under the main one. */
export const secondaryAction = "h-11 w-full rounded-xl text-sm font-medium"

/** A plain card. */
export const card = "rounded-2xl border border-gray-200 bg-white"

/** A card the customer taps to choose something (location, class, time, plan). */
export const choiceCard =
  "w-full rounded-2xl border border-gray-200 bg-white p-4 text-left transition-colors hover:border-gray-300 active:bg-gray-50"

/** Page gutters: 16px on phones, 24px from tablets up. */
export const pageGutter = "px-4 sm:px-6"

/** Text sizes. Body copy never goes under 14px; helper text never under 12px. */
export const text = {
  pageTitle: "text-2xl font-bold tracking-tight text-gray-900",
  sectionTitle: "text-lg font-semibold text-gray-900",
  cardTitle: "text-base font-semibold text-gray-900",
  body: "text-sm text-gray-700",
  helper: "text-sm text-gray-500",
  fine: "text-xs text-gray-500",
} as const

/** A form field label + field stack. */
export const field = {
  wrapper: "space-y-1.5",
  label: "text-sm font-medium text-gray-900",
  input: "h-12 rounded-xl text-base",
  error: "text-sm text-red-700",
  hint: "text-sm text-gray-500",
} as const

/** Join class names, skipping empty ones. */
export function cx(...parts: Array<string | false | null | undefined>) {
  return parts.filter(Boolean).join(" ")
}
