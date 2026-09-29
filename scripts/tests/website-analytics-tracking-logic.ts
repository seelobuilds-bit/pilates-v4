import assert from "node:assert/strict"
import vm from "node:vm"
import { webcrypto } from "node:crypto"
import { buildWebsiteTrackerScript, type WebsiteTrackerSettings } from "../../src/lib/website-analytics/tracker-script"
import { cleanReferrer, isAllowedWebsiteHost, normalizeWebsiteUrl, parseWebsiteTrackPayload } from "../../src/lib/website-analytics/ingest"
import { classifyWebsiteSource } from "../../src/lib/website-analytics/sources"
import { isBotUserAgent, parseUserAgent } from "../../src/lib/website-analytics/user-agent"
import { buildTrendPeriods } from "../../src/lib/website-analytics/metrics"
import { readWebsiteVisitorParam } from "../../src/lib/website-analytics/visitor-link"

const IPHONE_SAFARI =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1"
const IPHONE_INSTAGRAM =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 390.0.0.28.85 (iPhone15,3; iOS 18_5; en_IE; en; scale=3.00; 1290x2796; 745201541)"
const ANDROID_PHONE =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Mobile Safari/537.36"
const ANDROID_TABLET =
  "Mozilla/5.0 (Linux; Android 13; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36"
const IPAD_DESKTOP_MODE =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15"
const WINDOWS_EDGE =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36 Edg/128.0.0.0"
const MAC_CHROME =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36"

function testUserAgents() {
  assert.deepEqual(parseUserAgent(IPHONE_SAFARI), { browser: "Safari", os: "iOS", device: "mobile", inAppBrowser: null })
  assert.deepEqual(parseUserAgent(IPHONE_INSTAGRAM), {
    browser: "Instagram app",
    os: "iOS",
    device: "mobile",
    inAppBrowser: "Instagram",
  })
  assert.deepEqual(parseUserAgent(ANDROID_PHONE), { browser: "Chrome", os: "Android", device: "mobile", inAppBrowser: null })
  assert.equal(parseUserAgent(ANDROID_TABLET).device, "tablet")
  // iPads ask for desktop sites with a Mac user agent; touch points give them away.
  assert.equal(parseUserAgent(IPAD_DESKTOP_MODE, 5).device, "tablet")
  assert.equal(parseUserAgent(IPAD_DESKTOP_MODE, 0).os, "macOS")
  assert.equal(parseUserAgent(WINDOWS_EDGE).browser, "Edge")
  assert.equal(parseUserAgent(MAC_CHROME).device, "desktop")

  assert.equal(isBotUserAgent("Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)"), true)
  assert.equal(isBotUserAgent("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/128.0.0.0 Safari/537.36"), true)
  assert.equal(isBotUserAgent("facebookexternalhit/1.1"), true)
  assert.equal(isBotUserAgent("curl/8.4.0"), true)
  assert.equal(isBotUserAgent(""), true)
  assert.equal(isBotUserAgent(IPHONE_INSTAGRAM), false)
  assert.equal(isBotUserAgent(MAC_CHROME), false)
}

function testSources() {
  const page = "https://www.joinreformedpilates.com/pricing"
  const classify = (args: Partial<Parameters<typeof classifyWebsiteSource>[0]>) =>
    classifyWebsiteSource({ pageUrl: page, referrer: null, ...args })

  assert.deepEqual(classify({ utmSource: "ig", utmMedium: "story" }), { source: "Instagram", medium: "social" })
  assert.deepEqual(classify({ utmSource: "newsletter" }), { source: "Email", medium: "email" })
  assert.deepEqual(classify({ utmSource: "facebook", utmMedium: "cpc" }), { source: "Facebook", medium: "paid" })
  assert.deepEqual(classify({ pageUrl: `${page}?gclid=abc` }), { source: "Google", medium: "paid" })
  assert.deepEqual(classify({ referrer: "https://www.google.ie/" }), { source: "Google", medium: "search" })
  assert.deepEqual(classify({ referrer: "https://l.instagram.com/" }), { source: "Instagram", medium: "social" })
  assert.deepEqual(classify({ referrer: "https://lm.facebook.com/" }), { source: "Facebook", medium: "social" })
  assert.deepEqual(classify({ referrer: "https://linktr.ee/" }), { source: "Link in bio", medium: "social" })
  assert.deepEqual(classify({ referrer: "https://www.pilatesdirectory.ie/studios" }), {
    source: "pilatesdirectory.ie",
    medium: "referral",
  })
  // Moving between the studio's own pages is not a new source.
  assert.deepEqual(classify({ referrer: "https://joinreformedpilates.com/" }), { source: "Direct", medium: "direct" })
  // Instagram's own browser often sends no referrer at all.
  assert.deepEqual(classify({ userAgent: parseUserAgent(IPHONE_INSTAGRAM) }), { source: "Instagram", medium: "social" })
  assert.deepEqual(classify({ pageUrl: `${page}?fbclid=xyz` }), { source: "Facebook", medium: "social" })
  assert.deepEqual(classify({}), { source: "Direct", medium: "direct" })
}

