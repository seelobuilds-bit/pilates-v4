export const CAMPAIGN_TEMPLATE_VARIABLE_DEFINITIONS = [
  { key: "firstName", token: "{firstName}", requiresLocation: false, kind: "text" },
  { key: "lastName", token: "{lastName}", requiresLocation: false, kind: "text" },
  { key: "studioName", token: "{studioName}", requiresLocation: false, kind: "text" },
  { key: "bookingLink", token: "{bookingLink}", requiresLocation: false, kind: "url" },
  { key: "promoCode", token: "{promoCode}", requiresLocation: false, kind: "text" },
  { key: "promoBookingLink", token: "{promoBookingLink}", requiresLocation: false, kind: "url" },
  { key: "locationName", token: "{locationName}", requiresLocation: true, kind: "text" },
  { key: "locationAddress", token: "{locationAddress}", requiresLocation: true, kind: "text" },
  // Filled in for each person from their own credits when the campaign is queued.
  { key: "creditsLeft", token: "{creditsLeft}", requiresLocation: false, kind: "text" },
  { key: "packName", token: "{packName}", requiresLocation: false, kind: "text" },
  { key: "packExpiryDate", token: "{packExpiryDate}", requiresLocation: false, kind: "text" },
  // Each recipient's own refer a friend link (/r/CODE), made when the message is queued or sent.
  // Offered by its own "Insert personal link" button, only while refer a friend is on for members.
  { key: "referralLink", token: "{referralLink}", requiresLocation: false, kind: "url" },
] as const

/** The personal refer a friend link placeholder, shared by campaigns, automations and the composer. */
export const REFERRAL_LINK_VARIABLE_KEY = "referralLink"
export const REFERRAL_LINK_VARIABLE_TOKEN = "{referralLink}"

/** True when any of the texts uses {referralLink} (or {{referralLink}}). */
export function usesReferralLinkVariable(...texts: Array<string | null | undefined>) {
  return texts.some((text) => Boolean(text && /\{\{referralLink\}\}|\{referralLink\}/.test(text)))
}

/** Shown in the email and text editors when a message has a personal link but refer a friend is off. */
export const REFERRAL_LINK_OFF_WARNING =
  "This message has a personal refer a friend link, but refer a friend is switched off. It won't send until you switch it on in Marketing > Offers > Refer a friend."

/**
 * Warn only once we know refer a friend is off for members (live === false). While still checking
 * (null) nothing shows, so the warning never flashes up.
 */
export function shouldWarnReferralLinkOff(live: boolean | null | undefined, ...texts: Array<string | null | undefined>) {
  return live === false && usesReferralLinkVariable(...texts)
}

/** A filled-in personal link is about 35 to 40 characters, so a text counts each one as 40. */
export const REFERRAL_LINK_SMS_LENGTH = 40

/** A text's length as it will go out, counting each personal link as 40 characters. */
export function smsLengthWithPersonalLinks(text: string) {
  return text.replace(/\{\{referralLink\}\}|\{referralLink\}/g, "x".repeat(REFERRAL_LINK_SMS_LENGTH)).length
}

/** Placeholders that need each recipient's credits looked up before the campaign is queued. */
export const CAMPAIGN_CREDIT_VARIABLE_KEYS: ReadonlySet<string> = new Set(["creditsLeft", "packName", "packExpiryDate"])

export type CampaignTemplateCredits = {
  /** "1 credit", "3 credits" */
  creditsLeft: string
  /** The pack whose credits run out first, or "" when none of them expire. */
  packName: string
  /** When that pack's credits run out ("Friday, 13 November 2026"), or "" when none expire. */
  packExpiryDate: string
}

export type CampaignTemplateVariableKey = (typeof CAMPAIGN_TEMPLATE_VARIABLE_DEFINITIONS)[number]["key"]
export type CampaignTemplateVariables = Readonly<Record<string, string | null | undefined>>

export type CampaignTemplateClient = {
  firstName: string
  lastName: string
}

export type CampaignTemplateStudio = {
  name: string
  subdomain: string
  country?: string | null
}

export type CampaignTemplateLocation = {
  name: string
  address?: string | null
  city?: string | null
  state?: string | null
  zipCode?: string | null
}

export type CampaignTemplatePromotion = {
  code: string
}

// The personal refer a friend link is not a chip: it has its own button, shown only when it can fill in.
export const CAMPAIGN_COMPOSER_VARIABLES = CAMPAIGN_TEMPLATE_VARIABLE_DEFINITIONS
  .filter((definition) => definition.key !== REFERRAL_LINK_VARIABLE_KEY)
  .map((definition) => definition.token)

export const CAMPAIGN_COMPOSER_URL_VARIABLES = CAMPAIGN_TEMPLATE_VARIABLE_DEFINITIONS
  .filter((definition) => definition.kind === "url" && definition.key !== REFERRAL_LINK_VARIABLE_KEY)
  .map((definition) => definition.token)

// Win-back and class-reminder presets require booking-specific variables that a
// one-off campaign cannot resolve for every recipient.
export const CAMPAIGN_COMPOSER_PRESETS = ["announcement", "promotion", "newsletter"] as const

const CAMPAIGN_TEMPLATE_VARIABLE_KEYS = new Set<string>(
  CAMPAIGN_TEMPLATE_VARIABLE_DEFINITIONS.map((definition) => definition.key)
)

