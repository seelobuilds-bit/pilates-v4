"use client"

import Link from "next/link"
import { useEffect, useRef, useState, type FormEvent } from "react"

// Landing page for studio owners reached by outreach (cold email): the features studios like most,
// shown the way the "What's new" guides show them, plus a two-question saving calculator.
// Offer agreed with Charlie (25 Nov 2026): CURRENT costs 30% less than what a studio pays its
// current booking software each month.

export type LandingCurrency = "EUR" | "GBP"

const SAVING_SHARE = 0.3

const SYSTEMS = [
  { id: "mindbody", label: "Mindbody" },
  { id: "momence", label: "Momence" },
  { id: "glofox", label: "Glofox" },
  { id: "bsport", label: "bsport" },
  { id: "legitfit", label: "LegitFit" },
  { id: "wix", label: "Wix" },
  { id: "other", label: "Something else" },
] as const

type SystemId = (typeof SYSTEMS)[number]["id"]

const CURRENCY_LOCALE: Record<LandingCurrency, string> = { EUR: "en-IE", GBP: "en-GB" }
const CURRENCY_SYMBOL: Record<LandingCurrency, string> = { EUR: "€", GBP: "£" }

function formatMoney(amount: number, currency: LandingCurrency) {
  return new Intl.NumberFormat(CURRENCY_LOCALE[currency], {
    style: "currency",
    currency,
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(amount)
}

function parseMonthly(raw: string) {
  const cleaned = raw.replace(/[^0-9.]/g, "")
  if (!cleaned) return null
  const amount = Number.parseFloat(cleaned)
  if (!Number.isFinite(amount) || amount < 1) return null
  return Math.min(Math.round(amount), 1_000_000)
}

function systemName(systemId: SystemId | "") {
  if (!systemId || systemId === "other") return ""
  return SYSTEMS.find((system) => system.id === systemId)?.label ?? ""
}

type Quote = {
  system: string
  theirs: number
  ours: number
  saveMonth: number
  saveYear: number
  currency: LandingCurrency
}

function buildQuote(systemId: SystemId | "", monthly: string, currency: LandingCurrency): Quote | null {
  const theirs = parseMonthly(monthly)
  if (!theirs) return null
  const ours = Math.round(theirs * (1 - SAVING_SHARE))
  const saveMonth = theirs - ours
  return { system: systemName(systemId), theirs, ours, saveMonth, saveYear: saveMonth * 12, currency }
}

type FeatureMedia =
  | { kind: "video"; name: string; shape: "wide" | "tall"; label: string }
  | { kind: "app" }

type Feature = {
  id: string
  title: string
  kicker: string
  text: string
  ticks: string[]
  media: FeatureMedia
  quote?: { text: string; by: string }
}

// Every claim below is a live feature (checked against the code and the 20 Nov feature videos).
const FEATURES: Feature[] = [
  {
    id: "app",
    title: "Your own app",
    kicker: "Your studio's name on the App Store and Google Play",
    text: "Members get an app with your name, logo and colours. They book, pay and watch your videos in it, and you can send news straight to their phones.",
    ticks: [
      "Built and published for you, on iPhone and Android",
      "Teachers see their day and check people in",
      "Switch view to see exactly what members and teachers see",
    ],
    media: { kind: "app" },
  },
  {
    id: "booking",
    title: "Booking in a few taps",
    kicker: "On your website, on their phone, in your app",
    text: "Members pick a studio, a class, a teacher and a time, see how many spaces are left, and book with a credit, a pack or a membership.",
    ticks: [
      "Live spaces on every class",
      "A booking box that sits inside your own website",
      "Bring a friend along in the same booking",
    ],
    media: { kind: "video", name: "booking", shape: "tall", label: "A member booking a class on her phone" },
  },
  {
    id: "waitlist",
    title: "A waiting list that fills itself",
    kicker: "Full classes don't end up half empty",
    text: "When a class is full, members join the waiting list in one tap. The moment someone cancels, everyone waiting gets a pop-up on their phone, and the first to tap gets the spot.",
    ticks: [
      "Members see their place on the list",
      "A pop-up on their phone when a spot opens",
      "No more chasing people by text",
    ],
    media: { kind: "video", name: "waitlist", shape: "tall", label: "Joining a waiting list and getting a spot" },
  },
  {
    id: "memberships",
    title: "Intro offers, packs and memberships",
    kicker: "Every way to sell a class",
    text: "Win new faces with an intro offer, sell class packs that save, and set up memberships that renew themselves every month.",
    ticks: [
      "Intro offers for new customers only",
      "Class packs of any size",
      "If a card fails, it tries again and tells the member",
    ],
    media: { kind: "video", name: "memberships", shape: "tall", label: "Intro offers, class packs and memberships" },
  },
  {
    id: "refer",
    title: "Refer a friend",
    kicker: "Your members bring their friends",
    text: "Every member gets their own link to share. Friends land on your booking page with money off, and members earn the reward you choose.",
    ticks: [
      "You choose the reward: a free class or money off",
      "Rewards send themselves",
      "See who's sharing and what their friends spent",
    ],
    media: { kind: "video", name: "refer", shape: "tall", label: "A member sharing a refer-a-friend link" },
  },
  {
    id: "qr",
    title: "QR codes that show what works",
    kicker: "Know which leaflet brought them in",
    text: "Make a QR code for a leaflet, a poster or an event in seconds. Then see how many people scanned it, signed up, booked and spent.",
    ticks: [
      "Add a discount code to any QR code",
      "Change where it goes, even after printing",
      "Download it ready for your printer",
    ],
    media: { kind: "video", name: "qr", shape: "wide", label: "Making a QR code and seeing its sign-ups" },
  },
  {
    id: "reports",
    title: "Reports that answer real questions",
    kicker: "How full is every class? What's selling?",
    text: "See how full every class is by day and by week, what's selling, and how this month compares with the last. All your studios together, or one at a time.",
    ticks: [
      "Revenue by memberships, packs, intro offers and drop-ins",
      "Fill rate day by day and week by week",
      "One studio or all of them",
    ],
    media: { kind: "video", name: "reports", shape: "wide", label: "Reports: revenue by what sold and fill rate" },
    quote: {
      text: "The range of the information that is available with CURRENT is absolutely incredible.",
      by: "Lorcan, owner of Riverflow Pilates",
    },
  },
  {
    id: "teachers",
    title: "A portal for your teachers",
    kicker: "Their classes, their clients, their pay",
    text: "Teachers see their own classes first, who's coming and any health notes. They check people in, mark no-shows and can move a client to another class.",
    ticks: [
      "Health notes before every class",
      "Check-in and no-shows in a tap",
      "Teachers send their invoices, you approve them",
    ],
    media: { kind: "video", name: "teachers", shape: "wide", label: "The teacher portal: class list and check-in" },
  },
  {
    id: "accounting",
    title: "Accounts, sorted",
    kicker: "Your accountant will thank you",
    text: "Profit, costs, receipts and wages in one place, with a statement every month that goes straight to your accountant.",
    ticks: [
      "Rent and bills tracked month by month",
      "Receipts kept with each cost",
      "A monthly statement for your accountant",
    ],
    media: { kind: "video", name: "accounting", shape: "wide", label: "Accounting: profit, costs and statements" },
  },
]

const EVERYDAY = [
  { title: "Your timetable", text: "Repeating classes in seconds. Copy a week into the next two months." },
  { title: "News to every phone", text: "Write an announcement and it pops up on members' phones." },
  { title: "Email marketing", text: "Automatic emails that win back members who've gone quiet." },
  { title: "The Vault", text: "Your own library of on-demand classes, free or paid." },
  { title: "Gifts", text: "Members buy classes as a gift for a friend." },
  { title: "Online shop", text: "Sell your merch and products alongside your classes." },
  { title: "Sign-up waiver", text: "New members agree to your terms as they sign up." },
  { title: "Events and workshops", text: "One-off events with their own booking link." },
  { title: "Discount codes", text: "Codes and offers, and a report on what each one brought in." },
  { title: "One inbox", text: "Members' messages in one place, so nothing gets missed." },
  { title: "Every location", text: "Run several studios from one login." },
  { title: "Teacher invoices", text: "Teachers pick their dates, CURRENT makes the invoice." },
]

const FAQS = [
  {
    q: "Is it really 30% less?",
    a: "Yes. Tell us what you pay your booking system each month and your CURRENT price is 30% lower. We confirm it on a short call before you sign anything.",
  },
  {
    q: "Is there a contract?",
    a: "No lock-in contracts and no hidden fees.",
  },
  {
    q: "Will I lose my clients or their history?",
    a: "No. We move your clients, their history and their memberships across for you, free. Members just confirm their card once.",
  },
  {
    q: "Do my members need a new app?",
    a: "They get your own app, with your studio's name on the App Store and Google Play. They download it once and book as normal.",
  },
  {
    q: "I'm not technical. Will I manage?",
    a: "If you can scroll Instagram, you can use CURRENT. It's made for studio owners, and real people are on hand to help, day and night.",
  },
  {
    q: "Can I see it first?",
    a: "Yes. Have a look around our demo studio right now, or book a demo and we'll walk you through it.",
  },
]

function ArrowIcon() {
  return (
    <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 10h10M11 6l4 4-4 4" />
    </svg>
  )
}

function TickIcon() {
  return (
    <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 10.5l4 4 8-9" />
    </svg>
  )
}

function PlayIcon() {
  return (
    <svg viewBox="0 0 20 20" width="14" height="14" fill="currentColor" aria-hidden="true">
      <path d="M6 4l10 6-10 6z" />
    </svg>
  )
}

// Feature clips: muted loops that play only while on screen, so the page stays light on phones.
function LoopVideo({ name, shape, label }: { name: string; shape: "wide" | "tall"; label: string }) {
  const ref = useRef<HTMLVideoElement>(null)
  const [manual, setManual] = useState(false)

  useEffect(() => {
    const video = ref.current
    if (!video) return
    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    if (reduceMotion || typeof IntersectionObserver === "undefined") {
      setManual(true)
      return
    }
    video.muted = true
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            void video.play().catch(() => setManual(true))
          } else {
            video.pause()
          }
        }
      },
      { threshold: 0.3 },
    )
    observer.observe(video)
    return () => observer.disconnect()
  }, [])

  return (
    <video
      ref={ref}
      className={`sl-video sl-video-${shape}`}
      src={`/studios/${name}.mp4`}
      poster={`/studios/${name}.jpg`}
      width={shape === "wide" ? 1280 : 720}
      height={shape === "wide" ? 720 : 1280}
      muted
      loop
      playsInline
      preload="none"
      controls={manual}
      aria-label={label}
    />
  )
}

