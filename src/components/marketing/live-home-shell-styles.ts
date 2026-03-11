export const liveHomeShellStyles = `
  html {
    overflow-y: auto !important;
  }

  html:has(.live-home-shell) {
    font-size: 100% !important;
  }

  body {
    overflow-x: clip !important;
    overflow-y: visible !important;
    height: auto !important;
    max-height: none !important;
  }

  .live-home-shell {
    --brand-accent: #e3120b;
    --brand-accent-strong: #b10e08;
    --brand-accent-soft: #f2e5e5;
    --brand-accent-rgb: 227, 18, 11;
    --brand-accent-strong-rgb: 177, 14, 8;
    --brand-accent-soft-rgb: 242, 229, 229;
    --brand-ink: #1a1a1a;
    --brand-cream: #f9f9f9;
    background:
      radial-gradient(circle at 12% 18%, rgba(212, 206, 196, 0.4), transparent 26%),
      radial-gradient(circle at 88% 12%, rgba(255, 255, 255, 0.1), transparent 22%),
      linear-gradient(180deg, #f9f9f9 0%, #f2f2f2 44%, #ebebeb 100%);
    color: #1a1a1a;
    font-family: var(--font-live-home-body), sans-serif;
    overflow: visible !important;
  }

  .live-home-shell .marketing-motion-shell {
    overflow-x: visible !important;
    overflow-y: visible !important;
    max-height: none !important;
  }

  .live-home-shell header {
    top: 1rem !important;
    left: 0 !important;
    right: 0 !important;
    background: transparent !important;
    border-bottom: none !important;
    backdrop-filter: none !important;
    -webkit-backdrop-filter: none !important;
    box-shadow: none !important;
  }

  .live-home-shell header.bg-white\\/80 {
    background: transparent !important;
  }

  .live-home-shell header .max-w-7xl {
    max-width: min(950px, calc(100% - 1.5rem)) !important;
    background: linear-gradient(145deg, rgba(242, 242, 242, 0.78), rgba(235, 235, 235, 0.72)) !important;
    border: 1px solid rgba(212, 206, 196, 0.72) !important;
    border-radius: 1.1rem !important;
    backdrop-filter: blur(14px) saturate(130%);
    -webkit-backdrop-filter: blur(14px) saturate(130%);
    box-shadow:
      0 14px 34px rgba(0, 0, 0, 0.12),
      inset 0 1px 0 rgba(255, 255, 255, 0.5) !important;
  }

  .live-home-shell header nav.hidden.md\\:flex.items-center.gap-8 {
    display: none !important;
  }

  .live-home-shell header .text-gray-600 {
    color: rgba(26, 26, 26, 0.74) !important;
  }

  .live-home-shell header .hover\\:text-gray-900:hover {
    color: #0d0d0d !important;
  }

  .live-home-shell header .md\\:hidden.p-2 {
    color: #1a1a1a !important;
  }

  .live-home-shell header .md\\:hidden.bg-white {
    background: rgba(249, 249, 249, 0.96) !important;
    border-color: rgba(26, 26, 26, 0.12) !important;
    border-radius: 0 0 1rem 1rem;
    margin-top: 0.5rem;
  }

  .live-home-shell header .hidden.md\\:flex.items-center.gap-3 > a button {
    background: transparent !important;
    color: rgba(26, 26, 26, 0.82) !important;
  }

  .live-home-shell header .hidden.md\\:flex.items-center.gap-3 > a button:hover {
    background: rgba(26, 26, 26, 0.06) !important;
    color: #0d0d0d !important;
  }

  .live-home-shell header .hidden.md\\:flex.items-center.gap-3 > button {
    background: transparent !important;
    background-image: none !important;
    color: rgba(26, 26, 26, 0.82) !important;
    border: none !important;
    border-radius: 0 !important;
    box-shadow: none !important;
  }

  .live-home-shell header .hidden.md\\:flex.items-center.gap-3 > button:hover {
    background: rgba(26, 26, 26, 0.06) !important;
    color: #0d0d0d !important;
  }

  .live-home-shell header .md\\:hidden.bg-white .text-gray-600 {
    color: rgba(26, 26, 26, 0.8) !important;
  }

  .live-home-shell header .md\\:hidden.bg-white hr {
    border-color: rgba(26, 26, 26, 0.12) !important;
  }

  .live-home-shell header .md\\:hidden.bg-white button {
    background: transparent !important;
    background-image: none !important;
    color: rgba(26, 26, 26, 0.82) !important;
    border: none !important;
    justify-content: flex-start !important;
    padding-left: 0 !important;
  }

  .live-home-shell header .md\\:hidden.bg-white button:hover {
    background: rgba(26, 26, 26, 0.06) !important;
    color: #0d0d0d !important;
  }

  .live-home-shell header .flex.items-center.justify-between.h-16 {
    position: relative;
  }

  .live-home-shell header .md\\:hidden.p-2 {
    margin-left: auto;
  }

  .live-home-shell header .hidden.md\\:flex.items-center.gap-3 {
    display: none !important;
  }

  .live-home-shell * {
    font-family: inherit;
  }

  .live-home-shell h1,
  .live-home-shell h2,
  .live-home-shell h3,
  .live-home-shell h4,
  .live-home-shell h5,
  .live-home-shell h6 {
    font-family: var(--font-live-home-display), serif !important;
    font-weight: 400 !important;
    color: #0d0d0d !important;
    letter-spacing: -0.02em;
  }

  .live-home-shell p,
  .live-home-shell span,
  .live-home-shell li,
  .live-home-shell label,
  .live-home-shell input,
  .live-home-shell textarea {
    font-family: var(--font-live-home-body), sans-serif !important;
  }

  .live-home-shell .bg-white,
  .live-home-shell .bg-gray-50,
  .live-home-shell .bg-gray-100,
  .live-home-shell .bg-zinc-50,
  .live-home-shell .bg-zinc-100 {
    background-color: rgba(242, 242, 242, 0.92) !important;
  }

  .live-home-shell [class*="bg-white/"]:not(header),
  .live-home-shell [class*="bg-gray-50/"]:not(header),
  .live-home-shell [class*="bg-zinc-50/"]:not(header) {
    background-color: rgba(249, 249, 249, 0.95) !important;
    backdrop-filter: blur(18px);
  }

  .live-home-shell .bg-gray-900\\/50,
  .live-home-shell .bg-black\\/50,
  .live-home-shell .bg-zinc-900\\/50 {
    background-color: rgba(249, 249, 249, 0.82) !important;
    color: #1a1a1a !important;
  }

  .live-home-shell .text-gray-400,
  .live-home-shell .text-gray-500,
  .live-home-shell .text-gray-600,
  .live-home-shell .text-gray-700,
  .live-home-shell .text-zinc-500,
  .live-home-shell .text-zinc-600,
  .live-home-shell .text-zinc-700 {
    color: #706f6e !important;
  }

  .live-home-shell .text-gray-900,
  .live-home-shell .text-zinc-900,
  .live-home-shell .text-black {
    color: #0d0d0d !important;
  }

  .live-home-shell .border,
  .live-home-shell .border-gray-100,
  .live-home-shell .border-gray-200,
  .live-home-shell .border-gray-300,
  .live-home-shell .border-zinc-100,
  .live-home-shell .border-zinc-200 {
    border-color: rgba(212, 206, 196, 0.7) !important;
  }

  .live-home-shell .shadow-xl,
  .live-home-shell .shadow-2xl,
  .live-home-shell .shadow-sm {
    box-shadow:
      0 24px 70px rgba(0, 0, 0, 0.06),
      inset 0 1px 0 rgba(255, 255, 255, 0.18) !important;
  }

  .live-home-shell button,
  .live-home-shell a[class*="inline-flex"],
  .live-home-shell [role="button"] {
    font-family: var(--font-live-home-body), sans-serif !important;
    font-weight: 500 !important;
  }

  .live-home-shell .bg-black,
  .live-home-shell .bg-zinc-900,
  .live-home-shell .bg-gray-900 {
    background: #0f0f0f !important;
    color: #f7f5f2 !important;
  }

  .live-home-shell .from-pink-500,
  .live-home-shell .to-violet-600,
  .live-home-shell .from-violet-600,
  .live-home-shell .to-pink-500 {
    --tw-gradient-from: #e3120b var(--tw-gradient-from-position) !important;
    --tw-gradient-to: rgb(177 14 8 / 0) var(--tw-gradient-to-position) !important;
    --tw-gradient-stops: var(--tw-gradient-from), #b10e08 var(--tw-gradient-via-position), var(--tw-gradient-to) !important;
  }

  .live-home-shell .text-pink-500,
  .live-home-shell .text-violet-600,
  .live-home-shell .text-violet-500 {
    color: #e3120b !important;
  }

  .live-home-shell .bg-pink-100,
  .live-home-shell .bg-violet-100,
  .live-home-shell .bg-pink-50,
  .live-home-shell .bg-violet-50 {
    background-color: rgba(242, 229, 229, 0.92) !important;
  }

  .live-home-shell .border-pink-200,
  .live-home-shell .border-violet-200,
  .live-home-shell .border-pink-300,
  .live-home-shell .border-violet-300 {
    border-color: rgba(227, 18, 11, 0.18) !important;
  }

  .live-home-shell .shadow-pink-500\\/25,
  .live-home-shell .shadow-violet-500\\/25 {
    box-shadow: 0 18px 40px rgba(227, 18, 11, 0.18) !important;
  }

  .live-home-shell [class*="hover:from-pink-600"]:hover,
  .live-home-shell [class*="hover:to-violet-700"]:hover,
  .live-home-shell [class*="hover:from-violet-700"]:hover,
  .live-home-shell [class*="hover:to-pink-600"]:hover {
    background-image: linear-gradient(135deg, #b10e08, #e3120b) !important;
  }

  .live-home-shell .backdrop-blur-sm,
  .live-home-shell .backdrop-blur,
  .live-home-shell .backdrop-blur-xl {
    backdrop-filter: blur(18px) !important;
  }

  .live-home-shell .motion-shine {
    position: relative;
    overflow: hidden;
  }

  .live-home-shell .motion-shine::after {
    content: "";
    position: absolute;
    inset: 0;
    background: linear-gradient(120deg, transparent 0%, rgba(255, 255, 255, 0.34) 44%, transparent 100%);
    transform: translateX(-120%);
    transition: transform 0.9s ease;
  }

  .live-home-shell .motion-shine:hover::after {
    transform: translateX(120%);
  }

  @media (min-width: 768px) {
    .live-home-shell header .hidden.md\\:flex.items-center.gap-3 {
      display: flex !important;
    }
  }

  @media (min-width: 1024px) {
    .live-home-shell header .flex.items-center.select-none {
      position: absolute !important;
      left: 50% !important;
      transform: translateX(-50%) !important;
      z-index: 2;
    }

    .live-home-shell header .hidden.md\\:flex.items-center.gap-3 {
      display: flex !important;
      width: 100% !important;
      justify-content: space-between !important;
      align-items: center !important;
      gap: 0 !important;
    }

    .live-home-shell header .hidden.md\\:flex.items-center.gap-3 > a:first-child {
      margin-left: 0 !important;
    }

    .live-home-shell header .hidden.md\\:flex.items-center.gap-3 > button:last-child {
      margin-right: 0 !important;
    }
  }

  @media (max-width: 720px) {
    .live-home-shell header .max-w-7xl {
      max-width: calc(100% - 1rem) !important;
      border-radius: 1rem !important;
      padding-left: 1rem !important;
      padding-right: 1rem !important;
    }

    .live-home-shell header .flex.items-center.justify-between.h-16 {
      height: 3.75rem !important;
    }

    .live-home-shell header .hidden.md\\:flex.items-center.gap-3 {
      display: none !important;
    }

    .live-home-shell header nav.hidden.md\\:flex.items-center.gap-8 {
      display: none !important;
    }

    .live-home-shell header .flex.items-center.select-none {
      position: static !important;
      left: auto !important;
      transform: none !important;
      margin-right: auto !important;
      padding-left: 0.55rem !important;
    }

    .live-home-shell header .md\\:hidden.p-2 {
      margin-left: 0 !important;
    }
  }
`