function testPayloads() {
  const short = parseWebsiteTrackPayload({
    t: "cmpppvgj80003i8t1g2k87d18",
    v: "v_abc123def",
    s: "s_session01",
    ns: 1,
    type: "PAGE_VIEW",
    u: "https://www.joinreformedpilates.com/book?utm_source=ig&utm_campaign=autumn&email=someone%40example.com#team",
    r: "https://l.instagram.com/?u=https%3A%2F%2Fexample.com&e=token",
    ti: "  Book  a class ",
    tp: 5,
  })
  assert.ok(short)
  assert.equal(short.pageUrl, "https://www.joinreformedpilates.com/book")
  assert.equal(short.pagePath, "/book")
  assert.equal(short.pageHost, "www.joinreformedpilates.com")
  assert.equal(short.referrer, "https://l.instagram.com/")
  assert.equal(short.utmSource, "ig")
  assert.equal(short.utmCampaign, "autumn")
  assert.equal(short.isNewSession, true)
  assert.equal(short.pageTitle, "Book a class")
  assert.equal(short.maxTouchPoints, 5)

  const hashRoute = parseWebsiteTrackPayload({ t: "cmpppvgj80003i8t1g2k87d18", v: "v_abc123def", type: "PAGE_VIEW", u: "https://site.ie/#/classes?x=1" })
  assert.equal(hashRoute?.pagePath, "/#/classes?x=1")

  // Older copies of the script used long keys.
  const legacy = parseWebsiteTrackPayload({
    trackingId: "cmpppvgj80003i8t1g2k87d18",
    visitorId: "v_legacy12345",
    sessionId: "s_legacy",
    type: "CLICK",
    pageUrl: "https://site.ie/",
    elementText: "Book now",
    eventData: { plan: "intro" },
  })
  assert.equal(legacy?.type, "CLICK")
  assert.equal(legacy?.isNewSession, false)
  assert.equal(legacy?.elementText, "Book now")
  assert.equal(legacy?.eventData, JSON.stringify({ plan: "intro" }))

  assert.equal(parseWebsiteTrackPayload({ t: "x", v: "v_abc123def", type: "PAGE_VIEW", u: "https://site.ie/" }), null)
  assert.equal(parseWebsiteTrackPayload({ t: "cmpppvgj80003i8t1g2k87d18", v: "bad id!", type: "PAGE_VIEW", u: "https://site.ie/" }), null)
  assert.equal(parseWebsiteTrackPayload({ t: "cmpppvgj80003i8t1g2k87d18", v: "v_abc123def", type: "DELETE", u: "https://site.ie/" }), null)
  assert.equal(parseWebsiteTrackPayload({ t: "cmpppvgj80003i8t1g2k87d18", v: "v_abc123def", type: "PAGE_VIEW", u: "javascript:alert(1)" }), null)
  assert.equal(cleanReferrer("android-app://com.google.android.gm/"), null)

  // Postgres refuses NUL characters: they are dropped, never stored.
  const nul = parseWebsiteTrackPayload({
    t: "cmpppvgj80003i8t1g2k87d18",
    v: "v_abc123def",
    type: "CUSTOM",
    u: "https://site.ie/?utm_source=%00evil",
    en: "x\u0000y",
    ed: "\u0000",
  })
  assert.equal(nul?.utmSource, "evil")
  assert.equal(nul?.eventName, "x y")
  assert.equal(nul?.eventData, null)
}

