import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { PLACE_HOLDING_BOOKING_STATUSES, isCancelledByStudio } from "@/lib/class-capacity"
import { db } from "@/lib/db"
import { parseHexColor, readableTextOn, storyDesignClasses, type StoryDesign } from "@/lib/instagram-stories/design"
import { spotsLeftLabel } from "@/lib/instagram-stories/logic"
import { findStoryByShortCode, storyClassBookingPath } from "@/lib/instagram-stories/short-link"

// Where the short link on a story with several classes lands ("thecurrent.app/s/k7q2mx"): the
// classes from the story with how many places are left now, each with its own Book button, and the
// full timetable underneath.

export const dynamic = "force-dynamic"

export const metadata: Metadata = { title: "Book a class", robots: { index: false, follow: false } }

type ClassState = "open" | "full" | "started" | "cancelled"

export default async function StoryClassesPage({ params }: { params: Promise<{ subdomain: string; code: string }> }) {
  const { subdomain, code } = await params
  const story = await findStoryByShortCode(code)
  if (!story || story.subdomain.toLowerCase() !== subdomain.toLowerCase()) notFound()
  const { post } = story

  const [studio, sessions, counts] = await Promise.all([
    db.studio.findUnique({
      where: { id: post.studioId },
      select: { name: true, primaryColor: true, logoUrl: true, brandingConfig: { select: { primaryColor: true, logoUrl: true } } },
    }),
    db.classSession.findMany({ where: { id: { in: story.classIds }, studioId: post.studioId }, select: { id: true, startTime: true, capacity: true, notes: true } }),
    db.booking.groupBy({
      by: ["classSessionId"],
      where: { classSessionId: { in: story.classIds }, status: { in: [...PLACE_HOLDING_BOOKING_STATUSES] } },
      _count: { _all: true },
    }),
  ])
  if (!studio) notFound()

  const design = post.design as unknown as StoryDesign
  const saved = storyDesignClasses(design, { classSessionId: post.classSessionId, startTime: post.classStartTime })
  const sessionById = new Map(sessions.map((session) => [session.id, session]))
  const bookedById = new Map(counts.map((row) => [row.classSessionId, row._count._all]))
  const now = new Date()

  const rows = story.classIds.map((classSessionId, index) => {
    const item = saved.find((entry) => entry.classSessionId === classSessionId) ?? saved[index] ?? saved[0]
    const session = sessionById.get(classSessionId)
    const spotsLeft = session ? Math.max(0, session.capacity - (bookedById.get(classSessionId) ?? 0)) : 0
    const state: ClassState = !session || session.capacity <= 0 || isCancelledByStudio(session.notes)
      ? "cancelled"
      : session.startTime.getTime() <= now.getTime()
        ? "started"
        : spotsLeft <= 0
          ? "full"
          : "open"
    return {
      key: `${classSessionId}-${index}`,
      item,
      state,
      spotsLeft,
      href: storyClassBookingPath({ subdomain: story.subdomain, studioId: post.studioId, classSessionId, startTime: session?.startTime ?? null, now }),
    }
  })

  const primary = [studio.brandingConfig?.primaryColor, studio.primaryColor].find((color) => parseHexColor(color)) || "#111111"
  const onPrimary = readableTextOn(primary)
  const logoUrl = studio.brandingConfig?.logoUrl || studio.logoUrl
  const timetableHref = `/${encodeURIComponent(story.subdomain)}/book?utm_source=instagram&utm_medium=story&utm_campaign=auto-story`

  return (
    <main className="min-h-screen bg-gray-50 px-4 py-10">
      <div className="mx-auto w-full max-w-md space-y-6">
        <div className="flex flex-col items-center gap-3 text-center">
          {logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={logoUrl} alt={studio.name} className="max-h-16 max-w-[220px] object-contain" />
          ) : (
            <p className="text-xl font-semibold text-gray-900">{studio.name}</p>
          )}
          <h1 className="text-2xl font-semibold text-gray-900">{design?.headline || "Spaces available"}</h1>
          <p className="text-sm text-gray-500">Pick a class to book.</p>
        </div>

        <ul className="space-y-3">
          {rows.map(({ key, item, state, spotsLeft, href }) => (
            <li key={key} className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">{item.dateLabel}</p>
                  <p className="mt-0.5 text-lg font-semibold text-gray-900">
                    {item.timeLabel} · {item.className}
                  </p>
                  {(item.teacherName || item.locationName) && (
                    <p className="text-sm text-gray-500">{[item.teacherName ? `with ${item.teacherName}` : null, item.locationName].filter(Boolean).join(" · ")}</p>
                  )}
                  <p className={`mt-1 text-sm font-medium ${state === "open" ? "text-emerald-700" : "text-gray-500"}`}>
                    {state === "open" ? spotsLeftLabel(spotsLeft) : state === "full" ? "Full" : state === "started" ? "Started" : "Cancelled"}
                  </p>
                </div>
                {state === "open" && (
                  <a
                    href={href}
                    className="shrink-0 rounded-full px-5 py-2.5 text-sm font-semibold shadow-sm"
                    style={{ backgroundColor: primary, color: onPrimary }}
                  >
                    Book
                  </a>
                )}
              </div>
            </li>
          ))}
        </ul>

        <div className="text-center">
          <a href={timetableHref} className="text-sm font-medium text-gray-700 underline underline-offset-4">
            See the full timetable
          </a>
        </div>
      </div>
    </main>
  )
}
