import Link from "next/link"
import { db } from "@/lib/db"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { ExternalLink, FileText, Image as ImageIcon } from "lucide-react"

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value)
}

function getNestedString(value: unknown, path: string[]) {
  let current = value
  for (const key of path) {
    if (!isRecord(current)) return ""
    current = current[key]
  }
  return typeof current === "string" ? current : ""
}

function getAssets(payload: unknown) {
  if (!isRecord(payload) || !isRecord(payload.brand) || !Array.isArray(payload.brand.assets)) return []

  return payload.brand.assets.flatMap((asset) => {
    if (!isRecord(asset)) return []
    const filename = typeof asset.filename === "string" ? asset.filename : "Uploaded file"
    const category = typeof asset.category === "string" ? asset.category : "other"
    const url = typeof asset.url === "string" ? asset.url : ""
    const size = typeof asset.size === "number" ? asset.size : 0
    if (!url) return []
    return [{ filename, category, url, size }]
  })
}

function formatDate(date: Date) {
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date)
}

export default async function WebsiteCopySubmissionsPage() {
  const submissions = await db.websiteCopySubmission.findMany({
    orderBy: { createdAt: "desc" },
    take: 50,
  })

  return (
    <div className="min-h-screen bg-gray-50/50 p-4 sm:p-6 lg:p-8">
      <div className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 sm:text-3xl">Website Copy</h1>
          <p className="mt-1 text-gray-500">Studio website copy submissions and uploaded brand assets.</p>
        </div>
        <Link href="/website-copy" target="_blank">
          <Button variant="outline">
            <ExternalLink className="mr-2 h-4 w-4" />
            Open intake form
          </Button>
        </Link>
      </div>

      {submissions.length === 0 ? (
        <Card className="border-0 shadow-sm">
          <CardContent className="flex flex-col items-center justify-center py-16 text-center">
            <FileText className="mb-3 h-12 w-12 text-gray-300" />
            <h2 className="text-lg font-semibold text-gray-900">No submissions yet</h2>
            <p className="mt-1 text-sm text-gray-500">Completed studio copy forms will appear here.</p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-5">
          {submissions.map((submission) => {
            const payload = submission.payload
            const assets = getAssets(payload)
            const town = getNestedString(payload, ["basics", "town"])
            const instagram = getNestedString(payload, ["basics", "instagram"])
            const bookingLink = getNestedString(payload, ["basics", "bookingLink"])
            const headline = getNestedString(payload, ["hero", "headline"])

            return (
              <Card key={submission.id} className="border-0 shadow-sm">
                <CardHeader className="border-b bg-white">
                  <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                    <div>
                      <CardTitle className="text-xl">{submission.studioName}</CardTitle>
                      <p className="mt-1 text-sm text-gray-500">
                        {submission.contactEmail} · submitted {formatDate(submission.createdAt)}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Badge variant="secondary">{submission.status}</Badge>
                      {submission.bookingSystem ? <Badge variant="outline">{submission.bookingSystem}</Badge> : null}
                      <Badge variant="outline">{assets.length} assets</Badge>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="space-y-5 p-5">
                  <div className="grid gap-3 text-sm md:grid-cols-2 lg:grid-cols-4">
                    <div>
                      <p className="font-medium text-gray-900">Location</p>
                      <p className="mt-1 text-gray-600">{town || "Not provided"}</p>
                    </div>
                    <div>
                      <p className="font-medium text-gray-900">Headline</p>
                      <p className="mt-1 text-gray-600">{headline || "Not provided"}</p>
                    </div>
                    <div>
                      <p className="font-medium text-gray-900">Instagram</p>
                      <p className="mt-1 truncate text-gray-600">{instagram || "Not provided"}</p>
                    </div>
                    <div>
                      <p className="font-medium text-gray-900">Booking link</p>
                      {bookingLink ? (
                        <a href={bookingLink} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1 text-violet-600 hover:text-violet-700">
                          Open <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      ) : (
                        <p className="mt-1 text-gray-600">Not provided</p>
                      )}
                    </div>
                  </div>

                  <div>
                    <div className="mb-3 flex items-center gap-2">
                      <ImageIcon className="h-4 w-4 text-gray-500" />
                      <h2 className="font-semibold text-gray-900">Uploaded assets</h2>
                    </div>
                    {assets.length > 0 ? (
                      <div className="grid gap-2 md:grid-cols-2">
                        {assets.map((asset) => (
                          <a
                            key={`${asset.url}-${asset.filename}`}
                            href={asset.url}
                            target="_blank"
                            rel="noreferrer"
                            className="flex items-center justify-between gap-3 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm hover:bg-gray-100"
                          >
                            <span className="min-w-0">
                              <span className="block truncate font-medium text-gray-900">{asset.filename}</span>
                              <span className="text-xs text-gray-500">
                                {asset.category} · {Math.ceil(asset.size / 1024)} KB
                              </span>
                            </span>
                            <ExternalLink className="h-4 w-4 shrink-0 text-gray-400" />
                          </a>
                        ))}
                      </div>
                    ) : (
                      <p className="rounded-lg bg-gray-50 px-3 py-2 text-sm text-gray-500">No assets uploaded.</p>
                    )}
                  </div>

                  <details className="rounded-lg border border-gray-200 bg-gray-50 p-3">
                    <summary className="cursor-pointer text-sm font-medium text-gray-800">View full JSON payload</summary>
                    <pre className="mt-3 max-h-96 overflow-auto rounded bg-white p-3 text-xs text-gray-700">
                      {JSON.stringify(payload, null, 2)}
                    </pre>
                  </details>
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}
    </div>
  )
}
