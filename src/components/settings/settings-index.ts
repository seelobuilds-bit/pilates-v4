// Every studio setting, by the name people call it, and where it lives on the new look.
// The Settings home searches this list, so nobody has to remember which page a setting is on.
// "words" are extra things someone might type that are not in the label.

export type SettingsIndexEntry = {
  label: string
  /** The part of the menu it belongs to, as the menu names it. */
  area: SettingsArea
  /** Plain words for where you end up, e.g. "Classes › Booking rules". */
  where: string
  href: string
  words?: string
}

export const SETTINGS_AREAS = [
  "Classes & events",
  "Memberships & offers",
  "Clients",
  "Marketing",
  "Money",
  "Team",
  "Studio settings",
] as const
export type SettingsArea = (typeof SETTINGS_AREAS)[number]

const BOOKING_RULES = "/studio/classes/booking-rules"
const BOOKING_PAGE = "/studio/booking-flow"
const PRODUCTS = "/studio/products"
const OFFERS = "/studio/offers"
const TEAM = "/studio/teachers/team-settings"
const SCHEDULE = "/studio/schedule/settings"
const MESSAGES = "/studio/settings/emails"
const SETTINGS = "/studio/settings"

export const SETTINGS_INDEX: readonly SettingsIndexEntry[] = [
  // Classes & events
  { label: "Late-cancellation window", area: "Classes & events", where: "Classes › Booking rules", href: BOOKING_RULES, words: "cancel cancellation hours credit refund late notice policy" },
  { label: "Event cancellation window", area: "Classes & events", where: "Classes › Booking rules", href: BOOKING_RULES, words: "cancel events pop-ups workshops retreats hours" },
  { label: "Waiting list notifications", area: "Classes & events", where: "Classes › Booking rules", href: BOOKING_RULES, words: "waitlist spot opens email text sms app notification" },
  { label: "What clients see first when they book", area: "Classes & events", where: "Booking page", href: BOOKING_PAGE, words: "booking flow default view guided schedule first screen" },
  { label: "How far ahead clients can book", area: "Classes & events", where: "Booking page", href: BOOKING_PAGE, words: "book ahead window days weeks advance members next month credits" },
  { label: "Places left, teacher names and classes shown to clients", area: "Classes & events", where: "Booking page", href: BOOKING_PAGE, words: "availability count hide teacher names hide class types visible customer display" },
  { label: "Show who's booked on the schedule", area: "Classes & events", where: "Schedule › Schedule settings", href: SCHEDULE, words: "initials names booked attendees schedule cards" },
  { label: "Teachers need approval to swap a class", area: "Classes & events", where: "Schedule › Schedule settings", href: SCHEDULE, words: "swap approval cover class swaps requests" },
  { label: "Locations and their time zones", area: "Classes & events", where: "Locations", href: "/studio/locations", words: "studio address location timezone active" },

  // Memberships & offers
  { label: "Memberships, class packs and single classes", area: "Memberships & offers", where: "Memberships & packs", href: PRODUCTS, words: "products prices plans pack drop-in subscription price list buy links" },
  { label: "Prices at each location", area: "Memberships & offers", where: "Memberships & packs", href: PRODUCTS, words: "location pricing price per studio" },
  { label: "Welcome offer (intro offer)", area: "Memberships & offers", where: "Offers & codes › Welcome offer", href: `${OFFERS}?section=welcome`, words: "intro offer new clients first class trial" },
  { label: "Special offer links", area: "Memberships & offers", where: "Offers & codes › Special offer links", href: `${OFFERS}?section=links`, words: "offer link landing page promotion" },
  { label: "Discount codes", area: "Memberships & offers", where: "Offers & codes › Discount codes", href: `${OFFERS}?section=codes`, words: "promo code voucher coupon percent off" },
  { label: "Gift vouchers", area: "Memberships & offers", where: "Offers & codes › Gift vouchers", href: `${OFFERS}?section=gifts`, words: "gift credits gift card present" },

  // Clients
  { label: "Forms and waivers", area: "Clients", where: "Clients › Forms & waivers", href: "/studio/settings/forms", words: "waiver sign-up health form par-q consent signature" },
  { label: "Send a client a password link", area: "Clients", where: "Clients › Client logins", href: "/studio/clients/account-access", words: "client account access set up password login activate invite" },

  // Marketing
  { label: "Automatic emails and texts", area: "Marketing", where: "Marketing › Automatic messages", href: MESSAGES, words: "email templates sms templates booking confirmation reminder cancellation receipt welcome message wording" },
  { label: "Class reminder timing", area: "Marketing", where: "Marketing › Automatic messages", href: MESSAGES, words: "reminder hours before class text sms" },
  { label: "Who emails come from", area: "Marketing", where: "Marketing › Email sender", href: "/studio/settings/email", words: "sender from name reply-to address custom domain dns email settings" },
  { label: "Marketing templates", area: "Marketing", where: "Marketing › Templates", href: "/studio/marketing?tab=templates", words: "campaign template newsletter" },
  { label: "Instagram stories and social accounts", area: "Marketing", where: "Marketing › Social media", href: "/studio/marketing/social", words: "instagram tiktok auto stories connect account dm automation" },
  { label: "Website visitor tracking code", area: "Marketing", where: "Reports › Website", href: "/studio/reports", words: "tracking snippet analytics website visits" },

  // Money
  { label: "Payment company and which location uses it", area: "Money", where: "Payments › Payment set-up", href: "/studio/settings/payment-providers", words: "payment processors providers stripe sumup card routing credentials account" },
  { label: "Accountant's monthly email and VAT", area: "Money", where: "Accounting", href: "/studio/accounting", words: "accountant statements vat costs receipts wages" },
  { label: "Store name, shipping and returns", area: "Money", where: "Store", href: "/studio/store", words: "shop merchandise shipping rate return policy store settings" },

  // Team
  { label: "What teachers can see: inbox, reports, leaderboards", area: "Team", where: "Teachers › Team settings", href: TEAM, words: "teacher inbox teacher reports teacher leaderboards modules portal" },
  { label: "Teachers can edit class flows", area: "Team", where: "Teachers › Team settings", href: TEAM, words: "class flows contributions edit content" },
  { label: "Invoices, Employees and Time off on or off", area: "Team", where: "Teachers › Team settings", href: TEAM, words: "enable invoices enable employees enable time off modules payroll" },
  { label: "Time off policy", area: "Team", where: "Teachers › Team settings", href: TEAM, words: "annual leave weeks sick days working days holiday" },
  { label: "Teacher reviews: which ratings publish", area: "Team", where: "Teachers › Team settings", href: TEAM, words: "review moderation stars auto-publish threshold" },
  { label: "Teacher pay", area: "Team", where: "Employees › Payroll", href: "/studio/employees/payroll", words: "payroll salary hourly rate tax engagement payment rate wages" },

  // Studio settings (these stay on the Settings home)
  { label: "Studio name, web address and currency", area: "Studio settings", where: "Settings › Studio details", href: `${SETTINGS}?tab=studio-details`, words: "name subdomain currency euro pound dollar" },
  { label: "Country and time zone", area: "Studio settings", where: "Settings › Country and time zone", href: `${SETTINGS}?tab=studio-details`, words: "country timezone ireland uk" },
  { label: "Logo and brand colour", area: "Studio settings", where: "Settings › Branding", href: `${SETTINGS}?tab=brand-app`, words: "logo primary color colour brand booking page look" },
  { label: "Fonts, app name, app icon and splash picture", area: "Studio settings", where: "Settings › App Branding", href: `${SETTINGS}?tab=brand-app`, words: "font display body app store subtitle support email icon splash phone app" },
  { label: "Booking page link and website codes", area: "Studio settings", where: "Settings › Booking Page", href: `${SETTINGS}?tab=website-links`, words: "direct link embed code events box sign-in link website iframe" },
  { label: "Your name and login email", area: "Studio settings", where: "Settings › Owner Account", href: `${SETTINGS}?tab=account`, words: "owner account email login my account" },
]

function normalise(text: string) {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
}

/** Entries whose name, place or extra words contain every word typed, best matches first. */
export function searchSettingsIndex(query: string, entries: readonly SettingsIndexEntry[] = SETTINGS_INDEX) {
  const words = normalise(query).split(" ").filter(Boolean)
  if (words.length === 0) return []
  return entries
    .map((entry) => {
      const label = normalise(entry.label)
      const everything = `${label} ${normalise(entry.where)} ${normalise(entry.words ?? "")}`
      if (!words.every((word) => everything.includes(word))) return null
      // A hit in the name beats a hit in the extra words.
      const score = words.reduce((total, word) => total + (label.includes(word) ? 2 : 1), 0)
      return { entry, score }
    })
    .filter((match): match is { entry: SettingsIndexEntry; score: number } => match !== null)
    // Best score first; between equals, the shorter (more exact) name.
    .sort((a, b) => b.score - a.score || a.entry.label.length - b.entry.label.length)
    .map((match) => match.entry)
}