const COUNTRY_LABELS: Record<string, string> = {
  IE: "Ireland",
  UK: "United Kingdom",
  US: "United States",
}

function templateVariablePattern() {
  return /\{\{([a-zA-Z][a-zA-Z0-9]*)\}\}|\{([a-zA-Z][a-zA-Z0-9]*)\}/g
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/`/g, "&#96;")
}

function renderCampaignTemplate(
  template: string,
  variables: CampaignTemplateVariables,
  encodeValue: (value: string) => string
) {
  return template.replace(templateVariablePattern(), (token, doubleBraceKey: string | undefined, singleBraceKey: string | undefined) => {
    const key = doubleBraceKey || singleBraceKey
    if (!key || !Object.prototype.hasOwnProperty.call(variables, key)) return token

    const value = variables[key]
    return value == null ? token : encodeValue(value)
  })
}

export function buildCampaignBookingLink(params: { baseUrl: string; subdomain: string }) {
  const baseUrl = new URL(params.baseUrl)
  if (baseUrl.protocol !== "https:" && baseUrl.protocol !== "http:") {
    throw new Error("Campaign booking links require an HTTP(S) base URL")
  }
  if (baseUrl.username || baseUrl.password) {
    throw new Error("Campaign booking links cannot contain URL credentials")
  }

  const subdomain = params.subdomain.trim()
  if (!subdomain) throw new Error("Campaign booking links require a studio subdomain")

  return new URL(`/${encodeURIComponent(subdomain)}/book`, baseUrl).toString()
}

export function buildCampaignPromotionBookingLink(params: {
  baseUrl: string
  subdomain: string
  code: string
}) {
  const bookingLink = new URL(buildCampaignBookingLink(params))
  bookingLink.searchParams.set("promo", params.code.trim().toUpperCase())
  return bookingLink.toString()
}

export function formatCampaignLocationAddress(params: {
  location: CampaignTemplateLocation
  country?: string | null
}) {
  const regionAndPostalCode = [params.location.state?.trim(), params.location.zipCode?.trim()]
    .filter((value): value is string => Boolean(value))
    .join(" ")
  const country = params.country?.trim()

  return [
    params.location.address?.trim(),
    params.location.city?.trim(),
    regionAndPostalCode,
    country ? COUNTRY_LABELS[country] || country : "",
  ]
    .filter((value): value is string => Boolean(value))
    .join(", ")
}

export function buildCampaignTemplateVariables(params: {
  client: CampaignTemplateClient
  studio: CampaignTemplateStudio
  location?: CampaignTemplateLocation | null
  promotion?: CampaignTemplatePromotion | null
  credits?: CampaignTemplateCredits | null
  /** This recipient's own refer a friend link, when the message uses {referralLink}. */
  referralLink?: string | null
  baseUrl: string
}): CampaignTemplateVariables {
  const variables: Record<string, string> = {
    firstName: params.client.firstName,
    lastName: params.client.lastName,
    studioName: params.studio.name,
    bookingLink: buildCampaignBookingLink({
      baseUrl: params.baseUrl,
      subdomain: params.studio.subdomain,
    }),
  }

  if (params.location) {
    variables.locationName = params.location.name
    variables.locationAddress = formatCampaignLocationAddress({
      location: params.location,
      country: params.studio.country,
    })
  }
  if (params.promotion) {
    variables.promoCode = params.promotion.code
    variables.promoBookingLink = buildCampaignPromotionBookingLink({
      baseUrl: params.baseUrl,
      subdomain: params.studio.subdomain,
      code: params.promotion.code,
    })
  }
  if (params.credits) {
    variables.creditsLeft = params.credits.creditsLeft
    variables.packName = params.credits.packName
    variables.packExpiryDate = params.credits.packExpiryDate
  }
  if (params.referralLink) {
    variables.referralLink = params.referralLink
  }

  return variables
}

export function renderCampaignTextTemplate(template: string, variables: CampaignTemplateVariables) {
  return renderCampaignTemplate(template, variables, (value) => value)
}

export function renderCampaignHtmlTemplate(template: string, variables: CampaignTemplateVariables) {
  return renderCampaignTemplate(template, variables, escapeHtml)
}

export function extractCampaignTemplateVariableKeys(
  ...templates: Array<string | null | undefined>
) {
  const keys = new Set<string>()

  for (const template of templates) {
    if (!template) continue
    for (const match of template.matchAll(templateVariablePattern())) {
      const key = match[1] || match[2]
      if (key) keys.add(key)
    }
  }

  return [...keys]
}

export function findUnsupportedCampaignTemplateVariables(
  ...templates: Array<string | null | undefined>
) {
  return extractCampaignTemplateVariableKeys(...templates).filter(
    (key) => !CAMPAIGN_TEMPLATE_VARIABLE_KEYS.has(key)
  )
}

export function findUnresolvedCampaignTemplateVariables(
  templates: ReadonlyArray<string | null | undefined>,
  variables: CampaignTemplateVariables
) {
  return extractCampaignTemplateVariableKeys(...templates).filter(
    (key) => !Object.prototype.hasOwnProperty.call(variables, key) || variables[key] == null
  )
}
