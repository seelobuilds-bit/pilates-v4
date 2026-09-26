// The days after an open or click that "Sales after this email" looks at. Kept
// apart from email-sales.ts so the card (a client component) can import it
// without pulling in the database loader.

export const DEFAULT_EMAIL_SALES_WINDOW_DAYS = 7

/** The day choices on the "Sales after this email" card. */
export const EMAIL_SALES_WINDOW_CHOICES = [7, 14, 30] as const
export const EMAIL_SALES_MAX_WINDOW_DAYS = 30

/** A viewer's ?days= choice, clamped to 1-30; anything unreadable falls back to the studio's setting. */
export function resolveEmailSalesWindowDays(requested: string | null | undefined, studioDefault: number) {
  const fallback = Number.isFinite(studioDefault)
    ? Math.min(EMAIL_SALES_MAX_WINDOW_DAYS, Math.max(1, Math.round(studioDefault)))
    : DEFAULT_EMAIL_SALES_WINDOW_DAYS
  if (requested == null || requested.trim() === "") return fallback
  const days = Number(requested)
  if (!Number.isFinite(days)) return fallback
  return Math.min(EMAIL_SALES_MAX_WINDOW_DAYS, Math.max(1, Math.round(days)))
}
