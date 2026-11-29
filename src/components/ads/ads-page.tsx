"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { ArrowLeft, Loader2 } from "lucide-react"
import { ClipLibrary } from "./clip-library"
import { EditPlans } from "./edit-plans"
import type { AdClipView, AdsOverview } from "./types"

// Marketing > Ads, first step: the clip library and the edit plans written from it.
// Nothing on this page talks to Facebook or Instagram, and nothing here spends money.
export function AdsPage() {
  const [overview, setOverview] = useState<AdsOverview | null>(null)
  const [problem, setProblem] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    fetch("/api/studio/ads")
      .then(async (response) => {
        if (!active) return
        if (!response.ok) {
          setProblem("The Ads page couldn't load. Please refresh and try again.")
          return
        }
        setOverview((await response.json()) as AdsOverview)
      })
      .catch(() => active && setProblem("The Ads page couldn't load. Check your connection and refresh."))
    return () => {
      active = false
    }
  }, [])

  const changeClips = useCallback(
    (update: (clips: AdClipView[]) => AdClipView[]) => setOverview((current) => (current ? { ...current, clips: update(current.clips) } : current)),
    []
  )

  return (
    <div className="min-h-screen bg-gray-50/50 px-3 py-4 sm:px-4 sm:py-5 lg:p-8">
      <div className="mx-auto max-w-6xl space-y-6">
        <div className="space-y-2">
          <Link href="/studio/marketing" className="inline-flex items-center gap-1.5 text-sm text-gray-600 hover:text-gray-900">
            <ArrowLeft className="h-4 w-4" />
            Marketing
          </Link>
          <h1 className="text-2xl font-bold text-gray-900">Ads</h1>
          <p className="max-w-3xl text-sm text-gray-500">
            Upload raw clips and get ad edits planned for you. This is an early version: nothing is sent to Facebook or Instagram and no money is spent. Running the ads from here
            comes later.
          </p>
        </div>

        {problem ? <p className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">{problem}</p> : null}

        {!overview && !problem ? (
          <p className="flex items-center gap-2 text-sm text-gray-500">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading
          </p>
        ) : null}

        {overview && !overview.schemaReady ? (
          <p className="rounded-xl border border-gray-200 bg-white p-4 text-sm text-gray-700">Ads needs a database update before it can be used. Ask CURRENT to finish the set-up.</p>
        ) : null}

        {overview?.schemaReady ? (
          <>
            {!overview.setup.storageReady ? (
              <p className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">Uploads aren&apos;t set up here yet, so clips can&apos;t be added. Ask CURRENT to finish the set-up.</p>
            ) : !overview.setup.aiReady ? (
              <p className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
                You can add clips, but they can&apos;t be tagged or planned yet: the AI that reads them isn&apos;t set up here. Ask CURRENT to finish the set-up.
              </p>
            ) : !overview.setup.wordsReady ? (
              <p className="rounded-xl border border-gray-200 bg-white p-4 text-sm text-gray-700">Clips are tagged from their pictures only for now. Reading what&apos;s said in them isn&apos;t set up here yet.</p>
            ) : null}
            <ClipLibrary clips={overview.clips} setup={overview.setup} onClipsChange={changeClips} />
            <EditPlans
              clips={overview.clips}
              plans={overview.plans}
              runs={overview.runs}
              setup={overview.setup}
              onPlansChange={(payload) => setOverview((current) => (current ? { ...current, ...payload } : current))}
            />
          </>
        ) : null}
      </div>
    </div>
  )
}
