"use client"

import { useEffect, useMemo, useState } from "react"
import { buildEventsEmbedCode, buildEventsEmbedUrl } from "@/lib/events-embed-code"
import { useSession } from "next-auth/react"
import Link from "next/link"
import { SettingsShortcuts } from "@/components/settings/settings-shortcut"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { StudioBookingFlowEditor } from "@/components/studio/studio-booking-flow-editor"
import {
  DEFAULT_STUDIO_BOOKING_FLOW_CONFIG,
  type StudioBookingFlowConfig,
  parseStudioBookingFlowConfig,
} from "@/lib/booking-flow-config"
import { isEmbedFontKey, type EmbedFontKey } from "@/lib/embed-fonts"
import { ArrowLeft, Copy, ExternalLink, Loader2, Sparkles } from "lucide-react"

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
  const [studio, setStudio] = useState<BookingFlowStudioState | null>(null)
  const [classTypes, setClassTypes] = useState<ClassTypeVisibilityOption[]>([])
  const [teachers, setTeachers] = useState<TeacherVisibilityOption[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [baseUrl, setBaseUrl] = useState("")
  const [message, setMessage] = useState<{ type: "success" | "error"; text: string } | null>(null)

  useEffect(() => {
    if (typeof window !== "undefined") {
      setBaseUrl(window.location.origin)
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

  const copy = async (value: string) => {
    if (!value) return
    await navigator.clipboard.writeText(value)
    setMessage({ type: "success", text: "Copied to clipboard." })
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

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 pb-10 pt-4 sm:px-6 lg:px-8">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <Link href="/studio/settings" className="inline-flex items-center gap-2 text-sm text-gray-500 hover:text-gray-700">
            <ArrowLeft className="h-4 w-4" /> Back to settings
          </Link>
          <div className="mt-3 flex items-center gap-3">
            <h1 className="text-3xl font-bold tracking-tight text-gray-900">Booking page</h1>
            <Badge
              className="border-0"
              style={{
                backgroundColor: `${studio.primaryColor}15`,
                color: studio.primaryColor,
              }}
            >
              <Sparkles className="mr-1 h-3.5 w-3.5" /> {studio.name}
            </Badge>
          </div>
          <p className="mt-2 max-w-3xl text-sm text-gray-600">
            How booking works for your customers: what they see first, how far ahead they can book, and the links and codes for your website.
          </p>
          <SettingsShortcuts links={[{ href: "/studio/classes/booking-rules", label: "Booking rules: cancelling and waiting lists" }]} className="mt-3" />
        </div>
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-end">
          {message ? (
            <span className={`text-sm ${message.type === "success" ? "text-emerald-600" : "text-red-600"}`}>{message.text}</span>
          ) : null}
          <Button variant="outline" asChild>
            <Link href={bookingUrl} target="_blank">
              Open booking page <ExternalLink className="ml-2 h-4 w-4" />
            </Link>
          </Button>
          <Button
            onClick={saveBookingFlow}
            disabled={saving || isDemoSession}
            className="border-transparent text-white"
            style={{ backgroundColor: studio.primaryColor }}
          >
            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            Save changes
          </Button>
        </div>
      </div>

      {/* What a studio sells moved off this page on 29 Nov 2026; these two cards say where. */}
      <div className="grid gap-3 md:grid-cols-2" data-testid="booking-settings-moved">
        <div className="flex items-center justify-between gap-4 rounded-xl border border-gray-200 bg-white p-4 text-sm">
          <p className="text-gray-600">
            <span className="block font-semibold text-gray-900">Memberships, class packs and prices</span>
            Everything you sell, with prices for each location, is on Products.
          </p>
          <Link href="/studio/products" className="shrink-0 font-medium text-gray-900 underline">Open Products</Link>
        </div>
        <div className="flex items-center justify-between gap-4 rounded-xl border border-gray-200 bg-white p-4 text-sm">
          <p className="text-gray-600">
            <span className="block font-semibold text-gray-900">Welcome offer</span>
            Switch it on or off and set it up with your other offers.
          </p>
          <Link href="/studio/marketing?tab=offers&section=welcome" className="shrink-0 font-medium text-gray-900 underline">Open Offers</Link>
        </div>
      </div>

      <StudioBookingFlowEditor
        value={studio.bookingFlow}
        classTypes={classTypes}
        teachers={teachers}
        disabled={saving || isDemoSession}
        onChange={(bookingFlow) => setStudio((current) => (current ? { ...current, bookingFlow } : current))}
      />

      <Card className="border-0 shadow-sm">
        <CardHeader>
          <CardTitle>Website links and codes</CardTitle>
          <CardDescription>Your booking page link, and the codes your web person pastes into your own website.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          {([
            ["Your booking page", bookingUrl, null],
            ["Booking box for your website", bookingEmbedUrl, bookingEmbedCode],
            ["Events box (all events, for your website's events page)", eventsEmbedUrl, eventsEmbedCode],
            ["Customer sign-in box", accountEmbedUrl, accountEmbedCode],
            ["Video library box", vaultEmbedUrl, vaultEmbedCode],
          ] as const).map(([label, url, code]) => (
            <div key={label} className="space-y-2 rounded-xl border border-gray-200 bg-gray-50 p-4">
              <Label>{label}</Label>
              <div className="flex flex-col gap-2 lg:flex-row">
                <Input readOnly value={url} className="bg-white" />
                <div className="flex gap-2">
                  <Button type="button" variant="outline" onClick={() => copy(url)}>
                    <Copy className="mr-2 h-4 w-4" />Copy
                  </Button>
                  <Button type="button" variant="outline" asChild>
                    <Link href={url} target="_blank">
                      Open <ExternalLink className="ml-2 h-4 w-4" />
                    </Link>
                  </Button>
                </div>
              </div>
              {code ? (
                <>
                  <textarea readOnly className="h-28 w-full resize-none rounded-lg border bg-white p-3 font-mono text-xs" value={code} />
                  <Button type="button" variant="outline" onClick={() => copy(code)}>
                    <Copy className="mr-2 h-4 w-4" />Copy website code
                  </Button>
                </>
              ) : null}
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  )
}
