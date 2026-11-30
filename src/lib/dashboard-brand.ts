import { darkenToContrast } from "@/components/booking/brand-contrast"
import { buildShades, buildStudioBrandCssVariables, resolveStudioPrimaryColor } from "@/lib/brand-color"

// The dashboards' studio colour. A pale brand colour (balance's and Riverflow's sage) used as it
// is washes out buttons, chips, icons and links: white text on it, or it as text on white, cannot
// be read. So the dashboards work from a DEEPER shade of the same hue: the brand colour darkened
// just until white text on it is readable (WCAG AA, 4.5:1). A colour that is already strong enough
// (Reformed's black, CURRENT's red) is left exactly as it is.
//
// Dashboards only. Customers' booking pages keep their own rules (components/booking).

/** CURRENT's own red: what a studio with no colour chosen gets, and what pop-ups already use. */
export const DEFAULT_DASHBOARD_BRAND = "#e3120b"

/** White text on the dashboards' solid studio colour must reach this. */
export const DASHBOARD_BRAND_MIN_CONTRAST = 4.5

/** The studio colour the dashboards draw with: the brand colour, deepened only if it is too pale. */
export function resolveDashboardDeepColor(primaryColor: string | null | undefined) {
  return darkenToContrast(resolveStudioPrimaryColor(primaryColor), "#ffffff", DASHBOARD_BRAND_MIN_CONTRAST)
}

/**
 * CSS variables for the dashboard frame. The usual --studio-50..950 ladder (which the violet and
 * purple utility classes are mapped onto) is built from the deep shade, plus named tokens:
 *
 *   --studio-brand        the studio's colour exactly as they chose it
 *   --studio-deep         text, icons, outlines and solid fills (white text on it is readable)
 *   --studio-deep-strong  hover and pressed states, headings on a tint
 *   --studio-tint         light background for chips, icon tiles, selected rows
 *   --studio-tint-strong  hover of a tint, progress-bar tracks
 *   --studio-line         borders on tinted things
 *
 * In Tailwind: text-studio-deep, bg-studio-tint, border-studio-line, bg-studio-deep and so on.
 */
export function buildDashboardBrandCssVariables(primaryColor: string | null | undefined) {
  const brand = resolveStudioPrimaryColor(primaryColor)
  const deep = resolveDashboardDeepColor(primaryColor)
  const shades = buildShades(deep)
  return {
    ...buildStudioBrandCssVariables(deep),
    "--studio-brand": brand,
    "--studio-deep": deep,
    "--studio-deep-strong": shades[800],
    "--studio-tint": shades[50],
    "--studio-tint-strong": shades[100],
    "--studio-line": shades[200],
  } as Record<string, string>
}