function testHosts() {
  assert.equal(normalizeWebsiteUrl("joinreformedpilates.com/about"), "https://joinreformedpilates.com")
  assert.equal(normalizeWebsiteUrl("https://riverflow-site.vercel.app/"), "https://riverflow-site.vercel.app")
  assert.equal(normalizeWebsiteUrl("not a site"), null)

  const reformed = "https://www.joinreformedpilates.com"
  assert.equal(isAllowedWebsiteHost("www.joinreformedpilates.com", reformed), true)
  assert.equal(isAllowedWebsiteHost("joinreformedpilates.com", reformed), true)
  assert.equal(isAllowedWebsiteHost("book.joinreformedpilates.com", reformed), true)
  // The same site at its Vercel address is a copy, not the studio's site.
  assert.equal(isAllowedWebsiteHost("reformed-topaz.vercel.app", reformed), false)
  assert.equal(isAllowedWebsiteHost("riverflow-site.vercel.app", "https://riverflow-site.vercel.app/"), true)
  assert.equal(isAllowedWebsiteHost("other-site.vercel.app", "https://riverflow-site.vercel.app/"), false)
  // A new domain for the same studio keeps counting.
  assert.equal(isAllowedWebsiteHost("reformedpilates.co", reformed), true)
  assert.equal(isAllowedWebsiteHost("reformed.squarespace.com", reformed), false)
  assert.equal(isAllowedWebsiteHost("localhost", reformed), false)
  assert.equal(isAllowedWebsiteHost("127.0.0.1", null, true), true)
  assert.equal(isAllowedWebsiteHost("anything.ie", null), true)
  assert.equal(isAllowedWebsiteHost("preview-123.vercel.app", null), false)
}

function testTrendPeriods() {
  const hourly = buildTrendPeriods({
    startDate: new Date("2026-09-28T12:30:00.000Z"),
    endDate: new Date("2026-09-29T12:30:00.000Z"),
    timeZone: "Europe/London",
    unit: "hour",
  })
  assert.equal(hourly.length, 25)
  assert.equal(hourly[0], "2026-09-28T13:00")

  // The clocks go back in the UK on 25 October 2026: still one entry per day.
  const daily = buildTrendPeriods({
    startDate: new Date("2026-10-22T09:00:00.000Z"),
    endDate: new Date("2026-10-28T09:00:00.000Z"),
    timeZone: "Europe/London",
    unit: "day",
  })
  assert.deepEqual(daily, [
    "2026-10-22T00:00",
    "2026-10-23T00:00",
    "2026-10-24T00:00",
    "2026-10-25T00:00",
    "2026-10-26T00:00",
    "2026-10-27T00:00",
    "2026-10-28T00:00",
  ])

  assert.equal(readWebsiteVisitorParam(new URLSearchParams("cv_vid=v_abc123def")), "v_abc123def")
  assert.equal(readWebsiteVisitorParam(new URLSearchParams("cv_vid=<script>")), null)
}

// --- The tracker itself, in a small pretend browser -------------------------------------------

type Sent = Record<string, unknown>
type Listener = (event: Record<string, unknown>) => void

const SETTINGS: WebsiteTrackerSettings = {
  trackingId: "cmpppvgj80003i8t1g2k87d18",
  endpoint: "https://www.thecurrent.app/api/analytics/track",
  bookingOrigin: "https://www.thecurrent.app",
  studioSubdomain: "reformed",
  allowLocalHosts: false,
  trackPageViews: true,
  trackClicks: true,
  trackForms: true,
  trackScrollDepth: false,
  trackOutboundLinks: true,
}

