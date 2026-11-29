/**
 * Builds the "balance" prospect demo studio (staging.thecurrent.app/balance) for Kelly O'Neill's
 * balance studios: six Reformer studios in Kildare, Wicklow, Meath and Limerick.
 *
 * Branding, studio addresses, class names and descriptions, prices, packs, memberships, intro
 * offers and pop-up events come from balance's PUBLIC website (balancestudios.ie, read 29 Nov 2026;
 * see scripts/fixtures/balance-demo/BRANDING.md). Everything else is MADE UP: the weekly timetable,
 * the 46 instructors (except Kelly herself), about 1,300 members, six months of bookings and sales,
 * inbox conversations, codes and running costs. Nothing is imported from Momence and no real
 * customer appears anywhere.
 *
 * Safety:
 * - Runs only against the STAGING database (or, with --local, a database on 127.0.0.1/localhost).
 *   Anything that looks like the live project is refused.
 * - Only ever replaces a "balance" studio that this script created (owner kelly@balance.test).
 * - Every email and text from the studio is blocked (outboundCommunicationsLocked), no card
 *   account is connected, and every address ends in @balance.test.
 * - Passwords are never printed or committed: they live only in the private logins file (--out).
 *   A rebuild keeps the passwords already in that file unless --new-passwords is given.
 *
 *   SEED_DATABASE_URL=<staging direct url> npx ts-node --compiler-options '{"module":"CommonJS"}' \
 *     scripts/seed-balance-demo.ts --out <private dir> [--apply] [--new-passwords] [--local]
 */
import { randomBytes, randomUUID } from "node:crypto"
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import bcrypt from "bcryptjs"
import {
  AccountingCostCategory,
  AccountingFrequency,
  AccountingPaymentMethod,
  BookingStatus,
  ClientCreditGrantKind,
  PayRateType,
  PaymentOrigin,
  PaymentStatus,
  Prisma,
  PrismaClient,
  Role,
  TeacherEngagementType,
  WaitlistStatus,
} from "@prisma/client"
// Pure helpers from the app itself (no database), so the draft email matches what the builder saves.
import { withAutomationBodyMarkers } from "../src/lib/automation-metadata"
import { buildMarketingEmailHtml, buildPlainTextFromMarketingEmailBuilder } from "../src/lib/marketing-message-preview"
import {
  FILL_QUIET_CLASSES_AUTOMATION_DEFAULTS,
  FILL_QUIET_CLASSES_DEFAULTS,
  buildFillQuietClassesEmail,
} from "../src/lib/marketing/fill-quiet-classes"

const STAGING_REF = "qedkwzakvnbwqpcnxtah"
const PROD_REF = "bjbnhzniewdbzmwiuank"
const SUBDOMAIN = "balance"
const DOMAIN = "balance.test"
const MARKER = "balance-prospect-demo-v2"
const TZ = "Europe/Dublin"
const SITE = "https://balancestudios.ie"

function arg(name: string) {
  const index = process.argv.indexOf(name)
  return index >= 0 ? process.argv[index + 1] : undefined
}

const APPLY = process.argv.includes("--apply")
const NEW_PASSWORDS = process.argv.includes("--new-passwords")
const OUT_DIR = arg("--out")

const dbUrl = process.env.SEED_DATABASE_URL || process.env.DATABASE_URL || ""
// --local allows a private database on this machine (for tests and recordings); otherwise staging only.
const isLocalDb = /^postgres(ql)?:\/\/[^@]*@(127\.0\.0\.1|localhost)(:\d+)?\//.test(dbUrl)
const allowed = process.argv.includes("--local") ? isLocalDb : dbUrl.includes(STAGING_REF)
if (!allowed || dbUrl.includes(PROD_REF)) {
  console.error("Refusing to run: the database is not staging (or, with --local, not a local database).")
  process.exit(1)
}
if (!OUT_DIR) {
  console.error("Usage: --out <private dir for the logins file> [--apply] [--new-passwords] [--local]")
  process.exit(1)
}

const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } })

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function createRng(seed: string) {
  let h = 1779033703 ^ seed.length
  for (let i = 0; i < seed.length; i += 1) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353)
    h = (h << 13) | (h >>> 19)
  }
  return () => {
    h = Math.imul(h ^ (h >>> 16), 2246822507)
    h = Math.imul(h ^ (h >>> 13), 3266489909)
    h ^= h >>> 16
    return (h >>> 0) / 4294967296
  }
}
const rng = createRng(MARKER)
const pick = <T,>(values: readonly T[]) => values[Math.floor(rng() * values.length)]
function shuffle<T>(values: readonly T[]) {
  const copy = [...values]
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1))
    ;[copy[i], copy[j]] = [copy[j], copy[i]]
  }
  return copy
}
function weighted<T>(values: readonly T[], weights: readonly number[]) {
  let r = rng() * weights.reduce((sum, w) => sum + w, 0)
  for (let i = 0; i < values.length; i += 1) {
    r -= weights[i]
    if (r <= 0) return values[i]
  }
  return values[values.length - 1]
}
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))
const id = (prefix: string) => `${prefix}_${randomUUID().replace(/-/g, "").slice(0, 24)}`
const slug = (value: string) =>
  value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ".")
    .replace(/^\.|\.$/g, "")

function tzOffsetMinutes(date: Date) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: TZ,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(date)
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value)
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"))
  return Math.round((asUtc - date.getTime()) / 60000)
}
/** Dublin wall-clock time -> real instant. `month` is 1-12. */
function dublin(year: number, month: number, day: number, hour = 0, minute = 0) {
  const guess = Date.UTC(year, month - 1, day, hour, minute)
  let utc = guess - tzOffsetMinutes(new Date(guess)) * 60000
  const second = tzOffsetMinutes(new Date(utc))
  utc = guess - second * 60000
  return new Date(utc)
}
type DayParts = { y: number; m: number; d: number; dow: number }
function dublinParts(date: Date): DayParts {
  const shifted = new Date(date.getTime() + tzOffsetMinutes(date) * 60000)
  return { y: shifted.getUTCFullYear(), m: shifted.getUTCMonth() + 1, d: shifted.getUTCDate(), dow: shifted.getUTCDay() }
}
function addDays(parts: { y: number; m: number; d: number }, days: number): DayParts {
  const base = new Date(Date.UTC(parts.y, parts.m - 1, parts.d + days))
  return { y: base.getUTCFullYear(), m: base.getUTCMonth() + 1, d: base.getUTCDate(), dow: base.getUTCDay() }
}
const isoOf = (day: { y: number; m: number; d: number }) =>
  `${day.y}-${String(day.m).padStart(2, "0")}-${String(day.d).padStart(2, "0")}`
const DAY_MS = 24 * 60 * 60 * 1000
const HOUR_MS = 60 * 60 * 1000

function memorablePassword() {
  const words = ["Sage", "Reformer", "Clane", "Kildare", "Bray", "Limerick", "Enfield", "Blessington", "Sculpt", "Flow", "Balance", "Classic"]
  const a = words[randomBytes(1)[0] % words.length]
  let b = words[randomBytes(1)[0] % words.length]
  while (b === a) b = words[randomBytes(1)[0] % words.length]
  const digits = String(100 + (randomBytes(2).readUInt16BE(0) % 900))
  return `${a}-${b}-${digits}`
}

const QR_ALPHABET = "23456789abcdefghjkmnpqrstuvwxyz"
function qrShortCode() {
  const raw = randomBytes(8)
  let code = ""
  for (let i = 0; i < 8; i += 1) code += QR_ALPHABET[raw[i] % QR_ALPHABET.length]
  return code
}

// ---------------------------------------------------------------------------
// balance's public brand and studio facts (balancestudios.ie, 29 Nov 2026)
// ---------------------------------------------------------------------------

const BRAND = {
  // Her logo from her website with its see-through border cropped off, stored in the studio's own
  // logo setting as image data. The file sits beside this script (never served by the app), so her
  // logo isn't published anywhere before she signs. Demo builds can't upload files.
  logoUrl: `data:image/png;base64,${readFileSync(join(__dirname, "fixtures", "balance-demo", "balance-logo.png")).toString("base64")}`,
  logoScale: 110,
  iconUrl: `${SITE}/apple-touch-icon.png`,
  // Colours from her site's style sheet and web app manifest.
  sage: "#A3C1AD", // buttons ("Buy Now" gradient centre), manifest theme colour
  sageDeep: "#40644C", // --sage-deep hsl(140 22% 32%)
  sageSoft: "#E7EFE9", // sage at about 25% on cream (her membership cards)
  cream: "#FAF3ED", // --background hsl(27 47% 95%), manifest background colour
  blush: "#EFE9E6", // --accent hsl(19 22% 92%)
  ink: "#111111", // her text is black
  muted: "#6B6461",
}

const LOCATIONS = [
  { key: "Clane", address: "Unit 4a, Yew Tree Square, Prosperous Rd, Abbeyland", city: "Clane", state: "Co. Kildare", zipCode: "W91 R642" },
  { key: "Kildare Town", address: "Unit 3 Claregate St", city: "Kildare", state: "Co. Kildare", zipCode: "R51 E772" },
  { key: "Blessington", address: "1a The Green, Main St", city: "Blessington", state: "Co. Wicklow", zipCode: "W91 PNV2" },
  { key: "Bray", address: "IDA Business Park, Southern Cross Rd, Irishtown", city: "Bray", state: "Co. Wicklow", zipCode: "A98 T276" },
  { key: "Enfield", address: "Unit 3, Main Street", city: "Enfield", state: "Co. Meath", zipCode: "A83 RP84" },
  { key: "Limerick", address: "The Coach House, Henry Street", city: "Limerick", state: "Co. Limerick", zipCode: "V94" },
] as const
type LocationKey = (typeof LOCATIONS)[number]["key"]

// Her class guide (/classes): who each class is for and what to expect.
const CLASS_TYPES = [
  {
    key: "classic",
    name: "Reformer Classic",
    price: 24,
    capacity: 10,
    duration: 45,
    description:
      "Perfect for beginners and foundation building. Core Pilates principles in a full-body workout: thoughtful, powerful and effective. Not easy, just smart. Great for new Reformer users and loyal regulars.",
  },
  {
    key: "sculpt",
    name: "Reformer Sculpt",
    price: 24,
    capacity: 10,
    duration: 45,
    description:
      "Intermediate: a step up after 6 Classic classes. Thoughtful challenges with extra core work and sequences that make your muscles sing. Strong, supportive and full of feel-good fire.",
  },
  {
    key: "challenge",
    name: "Reformer Challenge",
    price: 24,
    capacity: 10,
    duration: 45,
    description:
      "For confident clients ready to push further. Creative combos with quicker transitions that test strength, precision and stamina. Previous Reformer experience necessary.",
  },
  {
    key: "gentle",
    name: "Reformer Gentle Flow",
    price: 24,
    capacity: 10,
    duration: 45,
    description:
      "For pregnancy, postnatal, injury recovery or a slower pace. Soft, supportive movement focused on mobility and breath. Suitable for all trimesters of pregnancy; no Pilates experience needed.",
  },
  {
    key: "mat",
    name: "Mat Pilates",
    price: 15,
    capacity: 12,
    duration: 45,
    description:
      "Pilates on the mat, suitable for all levels. Classic mat work for core strength and flexibility, no equipment needed. The perfect complement to your Reformer practice. Limerick and Kildare Town.",
  },
  {
    key: "barre",
    name: "Pilates Barre",
    price: 15,
    capacity: 12,
    duration: 45,
    description:
      "Pilates-inspired movement meets barre strength work. Not a ballet class, no dance experience needed. Low impact and uplifting, with options throughout. Mixed levels. Limerick and Kildare Town.",
  },
  {
    key: "yoga",
    name: "Yoga",
    price: 15,
    capacity: 12,
    duration: 45,
    description:
      "New to yoga or experienced. Move, breathe and switch off for a while: strength, mobility, stretch and relaxation. Leave feeling stronger, calmer and more connected. Limerick and Kildare Town.",
  },
] as const
type ClassKey = (typeof CLASS_TYPES)[number]["key"]
const MBY_KEYS = new Set<ClassKey>(["mat", "barre", "yoga"])

// Her pop-ups page (/events). Dates and descriptions are hers; times and prices where she gives none are ours.
type EventDef = {
  key: string
  name: string
  date: string
  hour: number
  minute: number
  locations: readonly LocationKey[]
  price: number
  creditsCanPay: boolean
  description: string
}
const ALL_SIX: readonly LocationKey[] = ["Limerick", "Clane", "Kildare Town", "Blessington", "Enfield", "Bray"]
const NOT_ENFIELD: readonly LocationKey[] = ["Limerick", "Clane", "Kildare Town", "Blessington", "Bray"]
const EVENTS: EventDef[] = [
  {
    key: "boo",
    name: "Boo at balance",
    date: "2026-10-30",
    hour: 18,
    minute: 30,
    locations: ["Clane", "Kildare Town"],
    price: 24,
    creditsCanPay: true,
    description:
      "Your regular Reformer class, with a spooky little twist. Halloween tunes, a fun atmosphere and a pair of cute Halloween socks for everyone, on us. Book with your usual class pass or membership.",
  },
  {
    key: "movember",
    name: "Movember: bring him for free",
    date: "2026-11-15",
    hour: 10,
    minute: 30,
    locations: ALL_SIX,
    price: 24,
    creditsCanPay: true,
    description:
      "Bring a man in your life along for free and show him what Reformer is all about. A feel-good class with good company, a fun atmosphere and plenty to get you both working.",
  },
  {
    key: "reformer-x-barre",
    name: "Reformer X Barre",
    date: "2026-12-13",
    hour: 14,
    minute: 30,
    locations: ["Clane", "Kildare Town"],
    price: 24,
    creditsCanPay: false,
    description:
      "Two favourites, one class. Half Barre, half Reformer, with plenty of pulses, a little leg shake and little treats for everyone. Grab a friend and join us for a class that brings the best of both.",
  },
  {
    key: "sunday-reset",
    name: "Sunday Reset",
    date: "2027-01-17",
    hour: 11,
    minute: 0,
    locations: NOT_ENFIELD,
    price: 24,
    creditsCanPay: false,
    description:
      "Christmas is done. Your turn. Enjoy a feel-good Reformer class followed by essential oils, eye masks and a guided meditation. A little time to switch off and leave feeling like you've finally had a minute to yourself.",
  },
  {
    key: "valentines",
    name: "Valentine's Day: bring your person",
    date: "2027-02-14",
    hour: 10,
    minute: 0,
    locations: ALL_SIX,
    price: 24,
    creditsCanPay: true,
    description:
      "Your favourite class with your favourite person. Bring your partner, best friend or someone you love for free. A little Reformer, plenty of fun and time together that beats another box of chocolates.",
  },
  {
    key: "throwback",
    name: "Throwback Class",
    date: "2027-02-19",
    hour: 19,
    minute: 0,
    locations: NOT_ENFIELD,
    price: 24,
    creditsCanPay: false,
    description:
      "Which decade has the best tunes? You decide. Vote in our poll on social media and the winning decade will become our class playlist. We'll bring the Reformers, disco balls and funky vibes.",
  },
]

