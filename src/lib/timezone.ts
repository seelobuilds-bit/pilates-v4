import { StudioCountry } from "@prisma/client"

export const COMMON_TIMEZONE_OPTIONS = [
  "Europe/Dublin",
  "Europe/London",
  "Europe/Paris",
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "America/Toronto",
  "America/Vancouver",
  "Australia/Sydney",
  "Australia/Melbourne",
  "Australia/Perth",
  "Pacific/Auckland",
] as const

export function isValidTimeZone(value: string | null | undefined): value is string {
  if (!value) return false
  try {
    Intl.DateTimeFormat("en-US", { timeZone: value }).format(new Date())
    return true
  } catch {
    return false
  }
}

export function normalizeTimeZone(value: string | null | undefined) {
  if (!value) return null
  const trimmed = value.trim()
  return isValidTimeZone(trimmed) ? trimmed : null
}

export function getDefaultTimeZoneForCountry(country: StudioCountry | string | null | undefined) {
  switch ((country || "").toString().toUpperCase()) {
    case "IE":
      return "Europe/Dublin"
    case "UK":
      return "Europe/London"
    case "US":
      return "America/New_York"
    case "CA":
      return "America/Toronto"
    case "AU":
      return "Australia/Sydney"
    case "NZ":
      return "Pacific/Auckland"
    default:
      return "UTC"
  }
}

export function resolveStudioTimeZone(params: {
  studioTimeZone?: string | null
  country?: StudioCountry | string | null
}) {
  return normalizeTimeZone(params.studioTimeZone) || getDefaultTimeZoneForCountry(params.country)
}

export function resolveLocationTimeZone(params: {
  locationTimeZone?: string | null
  studioTimeZone?: string | null
  country?: StudioCountry | string | null
}) {
  return normalizeTimeZone(params.locationTimeZone) || resolveStudioTimeZone(params)
}

export function resolveClassSessionTimeZone(params: {
  classSessionTimeZone?: string | null
  locationTimeZone?: string | null
  studioTimeZone?: string | null
  country?: StudioCountry | string | null
}) {
  return (
    normalizeTimeZone(params.classSessionTimeZone) ||
    resolveLocationTimeZone({
      locationTimeZone: params.locationTimeZone,
      studioTimeZone: params.studioTimeZone,
      country: params.country,
    })
  )
}

function getPartsInTimeZone(date: Date, timeZone: string) {
  const formatter = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  })

  const parts = formatter.formatToParts(date)
  const read = (type: string) => Number(parts.find((part) => part.type === type)?.value || "0")

  return {
    year: read("year"),
    month: read("month"),
    day: read("day"),
    hour: read("hour"),
    minute: read("minute"),
    second: read("second"),
  }
}

export function zonedDateTimeToUtc(params: {
  date: string
  time: string
  timeZone: string
}) {
  const [year, month, day] = params.date.split("-").map(Number)
  const [hour, minute] = params.time.split(":").map(Number)

  let guess = new Date(Date.UTC(year, month - 1, day, hour, minute, 0, 0))

  for (let i = 0; i < 4; i += 1) {
    const parts = getPartsInTimeZone(guess, params.timeZone)
    const representedUtc = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second,
      0
    )
    const targetUtc = Date.UTC(year, month - 1, day, hour, minute, 0, 0)
    const diff = targetUtc - representedUtc
    if (diff === 0) {
      return guess
    }
    guess = new Date(guess.getTime() + diff)
  }

  return guess
}

export function formatDateInTimeZone(
  date: Date | string,
  timeZone: string,
  options: Intl.DateTimeFormatOptions = {}
) {
  const resolvedDate = typeof date === "string" ? new Date(date) : date
  return resolvedDate.toLocaleDateString("en-US", { timeZone, ...options })
}

export function formatTimeInTimeZone(
  date: Date | string,
  timeZone: string,
  options: Intl.DateTimeFormatOptions = {}
) {
  const resolvedDate = typeof date === "string" ? new Date(date) : date
  return resolvedDate.toLocaleTimeString("en-US", {
    timeZone,
    hour: "numeric",
    minute: "2-digit",
    ...options,
  })
}

export function formatTimeRangeInTimeZone(
  startDate: Date | string,
  endDate: Date | string,
  timeZone: string,
  options: Intl.DateTimeFormatOptions = {}
) {
  return `${formatTimeInTimeZone(startDate, timeZone, options)} - ${formatTimeInTimeZone(
    endDate,
    timeZone,
    options
  )}`
}

export function formatDateTimeInTimeZone(
  date: Date | string,
  timeZone: string,
  options: Intl.DateTimeFormatOptions = {}
) {
  const resolvedDate = typeof date === "string" ? new Date(date) : date
  return resolvedDate.toLocaleString("en-US", { timeZone, ...options })
}

export function formatTimeZoneAbbreviation(date: Date | string, timeZone: string) {
  const resolvedDate = typeof date === "string" ? new Date(date) : date
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    timeZoneName: "short",
  }).formatToParts(resolvedDate)
  return parts.find((part) => part.type === "timeZoneName")?.value || timeZone
}

export function toDateTimeLocalInputValue(date: Date | string, timeZone: string) {
  const resolvedDate = typeof date === "string" ? new Date(date) : date
  const parts = getPartsInTimeZone(resolvedDate, timeZone)
  const pad = (value: number) => value.toString().padStart(2, "0")
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}T${pad(parts.hour)}:${pad(parts.minute)}`
}

export function getDatePartsInTimeZone(date: Date | string, timeZone: string) {
  const resolvedDate = typeof date === "string" ? new Date(date) : date
  const parts = getPartsInTimeZone(resolvedDate, timeZone)
  return {
    date: `${parts.year}-${parts.month.toString().padStart(2, "0")}-${parts.day.toString().padStart(2, "0")}`,
    time: `${parts.hour.toString().padStart(2, "0")}:${parts.minute.toString().padStart(2, "0")}`,
  }
}