function StoryVideo() {
  const ref = useRef<HTMLVideoElement>(null)
  const [started, setStarted] = useState(false)

  return (
    <div className="sl-story">
      <video
        ref={ref}
        src="/studios/lorcan.mp4"
        poster="/studios/lorcan.jpg"
        width={720}
        height={1280}
        playsInline
        preload="none"
        controls={started}
        onPlay={() => setStarted(true)}
        onEnded={() => setStarted(false)}
        aria-label="Lorcan, owner of Riverflow Pilates, on joining CURRENT"
      />
      {!started ? (
        <button
          type="button"
          className="sl-story-play"
          aria-label="Play Lorcan's story, 16 seconds, with sound"
          onClick={() => {
            setStarted(true)
            void ref.current?.play().catch(() => setStarted(false))
          }}
        >
          <span className="sl-story-badge" aria-hidden="true">
            <PlayIcon />
            <span>Watch · 16 sec</span>
          </span>
        </button>
      ) : null}
    </div>
  )
}

function AppScreens() {
  const screens = [
    { src: "/studios/app-member.webp", label: "Members", alt: "The member app playing a class video" },
    { src: "/studios/app-teacher.webp", label: "Teachers", alt: "The teacher view of today's classes" },
    { src: "/studios/app-owner.webp", label: "You", alt: "The owner's profile with Switch view" },
  ]
  return (
    <div className="sl-screens">
      {screens.map((screen) => (
        <figure key={screen.src} className="sl-screen">
          <figcaption className="sl-screen-label">{screen.label}</figcaption>
          <div className="sl-screen-frame">
            <img src={screen.src} alt={screen.alt} width={560} height={666} loading="lazy" decoding="async" />
          </div>
        </figure>
      ))}
    </div>
  )
}

