import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { db } from "@/lib/db"
import { parseHexColor, readableTextOn, type StoryDesign } from "@/lib/instagram-stories/design"
import { spotsLeftLabel } from "@/lib/instagram-stories/logic"
import { storyClassStateLabel, storyUnavailableSorry } from "@/lib/instagram-stories/reply-offer"
import { STORY_LINK_UTM, findStoryByShortCode, storyClassBookingPath } from "@/lib/instagram-stories/short-link"
import { loadStoryAvailability } from "@/lib/instagram-stories/story-availability"

// Where the short link on a story lands when it holds several classes, or when its class can't be
// booked any more ("thecurrent.app/s/k7q2mx"): the classes from the story with how many places are
// left now (or Full / Finished / Cancelled), each open one with its own Book button. When none can
// be booked, up to three other classes with space in the next week, then the full timetable.

export const dynamic = "force-dynamic"

export const metadata: Metadata = { title: "Book a class", robots: { index: false, follow: false } }

export default async function StoryClassesPage({ params }: { params: Promise<{ subdomain: string; code: string }> }) {
  const { subdomain, code } = await params
  const story = await findStoryByShortCode(code)
  if (!story || story.subdomain.toLowerCase() !== subdomain.toLowerCase()) notFound()
  const { post } = story

  const now = new Date()
  const [studio, availability] = await Promise.all([
    db.studio.findUnique({
      where: { id: post.studioId },
      select: { name: true, primaryColor: true, logoUrl: true, brandingConfig: { select: { primaryColor: true, logoUrl: true } } },
    }),
    // An empty base keeps every link on this page relative.
    loadStoryAvailability({ post, baseUrl: "", now }),
  ])
  if (!studio || !availability) notFound()

  const design = post.design as unknown as StoryDesign
  const rows = availability.classes.map((item) => ({
    key: `${item.classSessionId}-${item.position}`,
    item: item.saved,
    state: item.state,
    label: storyClassStateLabel(item.state, item.spotsLeft),
    href: storyClassBookingPath({ subdomain: story.subdomain, studioId: post.studioId, classSessionId: item.classSessionId, startTime: new Date(item.saved.startTime), now }),
  }))
  const noneOpen = rows.every((row) => row.state !== "open")
  const sorry = noneOpen ? storyUnavailableSorry(availability.unavailableReason ?? "unavailable", rows.length) : null

  const primary = [studio.brandingConfig?.primaryColor, studio.primaryColor].find((color) => parseHexColor(color)) || "#111111"
  const onPrimary = readableTextOn(primary)
  const logoUrl = studio.brandingConfig?.logoUrl || studio.logoUrl
  const timetableHref = `${availability.timetableUrl}?${new URLSearchParams(STORY_LINK_UTM).toString()}`

  return (
    <main className="min-h-screen bg-gray-50 px-4 py-10">
      <div className="mx-auto w-full max-w-md space-y-6">
        <div className="flex flex-col items-center gap-3 text-center">
          {logoUrl ? (
            <img src={logoUrl} alt={studio.name} className="max-h-16 max-w-[220px] object-contain" />
          ) : (
            <p className="text-xl font-semibold text-gray-900">{studio.name}</p>
          )}
          <h1 className="text-2xl font-semibold text-gray-900">{sorry ?? (design?.headline || "Spaces available")}</h1>
          <p className="text-sm text-gray-500">
            {!sorry ? "Pick a class to book." : availability.alternatives.length > 0 ? "These classes have space." : "Have a look at the timetable for another class."}
          </p>
        </div>

        <ul className="space-y-3">
          {rows.map(({ key, item, state, label, href }) => (
            <li key={key} className={`rounded-2xl border border-gray-200 bg-white p-4 shadow-sm ${state === "open" ? "" : "opacity-70"}`}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">{item.dateLabel}</p>
                  <p className="mt-0.5 text-lg font-semibold text-gray-900">
                    {item.timeLabel} · {item.className}
                  </p>
                  {(item.teacherName || item.locationName) && (
                    <p className="text-sm text-gray-500">{[item.teacherName ? `with ${item.teacherName}` : null, item.locationName].filter(Boolean).join(" · ")}</p>
                  )}
                  <p className={`mt-1 text-sm font-medium ${state === "open" ? "text-emerald-700" : "text-gray-500"}`}>{label}</p>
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

        {availability.alternatives.length > 0 && (
          <section className="space-y-3">
            <h2 className="text-center text-base font-semibold text-gray-900">These have space</h2>
            <ul className="space-y-3">
              {availability.alternatives.map((alternative) => (
                <li key={alternative.classSessionId} className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">{alternative.dateLabel}</p>
                      <p className="mt-0.5 text-lg font-semibold text-gray-900">
                        {alternative.timeLabel} · {alternative.className}
                      </p>
                      {(alternative.teacherName || alternative.locationName) && (
                        <p className="text-sm text-gray-500">
                          {[alternative.teacherName ? `with ${alternative.teacherName}` : null, alternative.locationName].filter(Boolean).join(" · ")}
                        </p>
                      )}
                      <p className="mt-1 text-sm font-medium text-emerald-700">{spotsLeftLabel(alternative.spotsLeft)}</p>
                    </div>
                    <a
                      href={alternative.bookingUrl}
                      className="shrink-0 rounded-full px-5 py-2.5 text-sm font-semibold shadow-sm"
                      style={{ backgroundColor: primary, color: onPrimary }}
                    >
                      Book
                    </a>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}

        <div className="text-center">
          <a href={timetableHref} className="text-sm font-medium text-gray-700 underline underline-offset-4">
            See the full timetable
          </a>
        </div>
      </div>
    </main>
  )
}
