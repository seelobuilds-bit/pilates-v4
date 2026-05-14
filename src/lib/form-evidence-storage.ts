import { buildSignedFormEvidencePdf } from "./form-evidence"
import { buildProtectedMediaUrl, PRIVATE_STORAGE_BUCKET } from "./storage"

const SUPABASE_URL = process.env.SUPABASE_URL
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY

function encodeStoragePath(path: string) {
  return path.split("/").map((segment) => encodeURIComponent(segment)).join("/")
}

export function isSignedFormEvidenceStorageConfigured() {
  return Boolean(SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY)
}

export function buildSignedFormEvidencePdfObjectPath(params: {
  studioId: string
  requestId: string
  evidenceHash: string
}) {
  const shortHash = params.evidenceHash.slice(0, 12) || "unverified"
  return `studio/${params.studioId}/forms/${params.requestId}/signed-evidence-${shortHash}.pdf`
}

export function buildSignedFormEvidencePdfArtifactReference(params: {
  studioId: string
  requestId: string
  evidenceHash: string
  bucket?: string
}) {
  const bucket = params.bucket || PRIVATE_STORAGE_BUCKET
  const path = buildSignedFormEvidencePdfObjectPath(params)
  return {
    bucket,
    path,
    url: buildProtectedMediaUrl(path, bucket),
  }
}

export async function storeSignedFormEvidencePdf(params: {
  studioId: string
  requestId: string
  evidenceHash: string
  evidence: unknown
}) {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    return {
      stored: false as const,
      error: "Storage is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.",
    }
  }

  const artifact = buildSignedFormEvidencePdfArtifactReference(params)
  const pdf = buildSignedFormEvidencePdf(params.evidence, params.evidenceHash)
  const uploadRes = await fetch(
    `${SUPABASE_URL}/storage/v1/object/${encodeURIComponent(artifact.bucket)}/${encodeStoragePath(artifact.path)}`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
        apikey: SUPABASE_SERVICE_ROLE_KEY,
        "x-upsert": "false",
        "content-type": "application/pdf",
      },
      body: new Uint8Array(pdf),
    }
  )

  if (!uploadRes.ok && uploadRes.status !== 409) {
    const errorText = await uploadRes.text().catch(() => "")
    return {
      stored: false as const,
      error: `Supabase evidence PDF upload failed (${uploadRes.status}): ${errorText || "Unknown error"}`,
    }
  }

  return {
    stored: true as const,
    ...artifact,
    alreadyExisted: uploadRes.status === 409,
  }
}
