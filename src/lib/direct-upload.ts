// Browser upload straight to Supabase Storage, for files too big to send through a
// Vercel function (~4.5MB request limit). /api/upload/direct checks the file and returns
// a signed upload token; files over one chunk use Supabase's resumable (TUS) upload in
// 6MB pieces, so a dropped connection retries the current piece instead of starting over.
// A piece that stops moving for STALL_TIMEOUT_MS is treated as a dropped connection too:
// on studio or phone Wi-Fi the request can freeze without ever erroring.

export type DirectUploadResult = {
  url: string
  path: string
  bucket: string
  visibility: "public" | "private"
  filename: string
  size: number
  type: string
}

export type DirectUploadOptions = {
  folder?: string
  type?: string
  visibility?: "public" | "private"
  /** Called with a number from 0 to 1 as the file uploads. */
  onProgress?: (fraction: number) => void
  signal?: AbortSignal
}

type SignedUpload = Omit<DirectUploadResult, "url"> & {
  url: string | null
  signedUploadUrl: string
  resumableUploadUrl: string
  token: string
}

type XhrResponse = {
  status: number
  body: string
  header: (name: string) => string | null
}

// Supabase's resumable endpoint only accepts 6MB chunks (the last one may be smaller).
export const RESUMABLE_CHUNK_BYTES = 6 * 1024 * 1024
const MAX_ATTEMPTS_PER_CHUNK = 6
export const STALL_TIMEOUT_MS = 45_000

export class DirectUploadError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "DirectUploadError"
  }
}

class NetworkDropped extends Error {}
class UploadAborted extends Error {}

const CONNECTION_MESSAGE = "The upload stopped because the internet connection dropped. Check your connection and try again."
const TOO_BIG_MESSAGE = "This file is bigger than the storage upload limit allows. Try a smaller file, or ask CURRENT support to raise the limit."
const CANCELLED_MESSAGE = "Upload cancelled."

export function describeStorageRejection(status: number, body: string) {
  const text = body.toLowerCase()
  if (status === 413 || text.includes("maximum allowed size") || text.includes("payload too large") || text.includes("maximum size exceeded")) {
    return TOO_BIG_MESSAGE
  }
  if (text.includes("mime type")) {
    return "This file type can't be uploaded. Use MP4, MOV or WebM for videos."
  }
  return `The upload failed (storage error ${status}). Please try again.`
}

function base64(value: string) {
  let binary = ""
  for (const byte of new TextEncoder().encode(value)) binary += String.fromCharCode(byte)
  return btoa(binary)
}

function wait(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(new UploadAborted())
    const timer = setTimeout(resolve, ms)
    signal?.addEventListener("abort", () => {
      clearTimeout(timer)
      reject(new UploadAborted())
    }, { once: true })
  })
}

function sendXhr(args: {
  method: string
  url: string
  headers: Record<string, string>
  body?: Blob | null
  signal?: AbortSignal
  onUploadProgress?: (loadedBytes: number) => void
  /** Give up (as a dropped connection) when nothing has moved for this long. */
  stallMs?: number
}) {
  return new Promise<XhrResponse>((resolve, reject) => {
    if (args.signal?.aborted) return reject(new UploadAborted())
    const xhr = new XMLHttpRequest()
    xhr.open(args.method, args.url)
    for (const [name, value] of Object.entries(args.headers)) xhr.setRequestHeader(name, value)

    let stalled = false
    let stallTimer: ReturnType<typeof setTimeout> | undefined
    const resetStallTimer = () => {
      if (!args.stallMs) return
      clearTimeout(stallTimer)
      stallTimer = setTimeout(() => {
        stalled = true
        xhr.abort()
      }, args.stallMs)
    }
    const report = args.onUploadProgress
    xhr.upload.onprogress = (event) => {
      resetStallTimer()
      if (report && event.lengthComputable) report(event.loaded)
    }
    xhr.onprogress = resetStallTimer

    const onAbort = () => xhr.abort()
    args.signal?.addEventListener("abort", onAbort, { once: true })
    const finish = () => {
      clearTimeout(stallTimer)
      args.signal?.removeEventListener("abort", onAbort)
    }
    xhr.onload = () => {
      finish()
      resolve({ status: xhr.status, body: xhr.responseText, header: (name) => xhr.getResponseHeader(name) })
    }
    xhr.onerror = () => {
      finish()
      reject(new NetworkDropped())
    }
    xhr.ontimeout = xhr.onerror
    xhr.onabort = () => {
      finish()
      reject(stalled && !args.signal?.aborted ? new NetworkDropped() : new UploadAborted())
    }
    resetStallTimer()
    xhr.send(args.body ?? null)
  })
}

async function requestSignedUpload(file: File, options: DirectUploadOptions, path?: string): Promise<SignedUpload> {
  let res: Response
  try {
    res = await fetch("/api/upload/direct", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        filename: file.name,
        contentType: file.type,
        size: file.size,
        folder: options.folder,
        type: options.type,
        visibility: options.visibility,
        path,
      }),
      signal: options.signal,
    })
  } catch (error) {
    if (options.signal?.aborted) throw new UploadAborted()
    throw error instanceof Error ? new NetworkDropped(error.message) : new NetworkDropped()
  }
  const data = await res.json().catch(() => null)
  if (!res.ok || typeof data?.token !== "string") {
    throw new DirectUploadError(data?.error || `Could not start the upload (error ${res.status}). Please try again.`)
  }
  return data as SignedUpload
}