// Her pricing page (/pricing).
function single(fixedPrice: number | null) {
  return {
    id: "single-drop-in",
    label: "Single class",
    description: "Book this one class.",
    pricingMode: fixedPrice === null ? ("classPrice" as const) : ("fixedPrice" as const),
    fixedPrice,
    discountPercent: null,
  }
}
function pack(idValue: string, size: number, price: number, label: string) {
  return {
    id: idValue,
    label,
    description: `${size} classes to use whenever you like, at any of the six balance studios. Valid for 6 months.`,
    packSize: size,
    discountPercent: 0,
    autoRenewEnabled: false,
    fixedPrice: price,
    expiresAfterDays: 183,
  }
}
function membership(idValue: string, credits: number, price: number, label: string, description: string) {
  return {
    id: idValue,
    label,
    description,
    billingInterval: "month" as const,
    intervalCount: 1,
    creditsPerInterval: credits,
    discountPercent: 0,
    fixedPrice: price,
  }
}
const ROLLOVER = "Unused credits roll over into your next month. Cancel with 7 days' notice."
const REFORMER_PACKS = [
  pack("reformer-3", 3, 65, "3 Reformer Classes"),
  pack("reformer-6", 6, 130, "6 Reformer Classes"),
  pack("reformer-10", 10, 215, "10 Reformer Classes"),
  pack("reformer-20", 20, 400, "20 Reformer Classes"),
]
const REFORMER_MEMBERSHIPS = [
  membership("monthly-4", 4, 85, "4 Reformer classes a month", `4 Reformer classes every month at any studio. ${ROLLOVER}`),
  membership("monthly-8", 8, 155, "8 Reformer classes a month", `8 Reformer classes every month at any studio. ${ROLLOVER}`),
  membership("monthly-12", 12, 210, "12 Reformer classes a month", `12 Reformer classes every month at any studio. ${ROLLOVER}`),
  membership(
    "monthly-unlimited",
    30,
    240,
    "Unlimited monthly",
    "Daily Reformer classes (fair use 30 a month). No rollover. EUR 10 late cancel, EUR 20 no-show. Cancel with 7 days' notice."
  ),
]
const REFORMER_INTRO = [
  {
    id: "intro-3-reformer",
    label: "Intro offer: 3 Reformer classes",
    description: "New to balance? 3 Reformer classes for EUR 50, usable at all six studios. First-time clients only.",
    packSize: 3,
    discountPercent: 0,
    fixedPrice: 50,
    expiresAfterDays: 30,
  },
]
const MBY_PACKS = [pack("mby-3", 3, 42, "3 Mat, Barre & Yoga Classes"), pack("mby-6", 6, 84, "6 Mat, Barre & Yoga Classes")]
const MBY_MEMBERSHIPS = [
  membership("mby-monthly-4", 4, 50, "4 Mat, Barre & Yoga classes a month", `4 Mat, Barre or Yoga classes every month. ${ROLLOVER}`),
  membership("mby-monthly-8", 8, 90, "8 Mat, Barre & Yoga classes a month", `8 Mat, Barre or Yoga classes every month. ${ROLLOVER}`),
]
const MBY_INTRO = [
  {
    id: "intro-3-mby",
    label: "Intro offer: 3 Mat, Barre or Yoga classes",
    description: "3 Mat, Barre or Yoga classes for EUR 40. Mix and match across all three. First-time clients only.",
    packSize: 3,
    discountPercent: 0,
    fixedPrice: 40,
    expiresAfterDays: 30,
  },
]

function studioBookingFlowConfig() {
  return {
    normal: {
      introOfferEligibility: "new_customers_only",
      enabledModes: ["intro", "single", "recurring", "pack"],
      defaultMode: "single",
      defaultSelection: { mode: "single", offerId: "single-drop-in" },
      defaultPublicView: "guided",
      publicViewToggleEnabled: true,
      buyCreditsOnlyEnabled: true,
      bookingStartDate: null,
      maxAdvanceBookingDays: 21,
      memberMaxAdvanceBookingDays: 21,
      nextPeriodMembershipCredits: { enabled: true, failedPaymentGraceDays: 3 },
      publicAvailabilityDisplay: "exact",
      lowAvailabilityThreshold: 2,
      hideClassTypeNames: false,
      hideTeacherNames: false,
      hiddenClassTypeIds: [],
      hiddenTeacherIds: [],
      subscriptionDiscountPercent: 0,
      subscriptionLabel: "Monthly membership",
      subscriptionDescription: "Renews each month on the day you joined. Unused credits roll over into your next month.",
      packSizes: [3, 6, 10, 20],
      packDiscountPercentBySize: { "3": 0, "6": 0, "10": 0, "20": 0 },
      autoRenewPackEnabled: false,
      singleOffers: [single(null)],
      subscriptionOffers: REFORMER_MEMBERSHIPS,
      packOffers: REFORMER_PACKS,
      introOffers: REFORMER_INTRO,
      locationOverrides: [],
    },
    vault: {
      enabled: false,
      headline: "balance On Demand",
      subheadline: "Short Mat Pilates classes, free with your membership.",
      showSubscriptionPlans: false,
      showBundles: false,
      showCourses: false,
    },
  }
}
function mbyClassBookingFlowConfig() {
  return {
    enabledModes: ["intro", "single", "recurring", "pack"],
    defaultMode: "single",
    defaultSelection: { mode: "single", offerId: "single-drop-in" },
    singleOffers: [single(null)],
    subscriptionOffers: MBY_MEMBERSHIPS,
    packOffers: MBY_PACKS,
    introOffers: MBY_INTRO,
  }
}
function eventBookingFlowConfig(event: EventDef) {
  // Only the next pop-up sits on the booking page; the rest are on the events box and their own links.
  return { event: { isEvent: true, showOnBookingPage: event.key === "reformer-x-barre", creditsCanPay: event.creditsCanPay } }
}

// ---------------------------------------------------------------------------
// Made-up timetable: her opening hours (Mon-Fri 6am-8pm, Sat-Sun 8am-2pm), about 185 classes a week.
// ---------------------------------------------------------------------------

type Slot = { hour: number; minute: number; days: number[]; kind: "reformer" | "mby" }
const WEEKDAYS = [1, 2, 3, 4, 5]
const slot = (time: string, days: number[], kind: Slot["kind"] = "reformer"): Slot => {
  const [hour, minute] = time.split(":").map(Number)
  return { hour, minute, days, kind }
}
const TIMETABLE: Record<LocationKey, Slot[]> = {
  Clane: [
    slot("06:15", WEEKDAYS), slot("07:15", WEEKDAYS), slot("09:30", WEEKDAYS), slot("10:30", WEEKDAYS),
    slot("17:45", WEEKDAYS), slot("18:45", WEEKDAYS),
    slot("08:30", [6]), slot("09:30", [6, 0]), slot("10:30", [6, 0]), slot("11:30", [6]),
  ],
  "Kildare Town": [
    slot("06:30", WEEKDAYS), slot("07:30", WEEKDAYS), slot("09:30", WEEKDAYS), slot("12:30", [2, 4], "mby"),
    slot("17:30", WEEKDAYS), slot("18:30", WEEKDAYS), slot("19:15", [1, 3, 4], "mby"),
    slot("08:30", [6]), slot("09:30", [6, 0]), slot("10:30", [6], "mby"), slot("10:30", [0]),
  ],
  Limerick: [
    slot("06:30", WEEKDAYS), slot("07:30", WEEKDAYS), slot("09:30", WEEKDAYS), slot("12:30", [2, 4], "mby"),
    slot("17:30", WEEKDAYS), slot("18:30", WEEKDAYS), slot("19:15", [1, 3], "mby"),
    slot("08:30", [6]), slot("09:30", [6, 0]), slot("10:30", [6], "mby"), slot("11:00", [0], "mby"),
  ],
  Blessington: [
    slot("06:30", WEEKDAYS), slot("09:30", WEEKDAYS), slot("18:00", WEEKDAYS), slot("19:00", [1, 2, 3, 4]),
    slot("09:00", [6]), slot("10:00", [6, 0]),
  ],
  Bray: [
    slot("06:30", WEEKDAYS), slot("07:30", WEEKDAYS), slot("09:30", WEEKDAYS), slot("18:00", WEEKDAYS), slot("19:00", [1, 2, 3, 4]),
    slot("09:00", [6, 0]), slot("10:00", [6, 0]),
  ],
  Enfield: [
    slot("06:30", WEEKDAYS), slot("09:30", [1, 3, 5]), slot("18:15", WEEKDAYS), slot("19:15", [1, 2, 3, 4]),
    slot("09:00", [6]), slot("10:00", [6, 0]),
  ],
}

/** Which class runs in a slot, fixed week to week like a real timetable. */
function reformerClassFor(location: LocationKey, dow: number, hour: number, index: number): ClassKey {
  // Gentle Flow: one mid-morning class a week at each studio (Wednesday), plus Saturday's last class in Clane.
  if (dow === 3 && hour >= 9 && hour <= 10) return "gentle"
  if (location === "Clane" && dow === 6 && hour === 11) return "gentle"
  // Challenge: early mornings on Tuesday and Thursday, and one evening class.
  if ((dow === 2 || dow === 4) && hour <= 7) return "challenge"
  if (dow === 1 && hour === 18) return "challenge"
  const rotation: ClassKey[] = ["classic", "sculpt", "classic", "sculpt", "classic", "challenge", "sculpt"]
  return rotation[(index + dow * 2 + location.length) % rotation.length]
}
function mbyClassFor(dow: number, index: number): ClassKey {
  const rotation: ClassKey[] = ["mat", "barre", "yoga"]
  return rotation[(dow + index) % rotation.length]
}

// ---------------------------------------------------------------------------
// Made-up people (Irish names). No real people apart from Kelly herself.
// ---------------------------------------------------------------------------

const FIRST_NAMES = [
  "Aoife", "Niamh", "Ciara", "Sinead", "Orla", "Roisin", "Emma", "Sarah", "Laura", "Rachel", "Gemma", "Clodagh",
  "Siobhan", "Grainne", "Aisling", "Deirdre", "Fiona", "Eimear", "Louise", "Claire", "Katie", "Megan", "Chloe", "Amy",
  "Lisa", "Nicola", "Michelle", "Sharon", "Ailbhe", "Caoimhe", "Saoirse", "Muireann", "Una", "Maeve", "Ruth", "Jennifer",
  "Hannah", "Lucy", "Holly", "Jessica", "Leah", "Orlaith", "Rebecca", "Joanne", "Karen", "Elaine", "Yvonne", "Denise",
  "Tara", "Ellen", "Grace", "Sophie", "Zoe", "Anna", "Mary", "Paula", "Mark", "David", "Conor", "Ciaran",
]
const LAST_NAMES = [
  "Murphy", "Kelly", "Byrne", "Walsh", "Ryan", "O'Brien", "O'Connor", "Doyle", "McCarthy", "Gallagher", "Doherty", "Kennedy",
  "Lynch", "Murray", "Quinn", "Moore", "McLoughlin", "Carroll", "Connolly", "Daly", "Connell", "Wilson", "Dunne", "Brennan",
  "Burke", "Collins", "Campbell", "Clarke", "Johnston", "Hughes", "Farrell", "Fitzgerald", "Brown", "Martin", "Maguire", "Nolan",
  "Flynn", "Thompson", "Callaghan", "Duffy", "Mahon", "Kavanagh", "Reilly", "Power", "Foley", "Healy", "Keane", "Sweeney",
  "Behan", "Cullen", "Delaney", "Hayes", "Kinsella", "Molloy", "Nugent", "Tierney", "Whelan", "Hogan", "Lawlor", "Corcoran",
]
const INSTRUCTOR_FIRST = [
  "Ciara", "Aoibhinn", "Shauna", "Roisin", "Ailbhe", "Niamh", "Sorcha", "Clodagh", "Eabha", "Orla", "Meabh", "Grainne",
  "Laoise", "Kate", "Rebecca", "Jenny", "Fionnuala", "Sadhbh", "Emer", "Leanne", "Michelle", "Nadine", "Rachel", "Tracey",
  "Deborah", "Holly", "Alannah", "Siofra", "Aine", "Erin", "Lorna", "Sinead", "Caitriona", "Ellie", "Danielle", "Amy",
  "Gillian", "Hazel", "Maria", "Paula", "Rose", "Yvonne", "Bronagh", "Cliona", "Saoirse",
]
const INSTRUCTOR_LAST = [
  "Fennelly", "Brophy", "Dempsey", "Geraghty", "Kehoe", "Lalor", "Mooney", "Nevin", "Phelan", "Rafferty", "Scully", "Tobin",
  "Brady", "Coughlan", "Dowling", "Egan", "Fogarty", "Gorman", "Hanlon", "Ivers", "Joyce", "Kirwan", "Loughlin", "Madden",
  "Noonan", "O'Dwyer", "Prendergast", "Quigley", "Roche", "Shiels", "Treacy", "Usher", "Vaughan", "Ward", "Bergin",
  "Cassidy", "Deegan", "Enright", "Furlong", "Galvin", "Hennessy", "Keating", "Lennon", "McEvoy", "Nash",
]
// Instructors per home studio (45 made up + Kelly, who teaches in Clane).
const INSTRUCTORS_PER_STUDIO: Record<LocationKey, number> = {
  Clane: 9,
  "Kildare Town": 9,
  Limerick: 9,
  Blessington: 6,
  Bray: 7,
  Enfield: 5,
}
// Pregnancy, postnatal and the other notes below only go to women's names.
const MALE_FIRST_NAMES = new Set(["Mark", "David", "Conor", "Ciaran"])
const HEALTH_NOTES = [
  null, null, null, null, null, null, null, null,
  "Lower back niggle, prefers modifications on footwork.",
  "Postnatal (baby 5 months). Cleared by GP.",
  "Left knee: avoid deep flexion on the jump board.",
  "Mild scoliosis. Loves Gentle Flow.",
  "Shoulder rehab, no overhead straps for now.",
  "Pregnant (second trimester). Gentle Flow only.",
]

// ---------------------------------------------------------------------------
// Reset (only our own demo studio)
// ---------------------------------------------------------------------------

