"use client"

import { Fragment, useEffect, useState } from "react"
import { ChevronDown, ChevronRight, Loader2 } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { formatLocalDate } from "@/lib/date-locale"

type PersonWatching = {
  clientId: string
  name: string
  email: string
  started: number
  finished: number
  averagePercent: number
  lastVideoTitle: string | null
  lastWatchedAt: string | null
  videos: Array<{ videoId: string; title: string; folderTitle: string | null; watchedPercent: number; watchedAt: string }>
}

export function WatchShareBar({ percent }: { percent: number }) {
  const tone = percent >= 90 ? "bg-green-600" : percent >= 50 ? "bg-violet-500" : "bg-amber-500"
  return (
    <div className="flex min-w-[120px] items-center gap-2">
      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-gray-100">
        <div className={`h-full rounded-full ${tone}`} style={{ width: `${Math.max(2, percent)}%` }} />
      </div>
      <span className="w-10 text-right text-xs tabular-nums text-gray-600">{percent}%</span>
    </div>
  )
}

function formatWhen(iso: string | null) {
  if (!iso) return "–"
  return formatLocalDate(new Date(iso), { day: "numeric", month: "short" })
}

/** The owner's Watching tab: who watched which videos and how much of each. */
export function VaultWatchingPanel() {
  const [people, setPeople] = useState<PersonWatching[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [openId, setOpenId] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    void fetch("/api/vault/watching", { cache: "no-store" })
      .then(async (res) => {
        const data = await res.json().catch(() => null)
        if (cancelled) return
        if (!res.ok) setError(data?.error || "Watching couldn't load. Please refresh.")
        else setPeople(data?.people || [])
      })
      .catch(() => {
        if (!cancelled) setError("Watching couldn't load. Please refresh.")
      })
    return () => {
      cancelled = true
    }
  }, [])

  if (error) return <p className="text-sm text-red-600">{error}</p>
  if (!people) {
    return (
      <div className="flex justify-center py-12">
        <Loader2 className="h-6 w-6 animate-spin text-gray-400" />
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <p className="max-w-3xl text-sm text-gray-600">
        How much of each video each member has watched. &quot;Watched to the end&quot; means 90% or more. You can email these
        people from Marketing: make a group with &quot;Videos watched to the end&quot; or &quot;Videos started&quot;.
      </p>
      {people.length === 0 ? (
        <Card className="border-0 shadow-sm">
          <CardContent className="py-12 text-center text-gray-500">Nobody has watched a video yet.</CardContent>
        </Card>
      ) : (
        <Card className="border-0 shadow-sm">
          <CardContent className="overflow-x-auto p-0">
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr className="border-b text-left text-xs uppercase tracking-wide text-gray-500">
                  <th className="px-4 py-3 font-medium">Person</th>
                  <th className="px-4 py-3 font-medium">Videos started</th>
                  <th className="px-4 py-3 font-medium">Watched to the end</th>
                  <th className="px-4 py-3 font-medium">Average watched</th>
                  <th className="px-4 py-3 font-medium">Last video</th>
                </tr>
              </thead>
              <tbody>
                {people.map((person) => {
                  const open = openId === person.clientId
                  return (
                    <Fragment key={person.clientId}>
                      <tr className="border-b last:border-0">
                        <td className="px-4 py-3">
                          <button
                            type="button"
                            onClick={() => setOpenId(open ? null : person.clientId)}
                            className="flex items-center gap-2 text-left"
                            aria-expanded={open}
                          >
                            {open ? <ChevronDown className="h-4 w-4 text-gray-400" /> : <ChevronRight className="h-4 w-4 text-gray-400" />}
                            <span>
                              <span className="block font-medium text-gray-900">{person.name}</span>
                              <span className="block text-xs text-gray-500">{person.email}</span>
                            </span>
                          </button>
                        </td>
                        <td className="px-4 py-3 tabular-nums">{person.started}</td>
                        <td className="px-4 py-3 tabular-nums">{person.finished}</td>
                        <td className="px-4 py-3">
                          <WatchShareBar percent={person.averagePercent} />
                        </td>
                        <td className="px-4 py-3 text-gray-600">
                          <span className="block">{person.lastVideoTitle || "–"}</span>
                          <span className="block text-xs text-gray-400">{formatWhen(person.lastWatchedAt)}</span>
                        </td>
                      </tr>
                      {open ? (
                        <tr className="border-b bg-gray-50/70">
                          <td colSpan={5} className="px-4 py-3">
                            <ul className="grid gap-2">
                              {person.videos.map((video) => (
                                <li key={video.videoId} className="grid grid-cols-[minmax(0,1fr)_200px_70px] items-center gap-3">
                                  <span className="truncate">
                                    {video.title}
                                    {video.folderTitle ? <span className="text-gray-400"> · {video.folderTitle}</span> : null}
                                  </span>
                                  <WatchShareBar percent={video.watchedPercent} />
                                  <span className="text-right text-xs text-gray-400">{formatWhen(video.watchedAt)}</span>
                                </li>
                              ))}
                            </ul>
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
