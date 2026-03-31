"use client"

import { useEffect, useMemo, useState } from "react"

type SoftwareKey = "mindbody" | "momence" | "glofox" | "bsport" | "other"

type FormState = {
  email: string
  software: SoftwareKey | ""
  monthlyCost: string
  monthlyRevenue: string
}

const THEIR_TX_RATE = 0.0275
const OUR_TX_RATE = 0.022
const OUR_SUB_MULT = 0.85

type CurrencyConfig = {
  code: string
  locale: string
  symbol: string
}

const DEFAULT_CURRENCY: CurrencyConfig = {
  code: "GBP",
  locale: "en-GB",
  symbol: "£",
}

const EURO_REGIONS = new Set([
  "IE", "FR", "DE", "ES", "IT", "NL", "BE", "PT", "FI", "AT", "LU", "GR",
  "SI", "SK", "EE", "LV", "LT", "CY", "MT",
])

function currencyFromRegion(region: string | null): CurrencyConfig | null {
  if (!region) return null
  if (region === "GB") return { code: "GBP", locale: "en-GB", symbol: "£" }
  if (region === "US") return { code: "USD", locale: "en-US", symbol: "$" }
  if (region === "AU") return { code: "AUD", locale: "en-AU", symbol: "$" }
  if (region === "CA") return { code: "CAD", locale: "en-CA", symbol: "$" }
  if (region === "NZ") return { code: "NZD", locale: "en-NZ", symbol: "$" }
  if (EURO_REGIONS.has(region)) return { code: "EUR", locale: "en-IE", symbol: "€" }
  return null
}

function resolveCurrencyFromSignals(locales: string[], timezone: string): CurrencyConfig {
  for (const locale of locales) {
    const match = locale.match(/-([A-Z]{2})$/i)
    const region = match?.[1]?.toUpperCase() || null
    const resolved = currencyFromRegion(region)
    if (resolved) return resolved
  }

  if (timezone.startsWith("Australia/")) return { code: "AUD", locale: "en-AU", symbol: "$" }
  if (timezone === "Pacific/Auckland") return { code: "NZD", locale: "en-NZ", symbol: "$" }
  if (timezone === "Europe/London") return { code: "GBP", locale: "en-GB", symbol: "£" }
  if (timezone.startsWith("Europe/")) return { code: "EUR", locale: "en-IE", symbol: "€" }
  if (timezone.startsWith("America/Toronto") || timezone.startsWith("America/Vancouver") || timezone.startsWith("America/Halifax") || timezone.startsWith("America/Edmonton") || timezone.startsWith("America/Winnipeg") || timezone.startsWith("America/Regina") || timezone.startsWith("America/St_Johns") || timezone.startsWith("America/Montreal")) {
    return { code: "CAD", locale: "en-CA", symbol: "$" }
  }
  if (timezone.startsWith("America/")) return { code: "USD", locale: "en-US", symbol: "$" }

  return DEFAULT_CURRENCY
}

function detectCurrencyConfig(initialCountryCode?: string | null): CurrencyConfig {
  if (typeof window === "undefined") return DEFAULT_CURRENCY

  const fromIp = currencyFromRegion(initialCountryCode?.toUpperCase() || null)
  if (fromIp) return fromIp

  const locales = Array.isArray(navigator.languages) && navigator.languages.length > 0
    ? navigator.languages
    : [navigator.language].filter(Boolean)
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || ""

  return resolveCurrencyFromSignals(locales, timezone)
}

function fmt(n: number, currency: CurrencyConfig) {
  return new Intl.NumberFormat(currency.locale, {
    style: "currency",
    currency: currency.code,
    maximumFractionDigits: 0,
  }).format(Math.max(0, Math.round(n)))
}

function softwareName(value: SoftwareKey | "") {
  const map: Record<SoftwareKey, string> = {
    mindbody: "Mindbody",
    momence: "Momence",
    glofox: "Glofox",
    bsport: "Bsport",
    other: "Your Current Software",
  }
  return value ? map[value] : "Competitor"
}

