// Periods for the owner reports (Refer a friend report, Affiliate report). No imports, so the
// browser can load it without the server's date code.

export const OWNER_REPORT_DEFAULT_DAYS = 90
export const OWNER_REPORT_MAX_DAYS = 366
export const OWNER_REPORT_PRESETS = [
  { days: 30, label: "Last 30 days" },
  { days: 90, label: "Last 90 days" },
  { days: 365, label: "Last 12 months" },
] as const
