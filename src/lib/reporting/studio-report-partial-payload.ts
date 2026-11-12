/**
 * The fallback report (built when the full report times out) carries
 * `partial: true`. It is a stopgap for one response, not figures to keep.
 */
export function isPartialReportPayload(payload: unknown) {
  return (
    typeof payload === "object" &&
    payload !== null &&
    (payload as { partial?: unknown }).partial === true
  )
}