function createBrowser(options: {
  url: string
  referrer?: string
  storage?: Map<string, string>
  webdriver?: boolean
  iframes?: Array<Record<string, unknown>>
}) {
  const sent: Sent[] = []
  const storage = options.storage ?? new Map<string, string>()
  const documentListeners = new Map<string, Listener[]>()
  const windowListeners = new Map<string, Listener[]>()
  const location = new URL(options.url)
  const locationProxy = {
    get href() { return location.href },
    get pathname() { return location.pathname },
    get hash() { return location.hash },
    get hostname() { return location.hostname },
    get protocol() { return location.protocol },
    get search() { return location.search },
  }
  const add = (map: Map<string, Listener[]>) => (type: string, listener: Listener) => {
    map.set(type, [...(map.get(type) || []), listener])
  }
  const document = {
    title: "Reformed Pilates",
    referrer: options.referrer ?? "",
    readyState: "complete",
    prerendering: false,
    documentElement: { scrollHeight: 2000, clientHeight: 800, scrollTop: 0 },
    body: { scrollHeight: 2000 },
    addEventListener: add(documentListeners),
    getElementsByTagName: (tag: string) => (tag === "iframe" ? options.iframes || [] : []),
  }
  const history = {
    state: null,
    pushState(_state: unknown, _title: string, url: string) {
      const next = new URL(url, location.href)
      location.href = next.href
    },
    replaceState(_state: unknown, _title: string, url: string) {
      const next = new URL(url, location.href)
      location.href = next.href
    },
  }
  const window: Record<string, unknown> = {
    location: locationProxy,
    document,
    history,
    navigator: {
      userAgent: IPHONE_SAFARI,
      webdriver: Boolean(options.webdriver),
      maxTouchPoints: 5,
      sendBeacon: (_url: string, body: string) => {
        sent.push(JSON.parse(body))
        return true
      },
    },
    localStorage: {
      getItem: (key: string) => (storage.has(key) ? storage.get(key)! : null),
      setItem: (key: string, value: string) => void storage.set(key, String(value)),
      removeItem: (key: string) => void storage.delete(key),
    },
    crypto: webcrypto,
    addEventListener: add(windowListeners),
    innerHeight: 800,
    pageYOffset: 0,
    URL,
    URLSearchParams,
    setTimeout,
    clearTimeout,
    JSON,
    Math,
    Date,
    Object,
    Uint32Array,
    parseInt,
  }
  window.window = window
  const context = vm.createContext(window)
  return {
    sent,
    storage,
    location,
    run: () => vm.runInContext(buildWebsiteTrackerScript(SETTINGS), context),
    history,
    dispatchDocument: (type: string, event: Record<string, unknown>) =>
      (documentListeners.get(type) || []).forEach((listener) => listener(event)),
    dispatchWindow: (type: string, event: Record<string, unknown>) =>
      (windowListeners.get(type) || []).forEach((listener) => listener(event)),
    tick: () => new Promise((resolve) => setTimeout(resolve, 5)),
  }
}

function anchor(href: string, text: string) {
  const attributes: Record<string, string> = { href }
  const element: Record<string, unknown> = {
    tagName: "A",
    nodeType: 1,
    id: "",
    className: "btn",
    innerText: text,
    getAttribute: (name: string) => attributes[name] ?? null,
    hasAttribute: (name: string) => name in attributes,
  }
  Object.defineProperty(element, "href", {
    get: () => new URL(attributes.href, "https://www.joinreformedpilates.com/").href,
    set: (value: string) => {
      attributes.href = value
    },
  })
  return element
}