export default function PriceComparisonPage({
  className,
  initialCountryCode = null,
}: {
  className: string
  initialCountryCode?: string | null
}) {
  const [currentStep, setCurrentStep] = useState(0)
  const [currency, setCurrency] = useState<CurrencyConfig>(DEFAULT_CURRENCY)
  const [form, setForm] = useState<FormState>({
    email: "",
    software: "",
    monthlyCost: "",
    monthlyRevenue: "",
  })
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [showResults, setShowResults] = useState(false)
  const [modalOpen, setModalOpen] = useState(false)
  const [submittingDemo, setSubmittingDemo] = useState(false)
  const [demoSuccess, setDemoSuccess] = useState(false)
  const [capturedLeadEmail, setCapturedLeadEmail] = useState<string | null>(null)

  useEffect(() => {
    setCurrency(detectCurrencyConfig(initialCountryCode))
  }, [initialCountryCode])

  useEffect(() => {
    const email = form.email.trim().toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return

    const timeout = window.setTimeout(() => {
      if (capturedLeadEmail === email && !form.software && !form.monthlyCost && !form.monthlyRevenue) {
        return
      }

      void fetch("/api/price-comparison-lead", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email,
          software: form.software ? softwareName(form.software) : null,
          monthlyCost: form.monthlyCost || null,
          monthlyRevenue: form.monthlyRevenue || null,
        }),
      })
        .then((response) => {
          if (response.ok) {
            setCapturedLeadEmail(email)
          }
        })
        .catch(() => null)
    }, 700)

    return () => {
      window.clearTimeout(timeout)
    }
  }, [capturedLeadEmail, form.email, form.monthlyCost, form.monthlyRevenue, form.software])

  const results = useMemo(() => {
    const theirMonthly = Number(form.monthlyCost) || 0
    const monthlyRev = Number(form.monthlyRevenue) || 0
    const ourMonthly = theirMonthly * OUR_SUB_MULT
    const theirYearlySub = theirMonthly * 12
    const ourYearlySub = ourMonthly * 12
    const theirYearlyTx = monthlyRev * THEIR_TX_RATE * 12
    const ourYearlyTx = monthlyRev * OUR_TX_RATE * 12
    const theirTotal = theirYearlySub + theirYearlyTx
    const ourTotal = ourYearlySub + ourYearlyTx
    const totalSaving = theirTotal - ourTotal

    return {
      theirMonthly,
      ourMonthly,
      theirYearlySub,
      ourYearlySub,
      theirYearlyTx,
      ourYearlyTx,
      theirTotal,
      ourTotal,
      totalSaving,
      competitorName: softwareName(form.software),
    }
  }, [form.monthlyCost, form.monthlyRevenue, form.software])

  function setField<K extends keyof FormState>(field: K, value: FormState[K]) {
    setForm((current) => ({ ...current, [field]: value }))
    setErrors((current) => {
      if (!current[field]) return current
      const next = { ...current }
      delete next[field]
      return next
    })
  }

  function validateStep(step: number) {
    const nextErrors: Record<string, string> = {}

    if (step === 0) {
      if (!form.email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) {
        nextErrors.email = "Please enter a valid email"
      }
    }

    if (step === 1 && !form.software) {
      nextErrors.software = "Please select your software"
    }

    if (step === 2) {
      const cost = parseFloat(form.monthlyCost)
      if (!cost || cost <= 0) {
        nextErrors.monthlyCost = "Please enter your monthly cost"
      }
    }

    if (step === 3) {
      const rev = parseFloat(form.monthlyRevenue)
      if (!rev || rev <= 0) {
        nextErrors.monthlyRevenue = "Please enter your monthly revenue"
      }
    }

    setErrors(nextErrors)
    return Object.keys(nextErrors).length === 0
  }

  function nextStep(step: number) {
    if (!validateStep(step)) return
    setCurrentStep(step + 1)
  }

  function prevStep(step: number) {
    setCurrentStep(step - 1)
  }

  function calculateSavings() {
    if (!validateStep(3)) return
    setShowResults(true)
    requestAnimationFrame(() => {
      document.getElementById("results-section")?.scrollIntoView({ behavior: "smooth", block: "start" })
    })
  }

  function openDemoModal() {
    setDemoSuccess(false)
    setModalOpen(true)
  }

  async function handleDemoSubmit(event: React.FormEvent<HTMLFormElement>, referralSource = "price-comparison") {
    event.preventDefault()

    setSubmittingDemo(true)
    const formData = new FormData(event.currentTarget)
    const firstName = String(formData.get("firstName") || "").trim()
    const lastName = String(formData.get("lastName") || "").trim()
    const studioName = String(formData.get("studioName") || "").trim()
    const email = String(formData.get("email") || "").trim()
    const message = String(formData.get("message") || "").trim()

    if (!studioName || !firstName || !lastName || !email) {
      setSubmittingDemo(false)
      return
    }

    try {
      const response = await fetch("/api/demo-booking", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          studioName,
          contactName: `${firstName} ${lastName}`,
          contactEmail: email,
          currentSoftware: results.competitorName,
          interests:
            message ||
            `Currently using ${results.competitorName}. Estimated yearly saving with CURRENT: ${fmt(results.totalSaving, currency)}.`,
          referralSource,
        }),
      })

      if (!response.ok) {
        throw new Error("Failed to submit")
      }

      setDemoSuccess(true)
    } catch (error) {
      console.error("Failed to submit demo request:", error)
    } finally {
      setSubmittingDemo(false)
    }
  }

  return (
    <div className={className}>
      <style>{`
        *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }

        :root {
          --red: #E3120B;
          --dark: #0A0A0A;
          --mid: #141414;
          --border: rgba(255,255,255,0.08);
          --text: #FFFFFF;
          --muted: rgba(255,255,255,0.45);
          --cream: #F0ECE6;
          --ink: #0C0C0C;
        }

        html { scroll-behavior: smooth; }

        .pc-page {
          --serif: var(--font-v6-display), "Instrument Serif", Georgia, serif;
          --sans: var(--font-v6-body), "Urbanist", system-ui, sans-serif;
          background: var(--dark);
          color: var(--text);
          font-family: var(--sans);
          font-weight: 300;
          line-height: 1.6;
          -webkit-font-smoothing: antialiased;
          overflow-x: hidden;
          min-height: 100vh;
        }

        .header {
          position: fixed;
          top: 0; left: 0; right: 0;
          z-index: 100;
          padding: 0 32px;
          height: 64px;
          display: flex;
          align-items: center;
          justify-content: space-between;
          mix-blend-mode: difference;
        }
        .header-wordmark {
          font-family: var(--serif);
          font-style: italic;
          font-size: 2.2rem;
          letter-spacing: -0.04em;
          color: #fff;
          text-decoration: none;
        }
        .header-right {
          display: flex;
          align-items: center;
          gap: 24px;
        }
        .header-signin {
          font: 400 0.82rem/1 var(--sans);
          color: rgba(255,255,255,0.65);
          text-decoration: none;
          transition: color 0.2s ease;
        }
        .header-signin:hover { color: #fff; }
        .header-cta {
          font: 600 0.72rem/1 var(--sans);
          letter-spacing: 0.1em;
          text-transform: uppercase;
          color: var(--dark);
          background: #fff;
          padding: 12px 24px;
          border: none;
          cursor: pointer;
          text-decoration: none;
          transition: all 0.3s ease;
        }
        .header-cta:hover { opacity: 0.85; }
        .header-cta span { position: relative; z-index: 1; }

        .demo-overlay {
          position: fixed;
          inset: 0;
          z-index: 9999;
          display: flex;
          align-items: center;
          justify-content: center;
          opacity: 0;
          pointer-events: none;
          transition: opacity 0.4s cubic-bezier(0.16,1,0.3,1);
        }
        .demo-overlay.open {
          opacity: 1;
          pointer-events: auto;
        }
        .demo-backdrop {
          position: absolute;
          inset: 0;
          background: rgba(12,12,12,0.6);
          backdrop-filter: blur(8px);
          -webkit-backdrop-filter: blur(8px);
        }
        .demo-modal {
          position: relative;
          width: min(520px, calc(100% - 32px));
          background: var(--cream);
          border: 1px solid rgba(12,12,12,0.06);
          padding: 56px 48px;
          transform: translateY(24px) scale(0.97);
          transition: transform 0.5s cubic-bezier(0.16,1,0.3,1);
        }
        .demo-overlay.open .demo-modal {
          transform: translateY(0) scale(1);
        }
        .demo-close {
          position: absolute;
          top: 20px; right: 20px;
          width: 36px; height: 36px;
          display: flex;
          align-items: center;
          justify-content: center;
          background: transparent;
          border: 1px solid rgba(12,12,12,0.08);
          cursor: pointer;
          font-size: 1.2rem;
          color: #666;
          transition: all 0.25s ease;
        }
        .demo-close:hover { border-color: var(--red); color: var(--red); }
        .demo-tag {
          font: 600 0.58rem/1 var(--sans);
          letter-spacing: 0.3em;
          text-transform: uppercase;
          color: var(--red);
          display: flex;
          align-items: center;
          gap: 12px;
          margin-bottom: 16px;
        }
        .demo-tag::before {
          content: "";
          width: 32px; height: 1px;
          background: var(--red);
        }
        .demo-heading {
          font-family: var(--serif);
          font-style: italic;
          font-size: 2.4rem;
          line-height: 0.95;
          letter-spacing: -0.03em;
          color: var(--ink);
          margin-bottom: 8px;
        }
        .demo-sub {
          font: 300 0.92rem/1.5 var(--sans);
          color: #666;
          margin-bottom: 36px;
        }
        .demo-form { display: grid; gap: 14px; }
        .demo-row {
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 14px;
        }
        .demo-input {
          width: 100%;
          padding: 16px 18px;
          font: 400 0.88rem/1 var(--sans);
          color: var(--ink);
          background: #fff;
          border: 1px solid rgba(12,12,12,0.08);
          outline: none;
          transition: border-color 0.25s ease;
        }
        .demo-input::placeholder { color: rgba(12,12,12,0.3); }
        .demo-input:focus { border-color: var(--red); }
        .demo-textarea {
          width: 100%;
          padding: 16px 18px;
          font: 400 0.88rem/1.5 var(--sans);
          color: var(--ink);
          background: #fff;
          border: 1px solid rgba(12,12,12,0.08);
          outline: none;
          resize: vertical;
          min-height: 100px;
          transition: border-color 0.25s ease;
        }
        .demo-textarea::placeholder { color: rgba(12,12,12,0.3); }
        .demo-textarea:focus { border-color: var(--red); }
        .demo-submit {
          width: 100%;
          height: 56px;
          margin-top: 8px;
          font: 600 0.78rem/1 var(--sans);
          letter-spacing: 0.1em;
          text-transform: uppercase;
          color: #fff;
          background: var(--ink);
          border: none;
          cursor: pointer;
          position: relative;
          overflow: hidden;
          transition: all 0.3s ease;
        }
        .demo-submit::after {
          content: "";
          position: absolute;
          inset: 0;
          background: var(--red);
          transform: translateX(-101%);
          transition: transform 0.5s cubic-bezier(0.16,1,0.3,1);
        }
        .demo-submit:hover::after { transform: translateX(0); }
        .demo-submit span { position: relative; z-index: 1; }
        .demo-footer {
          margin-top: 20px;
          text-align: center;
          font: 300 0.75rem/1.4 var(--sans);
          color: rgba(12,12,12,0.3);
        }

        .hero {
          min-height: 100vh;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          text-align: center;
          padding: 120px 24px 80px;
          position: relative;
          overflow: hidden;
        }
        .hero::before {
          content: '';
          position: absolute;
          top: -200px; left: 50%; transform: translateX(-50%);
          width: 800px; height: 800px;
          background: radial-gradient(circle, rgba(227,18,11,0.12) 0%, transparent 65%);
          pointer-events: none;
        }
        .hero-eyebrow {
          font-family: var(--sans);
          font-size: 11px;
          font-weight: 500;
          letter-spacing: 0.2em;
          text-transform: uppercase;
          color: var(--red);
          margin-bottom: 24px;
        }
        .hero h1 {
          font-family: var(--serif);
          font-size: clamp(42px, 7vw, 88px);
          font-weight: 400;
          line-height: 1.0;
          letter-spacing: -0.01em;
          max-width: 780px;
          margin-bottom: 24px;
        }
        .hero h1 em { font-style: italic; color: var(--red); }
        .hero-sub {
          font-size: 16px;
          color: var(--muted);
          max-width: 480px;
          margin-bottom: 56px;
          line-height: 1.7;
        }
        .scroll-hint {
          position: absolute;
          bottom: 40px; left: 50%; transform: translateX(-50%);
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 8px;
          color: var(--muted);
          font-size: 11px;
          letter-spacing: 0.1em;
          text-transform: uppercase;
          animation: fadeUp 2s ease infinite;
        }
        .scroll-hint::after {
          content: '';
          width: 1px;
          height: 40px;
          background: linear-gradient(to bottom, var(--muted), transparent);
        }
        @keyframes fadeUp {
          0%, 100% { opacity: 0.4; transform: translateX(-50%) translateY(0); }
          50% { opacity: 1; transform: translateX(-50%) translateY(-6px); }
        }

        .strip {
          border-top: 1px solid var(--border);
          border-bottom: 1px solid var(--border);
          overflow: hidden;
          padding: 14px 0;
          background: var(--mid);
        }
        .strip-inner {
          display: flex;
          gap: 48px;
          white-space: nowrap;
          animation: marquee 20s linear infinite;
          width: max-content;
        }
        .strip-item {
          display: flex;
          align-items: center;
          gap: 12px;
          font-size: 12px;
          letter-spacing: 0.12em;
          text-transform: uppercase;
          color: var(--muted);
          flex-shrink: 0;
        }
        .strip-dot { width: 4px; height: 4px; border-radius: 50%; background: var(--red); flex-shrink: 0; }
        @keyframes marquee { from { transform: translateX(0); } to { transform: translateX(-50%); } }

        .calc-section {
          max-width: 680px;
          margin: 0 auto;
          padding: 100px 24px;
        }
        .section-label {
          font-size: 11px;
          font-weight: 500;
          letter-spacing: 0.2em;
          text-transform: uppercase;
          color: var(--red);
          margin-bottom: 20px;
        }
        .section-title {
          font-family: var(--serif);
          font-size: clamp(32px, 5vw, 52px);
          font-weight: 400;
          line-height: 1.1;
          margin-bottom: 16px;
        }
        .section-title em { font-style: italic; }
        .section-desc {
          font-size: 15px;
          color: var(--muted);
          max-width: 500px;
          line-height: 1.7;
          margin-bottom: 56px;
        }
        .steps-indicator {
          display: flex;
          gap: 0;
          margin-bottom: 48px;
        }
        .step-dot {
          height: 2px;
          flex: 1;
          background: var(--border);
          transition: background 0.4s;
        }
        .step-dot.active { background: var(--red); }
        .step-dot.done { background: rgba(227,18,11,0.4); }
        .form-card {
          background: var(--mid);
          border: 1px solid var(--border);
          border-radius: 4px;
          padding: 48px;
          position: relative;
          overflow: hidden;
        }
        .form-card::before {
          content: '';
          position: absolute;
          top: 0; left: 0; right: 0;
          height: 1px;
          background: linear-gradient(90deg, transparent, rgba(227,18,11,0.5), transparent);
        }
        .step-pane { display: none; }
        .step-pane.active { display: block; animation: fadeIn 0.35s ease; }
        @keyframes fadeIn { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: translateY(0); } }
        .step-number {
          font-size: 11px;
          letter-spacing: 0.15em;
          text-transform: uppercase;
          color: var(--muted);
          margin-bottom: 8px;
        }
        .step-question {
          font-family: var(--serif);
          font-size: clamp(22px, 3.5vw, 32px);
          font-weight: 400;
          line-height: 1.2;
          margin-bottom: 36px;
        }
        .step-question em { font-style: italic; color: var(--red); }
        label {
          display: block;
          font-size: 11px;
          font-weight: 500;
          letter-spacing: 0.12em;
          text-transform: uppercase;
          color: var(--muted);
          margin-bottom: 10px;
        }
        input, select {
          width: 100%;
          background: rgba(255,255,255,0.04);
          border: 1px solid var(--border);
          border-radius: 2px;
          color: var(--text);
          font-family: var(--sans);
          font-size: 16px;
          font-weight: 300;
          padding: 14px 16px;
          outline: none;
          transition: border-color 0.2s;
          -webkit-appearance: none;
        }
        input:focus, select:focus { border-color: rgba(227,18,11,0.5); }
        input::placeholder { color: rgba(255,255,255,0.2); }
        select {
          cursor: pointer;
          background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='8' viewBox='0 0 12 8'%3E%3Cpath d='M1 1l5 5 5-5' stroke='%23666' stroke-width='1.5' fill='none' stroke-linecap='round'/%3E%3C/svg%3E");
          background-repeat: no-repeat;
          background-position: right 16px center;
          padding-right: 40px;
        }
        select option { background: #1a1a1a; }
        .field-group { margin-bottom: 20px; }
        .field-row { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
        .input-prefix-wrap { position: relative; }
        .input-prefix {
          position: absolute;
          left: 16px; top: 50%; transform: translateY(-50%);
          font-size: 16px;
          color: var(--muted);
          pointer-events: none;
        }
        .input-prefix-wrap input { padding-left: 30px; }
        .btn-primary {
          display: inline-flex;
          align-items: center;
          gap: 10px;
          background: var(--red);
          color: #fff;
          font-family: var(--sans);
          font-size: 13px;
          font-weight: 500;
          letter-spacing: 0.08em;
          text-transform: uppercase;
          padding: 16px 32px;
          border: none;
          border-radius: 2px;
          cursor: pointer;
          transition: all 0.2s;
          margin-top: 8px;
          width: 100%;
          justify-content: center;
        }
        .btn-primary:hover { background: #c90f09; transform: translateY(-1px); }
        .btn-primary:active { transform: translateY(0); }
        .btn-primary svg { transition: transform 0.2s; }
        .btn-primary:hover svg { transform: translateX(3px); }
        .btn-secondary {
          display: inline-flex;
          align-items: center;
          gap: 8px;
          background: transparent;
          color: var(--muted);
          font-family: var(--sans);
          font-size: 12px;
          font-weight: 400;
          letter-spacing: 0.1em;
          text-transform: uppercase;
          padding: 10px 0;
          border: none;
          cursor: pointer;
          transition: color 0.2s;
          margin-top: 12px;
        }
        .btn-secondary:hover { color: var(--text); }

        .results-section { display: none; }
        .results-section.visible { display: block; animation: fadeIn 0.5s ease; }
        .results-header {
          text-align: center;
          padding: 80px 24px 60px;
          max-width: 780px;
          margin: 0 auto;
        }
        .saving-amount {
          font-family: var(--serif);
          font-size: clamp(56px, 10vw, 110px);
          font-weight: 400;
          line-height: 1;
          color: var(--red);
          margin-bottom: 16px;
        }
        .saving-label {
          font-size: 14px;
          color: var(--muted);
          letter-spacing: 0.08em;
          text-transform: uppercase;
          margin-bottom: 48px;
        }
        .comparison-grid {
          max-width: 960px;
          margin: 0 auto;
          padding: 0 24px 80px;
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 2px;
          background: var(--border);
          border: 1px solid var(--border);
          border-radius: 4px;
          overflow: hidden;
        }
        .comparison-col {
          background: var(--dark);
          padding: 40px;
        }
        .comparison-col.current-col {
          background: var(--mid);
          position: relative;
        }
        .comparison-col.current-col::before {
          content: '';
          position: absolute;
          top: 0; left: 0; right: 0;
          height: 2px;
          background: var(--red);
        }
        .comp-col-header { margin-bottom: 36px; }
        .comp-col-name {
          font-size: 11px;
          letter-spacing: 0.2em;
          text-transform: uppercase;
          color: var(--muted);
          margin-bottom: 8px;
        }
        .comp-col-label {
          font-family: var(--serif);
          font-size: 26px;
          font-weight: 400;
        }
        .comp-col-label.red { color: var(--red); }
        .metric-row {
          padding: 20px 0;
          border-bottom: 1px solid var(--border);
        }
        .metric-row:last-child { border-bottom: none; }
        .metric-name {
          font-size: 11px;
          letter-spacing: 0.1em;
          text-transform: uppercase;
          color: var(--muted);
          margin-bottom: 8px;
        }
        .metric-value {
          font-family: var(--serif);
          font-size: 34px;
          font-weight: 400;
          line-height: 1;
        }
        .metric-value.loss { color: rgba(255,255,255,0.3); }
        .metric-value.gain { color: var(--text); }
        .metric-sub {
          font-size: 12px;
          color: var(--muted);
          margin-top: 4px;
        }
        .savings-banner {
          max-width: 960px;
          margin: 0 auto 80px;
          padding: 0 24px;
        }
        .savings-inner {
          background: var(--red);
          border-radius: 4px;
          padding: 48px;
          display: grid;
          grid-template-columns: 1fr auto;
          align-items: center;
          gap: 32px;
        }
        .savings-text-label {
          font-size: 11px;
          letter-spacing: 0.2em;
          text-transform: uppercase;
          color: rgba(255,255,255,0.6);
          margin-bottom: 8px;
        }
        .savings-text-title {
          font-family: var(--serif);
          font-size: clamp(28px, 4vw, 44px);
          font-weight: 400;
          line-height: 1.1;
        }
        .savings-text-title em { font-style: italic; }
        .savings-amount-box { text-align: right; }
        .savings-amount-box .amount {
          font-family: var(--serif);
          font-size: clamp(40px, 6vw, 70px);
          font-weight: 400;
          line-height: 1;
        }
        .savings-amount-box .per-year {
          font-size: 12px;
          letter-spacing: 0.1em;
          text-transform: uppercase;
          color: rgba(255,255,255,0.6);
          margin-top: 4px;
        }
        .breakdown-section {
          max-width: 960px;
          margin: 0 auto 80px;
          padding: 0 24px;
        }
        .breakdown-title {
          font-family: var(--serif);
          font-size: 28px;
          margin-bottom: 24px;
        }
        .breakdown-rows {
          border: 1px solid var(--border);
          border-radius: 4px;
          overflow: hidden;
        }
        .breakdown-row {
          display: grid;
          grid-template-columns: 1fr 1fr 1fr;
          padding: 20px 28px;
          border-bottom: 1px solid var(--border);
          align-items: center;
          gap: 16px;
        }
        .breakdown-row:last-child { border-bottom: none; }
        .breakdown-row-header {
          background: var(--mid);
          font-size: 10px;
          letter-spacing: 0.15em;
          text-transform: uppercase;
          color: var(--muted);
          padding: 14px 28px;
        }
        .br-label { font-size: 13px; color: var(--muted); }
        .br-theirs { font-family: var(--serif); font-size: 22px; color: rgba(255,255,255,0.4); }
        .br-ours { font-family: var(--serif); font-size: 22px; color: var(--text); }
        .br-ours.positive { color: #4ade80; }
        .cta-section {
          max-width: 780px;
          margin: 0 auto;
          padding: 40px 24px 120px;
          text-align: center;
        }
        .cta-eyebrow {
          font-size: 11px;
          letter-spacing: 0.2em;
          text-transform: uppercase;
          color: var(--red);
          margin-bottom: 20px;
        }
        .cta-title {
          font-family: var(--serif);
          font-size: clamp(36px, 6vw, 64px);
          font-weight: 400;
          line-height: 1.1;
          margin-bottom: 20px;
        }
        .cta-title em { font-style: italic; }
        .cta-desc {
          font-size: 16px;
          color: var(--muted);
          max-width: 460px;
          margin: 0 auto 48px;
          line-height: 1.7;
        }
        .cta-btn {
          display: inline-flex;
          align-items: center;
          gap: 12px;
          background: var(--red);
          color: #fff;
          font-family: var(--sans);
          font-size: 13px;
          font-weight: 500;
          letter-spacing: 0.1em;
          text-transform: uppercase;
          padding: 18px 40px;
          border-radius: 2px;
          text-decoration: none;
          transition: all 0.2s;
          border: none;
          cursor: pointer;
        }
        .cta-btn:hover { background: #c90f09; transform: translateY(-2px); box-shadow: 0 12px 40px rgba(227,18,11,0.3); }
        .cta-note {
          font-size: 12px;
          color: var(--muted);
          margin-top: 20px;
        }
        footer {
          border-top: 1px solid var(--border);
          padding: 40px;
          display: flex;
          align-items: center;
          justify-content: space-between;
        }
        .footer-logo {
          font-family: var(--sans);
          font-weight: 600;
          font-size: 12px;
          letter-spacing: 0.15em;
          text-transform: uppercase;
        }
        .footer-copy { font-size: 12px; color: var(--muted); }
        .field-error {
          font-size: 12px;
          color: var(--red);
          margin-top: 6px;
        }
        input.error, select.error { border-color: rgba(227,18,11,0.5); }
        .trust-row {
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 32px;
          flex-wrap: wrap;
          margin-top: 16px;
        }
        .trust-item {
          display: flex;
          align-items: center;
          gap: 8px;
          font-size: 12px;
          color: var(--muted);
        }
        .trust-item svg { color: rgba(255,255,255,0.25); }
        @media (max-width: 640px) {
          .header { padding: 0 16px; }
          .header-wordmark { font-size: 1.6rem; }
          .header-cta { font-size: 0.65rem; padding: 10px 16px; }
          .header-signin { display: none; }
          .form-card { padding: 32px 24px; }
          .field-row { grid-template-columns: 1fr; }
          .comparison-grid { grid-template-columns: 1fr; }
          .comparison-col.current-col { order: -1; }
          .savings-inner { grid-template-columns: 1fr; }
          .savings-amount-box { text-align: left; }
          footer { flex-direction: column; gap: 12px; text-align: center; }
          .breakdown-rows { border: none; background: transparent; }
          .breakdown-row-header { display: none; }
          .breakdown-row {
            display: flex;
            flex-direction: column;
            gap: 0;
            padding: 0;
            border-bottom: none;
            margin-bottom: 12px;
            border: 1px solid var(--border);
            border-radius: 4px;
            overflow: hidden;
          }
          .breakdown-row:last-child { margin-bottom: 0; }
          .br-label {
            background: var(--mid);
            font-size: 10px;
            letter-spacing: 0.12em;
            text-transform: uppercase;
            color: var(--muted);
            padding: 10px 16px;
            border-bottom: 1px solid var(--border);
          }
          .br-theirs, .br-ours {
            display: flex;
            align-items: center;
            justify-content: space-between;
            font-size: 18px;
            padding: 14px 16px;
            border-bottom: 1px solid var(--border);
          }
          .br-theirs:last-child, .br-ours:last-child { border-bottom: none; }
          .br-theirs::before {
            content: attr(data-label);
            font-family: var(--sans);
            font-size: 11px;
            letter-spacing: 0.08em;
            text-transform: uppercase;
            color: var(--muted);
            font-weight: 400;
          }
          .br-ours::before {
            content: 'CURRENT';
            font-family: var(--sans);
            font-size: 11px;
            letter-spacing: 0.08em;
            text-transform: uppercase;
            color: var(--red);
            font-weight: 500;
          }
          .demo-overlay { align-items: flex-start; padding: 16px 0; overflow-y: auto; }
          .demo-modal { padding: 40px 24px; max-height: none; }
          .demo-row { grid-template-columns: 1fr; }
        }
      `}</style>

      <div className="pc-page">
        <header className="header">
          <a href="/" className="header-wordmark">CURRENT</a>
          <div className="header-right">
            <a className="header-signin" href="/login">Sign In</a>
            <button className="header-cta" type="button" onClick={openDemoModal}>
              <span>Book a Demo</span>
            </button>
          </div>
        </header>

        <div className={`demo-overlay ${modalOpen ? "open" : ""}`}>
          <div className="demo-backdrop" onClick={() => setModalOpen(false)} />
          <div className="demo-modal">
            <button className="demo-close" type="button" onClick={() => setModalOpen(false)}>&times;</button>
            {demoSuccess ? (
              <>
                <div className="demo-tag">Get Started</div>
                <h2 className="demo-heading">You&apos;re in.</h2>
                <p className="demo-sub">We&apos;ll be in touch shortly to walk through your numbers and the switch properly.</p>
              </>
            ) : (
              <>
                <div className="demo-tag">Get Started</div>
                <h2 className="demo-heading">Let&apos;s talk about<br />your studio.</h2>
                <p className="demo-sub">Book a personalised demo and see how CURRENT can simplify your operations and grow your revenue.</p>
                <form className="demo-form" onSubmit={(event) => void handleDemoSubmit(event)}>
                  <input className="demo-input" type="text" name="studioName" placeholder="Studio name" required />
                  <div className="demo-row">
                    <input className="demo-input" type="text" name="firstName" placeholder="First name" required />
                    <input className="demo-input" type="text" name="lastName" placeholder="Last name" required />
                  </div>
                  <input className="demo-input" type="email" name="email" defaultValue={form.email} placeholder="Email address" required />
                  <textarea
                    className="demo-textarea"
                    name="message"
                    defaultValue={`Currently using ${results.competitorName}. Estimated yearly saving with CURRENT: ${fmt(results.totalSaving, currency)}.`}
                    placeholder="What's your biggest challenge right now? (Optional)"
                  />
                  <button className="demo-submit" type="submit" disabled={submittingDemo}>
                    <span>{submittingDemo ? "Sending..." : "Book My Demo"}</span>
                  </button>
                </form>
                <p className="demo-footer">No commitment. No pressure. Just a conversation.</p>
              </>
            )}
          </div>
        </div>

        <section className="hero">
          <div className="hero-eyebrow">Free Savings Calculator</div>
          <h1>Find out how much you're <em>overpaying</em> for studio software.</h1>
          <p className="hero-sub">Most studio owners are losing thousands every year to inflated subscription costs and excessive transaction fees. See exactly what you're giving away.</p>
          <div className="trust-row">
            <div className="trust-item">Takes 60 seconds</div>
            <div className="trust-item">No commitment</div>
            <div className="trust-item">Instant results</div>
          </div>
          <div className="scroll-hint">Scroll to calculate</div>
        </section>

        <div className="strip">
          <div className="strip-inner">
            {Array.from({ length: 2 }).flatMap(() => [
              "Lower subscription costs",
              "2.2% transaction fees",
              "Full data migration included",
              "Live within 48 hours",
              "24/7 human support",
              "No lock-in contracts",
            ]).map((item, index) => (
              <div className="strip-item" key={`${item}-${index}`}><span className="strip-dot" />{item}</div>
            ))}
          </div>
        </div>

        {!showResults ? (
          <div id="calculator-section">
            <div className="calc-section">
              <div className="section-label">Your Savings Report</div>
              <h2 className="section-title">Three questions.<br /><em>One number that matters.</em></h2>
              <p className="section-desc">Enter your details below and we'll calculate exactly what you're overpaying — in subscription costs, transaction fees, and lost revenue — every single year.</p>

              <div className="steps-indicator">
                {[0,1,2,3].map((step) => (
                  <div
                    key={step}
                    className={`step-dot ${step === currentStep ? "active" : ""} ${step < currentStep ? "done" : ""}`}
                  />
                ))}
              </div>

              <div className="form-card">
                <div className={`step-pane ${currentStep === 0 ? "active" : ""}`}>
                  <div className="step-number">Before we begin —</div>
                  <h3 className="step-question">Where should we send your <em>savings report?</em></h3>
                  <div className="field-row">
                    <div className="field-group">
                      <label htmlFor="email">Email address</label>
                      <input id="email" type="email" placeholder="you@studio.com" autoComplete="email" className={errors.email ? "error" : ""} value={form.email} onChange={(event) => setField("email", event.target.value)} />
                      {errors.email ? <div className="field-error">{errors.email}</div> : null}
                    </div>
                  </div>
                  <button className="btn-primary" type="button" onClick={() => nextStep(0)}>Continue</button>
                </div>

                <div className={`step-pane ${currentStep === 1 ? "active" : ""}`}>
                  <div className="step-number">Question 1 of 3</div>
                  <h3 className="step-question">Which platform are you <em>currently using?</em></h3>
                  <div className="field-group">
                    <label htmlFor="software">Your current software</label>
                    <select id="software" className={errors.software ? "error" : ""} value={form.software} onChange={(event) => setField("software", event.target.value as SoftwareKey | "") }>
                      <option value="" disabled>Select your platform...</option>
                      <option value="mindbody">Mindbody</option>
                      <option value="momence">Momence</option>
                      <option value="glofox">Glofox</option>
                      <option value="bsport">Bsport</option>
                      <option value="other">Other</option>
                    </select>
                    {errors.software ? <div className="field-error">{errors.software}</div> : null}
                  </div>
                  <button className="btn-primary" type="button" onClick={() => nextStep(1)}>Continue</button>
                  <button className="btn-secondary" type="button" onClick={() => prevStep(1)}>← Back</button>
                </div>

                <div className={`step-pane ${currentStep === 2 ? "active" : ""}`}>
                  <div className="step-number">Question 2 of 3</div>
                  <h3 className="step-question">What do you pay in <em>monthly subscription fees?</em></h3>
                  <div className="field-group">
                    <label htmlFor="monthly-cost">Monthly software cost</label>
                    <div className="input-prefix-wrap">
                      <span className="input-prefix">{currency.symbol}</span>
                      <input id="monthly-cost" type="number" placeholder="0" min="0" className={errors.monthlyCost ? "error" : ""} value={form.monthlyCost} onChange={(event) => setField("monthlyCost", event.target.value)} />
                    </div>
                    {errors.monthlyCost ? <div className="field-error">{errors.monthlyCost}</div> : null}
                  </div>
                  <button className="btn-primary" type="button" onClick={() => nextStep(2)}>Continue</button>
                  <button className="btn-secondary" type="button" onClick={() => prevStep(2)}>← Back</button>
                </div>

                <div className={`step-pane ${currentStep === 3 ? "active" : ""}`}>
                  <div className="step-number">Question 3 of 3</div>
                  <h3 className="step-question">What's your average <em>monthly revenue?</em></h3>
                  <div className="field-group">
                    <label htmlFor="monthly-rev">Monthly studio revenue</label>
                    <div className="input-prefix-wrap">
                      <span className="input-prefix">{currency.symbol}</span>
                      <input id="monthly-rev" type="number" placeholder="0" min="0" className={errors.monthlyRevenue ? "error" : ""} value={form.monthlyRevenue} onChange={(event) => setField("monthlyRevenue", event.target.value)} />
                    </div>
                    {errors.monthlyRevenue ? <div className="field-error">{errors.monthlyRevenue}</div> : null}
                  </div>
                  <button className="btn-primary" type="button" onClick={calculateSavings}>Show My Savings Report</button>
                  <button className="btn-secondary" type="button" onClick={() => prevStep(3)}>← Back</button>
                </div>
              </div>
            </div>
          </div>
        ) : null}

        <div id="results-section" className={`results-section ${showResults ? "visible" : ""}`}>
          <div className="results-header">
            <div className="section-label">Your Savings Report</div>
            <div className="saving-amount">{fmt(results.totalSaving, currency)}</div>
            <div className="saving-label">Lost every year by staying on <span>{results.competitorName}</span></div>
          </div>

          <div className="comparison-grid">
            <div className="comparison-col">
              <div className="comp-col-header">
                <div className="comp-col-name">What you're paying now</div>
                <div className="comp-col-label">{results.competitorName}</div>
              </div>
              <div className="metric-row">
                <div className="metric-name">Monthly subscription</div>
                <div className="metric-value loss">{fmt(results.theirMonthly, currency)}</div>
                <div className="metric-sub">per month</div>
              </div>
              <div className="metric-row">
                <div className="metric-name">Subscription cost (yearly)</div>
                <div className="metric-value loss">{fmt(results.theirYearlySub, currency)}</div>
                <div className="metric-sub">per year</div>
              </div>
              <div className="metric-row">
                <div className="metric-name">Transaction fees (yearly)</div>
                <div className="metric-value loss">{fmt(results.theirYearlyTx, currency)}</div>
                <div className="metric-sub">at 2.75% of revenue</div>
              </div>
              <div className="metric-row">
                <div className="metric-name">Total annual cost</div>
                <div className="metric-value loss">{fmt(results.theirTotal, currency)}</div>
              </div>
            </div>

            <div className="comparison-col current-col">
              <div className="comp-col-header">
                <div className="comp-col-name">What you'd pay with</div>
                <div className="comp-col-label red">CURRENT</div>
              </div>
              <div className="metric-row">
                <div className="metric-name">Monthly subscription</div>
                <div className="metric-value gain">{fmt(results.ourMonthly, currency)}</div>
                <div className="metric-sub">per month</div>
              </div>
              <div className="metric-row">
                <div className="metric-name">Subscription cost (yearly)</div>
                <div className="metric-value gain">{fmt(results.ourYearlySub, currency)}</div>
                <div className="metric-sub">per year</div>
              </div>
              <div className="metric-row">
                <div className="metric-name">Transaction fees (yearly)</div>
                <div className="metric-value gain">{fmt(results.ourYearlyTx, currency)}</div>
                <div className="metric-sub">at 2.2% of revenue</div>
              </div>
              <div className="metric-row">
                <div className="metric-name">Total annual cost</div>
                <div className="metric-value gain">{fmt(results.ourTotal, currency)}</div>
              </div>
            </div>
          </div>

          <div className="savings-banner">
            <div className="savings-inner">
              <div>
                <div className="savings-text-label">Your annual saving</div>
                <div className="savings-text-title">You could be keeping<br /><em>this much more</em> every year.</div>
              </div>
              <div className="savings-amount-box">
                <div className="amount">{fmt(results.totalSaving, currency)}</div>
                <div className="per-year">Saved per year</div>
              </div>
            </div>
          </div>

          <div className="breakdown-section">
            <div className="breakdown-title">Where the money goes.</div>
            <div className="breakdown-rows">
              <div className="breakdown-row breakdown-row-header">
                <div>Cost category</div>
                <div>{results.competitorName}</div>
                <div>Current</div>
              </div>
              <div className="breakdown-row">
                <div className="br-label">Monthly subscription</div>
                <div className="br-theirs" data-label={results.competitorName}>{fmt(results.theirMonthly, currency)}</div>
                <div className="br-ours">{fmt(results.ourMonthly, currency)}</div>
              </div>
              <div className="breakdown-row">
                <div className="br-label">Yearly subscription</div>
                <div className="br-theirs" data-label={results.competitorName}>{fmt(results.theirYearlySub, currency)}</div>
                <div className="br-ours">{fmt(results.ourYearlySub, currency)}</div>
              </div>
              <div className="breakdown-row">
                <div className="br-label">Transaction fees (yearly)</div>
                <div className="br-theirs" data-label={results.competitorName}>{fmt(results.theirYearlyTx, currency)}</div>
                <div className="br-ours">{fmt(results.ourYearlyTx, currency)}</div>
              </div>
              <div className="breakdown-row">
                <div className="br-label">Total cost per year</div>
                <div className="br-theirs" data-label={results.competitorName}>{fmt(results.theirTotal, currency)}</div>
                <div className="br-ours positive">{fmt(results.ourTotal, currency)}</div>
              </div>
            </div>
          </div>

          <div className="cta-section">
            <div className="cta-eyebrow">Ready to switch?</div>
            <h2 className="cta-title">Book a call with<br />the <em>Current</em> team.</h2>
            <p className="cta-desc">We'll walk you through the full platform, handle your data migration, and have you live within 48 hours. No pressure. No commitment.</p>
            <button type="button" className="cta-btn" onClick={openDemoModal}>Book a Demo Call</button>
            <p className="cta-note">No commitment. No pressure. Just a conversation.</p>
          </div>
        </div>

        <footer>
          <div className="footer-logo">Current</div>
          <div className="footer-copy">© 2026 CURRENT. Built for studios that want more.</div>
        </footer>

      </div>
    </div>
  )
}
