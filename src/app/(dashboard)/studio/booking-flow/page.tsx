"use client"

import { useEffect, useMemo, useState } from "react"
import { buildEventsEmbedCode, buildEventsEmbedUrl } from "@/lib/events-embed-code"
import { useSession } from "next-auth/react"
import Link from "next/link"
import { useDashboardLook } from "@/components/layout/dashboard-look-flag"
import { SettingsShortcuts } from "@/components/settings/settings-shortcut"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { PageHeader, PageShell } from "@/components/ui/page-header"
import { SegmentedControl } from "@/components/ui/segmented-control"
import { MoreOptions } from "@/components/studio/offers/more-options"
import { SettingsPanel, StudioBookingFlowEditor, VideoBoxSettings } from "@/components/studio/studio-booking-flow-editor"
import {
  BOOKING_SETTINGS_VIEWS,
  BOOKING_SETTINGS_VIEW_LABELS,
  BOOKING_SETTINGS_VIEW_SHORT_LABELS,
  resolveBookingSettingsView,
  type BookingSettingsView,
} from "@/lib/booking-settings-preview"
import {
  DEFAULT_STUDIO_BOOKING_FLOW_CONFIG,
  type StudioBookingFlowConfig,
  parseStudioBookingFlowConfig,
} from "@/lib/booking-flow-config"
import { isEmbedFontKey, type EmbedFontKey } from "@/lib/embed-fonts"
import { Check, Code2, Copy, ExternalLink, Loader2 } from "lucide-react"

type BookingFlowStudioState = {
  name: string
  subdomain: string
  bookingFlow: StudioBookingFlowConfig
  // The saved settings this page started from; saving is refused if they changed elsewhere since.
  bookingFlowVersion: string | null
  bodyFontKey: EmbedFontKey
  primaryColor: string
  currency: string
}

type ClassTypeVisibilityOption = {
  id: string
  name: string
  isActive?: boolean
}

type TeacherVisibilityOption = {
  id: string
  name: string
  isActive?: boolean
}

