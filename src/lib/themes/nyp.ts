/**
 * New York Pilates – custom embed theme
 *
 * Activated via ?theme=nyp on any embed URL.
 * Studio primaryColor should already be set to #720eec in the DB.
 * This theme applies additional NYP-specific styling on top.
 */

import type { EmbedTheme } from "./index"

const scope = "[data-theme='nyp']"

export const nypTheme: EmbedTheme = {
  key: "nyp",
  label: "New York Pilates",
  fontKey: "instrument-serif",
  css: `
    /* =========================================================
       NYP THEME – scoped under ${scope}
       Light-touch overrides for NYP brand feel.
       Primary color (#720eec) is handled by the DB config.
       ========================================================= */

    /* --- Headings: Instrument Serif with NYP navy --- */
    ${scope} h1,
    ${scope} h2,
    ${scope} .text-2xl {
      font-family: 'Instrument Serif', Georgia, serif !important;
      letter-spacing: -0.01em !important;
      color: #262262 !important;
    }

    /* --- Primary text: NYP navy instead of neutral gray --- */
    ${scope} .text-gray-900,
    ${scope} .font-medium.text-gray-900,
    ${scope} .font-bold.text-gray-900 {
      color: #262262 !important;
    }

    /* --- Primary action buttons: pill shape --- */
    ${scope} button.w-full.h-12,
    ${scope} button[type="submit"].w-full {
      border-radius: 50px !important;
      text-transform: uppercase !important;
      letter-spacing: 0.5px !important;
      font-weight: 700 !important;
    }

    /* --- Selection card borders: softer NYP purple-gray --- */
    ${scope} .border-gray-200 {
      border-color: #e8e4ef !important;
    }

    /* --- Section label text: NYP navy --- */
    ${scope} .text-gray-700 {
      color: #262262 !important;
    }
  `,
}