function Calculator({
  systemId,
  monthly,
  currency,
  onSystem,
  onMonthly,
  onCurrency,
  quote,
}: {
  systemId: SystemId | ""
  monthly: string
  currency: LandingCurrency
  onSystem: (value: SystemId) => void
  onMonthly: (value: string) => void
  onCurrency: (value: LandingCurrency) => void
  quote: Quote | null
}) {
  const named = systemName(systemId)
  const theirLabel = named || "Now"

  return (
    <div className="sl-calc" id="price">
      <div className="sl-calc-top">
        <h2 className="sl-calc-title">See your price</h2>
        <p className="sl-calc-note">Two questions</p>
      </div>

      <div className="sl-q" role="group" aria-labelledby="sl-q-system">
        <p className="sl-q-label" id="sl-q-system">
          <span className="sl-q-num">1</span> Which booking system do you use now?
        </p>
        <div className="sl-pills">
          {SYSTEMS.map((system) => (
            <button
              key={system.id}
              type="button"
              className="sl-pill"
              aria-pressed={systemId === system.id}
              onClick={() => onSystem(system.id)}
            >
              {system.label}
            </button>
          ))}
        </div>
      </div>

      <div className="sl-q">
        <label className="sl-q-label" htmlFor="sl-monthly">
          <span className="sl-q-num">2</span> What do you pay {named || "it"} each month?
        </label>
        <div className="sl-money-row">
          <div className="sl-money">
            <span className="sl-money-sym" aria-hidden="true">{CURRENCY_SYMBOL[currency]}</span>
            <input
              id="sl-monthly"
              type="text"
              inputMode="decimal"
              autoComplete="off"
              placeholder="250"
              value={monthly}
              onChange={(event) => onMonthly(event.target.value.replace(/[^0-9.,]/g, "").replace(",", "."))}
            />
            <span className="sl-money-per">a month</span>
          </div>
          <div className="sl-cur" role="group" aria-label="Currency">
            {(["EUR", "GBP"] as const).map((code) => (
              <button
                key={code}
                type="button"
                aria-pressed={currency === code}
                aria-label={code === "EUR" ? "Euro" : "Pounds"}
                onClick={() => onCurrency(code)}
              >
                {CURRENCY_SYMBOL[code]}
              </button>
            ))}
          </div>
        </div>
        <p className="sl-hint">Your monthly bill for the software, add-ons included.</p>
      </div>

      <div className={`sl-result${quote ? "" : " is-empty"}`} aria-live="polite">
        <p className="sl-result-label">Your price with CURRENT</p>
        {quote ? (
          <>
            <p className="sl-result-price">
              <strong>{formatMoney(quote.ours, quote.currency)}</strong>
              <span>a month</span>
            </p>
            <p className="sl-result-was">
              instead of {formatMoney(quote.theirs, quote.currency)} a month{quote.system ? ` on ${quote.system}` : " today"}
            </p>
          </>
        ) : (
          <>
            <p className="sl-result-price">
              <strong>{CURRENCY_SYMBOL[currency]}–</strong>
              <span>a month</span>
            </p>
            <p className="sl-result-was">Answer the two questions to see it.</p>
          </>
        )}

        <div className="sl-bars" aria-hidden="true">
          <div className="sl-bar">
            <span className="sl-bar-name">{theirLabel}</span>
            <span className="sl-bar-track">
              <span className="sl-bar-fill" style={{ width: "100%" }} />
            </span>
            <span className="sl-bar-val">{quote ? formatMoney(quote.theirs, quote.currency) : ""}</span>
          </div>
          <div className="sl-bar sl-bar-us">
            <span className="sl-bar-name">CURRENT</span>
            <span className="sl-bar-track">
              <span className="sl-bar-fill" style={{ width: "70%" }} />
            </span>
            <span className="sl-bar-val">{quote ? formatMoney(quote.ours, quote.currency) : ""}</span>
          </div>
        </div>

        <div className="sl-save">
          <p className="sl-save-month">
            {quote ? (
              <>
                You save <b>{formatMoney(quote.saveMonth, quote.currency)} a month</b>
              </>
            ) : (
              <>That&apos;s 30% off, every month</>
            )}
          </p>
          <p className="sl-save-year">
            <strong>{quote ? formatMoney(quote.saveYear, quote.currency) : "30%"}</strong>
            <span>{quote ? "back a year" : "less"}</span>
          </p>
        </div>

        <a className="sl-btn sl-btn-block" href="#demo">
          <span>{quote ? "Lock in this price" : "Book a demo"}</span>
          <ArrowIcon />
        </a>
        <p className="sl-fine">
          30% below what you pay for your booking software now. Card payment fees are separate. We confirm your price
          on a short call.
        </p>
      </div>
    </div>
  )
}

function DemoForm({ quote, source }: { quote: Quote | null; source: string }) {
  const [status, setStatus] = useState<"idle" | "sending" | "sent" | "error">("idle")
  const [firstName, setFirstName] = useState("")

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const value = (key: string) => String(form.get(key) ?? "").trim()

    // Hidden field only bots fill in: pretend it worked and send nothing.
    if (value("website")) {
      setStatus("sent")
      return
    }

    const name = value("name")
    const message = value("message")
    const calculator = quote
      ? `Price calculator: pays ${quote.system || "their current system"} ${formatMoney(quote.theirs, quote.currency)} a month; shown CURRENT at ${formatMoney(quote.ours, quote.currency)} a month (30% less, saves ${formatMoney(quote.saveYear, quote.currency)} a year).`
      : "Price calculator not used."

    setStatus("sending")
    try {
      const response = await fetch("/api/demo-booking", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contactName: name,
          studioName: value("studio"),
          contactEmail: value("email"),
          contactPhone: value("phone") || undefined,
          currentSoftware: quote?.system || undefined,
          interests: [calculator, message ? `Message: ${message}` : ""].filter(Boolean).join("\n"),
          referralSource: source,
        }),
      })
      if (!response.ok) throw new Error(`Demo request failed (${response.status})`)
      setFirstName(name.split(/\s+/)[0] ?? "")
      setStatus("sent")
    } catch {
      setStatus("error")
    }
  }

  if (status === "sent") {
    return (
      <div className="sl-form sl-sent" role="status">
        <p className="sl-tag">Request sent</p>
        <h3>Thanks{firstName ? `, ${firstName}` : ""}.</h3>
        <p>We&apos;ll be in touch shortly to find a time that suits you.</p>
        {quote ? (
          <p className="sl-sent-price">
            Your price: <b>{formatMoney(quote.ours, quote.currency)} a month</b>, saving{" "}
            {formatMoney(quote.saveYear, quote.currency)} a year.
          </p>
        ) : null}
      </div>
    )
  }

  return (
    <form className="sl-form" onSubmit={(event) => void handleSubmit(event)}>
      <h3>Book your demo</h3>
      <div className="sl-fields">
        <div className="sl-field-row">
          <div className="sl-field">
            <label htmlFor="sl-name">Your name</label>
            <input id="sl-name" name="name" type="text" autoComplete="name" required />
          </div>
          <div className="sl-field">
            <label htmlFor="sl-studio">Studio name</label>
            <input id="sl-studio" name="studio" type="text" autoComplete="organization" required />
          </div>
        </div>
        <div className="sl-field-row">
          <div className="sl-field">
            <label htmlFor="sl-email">Email</label>
            <input id="sl-email" name="email" type="email" autoComplete="email" required />
          </div>
          <div className="sl-field">
            <label htmlFor="sl-phone">
              Phone <span className="sl-optional">(optional)</span>
            </label>
            <input id="sl-phone" name="phone" type="tel" autoComplete="tel" />
          </div>
        </div>
        <div className="sl-field">
          <label htmlFor="sl-message">
            Anything we should know? <span className="sl-optional">(optional)</span>
          </label>
          <textarea id="sl-message" name="message" rows={3} />
        </div>
        <div className="sl-hp" aria-hidden="true">
          <label htmlFor="sl-website">Website</label>
          <input id="sl-website" name="website" type="text" tabIndex={-1} autoComplete="off" />
        </div>
      </div>
      <button className="sl-btn sl-btn-block" type="submit" disabled={status === "sending"}>
        <span>{status === "sending" ? "Sending…" : "Book my demo"}</span>
        {status === "sending" ? null : <ArrowIcon />}
      </button>
      {status === "error" ? (
        <p className="sl-form-error" role="alert">
          That didn&apos;t send. Please try again in a moment.
        </p>
      ) : null}
      <p className="sl-form-note">A short video call. No pressure, no contract.</p>
    </form>
  )
}

