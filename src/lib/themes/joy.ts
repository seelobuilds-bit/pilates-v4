/**
 * Joy Pilates & Wellness – custom embed theme
 *
 * Activated via ?theme=joy on any embed URL.
 * Brand colors: #000000 (black primary), #666666 (secondary gray)
 * Fonts: Clean sans-serif (Poppins body, heading)
 * Style: Minimal, modern, black & white
 */

import type { EmbedTheme } from "./index"

const scope = "[data-theme='joy']"
const black = "#000000"
const gray = "#666666"
const lightGray = "#f7f7f7"
const blackLight = "#333333"

export const joyTheme: EmbedTheme = {
  key: "joy",
  label: "Joy Pilates & Wellness",
  fontKey: "poppins",
  displayFontKey: "jonathan",
  primaryColor: black,
  css: `
    /* =========================================================
       JOY THEME – scoped under ${scope}
       Brand: ${black} primary, ${gray} secondary, minimal style
       ========================================================= */

    /* --- Base body text --- */
    ${scope} {
      font-family: 'Poppins', sans-serif !important;
      font-size: 16px !important;
      font-weight: 400 !important;
      line-height: 1.5 !important;
      letter-spacing: normal !important;
      color: ${black} !important;
    }

    ${scope} p,
    ${scope} span,
    ${scope} button,
    ${scope} div {
      font-family: 'Poppins', sans-serif !important;
    }

    /* --- Headings --- */
    ${scope} h1 {
      font-family: 'Jonathan', cursive !important;
      font-weight: 400 !important;
      font-size: 2.5rem !important;
      letter-spacing: normal !important;
      color: ${black} !important;
    }
    ${scope} h2,
    ${scope} .text-2xl {
      font-family: 'Poppins', sans-serif !important;
      font-weight: 500 !important;
      font-size: 1.5rem !important;
      letter-spacing: -0.01em !important;
      color: ${black} !important;
    }

    /* --- Primary text: black --- */
    ${scope} .text-gray-900,
    ${scope} .font-medium.text-gray-900,
    ${scope} .font-bold.text-gray-900,
    ${scope} .font-semibold.text-gray-900 {
      color: ${black} !important;
    }

    /* --- Secondary text --- */
    ${scope} .text-gray-500 {
      color: ${gray} !important;
    }

    /* --- Section label text --- */
    ${scope} .text-gray-700 {
      color: ${blackLight} !important;
    }

    /* --- Muted text --- */
    ${scope} .text-gray-400 {
      color: #999999 !important;
    }

    /* --- Kill all violet: icons, text, backgrounds --- */
    ${scope} .text-violet-600 {
      color: ${black} !important;
    }
    ${scope} .text-violet-700 {
      color: ${black} !important;
    }
    ${scope} .bg-violet-600 {
      background-color: ${black} !important;
    }
    ${scope} .bg-violet-700,
    ${scope} .hover\\:bg-violet-700:hover {
      background-color: ${blackLight} !important;
    }
    ${scope} .bg-violet-100 {
      background-color: ${lightGray} !important;
    }
    ${scope} .bg-violet-50\\/30,
    ${scope} .hover\\:bg-violet-50\\/30:hover {
      background-color: ${lightGray} !important;
    }
    ${scope} .border-violet-300,
    ${scope} .hover\\:border-violet-300:hover {
      border-color: #cccccc !important;
    }
    ${scope} .border-violet-600 {
      border-color: ${black} !important;
    }

    /* --- Selected date pill --- */
    ${scope} button .bg-violet-600,
    ${scope} button.bg-violet-600 {
      background-color: ${black} !important;
    }

    /* --- Spinner / loader --- */
    ${scope} .border-violet-600 {
      border-color: ${black} !important;
    }

    /* --- Primary action buttons: rounded, uppercase --- */
    ${scope} button.w-full.h-12,
    ${scope} button[type="submit"].w-full {
      border-radius: 50px !important;
      text-transform: uppercase !important;
      letter-spacing: 1px !important;
      font-weight: 600 !important;
      font-size: 14px !important;
    }

    /* --- Glass card effect on all selection + plan cards --- */
    ${scope} button.border.rounded-2xl,
    ${scope} button.border.rounded-xl {
      background: rgba(255, 255, 255, 0.55) !important;
      backdrop-filter: blur(14px) !important;
      -webkit-backdrop-filter: blur(14px) !important;
      border: 1px solid rgba(0, 0, 0, 0.18) !important;
      box-shadow: 0 2px 8px rgba(0, 0, 0, 0.06) !important;
    }
    ${scope} button.border.rounded-2xl:hover,
    ${scope} button.border.rounded-xl:hover {
      background: rgba(255, 255, 255, 0.7) !important;
      border-color: rgba(0, 0, 0, 0.28) !important;
      box-shadow: 0 4px 16px rgba(0, 0, 0, 0.1) !important;
    }

    /* --- Selection card borders --- */
    ${scope} .border-gray-200 {
      border-color: rgba(0, 0, 0, 0.18) !important;
    }

    /* --- Tracker bar pills --- */
    ${scope} .bg-gray-900 {
      background-color: ${black} !important;
    }

    /* --- Light accent backgrounds --- */
    ${scope} .bg-gray-100 {
      background-color: ${lightGray} !important;
    }
    ${scope} .hover\\:bg-gray-200:hover {
      background-color: #eeeeee !important;
    }

    /* --- Initials avatar fallback --- */
    ${scope} .rounded-full.bg-violet-600 {
      background-color: ${black} !important;
    }

    /* --- Auth link colors --- */
    ${scope} a.text-violet-600,
    ${scope} button.text-violet-600,
    ${scope} .text-violet-600.hover\\:underline {
      color: ${black} !important;
    }

    /* --- Ring / focus states --- */
    ${scope} .ring-violet-600,
    ${scope} .focus-visible\\:ring-violet-600:focus-visible {
      --tw-ring-color: ${black} !important;
    }

    /* --- Center section titles --- */
    ${scope} .flex.items-center.gap-2.mb-4 {
      justify-content: center !important;
    }

    /* --- Global font smoothing --- */
    ${scope} {
      -webkit-font-smoothing: antialiased !important;
      -moz-osx-font-smoothing: grayscale !important;
    }
  `,
}