async function resetExisting() {
  const studio = await prisma.studio.findUnique({
    where: { subdomain: SUBDOMAIN },
    select: { id: true, ownerId: true, owner: { select: { email: true } } },
  })
  if (!studio) return
  if (studio.owner.email !== `kelly@${DOMAIN}`) {
    throw new Error(`A "${SUBDOMAIN}" studio exists that this script did not create (owner ${studio.owner.email}). Stopping.`)
  }
  const studioId = studio.id
  const teacherUsers = await prisma.teacher.findMany({ where: { studioId }, select: { userId: true } })
  const userIds = [studio.ownerId, ...teacherUsers.map((row) => row.userId)]
  // Users this script did not make (someone added as staff by hand) are left alone.
  const ourUsers = await prisma.user.findMany({ where: { id: { in: userIds }, email: { endsWith: `@${DOMAIN}` } }, select: { id: true } })
  console.log("Removing the previous demo build ...")
  await prisma.$transaction(
    async (tx) => {
      // Deleting payments checks every booking (Booking.paymentId has no index), which can outlast the
      // database's 2-minute limit per statement. Lift it for this transaction only.
      await tx.$executeRawUnsafe("SET LOCAL statement_timeout = '20min'")
      // Rows that only carry the studio id (no link the studio delete would follow).
      await tx.leaderboardWinner.deleteMany({ where: { studioId } })
      await tx.leaderboardEntry.deleteMany({ where: { studioId } })
      await tx.studioReportSnapshot.deleteMany({ where: { studioId } })
      await tx.studioReportFreshness.deleteMany({ where: { studioId } })
      await tx.instagramStoryBackgroundPhoto.deleteMany({ where: { studioId } })
      await tx.promotionRedemption.deleteMany({ where: { studioId } })
      await tx.qrCode.deleteMany({ where: { studioId } })
      await tx.studioReferralProgram.deleteMany({ where: { studioId } })
      await tx.specialOffer.deleteMany({ where: { studioId } })
      await tx.promotion.deleteMany({ where: { studioId } })
      await tx.inboxConversationNote.deleteMany({ where: { studioId } })
      await tx.inboxConversation.deleteMany({ where: { studioId } })
      await tx.message.deleteMany({ where: { studioId } })
      await tx.staffTimeEntry.deleteMany({ where: { studioId } })
      await tx.staffWageProfile.deleteMany({ where: { studioId } })
      await tx.accountingExpense.deleteMany({ where: { studioId } })
      await tx.accountingRecurringCost.deleteMany({ where: { studioId } })
      await tx.waitlist.deleteMany({ where: { studioId } })
      await tx.clientCreditLedger.deleteMany({ where: { studioId } })
      await tx.clientCreditGrant.deleteMany({ where: { studioId } })
      await tx.booking.deleteMany({ where: { studioId } })
      await tx.clientBookingPlan.deleteMany({ where: { studioId } })
      await tx.payment.deleteMany({ where: { studioId } })
      await tx.classSession.deleteMany({ where: { studioId } })
      await tx.client.deleteMany({ where: { studioId } })
      await tx.teacherPayRate.deleteMany({ where: { teacher: { studioId } } })
      await tx.teacher.deleteMany({ where: { studioId } })
      await tx.classType.deleteMany({ where: { studioId } })
      await tx.location.deleteMany({ where: { studioId } })
      await tx.studioFeatureSetting.deleteMany({ where: { studioId } })
      await tx.studioEmailConfig.deleteMany({ where: { studioId } })
      await tx.studioAppConfig.deleteMany({ where: { studioId } })
      await tx.studioBrandingConfig.deleteMany({ where: { studioId } })
      await tx.studioTypographyConfig.deleteMany({ where: { studioId } })
      await tx.studio.delete({ where: { id: studioId } })
      await tx.user.deleteMany({ where: { id: { in: ourUsers.map((row) => row.id) } } })
    },
    { timeout: 25 * 60 * 1000, maxWait: 60 * 1000 }
  )
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  const now = new Date()
  const today = dublinParts(now)
  // Monday of this week; 26 weeks of history; timetable to the end of February.
  const mondayThisWeek = addDays(today, -((today.dow + 6) % 7))
  const firstDay = addDays(mondayThisWeek, -26 * 7)
  const lastDay = { y: 2027, m: 2, d: 28, dow: 0 }
  const closedDays = new Set(["2026-12-25", "2026-12-26", "2027-01-01"])

  const weeklyClasses = Object.values(TIMETABLE).reduce((sum, slots) => sum + slots.reduce((n, s) => n + s.days.length, 0), 0)
  console.log(`Weekly classes: ${weeklyClasses}`)
  console.log(`Sessions from ${isoOf(firstDay)} to ${isoOf(lastDay)}`)

  if (!APPLY) {
    console.log("Dry run only. Add --apply to build the demo studio.")
    return
  }

  await resetExisting()

  const loginPath = join(OUT_DIR!, "balance-demo-logins.md")
  const previous = !NEW_PASSWORDS && existsSync(loginPath) ? readFileSync(loginPath, "utf8") : ""
  const previousPassword = (email: string) =>
    previous.match(new RegExp(`\\| ${email.replace(/\./g, "\\.")} \\| ([^|]+) \\|`))?.[1]?.trim()
  const passwords = {
    owner: previousPassword(`kelly@${DOMAIN}`) || memorablePassword(),
    member: previousPassword(`member@${DOMAIN}`) || memorablePassword(),
    instructor: previousPassword(`kelly.teaches@${DOMAIN}`) || memorablePassword(),
  }
  const unusableHash = await bcrypt.hash(randomBytes(24).toString("hex"), 10)

  const owner = await prisma.user.create({
    data: {
      email: `kelly@${DOMAIN}`,
      password: await bcrypt.hash(passwords.owner, 12),
      firstName: "Kelly",
      lastName: "O'Neill",
      role: Role.OWNER,
    },
  })

  const studio = await prisma.studio.create({
    data: {
      name: "balance",
      subdomain: SUBDOMAIN,
      ownerId: owner.id,
      primaryColor: BRAND.sage,
      logoUrl: BRAND.logoUrl,
      logoScale: BRAND.logoScale,
      stripeCurrency: "eur",
      country: "IE",
      timezone: TZ,
      invoicesEnabled: true,
      employeesEnabled: true,
      timeOffEnabled: true,
      teacherInboxEnabled: true,
      teacherReportsEnabled: true,
      requiresClassSwapApproval: true,
      // Her terms: cancellations within 24 hours are charged in full.
      nonRefundableCancellationHours: 24,
    },
  })
  const studioId = studio.id

  await prisma.studioBrandingConfig.create({
    data: {
      studioId,
      primaryColor: BRAND.sage,
      primaryColorStrong: BRAND.sageDeep,
      accentSoft: BRAND.sageSoft,
      canvasColor: BRAND.cream,
      surfaceColor: "#FFFFFF",
      subtleColor: BRAND.blush,
      textPrimary: BRAND.ink,
      textMuted: BRAND.muted,
      logoUrl: BRAND.logoUrl,
      // Her website has no light (white) logo; the platform shows the normal one everywhere today.
      logoInverseUrl: null,
      logoScale: BRAND.logoScale,
    },
  })
  // Her headings are Libre Baskerville (italic) and her body text is Raleway, both Google fonts.
  await prisma.studioTypographyConfig.create({
    data: {
      studioId,
      displayFontKey: "libre-baskerville",
      bodyFontKey: "raleway",
      displayFontFamily: "Libre Baskerville",
      bodyFontFamily: "Raleway",
    },
  })
  await prisma.studioEmailConfig.create({
    data: { studioId, fromName: "balance studios", replyToEmail: `hello@${DOMAIN}`, useFallback: true },
  })

  const locationRows = await Promise.all(
    LOCATIONS.map((location) =>
      prisma.location.create({
        data: {
          studioId,
          name: location.key,
          address: location.address,
          city: location.city,
          state: location.state,
          zipCode: location.zipCode,
          timezone: TZ,
        },
      })
    )
  )
  const locationByKey = new Map<LocationKey, (typeof locationRows)[number]>(LOCATIONS.map((l, i) => [l.key, locationRows[i]]))

  const mbyLocationIds = (["Kildare Town", "Limerick"] as const).map((key) => locationByKey.get(key)!.id)
  const classTypeRows = await Promise.all(
    CLASS_TYPES.map((classType) =>
      prisma.classType.create({
        data: {
          studioId,
          name: classType.name,
          description: classType.description,
          duration: classType.duration,
          capacity: classType.capacity,
          price: classType.price,
          // Mat, Barre & Yoga are only offered where they run (her site: Limerick and Kildare Town), using the
          // class's "Available locations" (availableLocationIds; ignored by code that doesn't know it).
          bookingFlowConfig: MBY_KEYS.has(classType.key)
            ? ({ ...mbyClassBookingFlowConfig(), availableLocationIds: mbyLocationIds } as Prisma.InputJsonValue)
            : Prisma.JsonNull,
        },
      })
    )
  )
  const classTypeByKey = new Map<string, (typeof classTypeRows)[number]>(CLASS_TYPES.map((c, i) => [c.key, classTypeRows[i]]))
  const priceByClassTypeId = new Map<string, number>(CLASS_TYPES.map((c, i) => [classTypeRows[i].id, c.price]))
  for (const event of EVENTS) {
    const row = await prisma.classType.create({
      data: {
        studioId,
        name: event.name,
        description: event.description,
        duration: 60,
        capacity: 10,
        price: event.price,
        bookingFlowConfig: {
          ...eventBookingFlowConfig(event),
          // A pop-up is only offered at the studios that run it, unless it runs at all six.
          ...(event.locations.length < LOCATIONS.length ? { availableLocationIds: event.locations.map((key) => locationByKey.get(key)!.id) } : {}),
        } as Prisma.InputJsonValue,
      },
    })
    classTypeByKey.set(`event:${event.key}`, row)
    priceByClassTypeId.set(row.id, event.price)
  }

  // Photos for each studio and class from her website (booking-branding, PR #389). The photo columns only
  // exist once that change's SQL has run, so this is skipped on a database without them.
  const photoColumns = await prisma.$queryRaw<Array<{ table_name: string }>>(Prisma.sql`
    SELECT table_name FROM information_schema.columns
    WHERE table_schema = current_schema() AND column_name = 'imageUrl' AND table_name IN ('Location', 'ClassType')`)
  const hasPhotoColumn = (table: string) => photoColumns.some((row) => row.table_name === table)
  const LOCATION_PHOTOS: Record<LocationKey, string> = {
    Clane: "studio-clane-D7cqL1YX.jpg",
    "Kildare Town": "studio-kildare-CvBJ8RGA.jpg",
    Blessington: "studio-blessington-frHFkU0Y.jpg",
    Bray: "studio-bray-HwpTWq-0.jpg",
    Enfield: "studio-enfield-CSvaXUOi.jpg",
    Limerick: "limerick-studio-3-hero-ShzYKmA2.jpg",
  }
  const CLASS_PHOTOS: Record<string, string> = {
    classic: "limerick-reformer-instructor-SstEjynV.jpg",
    sculpt: "studio-leg-raise-BXq3ftuK.jpg",
    challenge: "studio-lunge-workout-CPBQYO3s.jpg",
    gentle: "studio-instructor-helping-BEvRsPSn.jpg",
    mat: "clients-mat-workout-CauWVV4O.jpg",
    barre: "stock-barre-CjBr3svm.jpg",
    yoga: "stock-yoga-C-vp18Hk.jpg",
    "event:reformer-x-barre": "stock-barre-CjBr3svm.jpg",
    "event:sunday-reset": "balance-studio-interior-hero-8fENvNoc.jpg",
    "event:boo": "balance-studio-interior-hero-8fENvNoc.jpg",
    "event:valentines": "studio-instructor-helping-BEvRsPSn.jpg",
    "event:throwback": "limerick-reformer-instructor-SstEjynV.jpg",
    "event:movember": "studio-lunge-workout-CPBQYO3s.jpg",
  }
  if (hasPhotoColumn("Location")) {
    for (const [key, file] of Object.entries(LOCATION_PHOTOS)) {
      const location = locationByKey.get(key as LocationKey)!
      await prisma.$executeRaw(Prisma.sql`UPDATE "Location" SET "imageUrl" = ${`${SITE}/assets/${file}`} WHERE id = ${location.id} AND "studioId" = ${studioId}`)
    }
  }
  if (hasPhotoColumn("ClassType")) {
    for (const [key, file] of Object.entries(CLASS_PHOTOS)) {
      const classType = classTypeByKey.get(key)!
      await prisma.$executeRaw(Prisma.sql`UPDATE "ClassType" SET "imageUrl" = ${`${SITE}/assets/${file}`} WHERE id = ${classType.id} AND "studioId" = ${studioId}`)
    }
  }
  console.log(`Studio and class photos: ${hasPhotoColumn("Location") && hasPhotoColumn("ClassType") ? "set" : "skipped (photo columns not on this database yet)"}`)

  await prisma.studioAppConfig.create({
    data: {
      studioId,
      appDisplayName: "balance",
      appStoreSubtitle: "Reformer Pilates, six studios",
      supportEmail: `hello@${DOMAIN}`,
      supportUrl: SITE,
      splashBackgroundColor: BRAND.cream,
      splashImageUrl: BRAND.logoUrl,
      iconUrl: BRAND.iconUrl,
      waitlistEmailEnabled: true,
      waitlistSmsEnabled: false,
      waitlistChatEnabled: false,
      // Demo only: every email and text from this studio is blocked (made-up .test addresses).
      featureVisibilityConfig: { outboundCommunicationsLocked: true } as Prisma.InputJsonValue,
      bookingFlowConfig: studioBookingFlowConfig() as Prisma.InputJsonValue,
    },
  })

  // Per-studio switches: show the features Kelly would use. Texts and Instagram stay off.
  for (const [key, value] of [
    ["booking.locationFirst", true],
    ["booking.chooseCredits", true],
    ["booking.addPersonLater", true],
    // Cody (20 Nov): checkout should open on the payment choices, not glide down to Confirm.
    ["booking.scrollToConfirm", false],
    ["offers.qrCodes", true],
    ["offers.referFriend", true],
    ["offers.offerLinks", true],
    ["memberships.memberEndsPauseEarly", true],
    ["accounts.accountancyTab", true],
    // The balance push (29 Nov): the new features' switches, on for this demo only. A switch whose code
    // isn't deployed yet is ignored, so setting them early is harmless.
    ["dashboard.simpleMenu", true],
    ["staff.inboxShortLinks", true],
    ["staff.inboxWaitingBoard", true],
    ["timetable.eventsAndPopupsTab", true],
    ["marketing.fillQuietClasses", true],
    ["ads.contentLibrary", true],
    ["apps.memberNewLook", true],
    ["booking.studioBranding", true],
  ] as const) {
    await prisma.studioFeatureSetting.create({ data: { studioId, key, value } })
  }

  // Her website's photos as the story backgrounds; the new member app also uses them as class pictures.
  // Linked from her site like the logo (nothing is uploaded: previews write uploads to the live storage).
  const photos: Array<[string, number, number, number]> = [
    ["studio-leg-raise-BXq3ftuK.jpg", 1600, 1067, 238163],
    ["limerick-studio-2-BLnhHenn.jpg", 1312, 1600, 327500],
    ["studio-instructor-helping-BEvRsPSn.jpg", 1600, 1067, 227417],
    ["studio-lunge-workout-CPBQYO3s.jpg", 1600, 1067, 229273],
    ["studio-clane-D7cqL1YX.jpg", 1600, 1051, 191985],
    ["stock-mat-pilates-Cj_LoTYs.jpg", 1034, 1600, 107278],
    ["stock-barre-CjBr3svm.jpg", 928, 1600, 274414],
    ["studio-reformers-wide-CXwtCoV4.jpg", 1600, 1067, 269041],
  ]
  await prisma.instagramStoryBackgroundPhoto.createMany({
    data: photos.map(([file, width, height, bytes], index) => ({
      id: id("bal_photo"),
      studioId,
      url: `${SITE}/assets/${file}`,
      storagePath: `external/member-app-demo/${file}`,
      width,
      height,
      bytes,
      createdById: owner.id,
      createdAt: new Date(now.getTime() - (photos.length - index) * 1000),
    })),
  })

  // ----- Instructors -----
  type SeedTeacher = { id: string; userId: string; name: string; home: LocationKey; rate: number; employee: boolean }
  const teachersByHome = new Map<LocationKey, SeedTeacher[]>()
  const usedTeacherNames = new Set<string>()
  const instructorLoginEmail = `kelly.teaches@${DOMAIN}`
  let nameIndex = 0
  const createTeacher = async (name: string, home: LocationKey, isKelly: boolean) => {
    const [firstName, ...rest] = name.split(" ")
    const user = await prisma.user.create({
      data: {
        email: isKelly ? instructorLoginEmail : `${slug(name)}@${DOMAIN}`,
        password: isKelly ? await bcrypt.hash(passwords.instructor, 12) : unusableHash,
        firstName,
        lastName: rest.join(" "),
        role: Role.TEACHER,
      },
    })
    const teacher = await prisma.teacher.create({
      data: {
        studioId,
        userId: user.id,
        bio: isKelly
          ? "Founder of balance. Started teaching from a small home studio in 2015, then opened the first balance studio in Clane."
          : `${firstName} teaches Reformer at balance ${home}.`,
        specialties: isKelly ? ["Reformer", "Instructor training"] : [pick(["Reformer", "Reformer", "Reformer", "Pre and postnatal", "Mat Pilates", "Barre", "Yoga"])],
        engagementType: isKelly ? TeacherEngagementType.EMPLOYEE : rng() < 0.35 ? TeacherEngagementType.EMPLOYEE : TeacherEngagementType.CONTRACTOR,
      },
    })
    // Kelly pays herself per class too, so Reports and Wages have no gaps.
    const rate = isKelly ? 40 : 28 + Math.round(rng() * 4) * 2.5
    await prisma.teacherPayRate.create({ data: { teacherId: teacher.id, type: PayRateType.PER_CLASS, rate, currency: "EUR" } })
    const employee = teacher.engagementType === TeacherEngagementType.EMPLOYEE
    const row = { id: teacher.id, userId: user.id, name, home, rate, employee }
    teachersByHome.set(home, [...(teachersByHome.get(home) || []), row])
    return row
  }
  const kelly = await createTeacher("Kelly O'Neill", "Clane", true)
  for (const location of LOCATIONS) {
    for (let i = 0; i < INSTRUCTORS_PER_STUDIO[location.key]; i += 1) {
      let name = ""
      do {
        name = `${INSTRUCTOR_FIRST[nameIndex % INSTRUCTOR_FIRST.length]} ${INSTRUCTOR_LAST[(nameIndex * 7 + 3) % INSTRUCTOR_LAST.length]}`
        nameIndex += 1
      } while (usedTeacherNames.has(name))
      usedTeacherNames.add(name)
      await createTeacher(name, location.key, false)
    }
  }
  const instructorCount = [...teachersByHome.values()].reduce((n, list) => n + list.length, 0)
  console.log(`Instructors: ${instructorCount}`)

  // ----- Members (made up) -----
  type SeedClient = {
    id: string
    firstName: string
    lastName: string
    email: string
    home: LocationKey
    profile: "member" | "pack" | "casual"
    joined: Date
    lapsedAt?: Date | null
    mby?: boolean
  }
  const weightedLocations: LocationKey[] = []
  for (const location of LOCATIONS) {
    const count = TIMETABLE[location.key].reduce((n, s) => n + s.days.length, 0)
    for (let i = 0; i < count; i += 1) weightedLocations.push(location.key)
  }
  const clients: SeedClient[] = []
  const usedEmails = new Set<string>()
  // About 1,300 members across six studios; balance turns over about EUR 150k a month (Charlie, 20 Nov 2026).
  const CLIENT_COUNT = 1300
  const clientRows: Prisma.ClientCreateManyInput[] = []
  for (let index = 0; index < CLIENT_COUNT; index += 1) {
    const firstName = FIRST_NAMES[(index * 7 + Math.floor(index / FIRST_NAMES.length)) % FIRST_NAMES.length]
    const lastName = LAST_NAMES[(index * 11 + 3 + Math.floor(index / 360)) % LAST_NAMES.length]
    let email = `${slug(firstName)}.${slug(lastName)}@${DOMAIN}`
    let n = 2
    while (usedEmails.has(email)) email = `${slug(firstName)}.${slug(lastName)}${n++}@${DOMAIN}`
    usedEmails.add(email)
    const roll = rng()
    const profile = roll < 0.42 ? "member" : roll < 0.87 ? "pack" : "casual"
    // About one in six joined in the last two months (balance sees ~40 first-timers a week).
    const joined = new Date(now.getTime() - Math.floor(rng() < 0.17 ? 2 + rng() * 58 : 60 + rng() * 620) * DAY_MS)
    const home = pick(weightedLocations)
    const clientId = id("bal_client")
    clientRows.push({
      id: clientId,
      studioId,
      email,
      password: unusableHash,
      firstName,
      lastName,
      phone: `+3538${String(5 + (index % 3))}${String(1000000 + ((index * 7919) % 8999999)).padStart(7, "0")}`,
      healthIssues: MALE_FIRST_NAMES.has(firstName) ? null : HEALTH_NOTES[index % HEALTH_NOTES.length],
      marketingEmailOptIn: rng() < 0.78,
      marketingSmsOptIn: rng() < 0.4,
      marketingConsentSource: "balance-demo",
      marketingConsentUpdatedAt: joined,
      createdAt: joined,
      updatedAt: joined,
    })
    // About 1 in 9 pack or casual clients stopped coming 3-8 weeks ago (shows up in "Needs attention").
    const lapsedAt = profile !== "member" && rng() < 0.11 ? new Date(now.getTime() - (22 + rng() * 34) * DAY_MS) : null
    const mby = (home === "Limerick" || home === "Kildare Town") && rng() < 0.3
    clients.push({ id: clientId, firstName, lastName, email, home, profile, joined, lapsedAt, mby })
  }

  // The demo member Kelly can sign in as.
  const demoMember: SeedClient = {
    id: id("bal_client"),
    firstName: "Aoife",
    lastName: "Brennan",
    email: `member@${DOMAIN}`,
    home: "Clane",
    profile: "member",
    joined: new Date(now.getTime() - 300 * DAY_MS),
  }
  clientRows.push({
    id: demoMember.id,
    studioId,
    email: demoMember.email,
    password: await bcrypt.hash(passwords.member, 12),
    firstName: demoMember.firstName,
    lastName: demoMember.lastName,
    phone: "+353861234567",
    healthIssues: null,
    classNotes: "Loves the 7:15 Sculpt. Prefers reformer 3 by the window.",
    marketingEmailOptIn: true,
    marketingConsentSource: "balance-demo",
    marketingConsentUpdatedAt: demoMember.joined,
    createdAt: demoMember.joined,
    updatedAt: demoMember.joined,
  })
  for (let i = 0; i < clientRows.length; i += 500) await prisma.client.createMany({ data: clientRows.slice(i, i + 500) })
  console.log(`Members: ${clientRows.length}`)

  const clientsByHome = new Map<LocationKey, SeedClient[]>()
  for (const client of clients) clientsByHome.set(client.home, [...(clientsByHome.get(client.home) || []), client])
  // Mat, Barre & Yoga regulars book those classes; everyone else books Reformer.
  const mbyByHome = new Map<LocationKey, SeedClient[]>()
  const reformerByHome = new Map<LocationKey, SeedClient[]>()
  for (const client of clients) {
    const byHome = client.mby ? mbyByHome : reformerByHome
    byHome.set(client.home, [...(byHome.get(client.home) || []), client])
  }
  const reformerClients = clients.filter((client) => !client.mby)
  const mbyClients = clients.filter((client) => client.mby)

  // ----- Sessions, bookings, drop-in payments, waiting lists -----
  const sessionRows: Prisma.ClassSessionCreateManyInput[] = []
  const bookingRows: Prisma.BookingCreateManyInput[] = []
  const paymentRows: Prisma.PaymentCreateManyInput[] = []
  const waitlistRows: Prisma.WaitlistCreateManyInput[] = []
  const lastBooked = new Map<string, number>()
  const demoMemberUpcoming: string[] = []
  // Every booked place; how each was paid for is worked out after the timetable is filled.
  type Seat = {
    clientId: string
    booking: Prisma.BookingCreateManyInput & { id: string }
    startTime: Date
    bookedAt: Date
    status: BookingStatus
    cancelledAt: Date | null
    locationId: string
    locationName: string
    price: number
    className: string
    // Events that can't be paid with credits.
    cashOnly: boolean
  }
  const seatsByClient = new Map<string, Seat[]>()
  const addSeat = (seat: Seat) => {
    bookingRows.push(seat.booking)
    seatsByClient.set(seat.clientId, [...(seatsByClient.get(seat.clientId) || []), seat])
  }
  let pastSeats = 0
  let pastBooked = 0

  type SessionPlan = {
    location: LocationKey
    classKey: string
    teacher: SeedTeacher
    startTime: Date
    duration: number
    capacity: number
    recurringGroupId: string | null
    isEvent: boolean
    hour: number
    dow: number
    isoDay: string
  }
  const plans: SessionPlan[] = []
  const totalDays = Math.round((Date.UTC(lastDay.y, lastDay.m - 1, lastDay.d) - Date.UTC(firstDay.y, firstDay.m - 1, firstDay.d)) / DAY_MS)
  for (let offset = 0; offset <= totalDays; offset += 1) {
    const day = addDays(firstDay, offset)
    const isoDay = isoOf(day)
    if (closedDays.has(isoDay)) continue
    for (const location of LOCATIONS) {
      const pool = teachersByHome.get(location.key)!
      TIMETABLE[location.key].forEach((s, index) => {
        if (!s.days.includes(day.dow)) return
        const classKey = s.kind === "mby" ? mbyClassFor(day.dow, index) : reformerClassFor(location.key, day.dow, s.hour, index)
        const classType = CLASS_TYPES.find((c) => c.key === classKey)!
        // Kelly teaches Clane's 9:30 on weekdays and Saturday; everyone else has fixed slots at their home studio.
        const teacher =
          location.key === "Clane" && day.dow !== 0 && s.hour === 9 && s.minute === 30
            ? kelly
            : pool.filter((t) => t.id !== kelly.id)[(index * 3 + day.dow) % pool.filter((t) => t.id !== kelly.id).length]
        plans.push({
          location: location.key,
          classKey,
          teacher,
          startTime: dublin(day.y, day.m, day.d, s.hour, s.minute),
          duration: classType.duration,
          capacity: classType.capacity,
          recurringGroupId: `${SUBDOMAIN}:${location.key}:${day.dow}:${s.hour}:${s.minute}:${classKey}`,
          isEvent: false,
          hour: s.hour,
          dow: day.dow,
          isoDay,
        })
      })
    }
  }
  for (const event of EVENTS) {
    const [y, m, d] = event.date.split("-").map(Number)
    for (const location of event.locations) {
      const pool = teachersByHome.get(location)!
      const hour = event.key === "reformer-x-barre" && location === "Kildare Town" ? 14 : event.hour
      const minute = event.key === "reformer-x-barre" && location === "Kildare Town" ? 0 : event.minute
      plans.push({
        location,
        classKey: `event:${event.key}`,
        teacher: location === "Clane" && event.key === "sunday-reset" ? kelly : pool[pool.length - 1],
        startTime: dublin(y, m, d, hour, minute),
        duration: 60,
        capacity: 10,
        recurringGroupId: null,
        isEvent: true,
        hour,
        dow: addDays({ y, m, d }, 0).dow,
        isoDay: event.date,
      })
    }
  }
  plans.sort((a, b) => a.startTime.getTime() - b.startTime.getTime())

  // Regulars: most members and many pack clients have one or two usual weekly classes at their home
  // studio (same class, day, time and place), which is who "Fill quiet classes" emails.
  const slotsByHomeKind = new Map<string, Set<string>>()
  for (const plan of plans) {
    if (!plan.recurringGroupId) continue
    const kindKey = `${plan.location}|${MBY_KEYS.has(plan.classKey as ClassKey) ? "mby" : "reformer"}`
    slotsByHomeKind.set(kindKey, (slotsByHomeKind.get(kindKey) || new Set()).add(plan.recurringGroupId))
  }
  const usualBySlot = new Map<string, SeedClient[]>()
  for (const client of clients) {
    if (client.profile === "casual") continue
    const options = [...(slotsByHomeKind.get(`${client.home}|${client.mby ? "mby" : "reformer"}`) || [])]
    const count = client.profile === "member" ? 1 + (rng() < 0.5 ? 1 : 0) : rng() < 0.6 ? 1 : 0
    for (const slotKey of shuffle(options).slice(0, count)) usualBySlot.set(slotKey, [...(usualBySlot.get(slotKey) || []), client])
  }

  for (const plan of plans) {
    const location = locationByKey.get(plan.location)!
    const classType = classTypeByKey.get(plan.classKey)!
    const price = priceByClassTypeId.get(classType.id) || 24
    const startTime = plan.startTime
    const endTime = new Date(startTime.getTime() + plan.duration * 60000)
    const sessionId = id("bal_session")
    const createdAt = new Date(Math.min(startTime.getTime() - 30 * DAY_MS, now.getTime()))
    sessionRows.push({
      id: sessionId,
      studioId,
      classTypeId: classType.id,
      teacherId: plan.teacher.id,
      locationId: location.id,
      startTime,
      endTime,
      timezone: TZ,
      capacity: plan.capacity,
      recurringGroupId: plan.recurringGroupId,
      createdAt,
      updatedAt: createdAt,
    })

    const daysAhead = (startTime.getTime() - now.getTime()) / DAY_MS
    const isPast = daysAhead < 0
    // Evenings and weekend mornings fill first; mid-mornings and lunchtimes run lighter.
    const popular = (plan.hour >= 17 && plan.hour <= 19) || ((plan.dow === 6 || plan.dow === 0) && plan.hour >= 8 && plan.hour <= 10)
    const quiet = (plan.hour >= 11 && plan.hour <= 13) || (plan.dow >= 1 && plan.dow <= 5 && plan.hour === 9 && plan.location !== "Clane")
    let target: number
    if (plan.isEvent) target = Math.round(plan.capacity * (isPast ? 1 : clamp(0.35 + rng() * 0.45 - daysAhead / 200, 0.2, 0.9)))
    else if (isPast) target = Math.round(plan.capacity * clamp(0.57 + rng() * 0.3 + (popular ? 0.14 : 0) - (quiet ? 0.22 : 0), 0.3, 1))
    else if (daysAhead < 3) target = Math.round(plan.capacity * clamp(0.55 + rng() * 0.45 + (popular ? 0.12 : 0) - (quiet ? 0.2 : 0), 0.2, 1))
    else if (daysAhead < 10) target = Math.round(plan.capacity * clamp(0.35 + rng() * 0.45 + (popular ? 0.15 : 0) - (quiet ? 0.2 : 0), 0.1, 1))
    else if (daysAhead < 21) target = Math.round(plan.capacity * clamp(0.08 + rng() * 0.32 + (popular ? 0.1 : 0), 0, 0.8))
    // Members can book 21 days ahead, so nothing further out is booked yet (pop-ups excepted).
    else target = 0
    // About half of tomorrow's classes 24-36 hours out are running quiet, so "Fill quiet classes"
    // ("Check which classes it would email about right now") has something to show.
    const hoursAhead = daysAhead * 24
    const demoQuiet = !plan.isEvent && hoursAhead >= 24 && hoursAhead <= 36 && rng() < 0.5
    if (demoQuiet) target = Math.round(plan.capacity * (0.2 + rng() * 0.2))
    target = clamp(target, 0, plan.capacity)

    const isMby = MBY_KEYS.has(plan.classKey as ClassKey)
    const homePool = (isMby ? mbyByHome.get(plan.location) : reformerByHome.get(plan.location)) || (isMby ? mbyClients : reformerClients)
    // Whoever hasn't been in for longest is likeliest to book next, so regulars stay regular.
    const regulars = plan.recurringGroupId ? usualBySlot.get(plan.recurringGroupId) || [] : []
    const regularIds = new Set(regulars.map((client) => client.id))
    // Regulars usually come first; in a quiet class they haven't booked yet (they're who gets the email).
    const regularPicks = demoQuiet ? [] : shuffle(regulars).filter(() => rng() < 0.55)
    const others = shuffle([...shuffle(homePool).slice(0, 60), ...shuffle(isMby ? mbyClients : reformerClients).slice(0, 12)])
      .filter((client) => !(demoQuiet && regularIds.has(client.id)))
      .sort((a, b) => (lastBooked.get(a.id) || 0) - (lastBooked.get(b.id) || 0) + (rng() - 0.5) * 5 * DAY_MS)
    const pool = [...regularPicks, ...others]
    const chosen: SeedClient[] = []
    const chosenIds = new Set<string>()
    for (const client of pool) {
      if (chosen.length >= target) break
      if (client.joined.getTime() > startTime.getTime()) continue
      if (client.lapsedAt && client.lapsedAt.getTime() < startTime.getTime()) continue
      // Drop-in visitors come far less often than members and pack holders.
      if (client.profile === "casual" && rng() < 0.7) continue
      if (chosenIds.has(client.id)) continue
      chosen.push(client)
      chosenIds.add(client.id)
    }
    if (isPast && !plan.isEvent) {
      pastSeats += plan.capacity
      pastBooked += chosen.length
    }

    for (const client of chosen) {
      const roll = rng()
      let status: BookingStatus = BookingStatus.CONFIRMED
      if (isPast) status = roll < 0.9 ? BookingStatus.COMPLETED : roll < 0.94 ? BookingStatus.NO_SHOW : BookingStatus.CANCELLED
      else if (roll < 0.04) status = BookingStatus.CANCELLED
      // Most people book a few days ahead, some up to three weeks.
      const lead = (6 + rng() * rng() * 20 * 24) * HOUR_MS
      const bookedAt = new Date(Math.min(startTime.getTime() - lead, now.getTime() - (1 + rng() * 47) * HOUR_MS))
      const cancelledAt = status === BookingStatus.CANCELLED ? new Date(Math.min(startTime.getTime() - 30 * HOUR_MS, now.getTime())) : null
      addSeat({
        clientId: client.id,
        booking: {
          id: id("bal_booking"),
          studioId,
          clientId: client.id,
          classSessionId: sessionId,
          status,
          cancelledAt,
          cancellationReason: status === BookingStatus.CANCELLED ? "Cancelled by client" : null,
          createdAt: bookedAt,
          updatedAt: bookedAt,
        },
        startTime,
        bookedAt,
        status,
        cancelledAt,
        locationId: location.id,
        locationName: plan.location,
        price,
        className: classType.name,
        cashOnly: plan.isEvent && !EVENTS.find((e) => `event:${e.key}` === plan.classKey)?.creditsCanPay,
      })
      lastBooked.set(client.id, startTime.getTime())
    }

    // Full classes in the next ten days carry a waiting list.
    if (!isPast && daysAhead < 10 && chosen.length >= plan.capacity) {
      const waiting = shuffle(homePool.filter((client) => !chosenIds.has(client.id))).slice(0, 1 + Math.floor(rng() * 4))
      waiting.forEach((client, index) => {
        waitlistRows.push({ id: id("bal_wait"), studioId, clientId: client.id, classSessionId: sessionId, position: index + 1, status: WaitlistStatus.WAITING })
      })
    }

    // The demo member: 2-3 classes a week in Clane, and two booked next week.
    if (plan.location === "Clane" && (plan.classKey === "sculpt" || plan.classKey === "classic") && chosen.length < plan.capacity) {
      const wantPast = isPast && rng() < 0.07
      const bookedDays = new Set(demoMemberUpcoming.map((entry) => entry.slice(0, 10)))
      const wantFuture = !isPast && daysAhead > 3 && daysAhead < 10 && demoMemberUpcoming.length < 2 && plan.hour >= 17 && !bookedDays.has(plan.isoDay)
      if (wantPast || wantFuture) {
        const bookedAt = new Date(Math.min(startTime.getTime() - 2 * DAY_MS, now.getTime() - HOUR_MS))
        const status = wantPast ? BookingStatus.COMPLETED : BookingStatus.CONFIRMED
        addSeat({
          clientId: demoMember.id,
          booking: { id: id("bal_booking"), studioId, clientId: demoMember.id, classSessionId: sessionId, status, createdAt: bookedAt, updatedAt: bookedAt },
          startTime,
          bookedAt,
          status,
          cancelledAt: null,
          locationId: location.id,
          locationName: plan.location,
          price,
          className: classType.name,
          cashOnly: false,
        })
        if (wantFuture) demoMemberUpcoming.push(`${plan.isoDay} ${plan.hour}:${String(startTime.getUTCMinutes()).padStart(2, "0")} ${classType.name}`)
      }
    }
  }

  // ----- How every place was paid for -----
  // As the real app records it: a pack, intro or membership credit (a grant plus a "booking" debit on the
  // credit history, with a returned credit for in-time cancellations), or a paid drop-in on the booking itself.
  // Packs are bought when the last one runs out; members are on the plan that fits how often they come.
  const grantRows: Prisma.ClientCreditGrantCreateManyInput[] = []
  const ledgerRows: Prisma.ClientCreditLedgerCreateManyInput[] = []
  const planRows: Prisma.ClientBookingPlanCreateManyInput[] = []
  const creditBalance = new Map<string, number>()
  const historyStart = dublin(firstDay.y, firstDay.m, firstDay.d, 6, 0)
  // Every sale is tied to the member's home studio, as real checkouts are (Reports per studio use it).
  const homeLocationId = (home: LocationKey) => locationByKey.get(home)?.id || null
  const salePayment = (clientId: string, amountEuro: number, description: string, origin: PaymentOrigin, at: Date, locationId: string | null = null) => {
    const paymentId = id("bal_payment")
    paymentRows.push({
      id: paymentId,
      studioId,
      clientId,
      amount: Math.round(amountEuro * 100),
      currency: "eur",
      status: PaymentStatus.SUCCEEDED,
      origin,
      description,
      locationId,
      netAmount: Math.round(amountEuro * 100 * 0.983) - 25,
      stripeFee: Math.round(amountEuro * 100 * 0.017) + 25,
      createdAt: at,
      updatedAt: at,
    })
    return paymentId
  }
  const nextMonthOf = (p: { y: number; m: number }) => (p.m === 12 ? { y: p.y + 1, m: 1 } : { y: p.y, m: p.m + 1 })
  // Pack sales the discount codes can point at later.
  const packSales: Array<{ paymentIndex: number; clientId: string; at: Date; price: number; label: string; packSize: number }> = []

  type Grant = { row: Prisma.ClientCreditGrantCreateManyInput & { id: string }; remaining: number; startsAt: Date; expiresAt: Date }
  type LedgerEvent = {
    at: Date
    order: number
    delta: number
    reason: string
    grant?: Grant
    metadata?: Prisma.InputJsonValue
    bookingId?: string | null
    paymentId?: string | null
    planId?: string | null
    locationId: string | null
  }
  const eventsByClient = new Map<string, LedgerEvent[]>()
  const pushEvent = (clientId: string, event: LedgerEvent) => eventsByClient.set(clientId, [...(eventsByClient.get(clientId) || []), event])
  const newGrant = (input: {
    clientId: string
    kind: ClientCreditGrantKind
    title: string
    total: number
    startsAt: Date
    expiresAt: Date
    amountPaid: number
    paymentId: string
    // Home studio, for Reports per studio. Ignored for spending: balance credits work at every studio.
    locationId: string | null
    planId?: string | null
    reason: string
  }): Grant => {
    const row = {
      id: id("bal_grant"),
      studioId,
      clientId: input.clientId,
      kind: input.kind,
      locationId: input.locationId,
      clientBookingPlanId: input.planId || null,
      status: "ACTIVE" as const,
      title: input.title,
      totalCredits: input.total,
      remainingCredits: input.total,
      startsAt: input.startsAt,
      grantedAt: input.startsAt,
      expiresAt: input.expiresAt,
      amountPaid: input.amountPaid,
      currency: "eur",
      paymentId: input.paymentId,
      source: "stripe",
      createdAt: input.startsAt,
      updatedAt: input.startsAt,
    }
    grantRows.push(row)
    const grant: Grant = { row, remaining: input.total, startsAt: input.startsAt, expiresAt: input.expiresAt }
    pushEvent(input.clientId, {
      at: input.startsAt,
      order: 0,
      delta: input.total,
      reason: input.reason,
      grant,
      paymentId: input.paymentId,
      planId: input.planId || null,
      locationId: input.locationId,
    })
    return grant
  }
  const usable = (grant: Grant | null | undefined, seat: Seat): grant is Grant =>
    !!grant && grant.remaining > 0 && grant.startsAt.getTime() <= seat.bookedAt.getTime() + 2 * DAY_MS && grant.expiresAt.getTime() > seat.startTime.getTime()
  const spendCredit = (seat: Seat, grant: Grant, planId: string | null = null) => {
    seat.booking.cashPaidAmountMinor = 0
    const at = new Date(Math.max(seat.bookedAt.getTime(), grant.startsAt.getTime()))
    const base = { grant, bookingId: seat.booking.id as string, planId, locationId: seat.locationId }
    pushEvent(seat.clientId, { ...base, at, order: 1, delta: -1, reason: "booking" })
    if (seat.status === BookingStatus.CANCELLED && seat.cancelledAt) {
      // Cancelled in time: the credit goes back.
      pushEvent(seat.clientId, { ...base, at: seat.cancelledAt, order: 1, delta: 1, reason: "booking_credit_debit_reversal" })
    } else {
      grant.remaining -= 1
    }
  }
  const dropIn = (seat: Seat) => {
    if (seat.status === BookingStatus.CANCELLED) return
    const paymentId = salePayment(seat.clientId, seat.price, `Booking: ${seat.className} (${seat.locationName})`, PaymentOrigin.BOOKING, seat.bookedAt, seat.locationId)
    seat.booking.paymentId = paymentId
    seat.booking.paidAmount = seat.price
    seat.booking.cashPaidAmountMinor = Math.round(seat.price * 100)
  }
  const buyPack = (client: SeedClient, at: Date, offer: (typeof REFORMER_PACKS)[number]) => {
    const paymentId = salePayment(client.id, offer.fixedPrice, `Package: ${offer.label} (${client.home})`, PaymentOrigin.CREDIT_PURCHASE, at, homeLocationId(client.home))
    packSales.push({ paymentIndex: paymentRows.length - 1, clientId: client.id, at, price: offer.fixedPrice, label: offer.label, packSize: offer.packSize })
    return newGrant({
      clientId: client.id,
      kind: ClientCreditGrantKind.PACK,
      title: offer.label,
      total: offer.packSize,
      startsAt: at,
      expiresAt: new Date(at.getTime() + offer.expiresAfterDays * DAY_MS),
      amountPaid: offer.fixedPrice,
      paymentId,
      locationId: homeLocationId(client.home),
      reason: "pack_purchase",
    })
  }
  const buyIntro = (client: SeedClient) => {
    const intro = client.mby ? MBY_INTRO[0] : REFORMER_INTRO[0]
    const at = new Date(client.joined.getTime() + HOUR_MS)
    const paymentId = salePayment(client.id, intro.fixedPrice, `Package: ${intro.label} (${client.home})`, PaymentOrigin.CREDIT_PURCHASE, at, homeLocationId(client.home))
    return newGrant({
      clientId: client.id,
      kind: ClientCreditGrantKind.PACK,
      title: intro.label,
      total: intro.packSize,
      startsAt: at,
      expiresAt: new Date(at.getTime() + intro.expiresAfterDays * DAY_MS),
      amountPaid: intro.fixedPrice,
      paymentId,
      locationId: homeLocationId(client.home),
      reason: "pack_purchase",
    })
  }

  const allClients = [...clients, demoMember]
  for (const client of allClients) {
    const isDemo = client.id === demoMember.id
    const seats = (seatsByClient.get(client.id) || []).sort((a, b) => a.startTime.getTime() - b.startTime.getTime())
    const cashSeats = seats.filter((seat) => seat.cashOnly)
    for (const seat of cashSeats) dropIn(seat)
    const creditSeats = seats.filter((seat) => !seat.cashOnly)
    // New clients start on the intro offer (most of them).
    const intro = !isDemo && client.joined.getTime() > historyStart.getTime() && rng() < 0.85 ? buyIntro(client) : null

    if (client.profile === "member") {
      const planId = id("bal_plan")
      const offers = client.mby ? MBY_MEMBERSHIPS : REFORMER_MEMBERSHIPS
      // Members who came in on the intro offer join two to four weeks later.
      const membershipStart = intro ? new Date(client.joined.getTime() + (14 + rng() * 14) * DAY_MS) : client.joined
      const usageFrom = Math.max(membershipStart.getTime(), historyStart.getTime())
      const usedPerMonth =
        (creditSeats.filter((s) => s.status !== BookingStatus.CANCELLED && s.startTime.getTime() >= usageFrom && s.startTime.getTime() <= now.getTime()).length /
          Math.max(0.5, (now.getTime() - usageFrom) / (30 * DAY_MS)))
      let tier = offers.findIndex((offer) => offer.creditsPerInterval >= usedPerMonth * 1.15)
      if (tier < 0) tier = offers.length - 1
      if (rng() < 0.25 && tier < offers.length - 1) tier += 1
      // Some regulars just want Unlimited.
      if (!client.mby && usedPerMonth >= 5 && rng() < 0.2) tier = offers.length - 1
      const offer = isDemo ? REFORMER_MEMBERSHIPS[1] : offers[tier]
      const cancelled = !isDemo && rng() < 0.06
      const cancelledAt = cancelled ? new Date(now.getTime() - (5 + rng() * 60) * DAY_MS) : null
      const renewDay = isDemo ? 5 : clamp(dublinParts(membershipStart).d, 1, 28)
      // Billing months from the start of the history (or the day they joined) up to today.
      const from = dublinParts(new Date(Math.max(membershipStart.getTime(), historyStart.getTime())))
      let cursor = { y: from.y, m: from.m }
      if (dublin(cursor.y, cursor.m, renewDay, 7, 5).getTime() > Math.max(membershipStart.getTime(), historyStart.getTime()) + 27 * DAY_MS) {
        cursor = cursor.m === 1 ? { y: cursor.y - 1, m: 12 } : { y: cursor.y, m: cursor.m - 1 }
      }
      const cycles: Array<{ start: Date; end: Date; grant: Grant }> = []
      let first = true
      for (;;) {
        const start = dublin(cursor.y, cursor.m, renewDay, 7, 5)
        if (start.getTime() > now.getTime()) break
        const next = nextMonthOf(cursor)
        const end = dublin(next.y, next.m, renewDay, 7, 5)
        if (start.getTime() >= membershipStart.getTime() - 27 * DAY_MS && (!cancelledAt || start.getTime() < cancelledAt.getTime())) {
          const at = new Date(Math.max(start.getTime(), membershipStart.getTime()))
          const paymentId = salePayment(client.id, offer.fixedPrice, `Membership: ${offer.label}`, PaymentOrigin.MEMBERSHIP, at, homeLocationId(client.home))
          const grant = newGrant({
            clientId: client.id,
            kind: ClientCreditGrantKind.MEMBERSHIP,
            title: offer.label,
            total: offer.creditsPerInterval,
            startsAt: at,
            expiresAt: end,
            amountPaid: offer.fixedPrice,
            paymentId,
            locationId: homeLocationId(client.home),
            planId,
            reason: first ? "membership_initial_grant" : "membership_renewal",
          })
          first = false
          cycles.push({ start: at, end, grant })
        }
        cursor = next
      }
      // The demo member also bought a 10-class pack three weeks ago.
      let extraPack: Grant | null = isDemo ? buyPack(client, new Date(now.getTime() - 19 * DAY_MS), REFORMER_PACKS[2]) : null
      for (const seat of creditSeats) {
        const t = seat.startTime.getTime()
        const last = cycles[cycles.length - 1]
        if (last && !cancelledAt && t >= last.end.getTime()) {
          // Booked into next month: held against next month's credits, as the app does.
          const nextEnd = nextMonthOf(dublinParts(last.end))
          seat.booking.cashPaidAmountMinor = 0
          pushEvent(client.id, {
            at: seat.bookedAt,
            order: 1,
            delta: 0,
            reason: "membership_future_booking",
            bookingId: seat.booking.id,
            planId,
            locationId: seat.locationId,
            metadata: {
              kind: "future_membership_booking",
              planTitle: offer.label,
              intervalStart: last.end.toISOString(),
              intervalEnd: dublin(nextEnd.y, nextEnd.m, renewDay, 7, 5).toISOString(),
              reservedAt: seat.bookedAt.toISOString(),
            },
          })
          continue
        }
        const cycle = cycles.find((c) => c.start.getTime() <= t && t < c.end.getTime())
        if (cycle && usable(cycle.grant, seat)) spendCredit(seat, cycle.grant, planId)
        else if (usable(intro, seat)) spendCredit(seat, intro)
        else if (usable(extraPack, seat)) spendCredit(seat, extraPack)
        else if (!cycle && !cancelledAt && t < membershipStart.getTime()) dropIn(seat)
        else if (rng() < 0.5 && !cancelledAt) {
          // Ran out this month: some top up with a pack, the rest pay for the class.
          extraPack = buyPack(client, new Date(seat.bookedAt.getTime() - (1 + rng() * 24) * HOUR_MS), client.mby ? MBY_PACKS[0] : REFORMER_PACKS[0])
          spendCredit(seat, extraPack)
        } else dropIn(seat)
      }
      const current = cycles[cycles.length - 1]
      const intervalStart = current?.start || membershipStart
      const intervalEnd = current?.end || new Date(membershipStart.getTime() + 30 * DAY_MS)
      planRows.push({
        id: planId,
        studioId,
        clientId: client.id,
        kind: "MEMBERSHIP",
        status: cancelled ? "cancelled" : "active",
        title: offer.label,
        description: offer.description,
        autoRenew: !cancelled,
        creditsPerInterval: offer.creditsPerInterval,
        creditsUsedInInterval: current ? current.grant.row.totalCredits - current.grant.remaining : 0,
        pricePerCycle: offer.fixedPrice,
        currency: "eur",
        billingInterval: "month",
        billingIntervalCount: 1,
        startDate: membershipStart,
        currentIntervalStart: intervalStart,
        currentIntervalEnd: intervalEnd,
        nextChargeAt: cancelled ? null : intervalEnd,
        stripeProcessor: "PRIMARY",
        lastRenewedAt: current?.start || null,
        cancelledAt,
        metadata: { offerId: offer.id, demo: MARKER } as Prisma.InputJsonValue,
        createdAt: membershipStart,
        updatedAt: intervalStart,
      })
    } else if (client.profile === "pack") {
      let pack: Grant | null = null
      for (const seat of creditSeats) {
        if (usable(intro, seat)) spendCredit(seat, intro)
        else if (usable(pack, seat)) spendCredit(seat, pack)
        else {
          const offer = client.mby ? weighted(MBY_PACKS, [0.55, 0.45]) : weighted(REFORMER_PACKS, [0.14, 0.4, 0.36, 0.1])
          const at = new Date(Math.max(client.joined.getTime() + HOUR_MS, seat.bookedAt.getTime() - (1 + rng() * 47) * HOUR_MS))
          pack = buyPack(client, at, offer)
          spendCredit(seat, pack)
        }
      }
    } else {
      for (const seat of creditSeats) {
        if (usable(intro, seat)) spendCredit(seat, intro)
        else dropIn(seat)
      }
    }
  }

  // Credits left in past months run out; then each person's credit history with running totals.
  for (const grant of grantRows) {
    const g = grant as Prisma.ClientCreditGrantCreateManyInput & { id: string }
    const events = eventsByClient.get(g.clientId) || []
    const record = events.find((event) => event.grant?.row.id === g.id)!.grant!
    if (record.remaining > 0 && record.expiresAt.getTime() <= now.getTime()) {
      pushEvent(g.clientId, { at: record.expiresAt, order: 2, delta: -record.remaining, reason: "credit_expiry", grant: record, locationId: g.locationId || null })
      g.status = "EXPIRED"
      g.remainingCredits = 0
    } else {
      g.remainingCredits = record.remaining
      g.status = record.remaining > 0 ? "ACTIVE" : "USED"
    }
  }
  for (const [clientId, events] of eventsByClient) {
    events.sort((a, b) => a.at.getTime() - b.at.getTime() || a.order - b.order)
    let balance = 0
    for (const event of events) {
      balance += event.delta
      ledgerRows.push({
        id: id("bal_ledger"),
        studioId,
        clientId,
        delta: event.delta,
        balanceAfter: balance,
        reason: event.reason,
        source: "stripe",
        paymentId: event.paymentId || null,
        bookingId: event.bookingId || null,
        clientBookingPlanId: event.planId || null,
        clientCreditGrantId: event.grant?.row.id || null,
        metadata: event.metadata,
        locationId: event.locationId,
        createdAt: event.at,
      })
    }
    if (balance > 0) creditBalance.set(clientId, balance)
  }

  // ----- Discount codes (the code redemptions change the matching pack sales) -----
  const promotionDefs = [
    {
      name: "Black Friday packs",
      code: "BLACKFRIDAY",
      description: "Three days only: money off 6, 10 and 20-class Reformer packs and Mat, Barre & Yoga packs. Memberships excluded.",
      percentOff: 12,
      appliesTo: ["PACK"] as const,
      startsAt: dublin(2026, 11, 27, 0, 0),
      endsAt: dublin(2026, 11, 30, 23, 59),
      newClientsOnly: false,
      maxRedemptions: null as number | null,
      share: 0.6,
    },
    {
      name: "Summer pack saver",
      code: "SUMMER20",
      description: "20% off any Reformer pack in August.",
      percentOff: 20,
      appliesTo: ["PACK"] as const,
      startsAt: dublin(2026, 8, 1, 0, 0),
      endsAt: dublin(2026, 8, 31, 23, 59),
      newClientsOnly: false,
      maxRedemptions: 150 as number | null,
      share: 0.35,
    },
    {
      name: "Welcome back",
      code: "COMEBACK10",
      description: "10% off your next pack when you come back after a break.",
      percentOff: 10,
      appliesTo: ["PACK"] as const,
      startsAt: dublin(2026, 9, 1, 0, 0),
      endsAt: null as Date | null,
      newClientsOnly: false,
      maxRedemptions: null as number | null,
      share: 0.04,
    },
    {
      name: "Members' pop-up discount",
      code: "MEMBERS15",
      description: "Members save 15% on pop-up classes (EUR 20.40 instead of EUR 24). Not for bring-a-guest holiday classes.",
      percentOff: 15,
      appliesTo: ["SINGLE"] as const,
      startsAt: null as Date | null,
      endsAt: null as Date | null,
      newClientsOnly: false,
      maxRedemptions: null as number | null,
      share: 0,
    },
  ]
  const redemptionRows: Prisma.PromotionRedemptionCreateManyInput[] = []
  const promotionRows: Array<{ id: string; code: string }> = []
  const discountedPayments = new Set<string>()
  for (const def of promotionDefs) {
    const promotion = await prisma.promotion.create({
      data: {
        studioId,
        name: def.name,
        code: def.code,
        normalizedCode: def.code.toUpperCase(),
        description: def.description,
        discountType: "PERCENT_OFF",
        percentOff: def.percentOff,
        currency: "eur",
        active: true,
        startsAt: def.startsAt,
        endsAt: def.endsAt,
        maxRedemptions: def.maxRedemptions,
        maxRedemptionsPerClient: 1,
        newClientsOnly: def.newClientsOnly,
        appliesTo: [...def.appliesTo],
        createdAt: def.startsAt ? new Date(Math.min(def.startsAt.getTime() - 3 * DAY_MS, now.getTime())) : historyStart,
      },
    })
    promotionRows.push({ id: promotion.id, code: def.code })
    if (!def.share || !def.startsAt) continue
    const windowEnd = def.endsAt && def.endsAt.getTime() < now.getTime() ? def.endsAt : now
    const usedBy = new Set<string>()
    for (const sale of packSales) {
      if (sale.at < def.startsAt || sale.at > windowEnd || usedBy.has(sale.clientId) || rng() > def.share) continue
      if (def.code === "BLACKFRIDAY" && sale.packSize < 6) continue
      if (discountedPayments.has(paymentRows[sale.paymentIndex].id as string)) continue
      discountedPayments.add(paymentRows[sale.paymentIndex].id as string)
      if (def.maxRedemptions && usedBy.size >= def.maxRedemptions) break
      usedBy.add(sale.clientId)
      const subtotalMinor = Math.round(sale.price * 100)
      const discountMinor = Math.round((subtotalMinor * def.percentOff) / 100)
      const payment = paymentRows[sale.paymentIndex]
      payment.amount = subtotalMinor - discountMinor
      payment.netAmount = Math.round((subtotalMinor - discountMinor) * 0.983) - 25
      payment.stripeFee = Math.round((subtotalMinor - discountMinor) * 0.017) + 25
      redemptionRows.push({
        id: id("bal_redeem"),
        status: "REDEEMED",
        reservationKey: `${MARKER}:${payment.id}`,
        codeSnapshot: def.code,
        nameSnapshot: def.name,
        bookingType: "PACK",
        subtotalMinor,
        discountAmountMinor: discountMinor,
        currency: "eur",
        reservedAt: sale.at,
        reservationExpiresAt: new Date(sale.at.getTime() + 30 * 60000),
        redeemedAt: sale.at,
        promotionId: promotion.id,
        studioId,
        clientId: sale.clientId,
        paymentId: payment.id as string,
        createdAt: sale.at,
        updatedAt: sale.at,
      })
      const grant = grantRows.find((row) => row.paymentId === payment.id)
      if (grant) grant.amountPaid = (subtotalMinor - discountMinor) / 100
    }
  }

  console.log(`Sessions: ${sessionRows.length}; bookings: ${bookingRows.length}; payments: ${paymentRows.length}; waitlist: ${waitlistRows.length}`)
  console.log(`Past fill rate (normal classes): ${Math.round((pastBooked / Math.max(1, pastSeats)) * 100)}%`)
  for (let i = 0; i < sessionRows.length; i += 1000) await prisma.classSession.createMany({ data: sessionRows.slice(i, i + 1000) })
  for (let i = 0; i < paymentRows.length; i += 1000) await prisma.payment.createMany({ data: paymentRows.slice(i, i + 1000) })
  for (let i = 0; i < bookingRows.length; i += 2000) await prisma.booking.createMany({ data: bookingRows.slice(i, i + 2000) })
  for (let i = 0; i < waitlistRows.length; i += 1000) await prisma.waitlist.createMany({ data: waitlistRows.slice(i, i + 1000) })
  for (let i = 0; i < planRows.length; i += 1000) await prisma.clientBookingPlan.createMany({ data: planRows.slice(i, i + 1000) })
  for (let i = 0; i < grantRows.length; i += 1000) await prisma.clientCreditGrant.createMany({ data: grantRows.slice(i, i + 1000) })
  for (let i = 0; i < ledgerRows.length; i += 1000) await prisma.clientCreditLedger.createMany({ data: ledgerRows.slice(i, i + 1000) })
  for (let i = 0; i < redemptionRows.length; i += 1000) await prisma.promotionRedemption.createMany({ data: redemptionRows.slice(i, i + 1000) })
  const byCredits = new Map<number, string[]>()
  for (const [clientId, credits] of creditBalance) byCredits.set(credits, [...(byCredits.get(credits) || []), clientId])
  for (const [credits, ids] of byCredits) await prisma.client.updateMany({ where: { id: { in: ids } }, data: { credits } })
  console.log(`Plans: ${planRows.length}; credit grants: ${grantRows.length}; code uses: ${redemptionRows.length}`)

  // ----- Offer links, QR codes, refer a friend -----
  const priceAt = (amountEuro: number) => locationRows.map((location) => ({ locationId: location.id, amountMinor: Math.round(amountEuro * 100), currency: "eur" }))
  const christmasOffer = await prisma.specialOffer.create({
    data: {
      studioId,
      name: "Christmas gift: 5 Reformer classes",
      description: "Five Reformer classes to use at any balance studio. The perfect stocking filler. Valid for 6 months.",
      linkToken: randomBytes(18).toString("base64url"),
      credits: 5,
      validityDays: 183,
      prices: priceAt(105) as Prisma.InputJsonValue,
      startsAt: dublin(2026, 11, 24, 0, 0),
      endsAt: dublin(2026, 12, 24, 23, 59),
      maxRedemptions: 200,
      maxRedemptionsPerClient: 3,
      audience: "ANYONE",
      createdById: owner.id,
    },
  })
  const comebackOffer = await prisma.specialOffer.create({
    data: {
      studioId,
      name: "We miss you: 4 classes for EUR 70",
      description: "For clients who haven't been in for a while. Four Reformer classes, any studio, within 6 weeks.",
      linkToken: randomBytes(18).toString("base64url"),
      credits: 4,
      validityDays: 42,
      prices: priceAt(70) as Prisma.InputJsonValue,
      maxRedemptionsPerClient: 1,
      audience: "RECIPIENTS",
      createdById: owner.id,
    },
  })
  for (const [name, destination, extra] of [
    ["Clane front desk", "BOOKING_PAGE", { locationId: locationByKey.get("Clane")!.id }],
    ["Limerick window poster", "BOOKING_PAGE", { locationId: locationByKey.get("Limerick")!.id }],
    ["Christmas gift flyer", "SPECIAL_OFFER", { specialOfferId: christmasOffer.id }],
    ["Download the balance app (all studios)", "APP_DOWNLOAD", {}],
  ] as const) {
    await prisma.qrCode.create({
      data: { studioId, name, shortCode: qrShortCode(), destination, createdById: owner.id, ...extra },
    })
  }
  await prisma.studioReferralProgram.create({
    data: {
      studioId,
      isActive: true,
      rewardType: "FREE_CLASS",
      rewardValidDays: 90,
      friendsPerReward: 1,
      maxRewardsPerMember: 6,
      qualifyOn: "FIRST_PAYMENT",
      shareMessage: "I've been loving my Reformer classes at balance. Use my link and try your first classes with me!",
      updatedById: owner.id,
    },
  })
  void comebackOffer

  // ----- Inbox: a few real-feeling conversations (all made up) -----
  const studioInbox = `inbox@${SUBDOMAIN}.thecurrent.app`
  type Line = { from: "client" | "studio"; hoursAgo: number; body: string; channel?: "CHAT" | "EMAIL"; subject?: string }
  const conversations: Array<{ home: LocationKey; status?: "open" | "waiting" | "done"; lines: Line[] }> = [
    {
      home: "Clane",
      lines: [
        { from: "client", hoursAgo: 3, channel: "CHAT", body: "Hi! I'm 18 weeks pregnant. Is Gentle Flow okay for me or should I stick to Classic with modifications?" },
      ],
    },
    {
      home: "Bray",
      lines: [
        { from: "client", hoursAgo: 26, channel: "EMAIL", subject: "Freezing my membership", body: "Hi, I'm away for three weeks in January. Can I freeze my 8 a month membership while I'm gone? Thanks!" },
      ],
    },
    {
      home: "Limerick",
      lines: [
        { from: "client", hoursAgo: 50, channel: "CHAT", body: "Is there parking near the Coach House studio? First class tomorrow and a bit nervous!" },
        { from: "studio", hoursAgo: 49, channel: "CHAT", body: "Welcome! There's a pay car park on Henry Street right beside us. Come 10 minutes early and your instructor will set you up. You'll love it." },
        { from: "client", hoursAgo: 48, channel: "CHAT", body: "Perfect, thank you so much 😊" },
      ],
      status: "done",
    },
    {
      home: "Kildare Town",
      lines: [
        { from: "client", hoursAgo: 7, channel: "CHAT", body: "I was charged a late cancel fee for Tuesday but I cancelled the night before? Could you check please" },
      ],
    },
    {
      home: "Clane",
      lines: [
        { from: "client", hoursAgo: 30, channel: "EMAIL", subject: "Gift card for my mum", body: "Hello, I'd love to get my mum a gift card for Christmas. Can she use it at Blessington? And does it expire?" },
        { from: "studio", hoursAgo: 28, channel: "EMAIL", subject: "Re: Gift card for my mum", body: "Hi! Yes, gift cards work at all six studios and never expire. You can buy one on our booking page under Gift cards. Kelly" },
      ],
      status: "waiting",
    },
    {
      home: "Enfield",
      lines: [
        { from: "client", hoursAgo: 75, channel: "CHAT", body: "Any chance of a Saturday Sculpt in Enfield? The 9am Classic is always full!" },
        { from: "studio", hoursAgo: 72, channel: "CHAT", body: "Great shout, we're adding a 10am Sculpt on Saturdays from January. Keep an eye on the timetable!" },
      ],
      status: "done",
    },
    {
      home: "Blessington",
      lines: [
        { from: "client", hoursAgo: 1, channel: "CHAT", body: "Can I bring my sister to the Valentine's class for free? She's never done Reformer before." },
      ],
    },
    {
      home: "Kildare Town",
      lines: [
        { from: "client", hoursAgo: 120, channel: "EMAIL", subject: "Upgrading to Unlimited", body: "Hiya, I'm on 8 a month but keep running out. If I switch to Unlimited now, what happens to my rollover credits?" },
        { from: "studio", hoursAgo: 118, channel: "EMAIL", subject: "Re: Upgrading to Unlimited", body: "Hi! You can switch any time. Rolled-over credits stay on your account until the end of the month. Unlimited itself doesn't roll over." },
        { from: "client", hoursAgo: 20, channel: "EMAIL", subject: "Re: Upgrading to Unlimited", body: "Brilliant, go for it! Can you switch me from the 5th?" },
      ],
    },
    {
      home: "Bray",
      lines: [
        { from: "client", hoursAgo: 14, channel: "CHAT", body: "Left my water bottle in the 6:30 this morning, a pink one with stickers. Did anyone find it?" },
      ],
    },
    {
      home: "Limerick",
      lines: [
        { from: "client", hoursAgo: 200, channel: "CHAT", body: "Do you do Mat classes at lunchtime?" },
        { from: "studio", hoursAgo: 198, channel: "CHAT", body: "Yes! Tuesdays and Thursdays at 12:30, Mat, Barre or Yoga. The intro offer is 3 classes for EUR 40." },
      ],
      status: "done",
    },
  ]
  const messageRows: Prisma.MessageCreateManyInput[] = []
  const inboxRows: Prisma.InboxConversationCreateManyInput[] = []
  const usedInboxClients = new Set<string>()
  for (const conversation of conversations) {
    const client = shuffle(clientsByHome.get(conversation.home) || clients).find((c) => !usedInboxClients.has(c.id) && !MALE_FIRST_NAMES.has(c.firstName) && c.joined.getTime() < now.getTime() - 20 * DAY_MS && !c.lapsedAt)!
    usedInboxClients.add(client.id)
    const threadId = `s_${studioId}_c_${client.id}`
    let lastReplyAt: Date | null = null
    for (const line of conversation.lines) {
      const at = new Date(now.getTime() - line.hoursAgo * HOUR_MS)
      const inbound = line.from === "client"
      const channel = line.channel || "CHAT"
      messageRows.push({
        id: id("bal_msg"),
        channel,
        direction: inbound ? "INBOUND" : "OUTBOUND",
        status: "SENT",
        subject: line.subject || null,
        body: line.body,
        fromAddress: inbound ? client.email : channel === "EMAIL" ? `hello@${DOMAIN}` : studioInbox,
        toAddress: inbound ? (channel === "EMAIL" ? `hello@${DOMAIN}` : studioInbox) : client.email,
        fromName: inbound ? `${client.firstName} ${client.lastName}` : "balance studios",
        toName: inbound ? "balance studios" : `${client.firstName} ${client.lastName}`,
        threadId,
        studioId,
        clientId: client.id,
        sentAt: at,
        // Older messages have been read; the newest unanswered ones haven't.
        openedAt: inbound && line.hoursAgo > 24 ? new Date(at.getTime() + HOUR_MS) : null,
        createdAt: at,
        updatedAt: at,
      })
      if (!inbound) lastReplyAt = at
    }
    if (conversation.status) {
      const changedAt = new Date(now.getTime() - (conversation.lines[conversation.lines.length - 1].hoursAgo - 0.5) * HOUR_MS)
      inboxRows.push({
        id: id("bal_inbox"),
        studioId,
        clientId: client.id,
        status: conversation.status,
        statusChangedAt: changedAt,
        statusChangedById: owner.id,
        lastReplyAt,
        lastReplyById: lastReplyAt ? owner.id : null,
        createdAt: changedAt,
        updatedAt: changedAt,
      })
    }
  }
  await prisma.message.createMany({ data: messageRows })
  if (inboxRows.length) await prisma.inboxConversation.createMany({ data: inboxRows })
  console.log(`Inbox conversations: ${conversations.length} (${messageRows.length} messages)`)

  // ----- Round 2 (balance push): class flows, the "fill quiet classes" draft, new leads in the inbox -----

  // Class flows: the studio's own lesson plans for instructors (made up, written as balance would).
  const reformerTeachers = [...teachersByHome.values()].flat().filter((teacher) => teacher.id !== kelly.id)
  const flowCategories: Array<{ name: string; description: string; icon: string; color: string; items: Array<{ title: string; difficulty: "BEGINNER" | "INTERMEDIATE" | "ADVANCED"; minutes: number; photo: string; featured?: boolean; byKelly?: boolean; plan: string }> }> = [
    {
      name: "Reformer Classic",
      description: "Foundation plans for Classic: the core principles, full body, every client set up to feel confident.",
      icon: "📚",
      color: BRAND.sageDeep,
      items: [
        {
          title: "Classic 45: the balance foundations",
          difficulty: "BEGINNER",
          minutes: 45,
          photo: "limerick-reformer-instructor-SstEjynV.jpg",
          featured: true,
          byKelly: true,
          plan: "Warm-up (5 min): breathing in neutral, pelvic tilts, imprint and release.\nFootwork (8 min): heels, toes, tendon stretch, single leg heels. 3 red springs.\nAbs (6 min): hundred prep, coordination, feet in straps frogs.\nLong box (6 min): pulling straps, T-pull, backstroke prep.\nKneeling (8 min): arm series facing out, chest expansion, hug a tree.\nStanding (7 min): side splits with blue spring, standing lunge.\nStretch (5 min): mermaid, hamstring stretch, roll down.\n\nCues to keep: ribs soft, long neck, slow on the way back in. New clients: always set springs for them.",
        },
        {
          title: "First-timer set-up: walk them through the Reformer",
          difficulty: "BEGINNER",
          minutes: 10,
          photo: "studio-instructor-helping-BEvRsPSn.jpg",
          plan: "Before class: greet by name, check the health form, point out grip socks.\nThe machine: carriage, springs (red heavy, blue medium, yellow light), headrest up for neck issues, footbar positions.\nGetting on and off: always step onto the frame, never the carriage.\nFirst class promise: 'You can always do less. Ask me anything.'",
        },
        {
          title: "Classic 45: lower body focus",
          difficulty: "BEGINNER",
          minutes: 45,
          photo: "studio-reformers-row-bu_FcwA-.jpg",
          plan: "Footwork series, bridging on the footbar, feet in straps (frogs, circles, openings), side-lying leg series, standing lunge, scooter, stretch. Keep springs moderate; focus on alignment of knees over toes.",
        },
      ],
    },
    {
      name: "Sculpt and Challenge",
      description: "Plans for clients ready to work harder: quicker transitions, more core, more burn.",
      icon: "🔥",
      color: "#d97706",
      items: [
        {
          title: "Sculpt 45: core and glutes",
          difficulty: "INTERMEDIATE",
          minutes: 45,
          photo: "studio-leg-raise-BXq3ftuK.jpg",
          featured: true,
          plan: "Warm-up on the mat (4 min). Footwork with pulses (6 min). Hundred with legs in tabletop, coordination, short spine prep (8 min). Long stretch series: plank, up stretch, elephant (8 min). Kneeling side kicks on the box (6 min). Scooter and skater (6 min). Teaser prep and stretch (7 min).\n\nMusic: 120-126 bpm. Count down the last 8 reps.",
        },
        {
          title: "Challenge 45: strength and stamina",
          difficulty: "ADVANCED",
          minutes: 45,
          photo: "studio-lunge-workout-CPBQYO3s.jpg",
          plan: "Jump board option for footwork. Long stretch to down stretch flow, knee stretches round and flat, star prep, tendon stretch, standing side splits with pulses, single leg lunge on the box, control front prep. Short rests, 3 rounds of 40 seconds on the finisher.\n\nOnly for clients with Sculpt behind them: check the booking list before class.",
        },
        {
          title: "Slow burn: fewer moves, more reps",
          difficulty: "INTERMEDIATE",
          minutes: 45,
          photo: "studio-mirror-BAae7nts.jpg",
          plan: "Six blocks of 6 minutes: footwork, bridge, feet in straps, kneeling arms, side-lying legs, standing lunge. Light springs, slow tempo (4 down, 4 up), finish each block with 16 pulses.",
        },
      ],
    },
    {
      name: "Gentle Flow, pre and postnatal",
      description: "Soft, supportive plans for pregnancy, postnatal clients, injury recovery and slower days.",
      icon: "🩺",
      color: "#0f766e",
      items: [
        {
          title: "Gentle Flow 45: second trimester",
          difficulty: "BEGINNER",
          minutes: 45,
          photo: "studio-welcome-odcGJf8G.jpg",
          featured: true,
          plan: "No lying flat on the back after 16 weeks: headrest up and a wedge, or work side-lying and seated.\nSeated breathing and pelvic floor connection (5 min). Seated arm series (8 min). Side-lying leg series with light springs (10 min). Kneeling cat-cow on the box (5 min). Standing calf raises and mini squats at the frame (8 min). Mermaid and hip openers (9 min).\nStop if anything feels sharp, dizzy or breathless.",
        },
        {
          title: "Postnatal return: weeks 6 to 16",
          difficulty: "BEGINNER",
          minutes: 45,
          photo: "studio-instructor-helping-BEvRsPSn.jpg",
          plan: "Needs GP clearance on file. Rebuild deep core and pelvic floor before load: breathing with connection, heel slides, bridging, side-lying clams, quadruped work. No crunch-style abs until a check for tummy separation.",
        },
      ],
    },
    {
      name: "Mat, Barre and Yoga",
      description: "Plans for the mat, barre and yoga classes in Limerick and Kildare Town.",
      icon: "🧘",
      color: "#7c3aed",
      items: [
        {
          title: "Mat 45: the classical order, made friendly",
          difficulty: "INTERMEDIATE",
          minutes: 45,
          photo: "clients-mat-workout-CauWVV4O.jpg",
          plan: "Hundred, roll up, single leg circles, rolling like a ball, the stretch series, spine stretch, saw, swan prep, side kick series, seal. Offer a modification for every move.",
        },
        {
          title: "Pilates Barre 45",
          difficulty: "BEGINNER",
          minutes: 45,
          photo: "stock-barre-CjBr3svm.jpg",
          plan: "Warm-up at the barre, plies in first and second, releves, attitude lifts, standing core, centre work with light weights, glute series on the mat, stretch. Not a ballet class: keep cues simple.",
        },
      ],
    },
    {
      name: "Instructor standards",
      description: "How we teach at balance: welcomes, cueing, safety and the little things.",
      icon: "⭐",
      color: BRAND.sageDeep,
      items: [
        {
          title: "The balance way: start and end of every class",
          difficulty: "BEGINNER",
          minutes: 5,
          photo: "balance-studio-interior-hero-8fENvNoc.jpg",
          byKelly: true,
          plan: "Doors open 10 minutes before. Music on, lights warm. Welcome everyone by name, check for new faces and injuries. Start on time. Last 2 minutes: thank them, remind them about the next class and the waiting list. Wipe down reformers together.",
        },
      ],
    },
  ]
  let flowOrder = 0
  for (const [index, category] of flowCategories.entries()) {
    const created = await prisma.classFlowCategory.create({
      data: { studioId, name: category.name, description: category.description, icon: category.icon, color: category.color, order: index },
    })
    for (const item of category.items) {
      flowOrder += 1
      await prisma.classFlowContent.create({
        data: {
          categoryId: created.id,
          title: item.title,
          description: item.plan.split("\n")[0],
          type: "ARTICLE",
          difficulty: item.difficulty,
          thumbnailUrl: `${SITE}/assets/${item.photo}`,
          articleContent: item.plan,
          duration: item.minutes,
          order: flowOrder,
          isPublished: true,
          isFeatured: !!item.featured,
          createdByTeacherId: item.byKelly ? kelly.id : reformerTeachers[(flowOrder * 5) % reformerTeachers.length].id,
          createdAt: new Date(now.getTime() - (40 - flowOrder * 2) * DAY_MS),
        },
      })
    }
  }
  console.log(`Class flows: ${flowCategories.length} categories, ${flowOrder} plans`)

  // "Fill quiet classes": the ready-made email, saved as a DRAFT exactly as the builder saves it. It never
  // sends unless someone switches it on (and every email from this studio is blocked anyway).
  {
    const builder = buildFillQuietClassesEmail()
    const defaults = FILL_QUIET_CLASSES_AUTOMATION_DEFAULTS
    const body = buildPlainTextFromMarketingEmailBuilder(builder)
    const htmlBody = buildMarketingEmailHtml({
      subject: defaults.subject,
      preheader: defaults.preheader,
      body,
      branding: {
        studioName: "balance",
        primaryColor: BRAND.sage,
        textColor: BRAND.ink,
        mutedColor: BRAND.muted,
        canvasColor: BRAND.cream,
        surfaceColor: "#FFFFFF",
        bodyFontFamily: "Raleway",
        displayFontFamily: "Libre Baskerville",
        logoUrl: BRAND.logoUrl,
      },
      builder,
      renderMode: "template",
    })
    await prisma.automation.create({
      data: {
        studioId,
        name: defaults.name,
        trigger: "FILL_QUIET_CLASSES",
        channel: "EMAIL",
        status: "DRAFT",
        subject: defaults.subject,
        body: withAutomationBodyMarkers({ body, stopOnBooking: defaults.stopOnBooking, stopOnReply: defaults.stopOnReply }),
        htmlBody,
        triggerDelay: 1,
        fillClassSettings: { ...FILL_QUIET_CLASSES_DEFAULTS } as Prisma.InputJsonValue,
        steps: { create: [{ stepId: "step-1", stepOrder: 0, channel: "EMAIL", subject: defaults.subject, body, htmlBody, delayMinutes: 1 }] },
      },
    })
    console.log("Fill quiet classes: saved as a draft (off)")
  }

  // New people asking before they've booked anything ("New lead" on the waiting board), plus a booking question.
  {
    const leads = [
      { firstName: "Sadhbh", lastName: "Mulligan", home: "Bray" as LocationKey, hoursAgo: 2, channel: "CHAT" as const, body: "Hi! I've never done Reformer before. Is the intro offer 3 classes for €50 and can I use it at Bray and Blessington?" },
      { firstName: "Leanne", lastName: "Fitzpatrick", home: "Limerick" as LocationKey, hoursAgo: 5, channel: "EMAIL" as const, subject: "Gift for my sister", body: "Hello, do you sell gift vouchers I can print? My sister lives near the Coach House studio. Thanks, Leanne" },
      { firstName: "Ruth", lastName: "Geoghegan", home: "Enfield" as LocationKey, hoursAgo: 9, channel: "CHAT" as const, body: "I'm 6 months postnatal and cleared by my GP. Which class should I start with?" },
    ]
    for (const lead of leads) {
      const joined = new Date(now.getTime() - (lead.hoursAgo + 3) * HOUR_MS)
      const leadClient = await prisma.client.create({
        data: {
          studioId,
          email: `${slug(lead.firstName)}.${slug(lead.lastName)}@${DOMAIN}`,
          password: unusableHash,
          firstName: lead.firstName,
          lastName: lead.lastName,
          marketingEmailOptIn: true,
          marketingConsentSource: "balance-demo",
          marketingConsentUpdatedAt: joined,
          createdAt: joined,
          updatedAt: joined,
        },
      })
      const at = new Date(now.getTime() - lead.hoursAgo * HOUR_MS)
      const studioAddress = lead.channel === "EMAIL" ? `hello@${DOMAIN}` : studioInbox
      await prisma.message.create({
        data: {
          channel: lead.channel,
          direction: "INBOUND",
          status: "SENT",
          subject: lead.subject || null,
          body: lead.body,
          fromAddress: leadClient.email,
          toAddress: studioAddress,
          fromName: `${lead.firstName} ${lead.lastName}`,
          toName: "balance studios",
          threadId: `s_${studioId}_c_${leadClient.id}`,
          studioId,
          clientId: leadClient.id,
          sentAt: at,
          createdAt: at,
          updatedAt: at,
        },
      })
    }
    console.log(`Inbox: ${leads.length} new leads waiting for a reply`)
  }

  // ----- Accounting: running costs per studio and for the business (made-up but realistic) -----
  const costStart = "2026-01-01"
  const studioCosts: Record<LocationKey, { rent: number; rates: number; utilities: number; cleaning: number; finance: number }> = {
    Clane: { rent: 3200, rates: 1650, utilities: 640, cleaning: 180, finance: 1450 },
    "Kildare Town": { rent: 3000, rates: 1500, utilities: 610, cleaning: 170, finance: 1450 },
    Blessington: { rent: 2600, rates: 1200, utilities: 520, cleaning: 150, finance: 1100 },
    Bray: { rent: 3600, rates: 1900, utilities: 690, cleaning: 180, finance: 1450 },
    Enfield: { rent: 2400, rates: 1100, utilities: 480, cleaning: 140, finance: 950 },
    Limerick: { rent: 4200, rates: 2100, utilities: 760, cleaning: 200, finance: 1700 },
  }
  const recurring: Prisma.AccountingRecurringCostCreateManyInput[] = []
  for (const location of LOCATIONS) {
    const c = studioCosts[location.key]
    const locationId = locationByKey.get(location.key)!.id
    const base = { studioId, locationId, currency: "eur", startDate: new Date(costStart), createdById: owner.id }
    recurring.push(
      { ...base, id: id("bal_cost"), name: `Rent ${location.key}`, payee: `${location.city} landlord`, category: AccountingCostCategory.RENT, method: AccountingPaymentMethod.STANDING_ORDER, amountMinor: c.rent * 100, vatRatePercent: 0, frequency: AccountingFrequency.MONTHLY },
      { ...base, id: id("bal_cost"), name: `Commercial rates ${location.key}`, payee: "County Council", category: AccountingCostCategory.RATES, method: AccountingPaymentMethod.DIRECT_DEBIT, amountMinor: c.rates * 100, vatRatePercent: 0, frequency: AccountingFrequency.QUARTERLY },
      { ...base, id: id("bal_cost"), name: `Electricity and heating ${location.key}`, payee: "Energia", category: AccountingCostCategory.UTILITIES, method: AccountingPaymentMethod.DIRECT_DEBIT, amountMinor: c.utilities * 100, vatRatePercent: 9, frequency: AccountingFrequency.MONTHLY },
      { ...base, id: id("bal_cost"), name: `Cleaning ${location.key}`, payee: "Sparkle Cleaning Services", category: AccountingCostCategory.MAINTENANCE, method: AccountingPaymentMethod.BANK_TRANSFER, amountMinor: c.cleaning * 100, vatRatePercent: 23, frequency: AccountingFrequency.WEEKLY },
      { ...base, id: id("bal_cost"), name: `Reformer finance ${location.key}`, payee: "Equipment finance", category: AccountingCostCategory.LOAN, method: AccountingPaymentMethod.DIRECT_DEBIT, amountMinor: c.finance * 100, vatRatePercent: 0, frequency: AccountingFrequency.MONTHLY }
    )
  }
  const wide = { studioId, locationId: null, currency: "eur", startDate: new Date(costStart), createdById: owner.id }
  recurring.push(
    { ...wide, id: id("bal_cost"), name: "Insurance (all studios)", payee: "Allianz", category: AccountingCostCategory.INSURANCE, method: AccountingPaymentMethod.DIRECT_DEBIT, amountMinor: 640000, vatRatePercent: 0, frequency: AccountingFrequency.YEARLY, startDate: new Date("2026-03-01") },
    { ...wide, id: id("bal_cost"), name: "Instagram and Facebook ads", payee: "Meta", category: AccountingCostCategory.MARKETING, method: AccountingPaymentMethod.CARD, amountMinor: 120000, vatRatePercent: 23, frequency: AccountingFrequency.MONTHLY },
    { ...wide, id: id("bal_cost"), name: "Accountant", payee: "Kildare Accounts Ltd", category: AccountingCostCategory.PROFESSIONAL_FEES, method: AccountingPaymentMethod.BANK_TRANSFER, amountMinor: 85000, vatRatePercent: 23, frequency: AccountingFrequency.MONTHLY },
    { ...wide, id: id("bal_cost"), name: "Music licence", payee: "IMRO", category: AccountingCostCategory.OTHER, method: AccountingPaymentMethod.DIRECT_DEBIT, amountMinor: 18000, vatRatePercent: 23, frequency: AccountingFrequency.MONTHLY }
  )
  await prisma.accountingRecurringCost.createMany({ data: recurring })
  const expenseRows: Prisma.AccountingExpenseCreateManyInput[] = [
    ["2026-07-08", "Balanced Body", "Reformer springs and straps", AccountingCostCategory.EQUIPMENT, 86000, "Bray"],
    ["2026-08-19", "Grip Sox Ireland", "Grip socks for the shop (200 pairs)", AccountingCostCategory.SUPPLIES, 140000, null],
    ["2026-09-03", "Hughes Plumbing", "Changing room shower repair", AccountingCostCategory.MAINTENANCE, 42000, "Clane"],
    ["2026-10-14", "Signs Express", "Limerick window and wall signs", AccountingCostCategory.MARKETING, 115000, "Limerick"],
    ["2026-10-27", "Party City", "Halloween socks and decorations", AccountingCostCategory.SUPPLIES, 31000, null],
    ["2026-11-10", "Reformer Repairs Ireland", "Reformer service (10 machines)", AccountingCostCategory.MAINTENANCE, 95000, "Kildare Town"],
    ["2026-11-21", "Tote bags Ltd", "balance tote bags for November members", AccountingCostCategory.MARKETING, 68000, null],
  ].map(([date, supplier, description, category, amountMinor, location]) => ({
    id: id("bal_expense"),
    studioId,
    locationId: location ? locationByKey.get(location as LocationKey)!.id : null,
    date: new Date(date as string),
    supplier: supplier as string,
    description: description as string,
    category: category as AccountingCostCategory,
    method: AccountingPaymentMethod.CARD,
    amountMinor: amountMinor as number,
    vatRatePercent: 23,
    currency: "eur",
    createdById: owner.id,
  }))
  await prisma.accountingExpense.createMany({ data: expenseRows })
  console.log(`Running costs: ${recurring.length} regular, ${expenseRows.length} one-off`)

  // ----- Wages (Accounting > Wages): instructors paid per class taught, two salaried managers -----
  const wageRows: Prisma.StaffWageProfileCreateManyInput[] = []
  for (const list of teachersByHome.values()) {
    for (const teacher of list) {
      wageRows.push({
        id: id("bal_wage"),
        studioId,
        teacherId: teacher.id,
        locationId: locationByKey.get(teacher.home)!.id,
        displayName: teacher.name,
        role: "Instructor",
        payType: "PER_CLASS",
        perClassRateMinor: Math.round(teacher.rate * 100),
        currency: "eur",
        // Employees get Irish holiday pay (8%) and employer's PRSI (about 11%); contractors invoice.
        holidayAccrualPercent: teacher.employee ? 8 : 0,
        employerCostPercent: teacher.employee ? 11.15 : 0,
        countClassesAsHours: true,
        startDate: new Date("2026-01-01"),
      })
    }
  }
  for (const [displayName, role, salary] of [
    ["Niamh Delaney", "Operations manager", 46000],
    ["Sarah Corcoran", "Front desk and client care", 34000],
  ] as const) {
    wageRows.push({
      id: id("bal_wage"),
      studioId,
      displayName,
      role,
      payType: "SALARY",
      annualSalaryMinor: salary * 100,
      currency: "eur",
      holidayAccrualPercent: 0,
      employerCostPercent: 11.15,
      countClassesAsHours: false,
      startDate: new Date("2026-01-01"),
    })
  }
  await prisma.staffWageProfile.createMany({ data: wageRows })
  console.log(`Wage profiles: ${wageRows.length}`)

  // ----- Private login note (never printed) -----
  mkdirSync(OUT_DIR!, { recursive: true })
  writeFileSync(
    loginPath,
    [
      "# balance demo logins (staging, made-up data)",
      "",
      `Built ${now.toISOString()} by scripts/seed-balance-demo.ts (${MARKER}). Private: never paste in chat or commit.`,
      "",
      "| Who | Where | Email | Password |",
      "| --- | --- | --- | --- |",
      `| Owner (Kelly) | https://staging.thecurrent.app/login | kelly@${DOMAIN} | ${passwords.owner} |`,
      `| Member (Aoife Brennan) | https://staging.thecurrent.app/${SUBDOMAIN} | member@${DOMAIN} | ${passwords.member} |`,
      `| Instructor (Kelly's teaching view) | https://staging.thecurrent.app/login | ${instructorLoginEmail} | ${passwords.instructor} |`,
      "",
      `Demo member's upcoming bookings: ${demoMemberUpcoming.join("; ") || "none"}`,
      "",
    ].join("\n")
  )
  chmodSync(loginPath, 0o600)
  console.log(`Logins written to ${loginPath} (not printed).`)
  console.log(`Studio id: ${studioId}`)
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