async function testTrackerScript() {
  // Settings are injected as JSON: a stray newline or quote can no longer break the script.
  assert.doesNotThrow(() =>
    new vm.Script(buildWebsiteTrackerScript({ ...SETTINGS, endpoint: "https://thecurrent.app\n/api/analytics/track' " }))
  )

  const browser = createBrowser({ url: "https://www.joinreformedpilates.com/?utm_source=ig", referrer: "https://l.instagram.com/" })
  browser.run()
  assert.equal(browser.sent.length, 1)
  const first = browser.sent[0]
  assert.equal(first.type, "PAGE_VIEW")
  assert.equal(first.ns, 1)
  assert.equal(first.r, "https://l.instagram.com/")
  assert.equal(first.t, SETTINGS.trackingId)
  const visitorId = first.v as string
  assert.match(visitorId, /^v_[a-z0-9]+$/)
  assert.equal(browser.storage.get("sf_vid"), visitorId)

  // A single-page-site navigation is a page view in the same visit, referred by the last page.
  browser.history.pushState(null, "", "/pricing")
  await browser.tick()
  assert.equal(browser.sent.length, 2)
  assert.equal(browser.sent[1].type, "PAGE_VIEW")
  assert.equal(browser.sent[1].ns, undefined)
  assert.equal(browser.sent[1].s, first.s)
  assert.equal(browser.sent[1].r, "https://www.joinreformedpilates.com/?utm_source=ig")

  // Query tweaks and "#section" jumps are not new pages.
  browser.history.replaceState(null, "", "/pricing?plan=intro")
  browser.location.hash = "#team"
  browser.dispatchWindow("hashchange", {})
  await browser.tick()
  assert.equal(browser.sent.length, 2)

  // Booking links carry the visitor id to the booking page and are counted.
  const book = anchor("https://www.thecurrent.app/reformed", "Book now")
  browser.dispatchDocument("click", { target: book })
  assert.equal(browser.sent.length, 3)
  assert.equal(browser.sent[2].type, "OUTBOUND_LINK")
  assert.equal(browser.sent[2].en, "booking_link")
  assert.equal(new URL(book.href as string).searchParams.get("cv_vid"), visitorId)

  // Another studio's booking page is just an outbound link and gets no visitor id.
  const other = anchor("https://www.thecurrent.app/riverflow", "Riverflow")
  browser.dispatchDocument("click", { target: other })
  assert.equal(browser.sent[3].en, "outbound")
  assert.equal(new URL(other.href as string).searchParams.get("cv_vid"), null)

  const phone = anchor("tel:+353123456", "Call us")
  browser.dispatchDocument("click", { target: phone })
  assert.equal(browser.sent[4].type, "CLICK")
  assert.equal(browser.sent[4].en, "phone_link")

  // Forms are counted by their attributes: a field called "id" (as in Mailchimp forms) is not the form's id.
  const form = {
    tagName: "FORM",
    id: { tagName: "INPUT" },
    className: "",
    getAttribute: (name: string) => ({ id: "newsletter", class: "signup", action: "/subscribe" } as Record<string, string>)[name] ?? null,
  }
  browser.dispatchDocument("submit", { target: form })
  assert.equal(browser.sent[5].type, "FORM_SUBMIT")
  assert.equal(browser.sent[5].ei, "newsletter")
  assert.deepEqual(browser.sent[5].ed, { action: "/subscribe" })

  // Reloading within 30 minutes stays in the same visit; after 30 quiet minutes a new visit starts.
  const reload = createBrowser({ url: "https://www.joinreformedpilates.com/about", storage: browser.storage })
  reload.run()
  assert.equal(reload.sent[0].v, visitorId)
  assert.equal(reload.sent[0].s, first.s)
  assert.equal(reload.sent[0].ns, undefined)

  const [visit] = (browser.storage.get("sf_visit") || "").split(".")
  browser.storage.set("sf_visit", `${visit}.${(Date.now() - 31 * 60 * 1000).toString(36)}.1`)
  const later = createBrowser({ url: "https://www.joinreformedpilates.com/", storage: browser.storage })
  later.run()
  assert.equal(later.sent[0].ns, 1)
  assert.notEqual(later.sent[0].s, first.s)
  assert.equal(later.sent[0].v, visitorId)

  // Automated browsers are never counted.
  const robot = createBrowser({ url: "https://www.joinreformedpilates.com/", webdriver: true })
  robot.run()
  assert.equal(robot.sent.length, 0)

  // The booking box on the page is told the visitor id, only at CURRENT's own address.
  const messages: Array<{ data: Record<string, unknown>; origin: string }> = []
  const frame = {
    src: "https://www.thecurrent.app/reformed/embed?font=sanchez",
    getAttribute: () => "https://www.thecurrent.app/reformed/embed?font=sanchez",
    contentWindow: { postMessage: (data: Record<string, unknown>, origin: string) => messages.push({ data, origin }) },
    addEventListener: () => undefined,
  }
  const withBox = createBrowser({ url: "https://www.joinreformedpilates.com/book", iframes: [frame] })
  withBox.run()
  assert.equal(messages.length, 1)
  assert.equal(messages[0].origin, "https://www.thecurrent.app")
  assert.equal(messages[0].data.type, "current-analytics:visitor")
  assert.equal(messages[0].data.visitorId, withBox.sent[0].v)

  // A booking box that loads after the script asks for the id and gets an answer.
  const replies: Array<{ data: Record<string, unknown>; origin: string }> = []
  const source = { postMessage: (data: Record<string, unknown>, origin: string) => replies.push({ data, origin }) }
  withBox.dispatchWindow("message", { data: { type: "current-analytics:ready" }, origin: "https://www.thecurrent.app", source })
  withBox.dispatchWindow("message", { data: { type: "current-analytics:ready" }, origin: "https://evil.example", source })
  assert.equal(replies.length, 1)
  assert.equal(replies[0].origin, "https://www.thecurrent.app")
}

async function run() {
  testUserAgents()
  testSources()
  testPayloads()
  testHosts()
  testTrendPeriods()
  await testTrackerScript()
  console.log("Website analytics tracking logic passed")
}

void run().catch((error) => {
  console.error(error)
  process.exit(1)
})