export default function StudioBookingFlowPage() {
  const { data: session } = useSession()
  const isDemoSession = session?.user?.isDemoSession === true
  // Today's menu has no link to this page (it is opened from Settings), so it keeps its way back.
  const onNewMenu = useDashboardLook() === "simple"
  const [studio, setStudio] = useState<BookingFlowStudioState | null>(null)
  const [classTypes, setClassTypes] = useState<ClassTypeVisibilityOption[]>([])
  const [teachers, setTeachers] = useState<TeacherVisibilityOption[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [baseUrl, setBaseUrl] = useState("")
  const [message, setMessage] = useState<{ type: "success" | "error"; text: string } | null>(null)
  // One short tab at a time: how people book, what they see, your website.
  const [view, setView] = useState<BookingSettingsView>("booking")
  // The settings as last loaded or saved, to know when there is something to save.
  const [savedFlow, setSavedFlow] = useState<string | null>(null)
  // The website box whose code is open in the pop-up.
  const [codeFor, setCodeFor] = useState<string | null>(null)
  const [copied, setCopied] = useState<string | null>(null)

  useEffect(() => {
    if (typeof window !== "undefined") {
      setBaseUrl(window.location.origin)
      setView(resolveBookingSettingsView(new URLSearchParams(window.location.search).get("view")))
    }
    void fetchData()
  }, [])

  async function fetchData() {
    setLoading(true)
    try {
      const res = await fetch("/api/studio/settings", { cache: "no-store" })
      if (!res.ok) {
        setMessage({ type: "error", text: "Your booking page settings could not be loaded." })
        return
      }
      const data = await res.json()
      setSavedFlow(JSON.stringify(parseStudioBookingFlowConfig(data.appConfig?.bookingFlowConfig ?? DEFAULT_STUDIO_BOOKING_FLOW_CONFIG)))
      setStudio({
        name: data.name,
        subdomain: data.subdomain,
        primaryColor: typeof data.primaryColor === "string" ? data.primaryColor : "#e3120b",
        currency: String(data.stripeCurrency || "usd").toLowerCase(),
        bookingFlow: parseStudioBookingFlowConfig(data.appConfig?.bookingFlowConfig ?? DEFAULT_STUDIO_BOOKING_FLOW_CONFIG),
        bookingFlowVersion: typeof data.bookingFlowConfigVersion === "string" ? data.bookingFlowConfigVersion : null,
        bodyFontKey: isEmbedFontKey(data.brandingFoundation?.typography?.bodyFontKey)
          ? data.brandingFoundation.typography.bodyFontKey
          : "inter",
      })
      await fetchCustomerVisibilityOptions()
    } catch (error) {
      console.error("Failed to load booking flow settings", error)
      setMessage({ type: "error", text: "Your booking page settings could not be loaded." })
    } finally {
      setLoading(false)
    }
  }

  async function fetchCustomerVisibilityOptions() {
    try {
      const [classTypesRes, teachersRes] = await Promise.all([
        fetch("/api/studio/class-types?includeInactive=true", { cache: "no-store" }),
        fetch("/api/studio/teachers", { cache: "no-store" }),
      ])

      if (classTypesRes.ok) {
        const classTypesData = await classTypesRes.json()
        if (Array.isArray(classTypesData)) {
          setClassTypes(
            classTypesData.map((classType) => ({
              id: String(classType.id),
              name: String(classType.name || "Class type"),
              isActive: classType.isActive !== false,
            }))
          )
        }
      }

      if (teachersRes.ok) {
        const teachersData = await teachersRes.json()
        if (Array.isArray(teachersData)) {
          setTeachers(
            teachersData.map((teacher) => ({
              id: String(teacher.id),
              name: `${teacher.user?.firstName || ""} ${teacher.user?.lastName || ""}`.trim() || teacher.user?.email || "Teacher",
              isActive: teacher.isActive !== false,
            }))
          )
        }
      }
    } catch (error) {
      console.error("Failed to load customer visibility options", error)
    }
  }

  async function saveBookingFlow() {
    if (!studio) return
    if (isDemoSession) {
      setMessage({ type: "error", text: "Demo account is read-only." })
      return
    }
    setSaving(true)
    setMessage(null)
    try {
      const res = await fetch("/api/studio/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          appConfig: {
            bookingFlowConfig: studio.bookingFlow,
            bookingFlowConfigVersion: studio.bookingFlowVersion,
          },
        }),
      })

      if (!res.ok) {
        const data = await res.json().catch(() => null)
        // BOOKING_FLOW_CHANGED: saved elsewhere since this page opened (for example on Products, or the
        // welcome offer in Marketing > Offers). Nothing was overwritten; the message asks for a reload.
        setMessage({ type: "error", text: data?.error || "Your booking page settings could not be saved." })
        return
      }

      const data = await res.json()
      setSavedFlow(JSON.stringify(parseStudioBookingFlowConfig(data.appConfig?.bookingFlowConfig ?? studio.bookingFlow)))
      setStudio((current) =>
        current
          ? {
              ...current,
              bookingFlow: parseStudioBookingFlowConfig(
                data.appConfig?.bookingFlowConfig ?? current.bookingFlow
              ),
              bookingFlowVersion:
                typeof data.bookingFlowConfigVersion === "string" ? data.bookingFlowConfigVersion : current.bookingFlowVersion,
            }
          : current
      )
      setMessage({ type: "success", text: "Booking page settings saved." })
    } catch (error) {
      console.error("Failed to save booking flow", error)
      setMessage({ type: "error", text: "Your booking page settings could not be saved." })
    } finally {
      setSaving(false)
    }
  }

  const bookingUrl = studio?.subdomain
    ? `${baseUrl}/${studio.subdomain}/book${studio.bodyFontKey !== "inter" ? `?font=${encodeURIComponent(studio.bodyFontKey)}` : ""}`
    : ""
  const bookingEmbedUrl = studio?.subdomain
    ? `${baseUrl}/${studio.subdomain}/embed${studio.bodyFontKey !== "inter" ? `?font=${encodeURIComponent(studio.bodyFontKey)}` : ""}`
    : ""
  const accountEmbedUrl = studio?.subdomain ? `${baseUrl}/${studio.subdomain}/embed/account` : ""
  const vaultEmbedUrl = studio?.subdomain ? `${baseUrl}/${studio.subdomain}/embed/vault` : ""
  const buildEmbedResizeScript = (iframeId: string, minHeight: number) => `<script>
(function () {
  var iframe = document.getElementById("${iframeId}");
  if (!iframe) return;
  function clearFrameChrome() {
    iframe.style.background = "transparent";
    iframe.style.border = "0";
    iframe.style.outline = "0";
    iframe.style.boxShadow = "none";
    iframe.style.borderRadius = "0";
    var parent = iframe.parentElement;
    if (parent) {
      parent.style.background = "transparent";
      parent.style.border = "0";
      parent.style.boxShadow = "none";
    }
  }
  function setFrameHeight(height) {
    iframe.style.setProperty("height", height + "px", "important");
    iframe.style.setProperty("min-height", height + "px", "important");
  }
  setFrameHeight(${minHeight});
  clearFrameChrome();
  window.addEventListener("message", function (event) {
    var data = event.data;
    if (!data || data.type !== "sf-booking-embed-resize") return;
    var height = Math.max(${minHeight}, Number(data.height) || 0);
    setFrameHeight(height);
    clearFrameChrome();
  });
})();
</script>`

  const bookingEmbedCode = useMemo(() => {
    if (!studio?.subdomain) return ""
    const iframeId = `sf-booking-embed-${studio.subdomain}`
    return `<iframe id="${iframeId}" src="${bookingEmbedUrl}" width="100%" style="display:block;width:100%;height:1200px;min-height:1200px;border:0 !important;outline:0 !important;box-shadow:none !important;border-radius:0 !important;background:transparent !important;overflow:hidden;" frameborder="0" scrolling="no" loading="eager" fetchpriority="high" allow="payment" allowtransparency="true"></iframe>
${buildEmbedResizeScript(iframeId, 1200)}`
  }, [bookingEmbedUrl, studio?.subdomain])

  const accountEmbedCode = useMemo(() => {
    if (!studio?.subdomain) return ""
    const iframeId = `sf-account-embed-${studio.subdomain}`
    return `<iframe id="${iframeId}" src="${accountEmbedUrl}" width="100%" style="display:block;width:100%;height:960px;min-height:960px;border:0 !important;outline:0 !important;box-shadow:none !important;border-radius:0 !important;background:transparent !important;overflow:hidden;" frameborder="0" scrolling="no" loading="eager" fetchpriority="high" allow="payment" allowtransparency="true"></iframe>
${buildEmbedResizeScript(iframeId, 960)}`
  }, [accountEmbedUrl, studio?.subdomain])

  const vaultEmbedCode = useMemo(() => {
    if (!studio?.subdomain) return ""
    const iframeId = `sf-vault-embed-${studio.subdomain}`
    return `<iframe id="${iframeId}" src="${vaultEmbedUrl}" width="100%" style="display:block;width:100%;height:1100px;min-height:1100px;border:0 !important;outline:0 !important;box-shadow:none !important;border-radius:0 !important;background:transparent !important;overflow:hidden;" frameborder="0" scrolling="no" loading="eager" fetchpriority="high" allow="payment" allowtransparency="true"></iframe>
${buildEmbedResizeScript(iframeId, 1100)}`
  }, [studio?.subdomain, vaultEmbedUrl])

  // Events box: the web team pastes this onto the studio's own events page.
  const eventsEmbedUrl = studio?.subdomain
    ? buildEventsEmbedUrl({ baseUrl, subdomain: studio.subdomain, fontKey: studio.bodyFontKey })
    : ""
  const eventsEmbedCode = studio?.subdomain
    ? buildEventsEmbedCode({ baseUrl, subdomain: studio.subdomain, fontKey: studio.bodyFontKey })
    : ""

  // "Copied" shows on the button that was pressed, for a couple of seconds.
  const copy = async (value: string, key: string) => {
    if (!value) return
    try {
      await navigator.clipboard.writeText(value)
      setCopied(key)
      window.setTimeout(() => setCopied((current) => (current === key ? null : current)), 2000)
    } catch {
      setMessage({ type: "error", text: "Couldn't copy. Select the text and copy it yourself." })
    }
  }

  function chooseView(next: BookingSettingsView) {
    setView(next)
    // Keep the tab in the address so a refresh or a shared link opens the same place.
    const url = new URL(window.location.href)
    if (next === "booking") url.searchParams.delete("view")
    else url.searchParams.set("view", next)
    window.history.replaceState(window.history.state, "", url.toString())
  }

  if (loading) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-gray-400" />
      </div>
    )
  }

  if (!studio) {
    return <div className="p-6 text-sm text-gray-500">Your booking page settings could not be loaded.</div>
  }

  const unsaved = savedFlow !== null && JSON.stringify(studio.bookingFlow) !== savedFlow
  const disabled = saving || isDemoSession
  const setBookingFlow = (bookingFlow: StudioBookingFlowConfig) => setStudio((current) => (current ? { ...current, bookingFlow } : current))

  // The boxes a studio can put on its own website. The code stays out of sight until asked for.
  const websiteBoxes = [
    { key: "booking", title: "Booking box", about: "Your whole booking page, inside your own website.", url: bookingEmbedUrl, code: bookingEmbedCode },
    { key: "events", title: "Events box", about: "All your events, for your website's events page.", url: eventsEmbedUrl, code: eventsEmbedCode },
    { key: "account", title: "Customer sign-in box", about: "Customers sign in and see their bookings.", url: accountEmbedUrl, code: accountEmbedCode },
    { key: "vault", title: "Video library box", about: "Your video plans, bundles and courses.", url: vaultEmbedUrl, code: vaultEmbedCode },
  ] as const
  const openBox = websiteBoxes.find((box) => box.key === codeFor) || null

  return (
    <PageShell>
      <div className="max-w-6xl">
        <PageHeader
          title="Booking page"
          description="How booking works for your customers."
          back={onNewMenu ? undefined : { href: "/studio/settings", label: "Back to settings" }}
          actions={
            <>
              {message ? (
                <span className={`text-sm ${message.type === "success" ? "text-emerald-600" : "text-red-600"}`} data-testid="booking-settings-message">{message.text}</span>
              ) : null}
              <Button variant="outline" asChild>
                <Link href={bookingUrl} target="_blank">
                  Open booking page <ExternalLink className="ml-2 h-4 w-4" />
                </Link>
              </Button>
              <Button onClick={saveBookingFlow} disabled={disabled || !unsaved} data-testid="booking-settings-save">
                {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                {unsaved || saving ? "Save changes" : "Saved"}
              </Button>
            </>
          }
        >
          <SettingsShortcuts links={[{ href: "/studio/classes/booking-rules", label: "Booking rules: cancelling and waiting lists" }]} className="mt-3" />
        </PageHeader>

        <div className="mb-6" data-testid="booking-settings-tabs">
          {/* Full width with short names on a phone, so all three fit without scrolling. */}
          <SegmentedControl
            label="Booking page settings"
            value={view}
            onChange={chooseView}
            className="max-sm:flex max-sm:w-full [&>button]:max-sm:flex-1 [&>button]:max-sm:px-2"
            options={BOOKING_SETTINGS_VIEWS.map((key) => ({
              value: key,
              label: (
                <>
                  <span className="sm:hidden">{BOOKING_SETTINGS_VIEW_SHORT_LABELS[key]}</span>
                  <span className="max-sm:hidden">{BOOKING_SETTINGS_VIEW_LABELS[key]}</span>
                </>
              ),
            }))}
          />
        </div>

        {view === "booking" || view === "customers" ? (
          <StudioBookingFlowEditor
            view={view}
            value={studio.bookingFlow}
            classTypes={classTypes}
            teachers={teachers}
            disabled={disabled}
            onChange={setBookingFlow}
          />
        ) : null}

        {view === "booking" ? (
          // What a studio sells moved off this page on 29 Nov 2026; this line says where.
          <p className="mt-6 text-sm text-gray-500" data-testid="booking-settings-moved">
            Prices, memberships and class packs are on{" "}
            <Link href="/studio/products" className="font-medium text-gray-900 underline">Products</Link>. The welcome offer is in{" "}
            <Link href="/studio/offers?section=welcome" className="font-medium text-gray-900 underline">Offers</Link>.
          </p>
        ) : null}

        {view === "website" ? (
          <div className="space-y-6">
            <SettingsPanel title="Your booking link" hint="Share it anywhere: Instagram, email, a text." testId="booking-settings-link">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                <p className="min-w-0 flex-1 truncate rounded-lg bg-gray-50 px-3 py-2.5 text-sm font-medium text-gray-900" data-testid="booking-link">
                  {bookingUrl.replace(/^https?:\/\//, "")}
                </p>
                <div className="flex gap-2">
                  <Button type="button" onClick={() => copy(bookingUrl, "link")} data-testid="booking-link-copy">
                    {copied === "link" ? <Check className="mr-2 h-4 w-4" /> : <Copy className="mr-2 h-4 w-4" />}
                    {copied === "link" ? "Copied" : "Copy link"}
                  </Button>
                  <Button type="button" variant="outline" asChild>
                    <Link href={bookingUrl} target="_blank">
                      Open <ExternalLink className="ml-2 h-4 w-4" />
                    </Link>
                  </Button>
                </div>
              </div>
            </SettingsPanel>

            <SettingsPanel
              title="Get the code for your website"
              hint="Want booking inside your own website? Pick a box and send its code to whoever looks after your site."
              testId="booking-settings-website-boxes"
            >
              <div className="divide-y divide-gray-100">
                {websiteBoxes.map((box) => (
                  <div key={box.key} className="py-4 first:pt-0 last:pb-0" data-testid={`website-box-${box.key}`}>
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-gray-900">{box.title}</p>
                        <p className="mt-0.5 text-sm text-gray-500">{box.about}</p>
                      </div>
                      <div className="flex shrink-0 gap-2">
                        <Button type="button" variant="outline" size="sm" asChild>
                          <Link href={box.url} target="_blank">
                            See it <ExternalLink className="ml-2 h-4 w-4" />
                          </Link>
                        </Button>
                        <Button type="button" variant="outline" size="sm" onClick={() => setCodeFor(box.key)} data-testid={`website-box-code-${box.key}`}>
                          <Code2 className="mr-2 h-4 w-4" />
                          Get the code
                        </Button>
                      </div>
                    </div>
                    {box.key === "vault" ? (
                      <div className="mt-4">
                        <MoreOptions label="What the video box shows" hint={studio.bookingFlow.vault.enabled ? "Switched on" : "Switched off"} testId="booking-settings-video-box-fold">
                          <VideoBoxSettings value={studio.bookingFlow} disabled={disabled} onChange={setBookingFlow} />
                        </MoreOptions>
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
            </SettingsPanel>
          </div>
        ) : null}
      </div>

      {/* The code for one website box, only when asked for. */}
      <Dialog open={openBox !== null} onOpenChange={(open) => (open ? undefined : setCodeFor(null))}>
        <DialogContent className="max-w-xl" data-testid="website-code-dialog">
          <DialogHeader>
            <DialogTitle>Code for your website: {openBox?.title}</DialogTitle>
            <DialogDescription>
              Copy it and send it to whoever looks after your website. They paste it where the box should appear.
            </DialogDescription>
          </DialogHeader>
          <Button type="button" onClick={() => copy(openBox?.code || "", "code")} className="w-full bg-gray-900 text-white hover:bg-gray-800 sm:w-auto sm:justify-self-start" data-testid="website-code-copy">
            {copied === "code" ? <Check className="mr-2 h-4 w-4" /> : <Copy className="mr-2 h-4 w-4" />}
            {copied === "code" ? "Copied" : "Copy the code"}
          </Button>
          <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-gray-50 p-3 font-mono text-[11px] leading-relaxed text-gray-500" data-testid="website-code">
            {openBox?.code}
          </pre>
        </DialogContent>
      </Dialog>

      {/* Nothing is saved until Save is pressed; this bar keeps that in view while scrolling. */}
      {unsaved ? (
        <div className="sticky bottom-4 z-30 mt-6 flex max-w-6xl flex-col gap-3 rounded-xl border border-gray-200 bg-white px-4 py-3 shadow-lg sm:flex-row sm:items-center sm:justify-between" data-testid="booking-settings-unsaved">
          <p className="text-sm text-gray-600">You have changes that aren&apos;t saved yet.</p>
          <Button onClick={saveBookingFlow} disabled={disabled}>
            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            Save changes
          </Button>
        </div>
      ) : null}
    </PageShell>
  )
}