export default function StudioLandingPage({ initialCurrency = "EUR" }: { initialCurrency?: LandingCurrency }) {
  const [systemId, setSystemId] = useState<SystemId | "">("")
  const [monthly, setMonthly] = useState("")
  const [currency, setCurrency] = useState<LandingCurrency>(initialCurrency)
  const [source, setSource] = useState("studios-page")

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const parts = ["studios-page", params.get("utm_source"), params.get("utm_campaign")]
      .filter((part): part is string => Boolean(part && part.trim()))
      .map((part) => part.trim().slice(0, 60))
    setSource(parts.join(" / "))
  }, [])

  const quote = buildQuote(systemId, monthly, currency)

  return (
    <div className="sl">
      <style dangerouslySetInnerHTML={{ __html: STYLES }} />

      <header className="sl-header">
        <div className="sl-wrap sl-header-in">
          <Link className="sl-word" href="/">
            CURRENT
          </Link>
          <nav className="sl-nav" aria-label="Main">
            <a className="sl-nav-link" href="#features">
              Features
            </a>
            <Link className="sl-nav-link" href="/demo/access?next=/studio">
              See it live
            </Link>
            <a className="sl-btn sl-btn-sm" href="#demo">
              <span>Book a demo</span>
            </a>
          </nav>
        </div>
      </header>

      <main>
        <section className="sl-hero">
          <div className="sl-wrap sl-hero-grid">
            <div className="sl-hero-copy">
              <p className="sl-tag">For Pilates studios</p>
              <h1 className="sl-h1">
                <span>Better studio software.</span>
                <span className="sl-red">For 30% less.</span>
              </h1>
              <p className="sl-lead">
                Booking, payments, <b>your own app</b>, marketing and reports, all in one place. Tell us what you pay now
                and see your price.
              </p>
              <ul className="sl-proofs">
                <li>
                  <TickIcon /> Free switch-over
                </li>
                <li>
                  <TickIcon /> No lock-in contract
                </li>
                <li>
                  <TickIcon /> Real people, day and night
                </li>
              </ul>
              <p className="sl-hero-alt">
                <Link href="/demo/access?next=/studio">
                  Or look around our demo studio <ArrowIcon />
                </Link>
              </p>
            </div>
            <Calculator
              systemId={systemId}
              monthly={monthly}
              currency={currency}
              onSystem={setSystemId}
              onMonthly={setMonthly}
              onCurrency={setCurrency}
              quote={quote}
            />
          </div>
        </section>

        <section className="sl-trust" aria-labelledby="sl-trust-title">
          <div className="sl-wrap sl-trust-grid">
            <StoryVideo />
            <div className="sl-trust-copy">
              <p className="sl-tag">Studio stories</p>
              <blockquote className="sl-quote" id="sl-trust-title">
                &ldquo;I couldn&apos;t recommend CURRENT highly enough.&rdquo;
              </blockquote>
              <p className="sl-cite">
                <b>Lorcan</b>, owner of Riverflow Pilates
              </p>
              <ul className="sl-minis">
                <li>&ldquo;They get back to me immediately on absolutely everything.&rdquo;</li>
                <li>&ldquo;You&apos;re getting way more bang for your buck.&rdquo;</li>
              </ul>
              <p className="sl-trusted">
                Running every day at <b>Reformed</b> and <b>Riverflow Pilates</b>.
              </p>
            </div>
          </div>
        </section>

        <section className="sl-features" id="features" aria-labelledby="sl-features-title">
          <div className="sl-wrap">
            <p className="sl-tag">What you get</p>
            <h2 className="sl-h2" id="sl-features-title">
              Everything your studio runs on, <em>in one place.</em>
            </h2>
            <p className="sl-sub">The parts studio owners love most. Every one is live today.</p>

            <nav className="sl-glance" aria-label="Features">
              {FEATURES.map((feature, index) => (
                <a key={feature.id} className="sl-tile" href={`#f-${feature.id}`}>
                  <span className="sl-tile-num">{index + 1}</span>
                  <span>
                    <b>{feature.title}</b>
                    <span>{feature.kicker}</span>
                  </span>
                </a>
              ))}
            </nav>

            {FEATURES.map((feature, index) => {
              const tall = feature.media.kind === "video" ? feature.media.shape === "tall" : false
              return (
                <article key={feature.id} className="sl-feat" id={`f-${feature.id}`}>
                  <header className="sl-feat-head">
                    <span className="sl-feat-num">{index + 1}</span>
                    <h3 className="sl-feat-title">{feature.title}</h3>
                    <p className="sl-feat-kicker">{feature.kicker}</p>
                  </header>
                  <div
                    className={`sl-feat-body${tall ? " is-tall" : ""}${feature.media.kind === "app" ? " is-app" : ""}${index % 2 === 1 ? " is-flip" : ""}`}
                  >
                    <div className="sl-feat-copy">
                      <span className="sl-live">Live now</span>
                      <p className="sl-feat-text">{feature.text}</p>
                      <ul className="sl-ticks">
                        {feature.ticks.map((tick) => (
                          <li key={tick}>
                            <TickIcon />
                            <span>{tick}</span>
                          </li>
                        ))}
                      </ul>
                      {feature.quote ? (
                        <figure className="sl-pull">
                          <blockquote>&ldquo;{feature.quote.text}&rdquo;</blockquote>
                          <figcaption>{feature.quote.by}</figcaption>
                        </figure>
                      ) : null}
                    </div>
                    <div className={`sl-feat-media${tall ? " sl-media-tall" : feature.media.kind === "video" ? " sl-media-wide" : ""}`}>
                      {feature.media.kind === "video" ? (
                        <LoopVideo name={feature.media.name} shape={feature.media.shape} label={feature.media.label} />
                      ) : (
                        <AppScreens />
                      )}
                    </div>
                  </div>
                </article>
              )
            })}

            <div className="sl-plus">
              <h3 className="sl-plus-title">And all the everyday things</h3>
              <ul className="sl-plus-grid">
                {EVERYDAY.map((item) => (
                  <li key={item.title} className="sl-plus-item">
                    <b>{item.title}</b>
                    <span>{item.text}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        <section className="sl-switch" aria-labelledby="sl-switch-title">
          <div className="sl-wrap">
            <p className="sl-tag">Switching</p>
            <h2 className="sl-h2" id="sl-switch-title">
              Moving to CURRENT is <em>the easy part.</em>
            </h2>
            <ol className="sl-steps">
              <li className="sl-step">
                <span className="sl-step-num">1</span>
                <h3>Book a call</h3>
                <p>Tell us about your studio. We show you CURRENT and confirm your price, 30% under what you pay now.</p>
              </li>
              <li className="sl-step">
                <span className="sl-step-num">2</span>
                <h3>We move you across</h3>
                <p>Your clients, their history and memberships come with you, free. Members just confirm their card once.</p>
              </li>
              <li className="sl-step">
                <span className="sl-step-num">3</span>
                <h3>Open your doors</h3>
                <p>Your members get your new app and book as normal. We&apos;re on hand, day and night.</p>
              </li>
            </ol>
          </div>
        </section>

        <section className="sl-faq" aria-labelledby="sl-faq-title">
          <div className="sl-wrap sl-faq-grid">
            <div>
              <p className="sl-tag">Questions</p>
              <h2 className="sl-h2" id="sl-faq-title">
                Good <em>questions.</em>
              </h2>
            </div>
            <div className="sl-faq-list">
              {FAQS.map((faq) => (
                <details key={faq.q}>
                  <summary>{faq.q}</summary>
                  <p>
                    {faq.a}
                    {faq.q === "Can I see it first?" ? (
                      <>
                        {" "}
                        <Link href="/demo/access?next=/studio">Open the demo studio</Link>.
                      </>
                    ) : null}
                  </p>
                </details>
              ))}
            </div>
          </div>
        </section>

        <section className="sl-demo" id="demo" aria-labelledby="sl-demo-title">
          <div className="sl-wrap sl-demo-grid">
            <div className="sl-demo-copy">
              <p className="sl-tag">Book a demo</p>
              <h2 className="sl-h2" id="sl-demo-title">
                Let&apos;s look at <em>your studio.</em>
              </h2>
              <p className="sl-sub">
                A short call: we show you CURRENT, confirm your price and answer anything you want to ask.
              </p>
              {quote ? (
                <p className="sl-chip">
                  <span>Your price</span>
                  <strong>{formatMoney(quote.ours, quote.currency)} a month</strong>
                  <span>
                    instead of {formatMoney(quote.theirs, quote.currency)}
                    {quote.system ? ` on ${quote.system}` : ""}
                  </span>
                </p>
              ) : (
                <p className="sl-chip">
                  <span>Not sure what you&apos;d pay?</span>
                  <a href="#price">Work out your price first</a>
                </p>
              )}
            </div>
            <DemoForm quote={quote} source={source} />
          </div>
        </section>
      </main>

      <footer className="sl-footer">
        <div className="sl-wrap sl-footer-in">
          <Link className="sl-word" href="/">
            CURRENT
          </Link>
          <nav aria-label="Footer">
            <Link href="/login">Sign in</Link>
            <Link href="/demo/access?next=/studio">See it live</Link>
            <Link href="/privacy-policy">Privacy</Link>
            <Link href="/terms-of-service">Terms</Link>
          </nav>
          <p>© 2026 CURRENT. Built for studios that want more.</p>
        </div>
      </footer>
    </div>
  )
}

const STYLES = `
.sl {
  --red: #E3120B; --red-dark: #B10E08; --red-light: #FF6A60; --ink: #0C0C0C; --muted: #5E5A55;
  --cream: #F0ECE6; --off: #E8E4DE; --paper: #FAF8F5; --line: #DDD7CE; --soft: #FCE7E5;
  --green: #1C6B35; --green-bg: #E3F3E8;
  --serif: "Instrument Serif", Georgia, serif;
  --sans: "Urbanist", system-ui, -apple-system, "Segoe UI", sans-serif;
  background: var(--cream); color: var(--ink); font-family: var(--sans); font-size: 16px; line-height: 1.55;
  -webkit-font-smoothing: antialiased; overflow-x: clip; min-height: 100vh;
}
.sl *, .sl *::before, .sl *::after { box-sizing: border-box; }
.sl :where(h1, h2, h3, p, ul, ol, li, figure, blockquote, fieldset, legend) { margin: 0; padding: 0; }
.sl :where(ul, ol) { list-style: none; }
.sl :where(a) { color: inherit; }
.sl :where(h1, h2, h3, h4) { font-family: var(--sans); color: inherit; letter-spacing: normal; line-height: 1.2; }
.sl img, .sl video { display: block; max-width: 100%; }
.sl ::selection { background: var(--red); color: #fff; }
.sl [id] { scroll-margin-top: 72px; }
@media (prefers-reduced-motion: no-preference) { html:has(.sl) { scroll-behavior: smooth; } }
.sl-wrap { width: min(1180px, calc(100% - 40px)); margin: 0 auto; }
@media (min-width: 768px) { .sl-wrap { width: min(1180px, calc(100% - 64px)); } }

.sl-header { position: sticky; top: 0; z-index: 40; background: rgba(240,236,230,.9); -webkit-backdrop-filter: blur(14px); backdrop-filter: blur(14px); border-bottom: 1px solid rgba(12,12,12,.07); }
.sl-header-in { height: 60px; display: flex; align-items: center; justify-content: space-between; gap: 16px; }
.sl-word { font-family: var(--serif); font-style: italic; font-size: 1.95rem; line-height: 1; letter-spacing: -.04em; text-decoration: none; }
.sl-nav { display: flex; align-items: center; gap: 24px; }
.sl-nav-link { display: none; font-size: .72rem; font-weight: 600; letter-spacing: .16em; text-transform: uppercase; text-decoration: none; }
.sl-nav-link:hover { color: var(--red); }
@media (min-width: 720px) { .sl-nav-link { display: inline-block; } }

.sl-btn { display: inline-flex; align-items: center; justify-content: center; gap: 10px; min-height: 50px; padding: 0 22px; border: 0; border-radius: 0; background: var(--red); color: #fff; font: 600 .78rem/1 var(--sans); letter-spacing: .16em; text-transform: uppercase; text-decoration: none; cursor: pointer; transition: background-color .2s ease; }
.sl-btn:hover { background: var(--red-dark); }
.sl-btn:disabled { opacity: .7; cursor: progress; }
.sl-btn svg { flex: none; transition: transform .2s ease; }
.sl-btn:hover svg { transform: translateX(3px); }
.sl-btn-sm { min-height: 40px; padding: 0 16px; font-size: .7rem; }
.sl-btn-block { width: 100%; }
.sl a:focus-visible, .sl button:focus-visible, .sl summary:focus-visible { outline: 2px solid var(--ink); outline-offset: 3px; }
.sl-result a:focus-visible, .sl-trust button:focus-visible, .sl-demo a:focus-visible { outline-color: #fff; }

.sl-tag { display: inline-flex; align-items: center; gap: 12px; font: 600 .68rem/1.2 var(--sans); letter-spacing: .2em; text-transform: uppercase; color: var(--red); }
.sl-tag::before { content: ""; width: 28px; height: 1px; background: currentColor; }
.sl-h2 { margin-top: 18px; font-family: var(--serif); font-style: italic; font-weight: 400; font-size: clamp(2.4rem, 5.4vw, 4.1rem); line-height: .98; letter-spacing: -.03em; max-width: 17ch; }
.sl-h2 em { color: var(--red); }
.sl-sub { margin-top: 18px; max-width: 34em; font-size: 1.08rem; color: var(--muted); }

.sl-hero { padding: 40px 0 56px; }
.sl-hero-grid { display: grid; grid-template-columns: minmax(0, 1fr); gap: 36px; }
.sl-h1 { margin-top: 18px; font-family: var(--serif); font-style: italic; font-weight: 400; font-size: clamp(3.1rem, 8.4vw, 5.9rem); line-height: .93; letter-spacing: -.04em; }
.sl-h1 span { display: block; }
.sl-h1 .sl-red { color: var(--red); }
.sl-lead { margin-top: 22px; max-width: 30em; font-size: 1.12rem; line-height: 1.6; color: var(--muted); }
.sl-lead b { color: var(--ink); font-weight: 600; }
.sl-proofs { margin-top: 24px; display: flex; flex-wrap: wrap; gap: 10px 22px; }
.sl-proofs li { display: inline-flex; align-items: center; gap: 8px; font-weight: 600; font-size: .95rem; }
.sl-proofs svg { color: var(--red); flex: none; }
.sl-hero-alt { margin-top: 26px; font-size: .95rem; }
.sl-hero-alt a { display: inline-flex; align-items: center; gap: 8px; font-weight: 600; text-decoration: underline; text-decoration-thickness: 1px; text-underline-offset: 4px; }
.sl-hero-alt a:hover { color: var(--red); }
@media (min-width: 980px) {
  .sl-hero { padding: 72px 0 96px; }
  .sl-hero-grid { grid-template-columns: minmax(0, 1fr) minmax(0, 470px); gap: 64px; align-items: center; }
}

.sl-calc { background: #fff; border: 1px solid var(--line); box-shadow: 0 40px 80px -48px rgba(12,12,12,.5); }
.sl-calc-top { padding: 22px 22px 0; display: flex; align-items: baseline; justify-content: space-between; gap: 12px; }
.sl-calc-title { font-family: var(--serif); font-style: italic; font-weight: 400; font-size: 2.1rem; line-height: 1; letter-spacing: -.02em; }
.sl-calc-note { font: 600 .66rem/1 var(--sans); letter-spacing: .18em; text-transform: uppercase; color: var(--muted); }
.sl-q { display: block; min-width: 0; padding: 18px 22px 0; border: 0; }
.sl-q-label { display: flex; align-items: baseline; gap: 10px; font-weight: 700; font-size: 1rem; line-height: 1.3; }
.sl-q-num { font-family: var(--serif); font-style: italic; font-weight: 400; font-size: 1.6rem; line-height: 1; color: var(--red); }
.sl-pills { margin-top: 12px; display: flex; flex-wrap: wrap; gap: 8px; }
.sl-pill { min-height: 42px; padding: 0 14px; border: 1px solid var(--line); border-radius: 0; background: var(--paper); color: var(--ink); font: 600 .92rem/1 var(--sans); cursor: pointer; transition: background-color .15s, border-color .15s, color .15s; }
.sl-pill:hover { border-color: var(--ink); }
.sl-pill[aria-pressed="true"] { background: var(--ink); border-color: var(--ink); color: #fff; }
.sl-money-row { margin-top: 12px; display: flex; gap: 8px; }
.sl-money { flex: 1; min-width: 0; display: flex; align-items: center; border: 1px solid var(--line); background: var(--paper); transition: border-color .15s; }
.sl-money:focus-within { border-color: var(--ink); background: #fff; }
.sl-money-sym { padding-left: 14px; font-family: var(--serif); font-style: italic; font-size: 2rem; line-height: 1; color: var(--muted); }
.sl-money input { flex: 1 1 auto; width: 0; min-width: 0; height: 58px; padding: 0 8px; border: 0; background: transparent; color: var(--ink); font: 600 1.6rem/1 var(--sans); outline: none; }
.sl-money input::placeholder { color: #BDB6AC; }
.sl-money-per { padding-right: 14px; font-size: .9rem; color: var(--muted); white-space: nowrap; }
.sl-cur { display: flex; border: 1px solid var(--line); }
.sl-cur button { width: 46px; border: 0; border-radius: 0; background: var(--paper); color: var(--muted); font: 600 1.05rem/1 var(--sans); cursor: pointer; }
.sl-cur button + button { border-left: 1px solid var(--line); }
.sl-cur button[aria-pressed="true"] { background: var(--ink); color: #fff; }
.sl-hint { margin-top: 8px; font-size: .82rem; color: var(--muted); }

.sl-result { margin-top: 20px; padding: 22px; background: var(--ink); color: #fff; }
.sl-result-label { font: 600 .66rem/1.2 var(--sans); letter-spacing: .2em; text-transform: uppercase; color: rgba(255,255,255,.62); }
.sl-result-price { margin-top: 10px; display: flex; flex-wrap: wrap; align-items: baseline; gap: 10px; }
.sl-result-price strong { font-family: var(--serif); font-style: italic; font-weight: 400; font-size: 3.6rem; line-height: .9; letter-spacing: -.03em; }
.sl-result-price span { color: rgba(255,255,255,.72); }
.sl-result.is-empty .sl-result-price strong { color: rgba(255,255,255,.32); }
.sl-result-was { margin-top: 6px; font-size: .95rem; color: rgba(255,255,255,.72); }
.sl-bars { margin-top: 18px; display: grid; gap: 8px; }
.sl-bar { display: grid; grid-template-columns: 96px minmax(0, 1fr) 64px; align-items: center; gap: 10px; font-size: .84rem; }
.sl-bar-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: rgba(255,255,255,.75); }
.sl-bar-track { height: 10px; background: rgba(255,255,255,.08); }
.sl-bar-fill { display: block; height: 100%; background: rgba(255,255,255,.42); }
.sl-bar-us .sl-bar-name { color: #fff; font-weight: 600; }
.sl-bar-us .sl-bar-fill { background: var(--red); }
.sl-result.is-empty .sl-bar-fill { background: rgba(255,255,255,.16); }
.sl-bar-val { text-align: right; font-weight: 600; font-variant-numeric: tabular-nums; }
.sl-save { margin-top: 18px; padding-top: 16px; border-top: 1px solid rgba(255,255,255,.14); display: flex; flex-wrap: wrap; align-items: flex-end; justify-content: space-between; gap: 10px 16px; }
.sl-save-month { font-size: .98rem; color: rgba(255,255,255,.8); }
.sl-save-month b { color: #fff; font-weight: 600; }
.sl-save-year { text-align: right; }
.sl-save-year strong { display: block; font-family: var(--serif); font-style: italic; font-weight: 400; font-size: 2.8rem; line-height: .95; letter-spacing: -.02em; color: var(--red-light); }
.sl-save-year span { font: 600 .66rem/1 var(--sans); letter-spacing: .18em; text-transform: uppercase; color: rgba(255,255,255,.62); }
.sl-result .sl-btn { margin-top: 18px; }
.sl-fine { margin-top: 12px; font-size: .76rem; line-height: 1.5; color: rgba(255,255,255,.55); }

.sl-trust { padding: 64px 0; background: var(--ink); color: #fff; }
.sl-trust-grid { display: grid; grid-template-columns: minmax(0, 1fr); gap: 40px; align-items: center; }
.sl-trust .sl-tag { color: var(--red-light); }
.sl-story { position: relative; width: min(100%, 340px); margin: 0 auto; aspect-ratio: 9 / 16; background: #1c1b1a; overflow: hidden; }
.sl-story video { width: 100%; height: 100%; object-fit: cover; }
.sl-story-play { position: absolute; inset: 0; display: flex; align-items: flex-end; justify-content: flex-start; padding: 16px; border: 0; border-radius: 0; background: transparent; cursor: pointer; }
.sl-story-badge { display: inline-flex; align-items: center; gap: 10px; min-height: 46px; padding: 0 18px; background: var(--red); color: #fff; font: 600 .72rem/1 var(--sans); letter-spacing: .16em; text-transform: uppercase; white-space: nowrap; box-shadow: 0 18px 40px -16px rgba(0,0,0,.6); transition: background-color .2s; }
.sl-story-play:hover .sl-story-badge { background: var(--red-dark); }
.sl-quote { margin-top: 20px; font-family: var(--serif); font-style: italic; font-weight: 400; font-size: clamp(2.3rem, 4.8vw, 3.8rem); line-height: 1; letter-spacing: -.025em; }
.sl-cite { margin-top: 16px; font-size: .95rem; color: rgba(255,255,255,.65); }
.sl-cite b { color: #fff; font-weight: 600; }
.sl-minis { margin-top: 28px; display: grid; gap: 12px; }
.sl-minis li { padding: 16px 18px; border: 1px solid rgba(255,255,255,.16); font-size: 1.02rem; line-height: 1.45; color: rgba(255,255,255,.9); }
.sl-trusted { margin-top: 28px; font-size: .95rem; color: rgba(255,255,255,.65); }
.sl-trusted b { color: #fff; font-weight: 600; }
@media (min-width: 640px) { .sl-minis { grid-template-columns: 1fr 1fr; } }
@media (min-width: 900px) {
  .sl-trust { padding: 96px 0; }
  .sl-trust-grid { grid-template-columns: 340px minmax(0, 1fr); gap: 72px; }
}

.sl-features { padding: 72px 0 24px; }
.sl-glance { margin-top: 36px; display: grid; gap: 10px; }
.sl-tile { display: flex; align-items: flex-start; gap: 14px; padding: 16px 18px; background: var(--off); text-decoration: none; transition: background-color .15s; }
.sl-tile:hover { background: #E0DAD1; }
.sl-tile-num { min-width: 26px; font-family: var(--serif); font-style: italic; font-size: 2.1rem; line-height: .85; color: var(--red); }
.sl-tile b { display: block; font-size: 1rem; font-weight: 700; line-height: 1.25; }
.sl-tile b + span { display: block; margin-top: 3px; font-size: .88rem; line-height: 1.4; color: var(--muted); }
@media (min-width: 640px) { .sl-glance { grid-template-columns: 1fr 1fr; } }
@media (min-width: 980px) { .sl-glance { grid-template-columns: repeat(3, 1fr); } .sl-features { padding: 112px 0 40px; } }

.sl-feat { margin-top: 72px; }
.sl-feat-head { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 6px 16px; padding-bottom: 12px; border-bottom: 2px solid var(--ink); }
.sl-feat-num { font-family: var(--serif); font-style: italic; font-size: 3.4rem; line-height: .78; color: var(--red); }
.sl-feat-title { font-family: var(--sans); font-size: clamp(1.6rem, 3.3vw, 2.35rem); font-weight: 700; line-height: 1.05; letter-spacing: -.02em; }
.sl-feat-kicker { flex-basis: 100%; font-size: .98rem; color: var(--muted); }
.sl-feat-body { margin-top: 26px; display: grid; grid-template-columns: minmax(0, 1fr); gap: 28px; align-items: center; }
.sl-live { display: inline-block; padding: 6px 10px; background: var(--green-bg); color: var(--green); font: 700 .64rem/1 var(--sans); letter-spacing: .14em; text-transform: uppercase; }
.sl-feat-text { margin-top: 14px; font-size: 1.14rem; line-height: 1.6; }
.sl-ticks { margin-top: 18px; display: grid; gap: 10px; }
.sl-ticks li { display: flex; align-items: flex-start; gap: 10px; font-size: 1rem; line-height: 1.45; }
.sl-ticks svg { flex: none; margin-top: 3px; color: var(--red); }
.sl-pull { margin-top: 24px; padding: 16px 18px; border-left: 3px solid var(--red); background: #fff; }
.sl-pull blockquote { font-family: var(--serif); font-style: italic; font-size: 1.45rem; line-height: 1.2; }
.sl-pull figcaption { margin-top: 8px; font-size: .84rem; color: var(--muted); }
.sl-media-wide { border: 1px solid var(--line); box-shadow: 0 30px 60px -40px rgba(12,12,12,.4); background: var(--off); }
.sl-media-tall { width: min(100%, 330px); margin: 0 auto; border: 1px solid var(--line); box-shadow: 0 30px 60px -40px rgba(12,12,12,.4); background: var(--off); }
.sl-video { width: 100%; height: auto; background: var(--off); }
.sl-video-wide { aspect-ratio: 16 / 9; }
.sl-video-tall { aspect-ratio: 9 / 16; }
.sl-screens { display: flex; gap: 14px; margin: 0 -20px; padding: 18px 20px 8px; overflow-x: auto; scroll-snap-type: x mandatory; scrollbar-width: none; }
.sl-screens::-webkit-scrollbar { display: none; }
.sl-screen { flex: 0 0 64%; scroll-snap-align: center; }
.sl-screen-label { margin-bottom: 10px; font: 600 .66rem/1 var(--sans); letter-spacing: .18em; text-transform: uppercase; color: var(--muted); }
.sl-screen-frame { aspect-ratio: 560 / 666; overflow: hidden; background: #fff; border: 1px solid var(--line); border-radius: 22px; box-shadow: 0 24px 48px -30px rgba(12,12,12,.45); }
.sl-screen-frame img { width: 100%; height: 100%; object-fit: cover; object-position: top; }
@media (min-width: 640px) {
  .sl-screens { margin: 0; padding: 24px 0 0; overflow: visible; }
  .sl-screen { flex: 1 1 0; }
  .sl-screen:nth-child(2) { transform: translateY(-20px); }
}
@media (min-width: 900px) {
  .sl-feat { margin-top: 112px; }
  .sl-feat-kicker { flex-basis: auto; max-width: 24em; margin-left: auto; text-align: right; }
  .sl-feat-body { margin-top: 36px; gap: 56px; grid-template-columns: minmax(0, 5fr) minmax(0, 7fr); }
  .sl-feat-body.is-flip { grid-template-columns: minmax(0, 7fr) minmax(0, 5fr); }
  .sl-feat-body.is-tall { grid-template-columns: minmax(0, 7fr) minmax(0, 5fr); }
  .sl-feat-body.is-tall.is-flip { grid-template-columns: minmax(0, 5fr) minmax(0, 7fr); }
  .sl-feat-body.is-flip .sl-feat-copy { order: 2; }
}

.sl-plus { margin-top: 96px; padding-top: 28px; border-top: 2px solid var(--ink); }
.sl-plus-title { font-family: var(--sans); font-size: clamp(1.6rem, 3.3vw, 2.35rem); font-weight: 700; line-height: 1.05; letter-spacing: -.02em; }
.sl-plus-grid { margin-top: 26px; display: grid; gap: 1px; background: var(--line); border: 1px solid var(--line); }
.sl-plus-item { padding: 20px; background: var(--cream); }
.sl-plus-item b { display: block; font-size: 1.02rem; font-weight: 700; }
.sl-plus-item span { display: block; margin-top: 6px; font-size: .92rem; line-height: 1.45; color: var(--muted); }
@media (min-width: 560px) { .sl-plus-grid { grid-template-columns: 1fr 1fr; } }
@media (min-width: 980px) { .sl-plus-grid { grid-template-columns: repeat(4, 1fr); } }

.sl-switch { margin-top: 72px; padding: 80px 0; background: #fff; }
.sl-steps { margin-top: 40px; display: grid; gap: 14px; }
.sl-step { padding: 26px 24px 28px; background: var(--cream); }
.sl-step-num { display: block; font-family: var(--serif); font-style: italic; font-size: 3.2rem; line-height: .8; color: var(--red); }
.sl-step h3 { margin-top: 16px; font-family: var(--sans); font-size: 1.3rem; font-weight: 700; letter-spacing: -.01em; }
.sl-step p { margin-top: 8px; color: var(--muted); }
@media (min-width: 900px) { .sl-switch { padding: 112px 0; } .sl-steps { grid-template-columns: repeat(3, 1fr); gap: 20px; } }

.sl-faq { padding: 80px 0; }
.sl-faq-grid { display: grid; grid-template-columns: minmax(0, 1fr); gap: 32px; }
.sl-faq-list { border-top: 1px solid rgba(12,12,12,.16); }
.sl-faq details { border-bottom: 1px solid rgba(12,12,12,.16); }
.sl-faq summary { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 20px 0; list-style: none; cursor: pointer; font-size: 1.12rem; font-weight: 600; }
.sl-faq summary::-webkit-details-marker { display: none; }
.sl-faq summary::after { content: "+"; flex: none; font-family: var(--serif); font-size: 2rem; line-height: .6; color: var(--red); transition: transform .2s ease; }
.sl-faq details[open] summary::after { transform: rotate(45deg); }
.sl-faq details p { max-width: 40em; padding: 0 0 22px; color: var(--muted); }
.sl-faq details a { color: var(--ink); font-weight: 600; text-underline-offset: 3px; }
@media (min-width: 900px) { .sl-faq { padding: 112px 0; } .sl-faq-grid { grid-template-columns: 360px minmax(0, 1fr); gap: 72px; } }

.sl-demo { padding: 72px 0; background: var(--red); color: #fff; }
.sl-demo-grid { display: grid; grid-template-columns: minmax(0, 1fr); gap: 36px; }
.sl-demo .sl-tag { color: #fff; }
.sl-demo .sl-h2 em { color: var(--ink); }
.sl-demo .sl-sub { color: rgba(255,255,255,.88); }
.sl-chip { margin-top: 26px; display: inline-flex; flex-wrap: wrap; align-items: baseline; gap: 6px 12px; padding: 14px 16px; background: rgba(12,12,12,.16); font-size: .98rem; }
.sl-chip strong { font-family: var(--serif); font-style: italic; font-weight: 400; font-size: 1.7rem; line-height: 1; }
.sl-chip a { font-weight: 600; text-underline-offset: 4px; }
.sl-form { position: relative; padding: 26px 22px; background: #fff; color: var(--ink); box-shadow: 0 40px 80px -40px rgba(0,0,0,.5); }
.sl-form h3 { font-family: var(--serif); font-style: italic; font-weight: 400; font-size: 2.2rem; line-height: 1; letter-spacing: -.02em; }
.sl-fields { margin: 18px 0 16px; display: grid; gap: 12px; }
.sl-field-row { display: grid; gap: 12px; }
.sl-field label { display: block; margin-bottom: 6px; font: 600 .7rem/1.2 var(--sans); letter-spacing: .14em; text-transform: uppercase; color: var(--muted); }
.sl-optional { letter-spacing: .04em; text-transform: none; font-weight: 500; }
.sl-field input, .sl-field textarea { width: 100%; min-height: 50px; padding: 12px 14px; border: 1px solid var(--line); border-radius: 0; background: var(--paper); color: var(--ink); font: 500 1rem/1.4 var(--sans); outline: none; transition: border-color .15s, background-color .15s; }
.sl-field textarea { min-height: 96px; resize: vertical; }
.sl-field input:focus, .sl-field textarea:focus { border-color: var(--ink); background: #fff; }
.sl-hp { position: absolute; left: -10000px; width: 1px; height: 1px; overflow: hidden; }
.sl-form-error { margin-top: 12px; padding: 10px 12px; background: var(--soft); color: var(--red-dark); font-size: .92rem; }
.sl-form-note { margin-top: 12px; font-size: .84rem; color: var(--muted); }
.sl-sent .sl-tag { color: var(--green); }
.sl-sent h3 { margin-top: 14px; }
.sl-sent p { margin-top: 12px; color: var(--muted); font-size: 1.05rem; }
.sl-sent .sl-sent-price { color: var(--ink); }
@media (min-width: 560px) { .sl-field-row { grid-template-columns: 1fr 1fr; } .sl-form { padding: 32px 30px; } }
@media (min-width: 900px) { .sl-demo { padding: 112px 0; } .sl-demo-grid { grid-template-columns: minmax(0, 1fr) minmax(0, 520px); gap: 72px; align-items: start; } }

.sl-footer { padding: 40px 0; background: var(--ink); color: rgba(255,255,255,.66); font-size: .88rem; }
.sl-footer-in { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 18px 28px; }
.sl-footer .sl-word { color: #fff; font-size: 1.75rem; }
.sl-footer nav { display: flex; flex-wrap: wrap; gap: 18px; }
.sl-footer nav a { text-decoration: none; }
.sl-footer nav a:hover { color: #fff; }
`
