// Reads browser, system and device from the visitor's user agent on the server, so every
// studio site is counted the same way. Order matters: iPhones say "like Mac OS X", Android says
// "Linux", Edge and Samsung say "Chrome", and iPads since iPadOS 13 say "Macintosh".

export type WebsiteDevice = "mobile" | "tablet" | "desktop"

export type ParsedUserAgent = {
  browser: string
  os: string
  device: WebsiteDevice
  inAppBrowser: "Instagram" | "Facebook" | "TikTok" | "LinkedIn" | "Snapchat" | "Pinterest" | null
}

// Crawlers, link previews, uptime checks and page-speed tools. Some of them run JavaScript, so the
// tracker's own check is not enough.
const BOT_PATTERN =
  /bot\b|bot\/|crawl|spider|slurp|mediapartners|headlesschrome|phantomjs|lighthouse|pagespeed|gtmetrix|pingdom|uptime|monitor|preview|prerender|facebookexternalhit|embedly|quora link|whatsapp|telegrambot|discordbot|skypeuripreview|vercel-screenshot|google-inspectiontool|chrome-lighthouse|python-requests|curl\/|wget\/|axios\/|node-fetch|go-http-client|java\/|okhttp|httpclient|scrapy|puppeteer|playwright|selenium|cypress/i

export function isBotUserAgent(userAgent: string | null | undefined) {
  const ua = (userAgent || "").trim()
  if (!ua) return true
  return BOT_PATTERN.test(ua)
}

function detectInAppBrowser(ua: string): ParsedUserAgent["inAppBrowser"] {
  if (/Instagram/i.test(ua)) return "Instagram"
  if (/FBAN|FBAV|FB_IAB|FBIOS|\[FB/i.test(ua)) return "Facebook"
  if (/musical_ly|BytedanceWebview|TikTok/i.test(ua)) return "TikTok"
  if (/LinkedInApp/i.test(ua)) return "LinkedIn"
  if (/Snapchat/i.test(ua)) return "Snapchat"
  if (/Pinterest/i.test(ua)) return "Pinterest"
  return null
}

function detectOs(ua: string, maxTouchPoints: number) {
  if (/Windows NT|Windows Phone/i.test(ua)) return "Windows"
  if (/iPhone|iPod/i.test(ua)) return "iOS"
  if (/iPad/i.test(ua)) return "iPadOS"
  if (/Android/i.test(ua)) return "Android"
  if (/CrOS/i.test(ua)) return "ChromeOS"
  if (/Macintosh|Mac OS X/i.test(ua)) return maxTouchPoints > 1 ? "iPadOS" : "macOS"
  if (/Linux/i.test(ua)) return "Linux"
  return "Other"
}

function detectBrowser(ua: string, inApp: ParsedUserAgent["inAppBrowser"]) {
  if (inApp) return `${inApp} app`
  if (/Edg(e|A|iOS)?\//i.test(ua)) return "Edge"
  if (/OPR\/|Opera/i.test(ua)) return "Opera"
  if (/SamsungBrowser/i.test(ua)) return "Samsung Internet"
  if (/Firefox|FxiOS/i.test(ua)) return "Firefox"
  if (/CriOS/i.test(ua)) return "Chrome"
  if (/Chrome|Chromium/i.test(ua)) return "Chrome"
  if (/Safari/i.test(ua)) return "Safari"
  return "Other"
}

function detectDevice(ua: string, os: string): WebsiteDevice {
  if (os === "iPadOS") return "tablet"
  if (/Tablet|Kindle|Silk|PlayBook/i.test(ua)) return "tablet"
  // Android tablets leave "Mobile" out of the user agent.
  if (os === "Android") return /Mobile/i.test(ua) ? "mobile" : "tablet"
  if (/Mobi|iPhone|iPod|Windows Phone/i.test(ua)) return "mobile"
  return "desktop"
}

export function parseUserAgent(userAgent: string | null | undefined, maxTouchPoints = 0): ParsedUserAgent {
  const ua = userAgent || ""
  const inAppBrowser = detectInAppBrowser(ua)
  const os = detectOs(ua, Number.isFinite(maxTouchPoints) ? maxTouchPoints : 0)
  return {
    browser: detectBrowser(ua, inAppBrowser),
    os,
    device: detectDevice(ua, os),
    inAppBrowser,
  }
}
