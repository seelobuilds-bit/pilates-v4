// Progress bar for uploads made with uploadFileDirect (src/lib/direct-upload.ts).
export type UploadProgressState = {
  fileName: string
  /** 0 to 1 */
  progress: number
  error?: string | null
  /** File size, to show "120 MB of 1.4 GB". */
  totalBytes?: number
  /** Date.now() when the upload began, to estimate the time left. */
  startedAt?: number
  /** Date.now() at the latest progress update. */
  updatedAt?: number
}

// Big files take minutes; below this the bar alone is enough.
const DETAIL_MIN_BYTES = 50 * 1024 * 1024

export function formatUploadBytes(bytes: number) {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`
  return `${Math.round(bytes / 1024 ** 2)} MB`
}

/** "about 9 min left", once enough has gone up to make a fair guess. */
export function describeTimeLeft(progress: number, startedAt: number, now: number) {
  const elapsedMs = now - startedAt
  if (progress < 0.02 || elapsedMs < 15_000 || progress >= 1) return null
  const leftSeconds = (elapsedMs / progress) * (1 - progress) / 1000
  if (leftSeconds < 60) return "less than a minute left"
  const minutes = Math.round(leftSeconds / 60)
  if (minutes < 90) return `about ${minutes} min left`
  return `about ${Math.round(minutes / 60)} hours left`
}

export function UploadProgress({ fileName, progress, error, totalBytes, startedAt, updatedAt }: UploadProgressState) {
  const fraction = Math.min(Math.max(progress, 0), 1)
  const percent = Math.round(fraction * 100)
  const failed = Boolean(error)
  const showDetail = !failed && percent < 100 && typeof totalBytes === "number" && totalBytes >= DETAIL_MIN_BYTES
  const timeLeft = showDetail && startedAt && updatedAt ? describeTimeLeft(fraction, startedAt, updatedAt) : null

  return (
    <div className="space-y-1" aria-live="polite">
      <div className="flex items-center justify-between gap-2 text-sm">
        <span className="min-w-0 truncate text-gray-700">{fileName}</span>
        <span className={failed ? "shrink-0 text-red-600" : "shrink-0 text-gray-500"}>
          {failed ? "Upload failed" : percent >= 100 ? "Uploaded" : `Uploading ${percent}%`}
        </span>
      </div>
      <div
        className="h-2 w-full overflow-hidden rounded-full bg-gray-100"
        role="progressbar"
        aria-label={`Uploading ${fileName}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
      >
        <div
          className={`h-full rounded-full transition-[width] duration-200 ${failed ? "bg-red-500" : "bg-violet-600"}`}
          style={{ width: `${failed ? 100 : percent}%` }}
        />
      </div>
      {showDetail && (
        <p className="text-xs text-gray-500">
          {formatUploadBytes(fraction * totalBytes)} of {formatUploadBytes(totalBytes)}
          {timeLeft ? ` · ${timeLeft}` : ""}. Keep this page open and the screen on until it finishes.
        </p>
      )}
      {failed && <p className="text-sm text-red-600">{error}</p>}
    </div>
  )
}
