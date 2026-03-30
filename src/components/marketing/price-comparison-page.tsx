"use client"

import { useMemo, useState } from "react"

const SOFTWARE_OPTIONS = [
  { value: "momence", label: "Momence", feeRate: 0.0275 },
  { value: "mindbody", label: "Mindbody", feeRate: 0.0275 },
  { value: "glofox", label: "Glofox", feeRate: 0.0275 },
  { value: "bsport", label: "Bsport", feeRate: 0.0275 },
  { value: "other", label: "Other", feeRate: 0.0275 },
] as const

const CURRENT_TRANSACTION_RATE = 0.022
const CURRENT_SUBSCRIPTION_MULTIPLIER = 0.85

type Step = 1 | 2 | 3

type CalculatorState = {
  email: string
  phone: string
  software: string
  monthlySoftwareCost: string
  monthlyRevenue: string
}

function currency(value: number) {
  return new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency: "GBP",
    maximumFractionDigits: 0,
  }).format(Math.max(0, value))
}

function percentage(value: number) {
  return `${(value * 100).toFixed(2)}%`
}

export default function PriceComparisonPage({ className }: { className: string }) {
  const [step, setStep] = useState<Step>(1)
  const [error, setError] = useState<string | null>(null)
  const [form, setForm] = useState<CalculatorState>({
    email: "",
    phone: "",
    software: "momence",
    monthlySoftwareCost: "",
    monthlyRevenue: "",
  })

  const selectedSoftware = SOFTWARE_OPTIONS.find((option) => option.value === form.software) ?? SOFTWARE_OPTIONS[0]

  const calculations = useMemo(() => {
    const monthlySoftwareCost = Number(form.monthlySoftwareCost) || 0
    const monthlyRevenue = Number(form.monthlyRevenue) || 0

    const currentSubscriptionYearly = monthlySoftwareCost * CURRENT_SUBSCRIPTION_MULTIPLIER * 12
    const currentTransactionYearly = monthlyRevenue * CURRENT_TRANSACTION_RATE * 12
    const competitorSubscriptionYearly = monthlySoftwareCost * 12
    const competitorTransactionYearly = monthlyRevenue * selectedSoftware.feeRate * 12
    const competitorTotalYearly = competitorSubscriptionYearly + competitorTransactionYearly
    const currentTotalYearly = currentSubscriptionYearly + currentTransactionYearly
    const savingsYearly = competitorTotalYearly - currentTotalYearly

    return {
      monthlySoftwareCost,
      monthlyRevenue,
      competitorSubscriptionYearly,
      competitorTransactionYearly,
      competitorTotalYearly,
      currentSubscriptionYearly,
      currentTransactionYearly,
      currentTotalYearly,
      savingsYearly,
    }
  }, [form.monthlyRevenue, form.monthlySoftwareCost, selectedSoftware.feeRate])

  function updateField(field: keyof CalculatorState, value: string) {
    setForm((current) => ({ ...current, [field]: value }))
    if (error) setError(null)
  }

  function handleContactContinue() {
    if (!form.email.trim() || !form.phone.trim()) {
      setError("Add your email and phone number to see your savings.")
      return
    }

    setError(null)
    setStep(2)
  }

  function handleCalculate() {
    if (!form.monthlySoftwareCost.trim() || !form.monthlyRevenue.trim()) {
      setError("Add your current monthly software cost and average monthly revenue first.")
      return
    }

    const monthlySoftwareCost = Number(form.monthlySoftwareCost)
    const monthlyRevenue = Number(form.monthlyRevenue)

    if (!Number.isFinite(monthlySoftwareCost) || monthlySoftwareCost <= 0) {
      setError("Enter a valid monthly software cost.")
      return
    }

    if (!Number.isFinite(monthlyRevenue) || monthlyRevenue <= 0) {
      setError("Enter a valid average monthly revenue.")
      return
    }

    setError(null)
    setStep(3)
  }

  return (
    <div className={className}>
      <style>{`
        .pc-shell {
          --red: #E3120B;
          --dark-red: #B10E08;
          --ink: #0C0C0C;
          --muted: #666;
          --cream: #F0ECE6;
          --off: #E8E4DE;
          --dark: #0C0C0C;
          --serif: var(--font-v6-display), "Instrument Serif", Georgia, serif;
          --body: var(--font-v6-body), "Urbanist", system-ui, sans-serif;
          min-height: 100vh;
          background: var(--cream);
          color: var(--ink);
          font-family: var(--body);
          -webkit-font-smoothing: antialiased;
        }
        .pc-shell * { box-sizing: border-box; }
        .pc-shell a { text-decoration: none; }
        .pc-container { width: min(1280px, calc(100% - 48px)); margin: 0 auto; }
        .pc-header {
          position: sticky;
          top: 0;
          z-index: 30;
          display: flex;
          align-items: center;
          justify-content: space-between;
          padding: 22px 0;
          backdrop-filter: blur(14px);
          background: rgba(240, 236, 230, 0.82);
        }
        .pc-wordmark {
          font-family: var(--serif);
          font-style: italic;
          font-size: 2.1rem;
          letter-spacing: -0.04em;
          color: var(--ink);
        }
        .pc-header-actions { display: flex; align-items: center; gap: 18px; }
        .pc-header-link {
          font: 400 0.82rem/1 var(--body);
          color: rgba(12,12,12,0.56);
        }
        .pc-header-link:hover { color: var(--ink); }
        .pc-header-cta {
          font: 600 0.72rem/1 var(--body);
          letter-spacing: 0.1em;
          text-transform: uppercase;
          color: #fff;
          background: var(--ink);
          padding: 13px 24px;
          border: none;
          cursor: pointer;
          transition: opacity 0.25s ease, transform 0.25s ease;
        }
        .pc-header-cta:hover { opacity: 0.9; transform: translateY(-1px); }
        .pc-hero {
          padding: 64px 0 44px;
          background:
            radial-gradient(circle at top right, rgba(227,18,11,0.08), transparent 28%),
            linear-gradient(180deg, rgba(255,255,255,0.5) 0%, rgba(240,236,230,1) 72%);
        }
        .pc-hero-grid {
          display: grid;
          grid-template-columns: minmax(0, 1.05fr) minmax(390px, 0.95fr);
          gap: 40px;
          align-items: start;
        }
        .pc-tag {
          display: inline-flex;
          align-items: center;
          gap: 12px;
          font: 600 0.58rem/1 var(--body);
          letter-spacing: 0.3em;
          text-transform: uppercase;
          color: var(--red);
          margin-bottom: 20px;
        }
        .pc-tag::before {
          content: "";
          width: 34px;
          height: 1px;
          background: var(--red);
        }
        .pc-heading {
          font-family: var(--serif);
          font-style: italic;
          font-size: clamp(3.8rem, 7vw, 7rem);
          line-height: 0.94;
          letter-spacing: -0.05em;
          max-width: 9ch;
        }
        .pc-heading .accent { color: var(--red); }
        .pc-sub {
          margin-top: 22px;
          max-width: 620px;
          font: 300 clamp(1rem, 1.8vw, 1.16rem)/1.7 var(--body);
          color: rgba(12,12,12,0.66);
        }
        .pc-mini-stats {
          display: grid;
          grid-template-columns: repeat(3, minmax(0, 1fr));
          gap: 14px;
          margin-top: 34px;
        }
        .pc-mini-stat {
          background: rgba(255,255,255,0.62);
          border: 1px solid rgba(12,12,12,0.06);
          padding: 18px 18px 20px;
          backdrop-filter: blur(14px);
          box-shadow: 0 14px 40px rgba(12,12,12,0.06);
        }
        .pc-mini-stat-value {
          font: 500 clamp(1.6rem, 2.6vw, 2rem)/1 var(--body);
          letter-spacing: -0.05em;
          margin-bottom: 10px;
        }
        .pc-mini-stat-label {
          font: 500 0.66rem/1.4 var(--body);
          letter-spacing: 0.14em;
          text-transform: uppercase;
          color: rgba(12,12,12,0.46);
        }
        .pc-calculator {
          position: relative;
          overflow: hidden;
          background: rgba(255,255,255,0.72);
          border: 1px solid rgba(12,12,12,0.07);
          box-shadow: 0 28px 90px rgba(12,12,12,0.11), 0 4px 14px rgba(12,12,12,0.05);
          backdrop-filter: blur(18px);
        }
        .pc-calculator::before {
          content: "";
          position: absolute;
          inset: 0;
          background: linear-gradient(140deg, rgba(255,255,255,0.45), rgba(255,255,255,0.08));
          pointer-events: none;
        }
        .pc-calculator-inner { position: relative; padding: 30px; }
        .pc-calculator-top {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 16px;
          margin-bottom: 26px;
        }
        .pc-panel-title {
          font: 600 0.8rem/1 var(--body);
          letter-spacing: 0.14em;
          text-transform: uppercase;
          color: rgba(12,12,12,0.5);
        }
        .pc-steps { display: flex; gap: 8px; }
        .pc-step {
          width: 34px;
          height: 34px;
          border-radius: 999px;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          border: 1px solid rgba(12,12,12,0.08);
          background: rgba(255,255,255,0.7);
          font: 600 0.76rem/1 var(--body);
          color: rgba(12,12,12,0.48);
        }
        .pc-step.active {
          color: #fff;
          background: var(--red);
          border-color: var(--red);
        }
        .pc-form-grid {
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          gap: 16px;
        }
        .pc-field, .pc-field-full { display: flex; flex-direction: column; gap: 10px; }
        .pc-field-full { grid-column: 1 / -1; }
        .pc-label {
          font: 500 0.68rem/1 var(--body);
          letter-spacing: 0.12em;
          text-transform: uppercase;
          color: rgba(12,12,12,0.44);
        }
        .pc-input, .pc-select {
          width: 100%;
          border: 1px solid rgba(12,12,12,0.08);
          background: rgba(255,255,255,0.92);
          color: var(--ink);
          padding: 17px 18px;
          font: 400 0.94rem/1.2 var(--body);
          outline: none;
          transition: border-color 0.2s ease, box-shadow 0.2s ease;
          box-shadow: inset 0 1px 2px rgba(12,12,12,0.03);
        }
        .pc-input:focus, .pc-select:focus {
          border-color: rgba(227,18,11,0.45);
          box-shadow: 0 0 0 4px rgba(227,18,11,0.08);
        }
        .pc-hint {
          font: 300 0.82rem/1.6 var(--body);
          color: rgba(12,12,12,0.58);
        }
        .pc-error {
          margin-top: 16px;
          padding: 14px 16px;
          background: rgba(227,18,11,0.07);
          border: 1px solid rgba(227,18,11,0.14);
          color: var(--dark-red);
          font: 500 0.86rem/1.5 var(--body);
        }
        .pc-actions {
          display: flex;
          flex-wrap: wrap;
          gap: 12px;
          margin-top: 22px;
        }
        .pc-btn {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 10px;
          min-height: 56px;
          padding: 0 22px;
          border: 0;
          cursor: pointer;
          font: 600 0.78rem/1 var(--body);
          letter-spacing: 0.1em;
          text-transform: uppercase;
          transition: transform 0.25s ease, opacity 0.25s ease;
        }
        .pc-btn:hover { transform: translateY(-1px); }
        .pc-btn-primary { background: var(--red); color: #fff; }
        .pc-btn-secondary {
          background: transparent;
          color: var(--ink);
          border: 1px solid rgba(12,12,12,0.08);
        }
        .pc-results {
          padding: 48px 0 28px;
          background: var(--off);
          border-top: 1px solid rgba(12,12,12,0.06);
        }
        .pc-results-top {
          display: flex;
          align-items: end;
          justify-content: space-between;
          gap: 24px;
          margin-bottom: 28px;
        }
        .pc-results-heading {
          font-family: var(--serif);
          font-style: italic;
          font-size: clamp(2.8rem, 5vw, 4.8rem);
          line-height: 0.94;
          letter-spacing: -0.04em;
        }
        .pc-results-sub {
          max-width: 560px;
          font: 300 0.98rem/1.7 var(--body);
          color: rgba(12,12,12,0.62);
        }
        .pc-results-grid {
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          gap: 22px;
        }
        .pc-result-card {
          background: rgba(255,255,255,0.74);
          border: 1px solid rgba(12,12,12,0.06);
          box-shadow: 0 20px 60px rgba(12,12,12,0.08);
          overflow: hidden;
        }
        .pc-result-card.current {
          background: linear-gradient(180deg, rgba(12,12,12,0.96), rgba(12,12,12,0.92));
          color: #fff;
        }
        .pc-result-head {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 16px;
          padding: 24px 24px 0;
        }
        .pc-result-title {
          font: 600 0.74rem/1 var(--body);
          letter-spacing: 0.16em;
          text-transform: uppercase;
          color: rgba(12,12,12,0.46);
        }
        .pc-result-card.current .pc-result-title { color: rgba(255,255,255,0.52); }
        .pc-result-brand {
          font-family: var(--serif);
          font-style: italic;
          font-size: 1.9rem;
          letter-spacing: -0.04em;
          color: var(--ink);
        }
        .pc-result-card.current .pc-result-brand { color: #fff; }
        .pc-result-body { padding: 18px 24px 24px; }
        .pc-total {
          font: 600 clamp(2.6rem, 4vw, 3.5rem)/0.92 var(--body);
          letter-spacing: -0.08em;
        }
        .pc-total-caption {
          margin-top: 10px;
          font: 500 0.72rem/1.4 var(--body);
          letter-spacing: 0.14em;
          text-transform: uppercase;
          color: rgba(12,12,12,0.44);
        }
        .pc-result-card.current .pc-total-caption { color: rgba(255,255,255,0.46); }
        .pc-line-items {
          margin-top: 26px;
          border-top: 1px solid rgba(12,12,12,0.08);
        }
        .pc-result-card.current .pc-line-items { border-top-color: rgba(255,255,255,0.09); }
        .pc-line-item {
          display: flex;
          justify-content: space-between;
          gap: 16px;
          padding: 14px 0;
          border-bottom: 1px solid rgba(12,12,12,0.08);
          font: 400 0.92rem/1.45 var(--body);
        }
        .pc-result-card.current .pc-line-item { border-bottom-color: rgba(255,255,255,0.07); }
        .pc-line-item:last-child { border-bottom: none; }
        .pc-line-label { color: rgba(12,12,12,0.58); }
        .pc-result-card.current .pc-line-label { color: rgba(255,255,255,0.6); }
        .pc-line-value { font-weight: 600; }
        .pc-savings-banner {
          margin-top: 22px;
          display: grid;
          grid-template-columns: 1.1fr 0.9fr;
          gap: 22px;
          align-items: stretch;
        }
        .pc-savings-card {
          background: var(--red);
          color: #fff;
          padding: 26px 26px 28px;
          box-shadow: 0 22px 60px rgba(227,18,11,0.26);
        }
        .pc-savings-kicker {
          font: 600 0.7rem/1 var(--body);
          letter-spacing: 0.16em;
          text-transform: uppercase;
          color: rgba(255,255,255,0.74);
        }
        .pc-savings-value {
          margin-top: 14px;
          font: 600 clamp(3rem, 6vw, 4.8rem)/0.92 var(--body);
          letter-spacing: -0.09em;
        }
        .pc-savings-body {
          margin-top: 12px;
          max-width: 42ch;
          font: 300 0.98rem/1.7 var(--body);
          color: rgba(255,255,255,0.88);
        }
        .pc-call-card {
          background: rgba(12,12,12,0.96);
          color: #fff;
          padding: 26px;
          display: flex;
          flex-direction: column;
          justify-content: space-between;
          gap: 18px;
        }
        .pc-call-title {
          font-family: var(--serif);
          font-style: italic;
          font-size: clamp(2rem, 3vw, 2.8rem);
          line-height: 0.95;
          letter-spacing: -0.04em;
        }
        .pc-call-body {
          font: 300 0.94rem/1.7 var(--body);
          color: rgba(255,255,255,0.72);
        }
        .pc-call-link {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          min-height: 56px;
          padding: 0 22px;
          background: #fff;
          color: var(--ink);
          font: 600 0.78rem/1 var(--body);
          letter-spacing: 0.1em;
          text-transform: uppercase;
        }
        .pc-footnote {
          padding: 18px 0 60px;
          font: 300 0.84rem/1.7 var(--body);
          color: rgba(12,12,12,0.5);
        }
        @media (max-width: 1080px) {
          .pc-hero-grid, .pc-results-grid, .pc-savings-banner { grid-template-columns: 1fr; }
          .pc-results-top { align-items: start; }
        }
        @media (max-width: 720px) {
          .pc-container { width: calc(100% - 24px); }
          .pc-header { padding: 16px 0; }
          .pc-wordmark { font-size: 1.55rem; }
          .pc-header-link { display: none; }
          .pc-header-cta { padding: 12px 16px; }
          .pc-hero { padding: 42px 0 26px; }
          .pc-heading { max-width: none; font-size: clamp(3.1rem, 16vw, 4.4rem); }
          .pc-sub { font-size: 0.96rem; }
          .pc-mini-stats, .pc-form-grid { grid-template-columns: 1fr; }
          .pc-calculator-inner { padding: 22px 18px; }
          .pc-results { padding-top: 36px; }
          .pc-result-head, .pc-result-body, .pc-savings-card, .pc-call-card { padding-left: 18px; padding-right: 18px; }
          .pc-actions { flex-direction: column; }
          .pc-btn, .pc-call-link { width: 100%; }
        }
      `}</style>

      <div className="pc-shell">
        <div className="pc-container">
          <header className="pc-header">
            <a href="/" className="pc-wordmark">CURRENT</a>
            <div className="pc-header-actions">
              <a href="/sales-deck" className="pc-header-link">Sales Deck</a>
              <a href="/book-demo" className="pc-header-cta">Book a Call</a>
            </div>
          </header>
        </div>

        <section className="pc-hero">
          <div className="pc-container">
            <div className="pc-hero-grid">
              <div>
                <div className="pc-tag">Price Comparison</div>
                <h1 className="pc-heading">
                  See exactly what your studio could <span className="accent">save with CURRENT.</span>
                </h1>
                <p className="pc-sub">
                  Put your current setup next to CURRENT and we’ll show you the yearly difference across software cost and transaction fees.
                  Same revenue. Cleaner economics.
                </p>
                <div className="pc-mini-stats">
                  <div className="pc-mini-stat">
                    <div className="pc-mini-stat-value">85%</div>
                    <div className="pc-mini-stat-label">of your current software fee</div>
                  </div>
                  <div className="pc-mini-stat">
                    <div className="pc-mini-stat-value">2.20%</div>
                    <div className="pc-mini-stat-label">CURRENT transaction rate</div>
                  </div>
                  <div className="pc-mini-stat">
                    <div className="pc-mini-stat-value">12 mo</div>
                    <div className="pc-mini-stat-label">annualised savings view</div>
                  </div>
                </div>
              </div>

              <div className="pc-calculator">
                <div className="pc-calculator-inner">
                  <div className="pc-calculator-top">
                    <div>
                      <div className="pc-panel-title">Savings Calculator</div>
                    </div>
                    <div className="pc-steps">
                      <div className={`pc-step ${step >= 1 ? "active" : ""}`}>1</div>
                      <div className={`pc-step ${step >= 2 ? "active" : ""}`}>2</div>
                      <div className={`pc-step ${step >= 3 ? "active" : ""}`}>3</div>
                    </div>
                  </div>

                  {step === 1 ? (
                    <>
                      <div className="pc-form-grid">
                        <div className="pc-field-full">
                          <label className="pc-label" htmlFor="pc-email">Email Address</label>
                          <input
                            id="pc-email"
                            className="pc-input"
                            type="email"
                            placeholder="you@studio.com"
                            value={form.email}
                            onChange={(event) => updateField("email", event.target.value)}
                          />
                        </div>
                        <div className="pc-field-full">
                          <label className="pc-label" htmlFor="pc-phone">Phone Number</label>
                          <input
                            id="pc-phone"
                            className="pc-input"
                            type="tel"
                            placeholder="+44 ..."
                            value={form.phone}
                            onChange={(event) => updateField("phone", event.target.value)}
                          />
                        </div>
                      </div>
                      <p className="pc-hint">We start with your contact details so you can keep your savings breakdown and book a migration call right after.</p>
                    </>
                  ) : null}

                  {step === 2 ? (
                    <>
                      <div className="pc-form-grid">
                        <div className="pc-field-full">
                          <label className="pc-label" htmlFor="pc-software">Current software</label>
                          <select
                            id="pc-software"
                            className="pc-select"
                            value={form.software}
                            onChange={(event) => updateField("software", event.target.value)}
                          >
                            {SOFTWARE_OPTIONS.map((option) => (
                              <option key={option.value} value={option.value}>{option.label}</option>
                            ))}
                          </select>
                        </div>
                        <div className="pc-field">
                          <label className="pc-label" htmlFor="pc-monthly-cost">Current monthly software cost</label>
                          <input
                            id="pc-monthly-cost"
                            className="pc-input"
                            type="number"
                            min="0"
                            step="0.01"
                            placeholder="450"
                            value={form.monthlySoftwareCost}
                            onChange={(event) => updateField("monthlySoftwareCost", event.target.value)}
                          />
                        </div>
                        <div className="pc-field">
                          <label className="pc-label" htmlFor="pc-monthly-revenue">Average monthly revenue</label>
                          <input
                            id="pc-monthly-revenue"
                            className="pc-input"
                            type="number"
                            min="0"
                            step="0.01"
                            placeholder="40000"
                            value={form.monthlyRevenue}
                            onChange={(event) => updateField("monthlyRevenue", event.target.value)}
                          />
                        </div>
                      </div>
                      <p className="pc-hint">
                        We’re using {percentage(selectedSoftware.feeRate)} for {selectedSoftware.label} transaction fees for now and {percentage(CURRENT_TRANSACTION_RATE)} for CURRENT.
                      </p>
                    </>
                  ) : null}

                  {step === 3 ? (
                    <>
                      <div className="pc-form-grid">
                        <div className="pc-field-full">
                          <label className="pc-label">You’re currently with</label>
                          <div className="pc-input">{selectedSoftware.label}</div>
                        </div>
                        <div className="pc-field">
                          <label className="pc-label">Current monthly software</label>
                          <div className="pc-input">{currency(calculations.monthlySoftwareCost)}</div>
                        </div>
                        <div className="pc-field">
                          <label className="pc-label">Average monthly revenue</label>
                          <div className="pc-input">{currency(calculations.monthlyRevenue)}</div>
                        </div>
                      </div>
                      <p className="pc-hint">Your full annual breakdown is ready below. You can go back and tweak the inputs whenever you want.</p>
                    </>
                  ) : null}

                  {error ? <div className="pc-error">{error}</div> : null}

                  <div className="pc-actions">
                    {step === 1 ? (
                      <button type="button" className="pc-btn pc-btn-primary" onClick={handleContactContinue}>Continue</button>
                    ) : null}
                    {step === 2 ? (
                      <>
                        <button type="button" className="pc-btn pc-btn-secondary" onClick={() => setStep(1)}>Back</button>
                        <button type="button" className="pc-btn pc-btn-primary" onClick={handleCalculate}>Show My Savings</button>
                      </>
                    ) : null}
                    {step === 3 ? (
                      <>
                        <button type="button" className="pc-btn pc-btn-secondary" onClick={() => setStep(2)}>Edit Numbers</button>
                        <a className="pc-btn pc-btn-primary" href="/book-demo">Book a Call With the Team</a>
                      </>
                    ) : null}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {step === 3 ? (
          <section className="pc-results">
            <div className="pc-container">
              <div className="pc-results-top">
                <div>
                  <div className="pc-tag">Annual Breakdown</div>
                  <h2 className="pc-results-heading">Here’s what staying costs you.</h2>
                </div>
                <p className="pc-results-sub">
                  This comparison annualises both your platform cost and transaction fees so you can see the real financial gap over a full year.
                </p>
              </div>

              <div className="pc-results-grid">
                <div className="pc-result-card">
                  <div className="pc-result-head">
                    <div>
                      <div className="pc-result-title">Your current stack</div>
                      <div className="pc-result-brand">{selectedSoftware.label}</div>
                    </div>
                  </div>
                  <div className="pc-result-body">
                    <div className="pc-total">{currency(calculations.competitorTotalYearly)}</div>
                    <div className="pc-total-caption">Total yearly cost on {selectedSoftware.label}</div>
                    <div className="pc-line-items">
                      <div className="pc-line-item">
                        <span className="pc-line-label">Subscription cost per year</span>
                        <span className="pc-line-value">{currency(calculations.competitorSubscriptionYearly)}</span>
                      </div>
                      <div className="pc-line-item">
                        <span className="pc-line-label">Transaction fees per year</span>
                        <span className="pc-line-value">{currency(calculations.competitorTransactionYearly)}</span>
                      </div>
                      <div className="pc-line-item">
                        <span className="pc-line-label">Losing per year by not switching</span>
                        <span className="pc-line-value">{currency(calculations.savingsYearly)}</span>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="pc-result-card current">
                  <div className="pc-result-head">
                    <div>
                      <div className="pc-result-title">With CURRENT</div>
                      <div className="pc-result-brand">CURRENT</div>
                    </div>
                  </div>
                  <div className="pc-result-body">
                    <div className="pc-total">{currency(calculations.currentTotalYearly)}</div>
                    <div className="pc-total-caption">Total yearly cost on CURRENT</div>
                    <div className="pc-line-items">
                      <div className="pc-line-item">
                        <span className="pc-line-label">Subscription cost per year</span>
                        <span className="pc-line-value">{currency(calculations.currentSubscriptionYearly)}</span>
                      </div>
                      <div className="pc-line-item">
                        <span className="pc-line-label">Transaction fees per year</span>
                        <span className="pc-line-value">{currency(calculations.currentTransactionYearly)}</span>
                      </div>
                      <div className="pc-line-item">
                        <span className="pc-line-label">Saving every year by switching</span>
                        <span className="pc-line-value">{currency(calculations.savingsYearly)}</span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <div className="pc-savings-banner">
                <div className="pc-savings-card">
                  <div className="pc-savings-kicker">Annual saving with CURRENT</div>
                  <div className="pc-savings-value">{currency(calculations.savingsYearly)}</div>
                  <p className="pc-savings-body">
                    Same studio. Same revenue. Cleaner subscription pricing and lower transaction fees. That’s what drops straight back into the business every year.
                  </p>
                </div>
                <div className="pc-call-card">
                  <div>
                    <div className="pc-call-title">Want us to map your exact switch?</div>
                    <p className="pc-call-body">
                      Book a call with the team and we’ll walk through migration, branding, pricing, and what your studio setup would look like inside CURRENT.
                    </p>
                  </div>
                  <a href="/book-demo" className="pc-call-link">Book a Call With the Team</a>
                </div>
              </div>

              <div className="pc-footnote">
                Comparison is based on the monthly figures you entered, an estimated {percentage(selectedSoftware.feeRate)} competitor transaction fee, CURRENT transaction fees at {percentage(CURRENT_TRANSACTION_RATE)}, and CURRENT subscription pricing at 85% of your current monthly software cost.
              </div>
            </div>
          </section>
        ) : null}
      </div>
    </div>
  )
}
