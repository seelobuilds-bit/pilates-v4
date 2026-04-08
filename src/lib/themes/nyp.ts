/**
 * New York Pilates – custom embed theme
 *
 * Activated via ?theme=nyp on any embed URL.
 * Brand colors: #262262 (navy primary), #7a7a7a (secondary gray), #EEF2FF (light accent)
 * Fonts: Instrument Serif (headings), Lato (body)
 */

import type { EmbedTheme } from "./index"

const scope = "[data-theme='nyp']"
const navy = "#262262"
const gray = "#7a7a7a"
const lightAccent = "#EEF2FF"
const navyLight = "#3a3690"

export const nypTheme: EmbedTheme = {
  key: "nyp",
  label: "New York Pilates",
  fontKey: "lato",
  displayFontKey: "instrument-serif",
  primaryColor: navy,
  css: `
    /* =========================================================
       NYP THEME – scoped under ${scope}
       Brand: ${navy} navy, ${gray} secondary, ${lightAccent} accent bg
       ========================================================= */

    /* --- Base body text: Lato matching NYP site --- */
    ${scope} {
      font-family: 'Lato', sans-serif !important;
      font-size: 16px !important;
      font-weight: 400 !important;
      line-height: 1.15 !important;
      letter-spacing: normal !important;
      color: ${navy} !important;
    }

    ${scope} p,
    ${scope} span,
    ${scope} button,
    ${scope} div {
      font-family: 'Lato', sans-serif !important;
    }

    /* --- Headings: Instrument Serif matching NYP site --- */
    ${scope} h1,
    ${scope} h2,
    ${scope} .text-2xl {
      font-family: 'Instrument Serif', sans-serif !important;
      font-weight: 400 !important;
      font-size: 1.5rem !important;
      letter-spacing: normal !important;
      text-transform: capitalize !important;
      color: ${navy} !important;
      -webkit-font-smoothing: antialiased !important;
      -moz-osx-font-smoothing: grayscale !important;
      -webkit-text-stroke: 0.3px ${navy} !important;
    }

    /* --- Primary text: NYP navy --- */
    ${scope} .text-gray-900,
    ${scope} .font-medium.text-gray-900,
    ${scope} .font-bold.text-gray-900,
    ${scope} .font-semibold.text-gray-900 {
      color: ${navy} !important;
    }

    /* --- Secondary text: NYP gray --- */
    ${scope} .text-gray-500 {
      color: ${gray} !important;
    }

    /* --- Section label text: NYP navy --- */
    ${scope} .text-gray-700 {
      color: ${navy} !important;
    }

    /* --- Muted text: NYP gray --- */
    ${scope} .text-gray-400 {
      color: #9a9a9a !important;
    }

    /* --- Kill all violet: icons, text, backgrounds --- */
    ${scope} .text-violet-600 {
      color: ${navy} !important;
    }
    ${scope} .text-violet-700 {
      color: ${navy} !important;
    }
    ${scope} .bg-violet-600 {
      background-color: ${navy} !important;
    }
    ${scope} .bg-violet-700,
    ${scope} .hover\\:bg-violet-700:hover {
      background-color: ${navyLight} !important;
    }
    ${scope} .bg-violet-100 {
      background-color: ${lightAccent} !important;
    }
    ${scope} .bg-violet-50\\/30,
    ${scope} .hover\\:bg-violet-50\\/30:hover {
      background-color: ${lightAccent} !important;
    }
    ${scope} .border-violet-300,
    ${scope} .hover\\:border-violet-300:hover {
      border-color: #c7c5e2 !important;
    }
    ${scope} .border-violet-600 {
      border-color: ${navy} !important;
    }

    /* --- Selected date pill --- */
    ${scope} button .bg-violet-600,
    ${scope} button.bg-violet-600 {
      background-color: ${navy} !important;
    }

    /* --- Spinner / loader --- */
    ${scope} .border-violet-600 {
      border-color: ${navy} !important;
    }

    /* --- Primary action buttons: pill shape --- */
    ${scope} button.w-full.h-12,
    ${scope} button[type="submit"].w-full {
      border-radius: 50px !important;
      text-transform: uppercase !important;
      letter-spacing: 0.5px !important;
      font-weight: 700 !important;
    }

    /* --- Selection card borders: softer --- */
    ${scope} .border-gray-200 {
      border-color: #e0dfe8 !important;
    }

    /* --- Tracker bar pills: NYP navy --- */
    ${scope} .bg-gray-900 {
      background-color: ${navy} !important;
    }

    /* --- Light accent backgrounds --- */
    ${scope} .bg-gray-100 {
      background-color: ${lightAccent} !important;
    }
    ${scope} .hover\\:bg-gray-200:hover {
      background-color: #dde3fa !important;
    }

    /* --- Initials avatar fallback: navy instead of violet --- */
    ${scope} .rounded-full.bg-violet-600 {
      background-color: ${navy} !important;
    }

    /* --- Auth link colors --- */
    ${scope} a.text-violet-600,
    ${scope} button.text-violet-600,
    ${scope} .text-violet-600.hover\\:underline {
      color: ${navy} !important;
    }

    /* --- Ring / focus states --- */
    ${scope} .ring-violet-600,
    ${scope} .focus-visible\\:ring-violet-600:focus-visible {
      --tw-ring-color: ${navy} !important;
    }

    /* --- Subtle gradient page background so glass cards show --- */
    ${scope} {
      background: linear-gradient(
        165deg,
        #f5f3ff 0%,
        #eef0fb 30%,
        #f8f7ff 60%,
        #eee9f8 100%
      ) !important;
    }

    /* --- Glass-effect cards (NYP header style) --- */
    ${scope} button.rounded-2xl {
      background: rgba(255, 255, 255, 0.5) !important;
      backdrop-filter: blur(16px) saturate(180%) !important;
      -webkit-backdrop-filter: blur(16px) saturate(180%) !important;
      border: 1px solid rgba(255, 255, 255, 0.45) !important;
      box-shadow:
        0 4px 24px rgba(38, 34, 98, 0.06),
        inset 0 1px 0 rgba(255, 255, 255, 0.6) !important;
    }
    ${scope} button.rounded-2xl:hover {
      background: rgba(255, 255, 255, 0.72) !important;
      border-color: rgba(199, 197, 226, 0.6) !important;
      box-shadow:
        0 8px 32px rgba(38, 34, 98, 0.1),
        inset 0 1px 0 rgba(255, 255, 255, 0.7) !important;
    }

    /* --- Center section titles --- */
    ${scope} .flex.items-center.gap-2.mb-4 {
      justify-content: center !important;
    }

    /* --- Global font smoothing for crisp rendering --- */
    ${scope} {
      -webkit-font-smoothing: antialiased !important;
      -moz-osx-font-smoothing: grayscale !important;
    }
  `,
}
