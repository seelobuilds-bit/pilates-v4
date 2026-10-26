// Progress bar for uploads made with uploadFileDirect (src/lib/direct-upload.ts).
export type UploadProgressState = {
  fileName: string
  /** 0 to 1 */
  progress: number
  error?: string | null
}

export function UploadProgress({ fileName, progress, error }: UploadProgressState) {
  const percent = Math.round(Math.min(Math.max(progress, 0), 1) * 100)
  const failed = Boolean(error)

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
      {failed && <p className="text-sm text-red-600">{error}</p>}
    </div>
  )
}