export const liveMarketingHeaderShellStyles = `
  .live-home-header-shell header {
    top: 1rem !important;
    left: 0 !important;
    right: 0 !important;
    background: transparent !important;
    border-bottom: none !important;
    backdrop-filter: none !important;
    -webkit-backdrop-filter: none !important;
    box-shadow: none !important;
  }

  .live-home-header-shell header.bg-white\\/80 {
    background: transparent !important;
  }

  .live-home-header-shell header .max-w-7xl {
    max-width: min(950px, calc(100% - 1.5rem)) !important;
    background: linear-gradient(145deg, rgba(242, 242, 242, 0.78), rgba(235, 235, 235, 0.72)) !important;
    border: 1px solid rgba(212, 206, 196, 0.72) !important;
    border-radius: 1.1rem !important;
    backdrop-filter: blur(14px) saturate(130%);
    -webkit-backdrop-filter: blur(14px) saturate(130%);
    box-shadow:
      0 14px 34px rgba(0, 0, 0, 0.12),
      inset 0 1px 0 rgba(255, 255, 255, 0.5) !important;
  }

  .live-home-header-shell header nav.hidden.md\\:flex.items-center.gap-8 {
    display: none !important;
  }

  .live-home-header-shell header .text-gray-600 {
    color: rgba(26, 26, 26, 0.74) !important;
  }

  .live-home-header-shell header .hover\\:text-gray-900:hover {
    color: #0d0d0d !important;
  }

  .live-home-header-shell header .md\\:hidden.p-2 {
    color: #1a1a1a !important;
    margin-left: auto;
  }

  .live-home-header-shell header .md\\:hidden.bg-white {
    background: rgba(249, 249, 249, 0.96) !important;
    border-color: rgba(26, 26, 26, 0.12) !important;
    border-radius: 0 0 1rem 1rem;
    margin-top: 0.5rem;
  }

  .live-home-header-shell header .hidden.md\\:flex.items-center.gap-3 > a button {
    background: transparent !important;
    color: rgba(26, 26, 26, 0.82) !important;
  }

  .live-home-header-shell header .hidden.md\\:flex.items-center.gap-3 > a button:hover {
    background: rgba(26, 26, 26, 0.06) !important;
    color: #0d0d0d !important;
  }

  .live-home-header-shell header .hidden.md\\:flex.items-center.gap-3 > button {
    background: transparent !important;
    background-image: none !important;
    color: rgba(26, 26, 26, 0.82) !important;
    border: none !important;
    border-radius: 0 !important;
    box-shadow: none !important;
  }

  .live-home-header-shell header .hidden.md\\:flex.items-center.gap-3 > button:hover {
    background: rgba(26, 26, 26, 0.06) !important;
    color: #0d0d0d !important;
  }

  .live-home-header-shell header .md\\:hidden.bg-white .text-gray-600 {
    color: rgba(26, 26, 26, 0.8) !important;
  }

  .live-home-header-shell header .md\\:hidden.bg-white hr {
    border-color: rgba(26, 26, 26, 0.12) !important;
  }

  .live-home-header-shell header .md\\:hidden.bg-white button {
    background: transparent !important;
    background-image: none !important;
    color: rgba(26, 26, 26, 0.82) !important;
    border: none !important;
    justify-content: flex-start !important;
    padding-left: 0 !important;
  }

  .live-home-header-shell header .md\\:hidden.bg-white button:hover {
    background: rgba(26, 26, 26, 0.06) !important;
    color: #0d0d0d !important;
  }

  .live-home-header-shell header .flex.items-center.justify-between.h-16 {
    position: relative;
  }

  .live-home-header-shell header .hidden.md\\:flex.items-center.gap-3 {
    display: none !important;
  }

  .live-home-header-shell header .text-2xl.font-bold,
  .live-home-header-shell header .text-2xl.font-bold span {
    font-family: var(--font-live-home-display), serif !important;
    font-style: italic !important;
    font-weight: 400 !important;
    letter-spacing: -0.05em !important;
    color: #1a1a1a !important;
    -webkit-text-fill-color: #1a1a1a !important;
  }

  @media (min-width: 768px) {
    .live-home-header-shell header .hidden.md\\:flex.items-center.gap-3 {
      display: flex !important;
    }
  }

  @media (min-width: 1024px) {
    .live-home-header-shell header .flex.items-center.select-none {
      position: absolute !important;
      left: 50% !important;
      transform: translateX(-50%) !important;
      z-index: 2;
    }

    .live-home-header-shell header .hidden.md\\:flex.items-center.gap-3 {
      display: flex !important;
      width: 100% !important;
      justify-content: space-between !important;
      align-items: center !important;
      gap: 0 !important;
    }

    .live-home-header-shell header .hidden.md\\:flex.items-center.gap-3 > a:first-child {
      margin-left: 0 !important;
    }

    .live-home-header-shell header .hidden.md\\:flex.items-center.gap-3 > button:last-child {
      margin-right: 0 !important;
    }
  }

  @media (max-width: 720px) {
    .live-home-header-shell header .max-w-7xl {
      max-width: calc(100% - 1rem) !important;
      border-radius: 1rem !important;
      padding-left: 1rem !important;
      padding-right: 1rem !important;
    }

    .live-home-header-shell header .flex.items-center.justify-between.h-16 {
      height: 3.75rem !important;
    }

    .live-home-header-shell header .hidden.md\\:flex.items-center.gap-3,
    .live-home-header-shell header nav.hidden.md\\:flex.items-center.gap-8 {
      display: none !important;
    }

    .live-home-header-shell header .flex.items-center.select-none {
      position: static !important;
      left: auto !important;
      transform: none !important;
      margin-right: auto !important;
      padding-left: 0.55rem !important;
    }

    .live-home-header-shell header .md\\:hidden.p-2 {
      margin-left: 0 !important;
    }
  }
`
