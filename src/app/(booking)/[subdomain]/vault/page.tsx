"use client"

import { useCallback, useEffect, useState, use } from "react"
import Link from "next/link"
import { ArrowLeft, Check, Loader2, Lock, PlayCircle } from "lucide-react"
import { storedClientAuthHeaders } from "@/lib/client-browser-session"
import { VaultLoginPanel } from "@/components/vault/vault-login-panel"

type FolderSummary = {
  id: string
  slug: string
  title: string
  description: string | null
  thumbnailUrl: string | null
  videoCount: number
  doneCount: number
  lockedCount: number
  freeCount: number
  isLegacyPaidCourse: boolean
}

type FoldersResponse = { signedIn: boolean; joinUrl: string | null; folders: FolderSummary[] }

function folderLine(folder: FolderSummary, signedIn: boolean) {
  const parts = [`${folder.videoCount} ${folder.videoCount === 1 ? "video" : "videos"}`]
  if (signedIn && folder.doneCount > 0) parts.push(folder.doneCount === folder.videoCount ? "all done" : `${folder.doneCount} done`)
  if (folder.lockedCount > 0) parts.push(`${folder.lockedCount} for subscribers`)
  return parts.join(" · ")
}

export default function ClientVaultPage({ params }: { params: Promise<{ subdomain: string }> }) {
  const { subdomain } = use(params)
  const [studio, setStudio] = useState<{ name: string | null; primaryColor: string | null } | null>(null)
  const [data, setData] = useState<FoldersResponse | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    const [studioRes, foldersRes] = await Promise.all([
      fetch(`/api/booking/${subdomain}/data`).catch(() => null),
      fetch(`/api/booking/${subdomain}/vault/folders`, { headers: storedClientAuthHeaders(subdomain), cache: "no-store" }).catch(() => null),
    ])
    const studioData = studioRes?.ok ? await studioRes.json().catch(() => null) : null
    if (studioData) setStudio({ name: studioData.name ?? null, primaryColor: studioData.primaryColor ?? null })
    if (!foldersRes?.ok) {
      setError(foldersRes?.status === 404 ? "Videos aren't available at this studio." : "The videos couldn't load. Please refresh the page.")
      return
    }
    setData(await foldersRes.json())
    setError(null)
  }, [subdomain])

  useEffect(() => {
    void load()
  }, [load])

  const primaryColor = studio?.primaryColor || "#111827"

  if (!data && !error) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-gray-400" />
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-gray-50">
      <div className="text-white" style={{ backgroundColor: primaryColor }}>
        <div className="mx-auto max-w-5xl px-4 py-10">
          <Link href={`/${subdomain}`} className="inline-flex items-center gap-2 text-sm text-white/80 hover:text-white">
            <ArrowLeft className="h-4 w-4" />
            {studio?.name ? `Back to ${studio.name}` : "Back"}
          </Link>
          <h1 className="mt-4 text-3xl font-semibold">Watch at home</h1>
          <p className="mt-2 max-w-2xl text-white/85">
            Videos from {studio?.name || "the studio"} to follow at home. Tick them off as you go.
          </p>
        </div>
      </div>

      <div className="mx-auto flex max-w-5xl flex-col gap-6 px-4 py-8">
        {error ? <p className="text-gray-700">{error}</p> : null}

        {data && !data.signedIn ? (
          <VaultLoginPanel subdomain={subdomain} returnTo={`/${subdomain}/vault`} primaryColor={primaryColor} onLoggedIn={() => void load()} />
        ) : null}

        {data && data.folders.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-gray-300 bg-white p-10 text-center text-gray-600">
            <PlayCircle className="mx-auto mb-3 h-10 w-10 text-gray-300" />
            No videos yet. Check back soon.
          </div>
        ) : null}

        {data && data.folders.length > 0 ? (
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {data.folders.map((folder) => {
              const share = folder.videoCount ? Math.round((folder.doneCount / folder.videoCount) * 100) : 0
              return (
                <li key={folder.id}>
                  <Link
                    href={`/${subdomain}/vault/${folder.slug}`}
                    className="flex h-full flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white transition hover:border-gray-300 hover:shadow-sm"
                  >
                    <div
                      className="relative flex aspect-video items-end bg-cover bg-center p-4"
                      style={
                        folder.thumbnailUrl
                          ? { backgroundImage: `url(${JSON.stringify(folder.thumbnailUrl)})` }
                          : { background: `linear-gradient(135deg, ${primaryColor}, #1f2937)` }
                      }
                    >
                      {folder.thumbnailUrl ? <div className="absolute inset-0 bg-gradient-to-t from-black/60 to-transparent" /> : null}
                      <span className="relative text-lg font-semibold text-white">{folder.title}</span>
                    </div>
                    <div className="flex flex-1 flex-col gap-2 p-4">
                      {folder.description ? <p className="line-clamp-2 text-sm text-gray-600">{folder.description}</p> : null}
                      <p className="mt-auto flex items-center gap-1.5 text-sm text-gray-500">
                        {folder.lockedCount > 0 && folder.lockedCount === folder.videoCount ? <Lock className="h-3.5 w-3.5" /> : null}
                        {data.signedIn && folder.videoCount > 0 && folder.doneCount === folder.videoCount ? (
                          <Check className="h-3.5 w-3.5 text-green-600" />
                        ) : null}
                        {folderLine(folder, data.signedIn)}
                      </p>
                      {data.signedIn && folder.videoCount > 0 ? (
                        <div className="h-1.5 overflow-hidden rounded-full bg-gray-100" aria-hidden>
                          <div className="h-full rounded-full bg-green-600" style={{ width: `${share}%` }} />
                        </div>
                      ) : null}
                    </div>
                  </Link>
                </li>
              )
            })}
          </ul>
        ) : null}
      </div>
    </div>
  )
}