async function uploadInOneRequest(file: File, signed: SignedUpload, options: DirectUploadOptions) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const res = await sendXhr({
        method: "PUT",
        url: signed.signedUploadUrl,
        headers: {
          "content-type": file.type || "application/octet-stream",
          "cache-control": "max-age=3600",
          "x-upsert": "false",
        },
        body: file,
        signal: options.signal,
        stallMs: STALL_TIMEOUT_MS,
        onUploadProgress: (loaded) => options.onProgress?.(Math.min(loaded / file.size, 0.99)),
      })
      if (res.status >= 200 && res.status < 300) return
      if (res.status >= 500 && attempt < MAX_ATTEMPTS_PER_CHUNK) {
        await wait(1000 * attempt, options.signal)
        continue
      }
      throw new DirectUploadError(describeStorageRejection(res.status, res.body))
    } catch (error) {
      if (!(error instanceof NetworkDropped) || attempt >= MAX_ATTEMPTS_PER_CHUNK) throw error
      await wait(1000 * attempt, options.signal)
    }
  }
}

async function uploadResumable(file: File, initial: SignedUpload, options: DirectUploadOptions) {
  let signed = initial
  const tusHeaders = () => ({ "Tus-Resumable": "1.0.0", "x-signature": signed.token })

  const created = await sendXhr({
    method: "POST",
    url: signed.resumableUploadUrl,
    headers: {
      ...tusHeaders(),
      "Upload-Length": String(file.size),
      "Upload-Metadata": [
        `bucketName ${base64(signed.bucket)}`,
        `objectName ${base64(signed.path)}`,
        `contentType ${base64(file.type || "application/octet-stream")}`,
        `cacheControl ${base64("3600")}`,
      ].join(","),
      "x-upsert": "false",
    },
    signal: options.signal,
    stallMs: STALL_TIMEOUT_MS,
  })
  const location = created.header("Location")
  if (created.status !== 201 || !location) {
    const message = describeStorageRejection(created.status, created.body)
    // Storage refused the file itself: say why. Anything else: fall back to one plain upload.
    if (message === TOO_BIG_MESSAGE || created.status >= 500) throw new DirectUploadError(message)
    return false
  }
  const uploadUrl = new URL(location, signed.resumableUploadUrl).toString()

  let offset = 0
  let attempt = 0
  while (offset < file.size) {
    const chunkStart = offset
    try {
      const res = await sendXhr({
        method: "PATCH",
        url: uploadUrl,
        headers: {
          ...tusHeaders(),
          "Upload-Offset": String(chunkStart),
          "Content-Type": "application/offset+octet-stream",
        },
        body: file.slice(chunkStart, chunkStart + RESUMABLE_CHUNK_BYTES),
        signal: options.signal,
        stallMs: STALL_TIMEOUT_MS,
        onUploadProgress: (loaded) => options.onProgress?.(Math.min((chunkStart + loaded) / file.size, 0.99)),
      })
      if (res.status === 204) {
        offset = Number(res.header("Upload-Offset") ?? chunkStart + RESUMABLE_CHUNK_BYTES)
        attempt = 0
        continue
      }
      if (res.status === 401 || res.status === 403) {
        // The signed token ran out (2 hours); get a new one for the same file path.
        if (attempt >= MAX_ATTEMPTS_PER_CHUNK) throw new DirectUploadError(describeStorageRejection(res.status, res.body))
        attempt += 1
        signed = { ...signed, token: (await requestSignedUpload(file, options, signed.path)).token }
        continue
      }
      if (res.status !== 409 && res.status < 500) {
        throw new DirectUploadError(describeStorageRejection(res.status, res.body))
      }
    } catch (error) {
      if (!(error instanceof NetworkDropped)) throw error
    }

    // Connection dropped or storage hiccup: wait, ask storage how much it has, carry on from there.
    attempt += 1
    if (attempt >= MAX_ATTEMPTS_PER_CHUNK) throw new NetworkDropped()
    await wait(Math.min(1000 * 2 ** (attempt - 1), 15000), options.signal)
    try {
      const head = await sendXhr({ method: "HEAD", url: uploadUrl, headers: tusHeaders(), signal: options.signal, stallMs: STALL_TIMEOUT_MS })
      const serverOffset = Number(head.header("Upload-Offset"))
      if (head.status >= 200 && head.status < 300 && Number.isFinite(serverOffset)) offset = serverOffset
    } catch (error) {
      if (!(error instanceof NetworkDropped)) throw error
    }
  }
  return true
}

function warnBeforeLeaving(event: BeforeUnloadEvent) {
  event.preventDefault()
}

export async function uploadFileDirect(file: File, options: DirectUploadOptions = {}): Promise<DirectUploadResult> {
  // Big videos take minutes; leaving the page would throw the upload away.
  window.addEventListener("beforeunload", warnBeforeLeaving)
  try {
    const signed = await requestSignedUpload(file, options)
    options.onProgress?.(0)

    const usedResumable = file.size > RESUMABLE_CHUNK_BYTES && (await uploadResumable(file, signed, options))
    if (!usedResumable) await uploadInOneRequest(file, signed, options)

    options.onProgress?.(1)
    return {
      url: signed.url ?? "",
      path: signed.path,
      bucket: signed.bucket,
      visibility: signed.visibility,
      filename: signed.filename,
      size: signed.size,
      type: signed.type,
    }
  } catch (error) {
    if (error instanceof UploadAborted) throw new DirectUploadError(CANCELLED_MESSAGE)
    if (error instanceof NetworkDropped) throw new DirectUploadError(CONNECTION_MESSAGE)
    throw error
  } finally {
    window.removeEventListener("beforeunload", warnBeforeLeaving)
  }
}
