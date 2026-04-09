/**
 * Embed theme registry
 *
 * Themes allow per-prospect / per-studio visual overrides
 * without touching the default embed code. Activated via
 * ?theme=<key> on the embed URL.
 */

import { joyTheme } from "./joy"
import { nypTheme } from "./nyp"

export type EmbedTheme = {
  key: string
  label: string
  /** Override the embed body font key (maps to EMBED_FONT_OPTIONS) */
  fontKey?: string
  /** Additional display/heading font key to load (maps to EMBED_FONT_OPTIONS) */
  displayFontKey?: string
  /** Override the studio primaryColor for accent/button styling */
  primaryColor?: string
  /** Scoped CSS injected via <style> when the theme is active */
  css: string
}

const THEME_REGISTRY: Record<string, EmbedTheme> = {
  joy: joyTheme,
  nyp: nypTheme,
}

/**
 * Resolve a theme by key. Returns null for unknown keys,
 * which means the default embed renders with zero changes.
 */
export function resolveEmbedTheme(key: string | null | undefined): EmbedTheme | null {
  if (!key) return null
  return THEME_REGISTRY[key.toLowerCase()] ?? null
}
