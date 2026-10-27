"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { PlayCircle } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { storedClientAuthHeaders } from "@/lib/client-browser-session"

type FolderSummary = { id: string; slug: string; title: string; videoCount: number; doneCount: number }

/** The studio's video folders for the member account page (empty when there are none or the Vault is off). */
export function useVaultVideoFolders(subdomain: string, refreshKey?: unknown) {
  const [folders, setFolders] = useState<FolderSummary[]>([])
  useEffect(() => {
    let cancelled = false
    void fetch(`/api/booking/${subdomain}/vault/folders`, { headers: storedClientAuthHeaders(subdomain), cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled) setFolders(Array.isArray(data?.folders) ? data.folders : [])
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [subdomain, refreshKey])
  return folders
}

export function VaultWatchAtHomeCard({ subdomain, folders, primaryColor }: { subdomain: string; folders: FolderSummary[]; primaryColor: string }) {
  if (folders.length === 0) return null
  return (
    <Card className="border-0 shadow-sm">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-lg">
          <PlayCircle className="h-5 w-5" style={{ color: primaryColor }} />
          Watch at home
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <ul className="grid gap-2 sm:grid-cols-2">
          {folders.map((folder) => (
            <li key={folder.id}>
              <Link
                href={`/${subdomain}/vault/${folder.slug}`}
                className="flex items-center justify-between gap-3 rounded-xl bg-gray-50 p-4 transition-colors hover:bg-gray-100"
              >
                <span className="font-medium text-gray-900">{folder.title}</span>
                <span className="shrink-0 text-sm text-gray-500">
                  {folder.doneCount} of {folder.videoCount} done
                </span>
              </Link>
            </li>
          ))}
        </ul>
        <Link href={`/${subdomain}/vault`} className="text-sm font-medium underline underline-offset-2" style={{ color: primaryColor }}>
          See all videos
        </Link>
      </CardContent>
    </Card>
  )
}
