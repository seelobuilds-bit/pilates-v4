/**
 * New York Pilates – custom embed theme
 *
 * Activated via ?theme=nyp on any embed URL.
 * Brand colors: #262262 (navy primary), #7a7a7a (secondary gray), #EEF2FF (light accent)
 * Fonts: Instrument Serif (headings), Lato (body)
 */

import type { EmbedTheme } from "./index"

const scope = "[data-theme='nyp']"

export const nypTheme: EmbedTheme = {
  key: "nyp",
  label: "New York Pilates",
  fontKey: "lato",
  primaryColor: "#262262",
  css: `
    /* =========================================================
       NYP THEME – scoped under ${scope}
       Brand: #262262 navy, #7a7a7a secondary, #EEF2FF accent bg
       ========================================================= */

    /* --- Load Instrument Serif for headings --- */
    @import url('https://fonts.googleapis.com/css2?family=Instrument+Serif&display=swap');

    /* --- Headings: Instrument Serif with NYP navy --- */
    ${scope} h1,
    ${scope} h2,
    ${scope} .text-2xl {
      font-family: 'Instrument Serif', Georgia, serif !important;
      letter-spacing: -0.01em !important;
      color: #262262 !important;
    }

    /* --- Primary text: NYP navy --- */
    ${scope} .text-gray-900,
    ${scope} .font-medium.text-gray-900,
    ${scope} .font-bold.text-gray-900,
    ${scope} .font-semibold.text-gray-900 {
      color: #262262 !important;
    }

    /* --- Secondary text: NYP gray --- */
    ${scope} .text-gray-500 {
      color: #7a7a7a !important;
    }

    /* --- Section label text: NYP navy --- */
    ${scope} .text-gray-700 {
      color: #262262 !important;
    }

    /* --- Muted text: NYP gray --- */
    ${scope} .text-gray-400 {
      color: #9a9a9a !important;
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
      border-color: #e0dfe8 !important;
    }

    /* --- Light accent backgrounds --- */
    ${scope} .bg-gray-100 {
      background-color: #EEF2FF !important;
    }

    /* --- Hover states with NYP accent --- */
    ${scope} button:hover .bg-gray-200,
    ${scope} .hover\\:bg-gray-200:hover {
      background-color: #dde3fa !important;
    }
  `,
}
