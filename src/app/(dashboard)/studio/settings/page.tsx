"use client"

import { useState, useEffect, useRef } from "react"
import { useSearchParams } from "next/navigation"
import { useSession } from "next-auth/react"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { buildStudioBrandCssVariables } from "@/lib/brand-color"
import { DEMO_THEME_PRIMARY_COLOR_COOKIE, resolveDemoThemePrimaryColor } from "@/lib/demo-theme"
import { EMBED_FONT_OPTIONS, EmbedFontKey, isEmbedFontKey } from "@/lib/embed-fonts"
import {
  type StudioBookingFlowConfig,
  DEFAULT_STUDIO_BOOKING_FLOW_CONFIG,
  parseStudioBookingFlowConfig,
} from "@/lib/booking-flow-config"
import {
  DEFAULT_STUDIO_FEATURE_VISIBILITY,
  resolveStudioFeatureVisibilityConfig,
  type StudioFeatureVisibilityConfig,
} from "@/lib/studio-feature-visibility"
import { COMMON_TIMEZONE_OPTIONS } from "@/lib/timezone"
import {
  Building2, 
  Globe, 
  Palette, 
  FileSignature,
  CreditCard, 
  ExternalLink, 
  CheckCircle, 
  AlertCircle,
  Loader2,
  XCircle,
  RefreshCw,
  Mail,
  ChevronRight,
  Settings,
  Plus,
  Trash2,
  Search,
  Check,
  ChevronsUpDown,
} from "lucide-react"
import Link from "next/link"
import { GiftCreditSettings } from "@/components/studio/gift-credit-settings"

interface StripeStatus {
  connected: boolean
  configured?: boolean
  accountId: string | null
  chargesEnabled: boolean
  payoutsEnabled: boolean
  detailsSubmitted: boolean
  onboardingComplete: boolean
  currency?: string
  email?: string
  businessName?: string
  error?: string
}

type StudioStripeAccountRecord = {
  id: string
  label: string
  stripeAccountId: string
  isDraft?: boolean
  currency: string
  country: string | null
  businessName: string | null
  isDefault: boolean
  status: "PENDING" | "ACTIVE" | "RESTRICTED" | "DISABLED"
  chargesEnabled: boolean
  payoutsEnabled: boolean
  detailsSubmitted: boolean
  onboardingComplete: boolean
  disabledAt: string | null
  locationId: string | null
  createdAt: string
  updatedAt: string
}

type MultiStripeAccountsState = {
  multiStripeAccountsAllowed: boolean
  multiStripeAccountsEnabled: boolean
  legacyAccountId: string | null
  legacyCurrency: string
  accounts: StudioStripeAccountRecord[]
}

type StudioLocationOption = {
  id: string
  name: string
  isActive?: boolean
}

type ClientAccountSetupOption = {
  id: string
  email: string
  name: string
  resetTokenExpiry: string | null
}

type ClientAccountSetupSearchResult = {
  id: string
  email: string
  firstName: string
  lastName: string
  phone: string | null
  hasPassword: boolean
}

type StripeAccountDraft = {
  label: string
  locationId: string
  currency: CurrencyCode
  country: string
  isDefault: boolean
}

type FontPickerProps = {
  id: string
  value: EmbedFontKey
  onChange: (value: EmbedFontKey) => void
  placeholder: string
}

const CURRENCY_OPTIONS = ["usd", "eur", "gbp", "cad", "aud", "nzd"] as const
const COUNTRY_OPTIONS = ["IE", "UK", "US"] as const
const STRIPE_COUNTRY_OPTIONS = ["IE", "GB", "US", "CA", "AU", "NZ"] as const

type CurrencyCode = (typeof CURRENCY_OPTIONS)[number]
type CountryCode = (typeof COUNTRY_OPTIONS)[number]

function FontPicker({ id, value, onChange, placeholder }: FontPickerProps) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const pickerRef = useRef<HTMLDivElement | null>(null)
  const selectedFont = EMBED_FONT_OPTIONS.find((fontOption) => fontOption.key === value) ?? EMBED_FONT_OPTIONS[0]
  const normalizedQuery = query.trim().toLowerCase()
  const filteredFonts = normalizedQuery
    ? EMBED_FONT_OPTIONS.filter(
        (fontOption) =>
          fontOption.label.toLowerCase().includes(normalizedQuery) ||
          fontOption.key.toLowerCase().includes(normalizedQuery)
      )
    : EMBED_FONT_OPTIONS

  useEffect(() => {
    if (!open) return

    const handlePointerDown = (event: MouseEvent) => {
      if (!pickerRef.current?.contains(event.target as Node)) {
        setOpen(false)
      }
    }

    document.addEventListener("mousedown", handlePointerDown)
    return () => document.removeEventListener("mousedown", handlePointerDown)
  }, [open])

  return (
    <div ref={pickerRef} className="relative">
      <Button
        id={id}
        type="button"
        variant="outline"
        aria-haspopup="listbox"
        aria-expanded={open}
        className="h-10 w-full justify-between bg-white px-3 text-left font-normal"
        onClick={() => setOpen((current) => !current)}
      >
        <span className="truncate" style={{ fontFamily: selectedFont.fontFamily }}>
          {selectedFont?.label ?? placeholder}
        </span>
        <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 text-gray-400" />
      </Button>

      {open && (
        <div className="absolute left-0 z-50 mt-2 w-full rounded-xl border border-gray-200 bg-white p-2 shadow-xl">
          <div className="relative mb-2">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
            <Input
              autoFocus
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search fonts"
              className="h-9 pl-9"
            />
          </div>

          <div role="listbox" aria-labelledby={id} className="max-h-72 space-y-1 overflow-y-auto overscroll-contain">
            {filteredFonts.map((fontOption) => {
              const isSelected = fontOption.key === value

              return (
                <button
                  key={fontOption.key}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  className="flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-sm hover:bg-gray-50 focus:bg-gray-50 focus:outline-none"
                  onClick={() => {
                    onChange(fontOption.key)
                    setOpen(false)
                    setQuery("")
                  }}
                >
                  <span className="min-w-0">
                    <span className="block truncate font-medium text-gray-900">{fontOption.label}</span>
                    <span className="block truncate text-xs text-gray-500" style={{ fontFamily: fontOption.fontFamily }}>
                      The quick brown fox
                    </span>
                  </span>
                  {isSelected && <Check className="h-4 w-4 shrink-0 text-red-600" />}
                </button>
              )
            })}

            {filteredFonts.length === 0 && (
              <p className="px-3 py-6 text-center text-sm text-gray-500">No fonts found</p>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

type StudioSettings = {
  name: string
  subdomain: string
  primaryColor: string
  logoUrl: string | null
  logoScale: number
  currency: CurrencyCode
  requiresClassSwapApproval: boolean
  invoicesEnabled: boolean
  employeesEnabled: boolean
  timeOffEnabled: boolean
  teacherInboxEnabled: boolean
  teacherReportsEnabled: boolean
  featureVisibility: StudioFeatureVisibilityConfig
  nonRefundableCancellationHours: number
  country: CountryCode
  timezone: string
  typography: {
    displayFontKey: EmbedFontKey
    bodyFontKey: EmbedFontKey
  }
  app: {
    appDisplayName: string
    supportEmail: string
    supportUrl: string
    privacyPolicyUrl: string
    termsUrl: string
    appStoreSubtitle: string
    expoProjectId: string
    iconUrl: string
    splashImageUrl: string
    splashBackgroundColor: string
    iosBundleIdentifier: string
    androidPackageName: string
    waitlistEmailEnabled: boolean
    waitlistSmsEnabled: boolean
    waitlistChatEnabled: boolean
    reviewAutoPublishMinRating: number
    teacherClassFlowContributionEnabled: boolean
  }
  bookingFlow: StudioBookingFlowConfig
  timeOffPolicy: {
    annualLeaveWeeks: number
    paidSickDaysPerYear: number
    workingDaysPerWeek: number
  }
}

export default function SettingsPage() {
  const { data: session, update: updateSession } = useSession()
  const searchParams = useSearchParams()
  const stripeParam = searchParams.get("stripe")
  const isDemoSession = session?.user?.isDemoSession === true
  
  const [studio, setStudio] = useState<StudioSettings | null>(null)
  const [loading, setLoading] = useState(true)
  const [savingStudio, setSavingStudio] = useState(false)
  const [savingOwner, setSavingOwner] = useState(false)
  const [uploadingLogo, setUploadingLogo] = useState(false)
  const [saveMessage, setSaveMessage] = useState<{ type: "success" | "error"; text: string } | null>(null)
  const [ownerMessage, setOwnerMessage] = useState<{ type: "success" | "error"; text: string } | null>(null)
  const [stripeStatus, setStripeStatus] = useState<StripeStatus | null>(null)
  const [activeTemplates, setActiveTemplates] = useState(0)
  const [baseUrl, setBaseUrl] = useState("")
  const [embedFont, setEmbedFont] = useState<EmbedFontKey>("inter")
  const [stripeLoading, setStripeLoading] = useState(false)
  const [connectingStripe, setConnectingStripe] = useState(false)
  const [multiStripe, setMultiStripe] = useState<MultiStripeAccountsState | null>(null)
  const [locations, setLocations] = useState<StudioLocationOption[]>([])
  const [multiStripeLoading, setMultiStripeLoading] = useState(false)
  const [creatingStripeAccount, setCreatingStripeAccount] = useState(false)
  const [createStripeImmediately, setCreateStripeImmediately] = useState(false)
  const [stripeAccountMessage, setStripeAccountMessage] = useState<{ type: "success" | "error"; text: string } | null>(null)
  const createStripeAccountInFlightRef = useRef(false)
  const [savingStripeAccountId, setSavingStripeAccountId] = useState<string | null>(null)
  const [stripeAccountDrafts, setStripeAccountDrafts] = useState<Record<string, StripeAccountDraft>>({})
  const [newStripeAccount, setNewStripeAccount] = useState<StripeAccountDraft>({
    label: "",
    locationId: "__default",
    currency: "gbp",
    country: "GB",
    isDefault: false,
  })
  const [clientAccountSetupClients, setClientAccountSetupClients] = useState<ClientAccountSetupOption[]>([])
  const [clientAccountSetupSearch, setClientAccountSetupSearch] = useState("")
  const [clientAccountSetupSearchResults, setClientAccountSetupSearchResults] = useState<ClientAccountSetupSearchResult[]>([])
  const [selectedClientAccountSetupClient, setSelectedClientAccountSetupClient] = useState<ClientAccountSetupSearchResult | null>(null)
  const [clientAccountSetupEmail, setClientAccountSetupEmail] = useState("")
  const [loadingClientAccountSetup, setLoadingClientAccountSetup] = useState(false)
  const [searchingClientAccountSetup, setSearchingClientAccountSetup] = useState(false)
  const [sendingClientAccountSetup, setSendingClientAccountSetup] = useState(false)
  const [clientAccountSetupMessage, setClientAccountSetupMessage] = useState<{ type: "success" | "error"; text: string } | null>(null)
  const [ownerAccount, setOwnerAccount] = useState({
    firstName: "",
    lastName: "",
    email: "",
  })

  useEffect(() => {
    fetchStudioData()
    fetchStripeStatus()
    fetchMultiStripeAccounts()
    fetchLocations()
    fetchActiveTemplates()
    fetchClientAccountSetupClients()
  }, [])
  
  const fetchActiveTemplates = async () => {
    try {
      const res = await fetch("/api/studio/email-templates")
      if (res.ok) {
        const templates = await res.json()
        const activeCount = templates.filter((t: { isEnabled: boolean }) => t.isEnabled).length
        setActiveTemplates(activeCount)
      }
    } catch (error) {
      console.error("Error fetching templates:", error)
    }
  }

  const fetchClientAccountSetupClients = async () => {
    setLoadingClientAccountSetup(true)
    try {
      const res = await fetch("/api/studio/clients/account-setup", { cache: "no-store" })
      if (!res.ok) return
      const data = await res.json()
      setClientAccountSetupClients(Array.isArray(data.clients) ? data.clients : [])
    } catch (error) {
      console.error("Error fetching account setup clients:", error)
    } finally {
      setLoadingClientAccountSetup(false)
    }
  }

  const handleClientAccountSetupSearch = async () => {
    const search = clientAccountSetupSearch.trim()
    if (search.length < 2) {
      setClientAccountSetupMessage({ type: "error", text: "Search by at least 2 characters of a client name or email" })
      return
    }

    setSearchingClientAccountSetup(true)
    setClientAccountSetupMessage(null)
    try {
      const res = await fetch(`/api/studio/clients/search?search=${encodeURIComponent(search)}`, { cache: "no-store" })
      const data = await res.json().catch(() => null)
      if (!res.ok) {
        setClientAccountSetupMessage({ type: "error", text: data?.error || "Failed to search clients" })
        return
      }
      setClientAccountSetupSearchResults(Array.isArray(data?.clients) ? data.clients : [])
    } catch (error) {
      console.error("Error searching account setup clients:", error)
      setClientAccountSetupMessage({ type: "error", text: "Failed to search clients" })
    } finally {
      setSearchingClientAccountSetup(false)
    }
  }

  const selectClientAccountSetupClient = (client: ClientAccountSetupSearchResult) => {
    setSelectedClientAccountSetupClient(client)
    setClientAccountSetupEmail(client.email || "")
    setClientAccountSetupMessage(null)
  }

  useEffect(() => {
    // Refresh Stripe status after onboarding
    if (stripeParam === "success" || stripeParam === "refresh") {
      fetchStripeStatus()
      fetchMultiStripeAccounts()
    }
  }, [stripeParam])

  useEffect(() => {
    if (!studio?.subdomain || typeof window === "undefined") return
    window.localStorage.setItem(`embed-font:${studio.subdomain}`, embedFont)
  }, [studio?.subdomain, embedFont])

  useEffect(() => {
    if (!isDemoSession || !studio?.primaryColor || typeof document === "undefined") return

    const resolvedPrimaryColor = resolveDemoThemePrimaryColor(studio.primaryColor)
    if (!resolvedPrimaryColor) return

    document.cookie = `${DEMO_THEME_PRIMARY_COLOR_COOKIE}=${encodeURIComponent(
      resolvedPrimaryColor
    )}; path=/; max-age=${60 * 60 * 8}; samesite=lax`

    const root = document.querySelector(".studio-brand-scope") as HTMLElement | null
    if (!root) return

    const variables = buildStudioBrandCssVariables(resolvedPrimaryColor)
    for (const [property, value] of Object.entries(variables)) {
      root.style.setProperty(property, value)
    }
  }, [isDemoSession, studio?.primaryColor])

  const fetchStudioData = async () => {
    try {
      // Set base URL from window location or production URL
      const url = typeof window !== 'undefined' 
        ? window.location.origin 
        : 'https://thecurrent.app'
      setBaseUrl(url)
      
      const res = await fetch("/api/studio/settings", { cache: "no-store" })
      if (res.ok) {
        const data = await res.json()
        const serverBodyFont = data.brandingFoundation?.typography?.bodyFontKey
        const storedFont =
          typeof window !== "undefined" ? window.localStorage.getItem(`embed-font:${data.subdomain}`) : null
        const resolvedFont = isEmbedFontKey(serverBodyFont)
          ? serverBodyFont
          : isEmbedFontKey(storedFont)
            ? storedFont
            : "inter"
        setEmbedFont(resolvedFont)
        setOwnerAccount({
          firstName: String(data.owner?.firstName || ""),
          lastName: String(data.owner?.lastName || ""),
          email: String(data.owner?.email || ""),
        })
        setStudio({
          name: data.name,
          subdomain: data.subdomain,
          primaryColor: data.primaryColor || "#e3120b",
          logoUrl: typeof data.logoUrl === "string" ? data.logoUrl : null,
          logoScale: typeof data.logoScale === "number" ? data.logoScale : 100,
          currency: CURRENCY_OPTIONS.includes((data.stripeCurrency || "usd").toLowerCase())
            ? (data.stripeCurrency || "usd").toLowerCase()
            : "usd",
          requiresClassSwapApproval: data.requiresClassSwapApproval !== false,
          invoicesEnabled: data.invoicesEnabled !== false,
          employeesEnabled: data.employeesEnabled === true,
          timeOffEnabled: data.timeOffEnabled !== false,
          teacherInboxEnabled: data.teacherInboxEnabled !== false,
          teacherReportsEnabled: data.teacherReportsEnabled !== false,
          featureVisibility: resolveStudioFeatureVisibilityConfig(data.appConfig?.featureVisibilityConfig),
          nonRefundableCancellationHours: Number(data.nonRefundableCancellationHours ?? 12),
          country: COUNTRY_OPTIONS.includes(data.country) ? data.country : "IE",
          timezone: String(data.timezone || "Europe/Dublin"),
          typography: {
            displayFontKey: isEmbedFontKey(data.brandingFoundation?.typography?.displayFontKey)
              ? data.brandingFoundation.typography.displayFontKey
              : "instrument-serif",
            bodyFontKey: resolvedFont,
          },
          app: {
            appDisplayName: String(data.brandingFoundation?.app?.appDisplayName || data.name || ""),
            supportEmail: String(data.brandingFoundation?.app?.supportEmail || ""),
            supportUrl: String(data.brandingFoundation?.app?.supportUrl || ""),
            privacyPolicyUrl: String(data.brandingFoundation?.app?.privacyPolicyUrl || ""),
            termsUrl: String(data.brandingFoundation?.app?.termsUrl || ""),
            appStoreSubtitle: String(data.brandingFoundation?.app?.appStoreSubtitle || ""),
            expoProjectId: String(data.brandingFoundation?.app?.expoProjectId || ""),
            iconUrl: String(data.brandingFoundation?.app?.iconUrl || ""),
            splashImageUrl: String(data.brandingFoundation?.app?.splashImageUrl || ""),
            splashBackgroundColor: String(data.brandingFoundation?.app?.splashBackgroundColor || "#f9f9f9"),
            iosBundleIdentifier: String(data.brandingFoundation?.app?.iosBundleIdentifier || ""),
            androidPackageName: String(data.brandingFoundation?.app?.androidPackageName || ""),
            waitlistEmailEnabled: data.brandingFoundation?.app?.waitlistEmailEnabled !== false,
            waitlistSmsEnabled: data.brandingFoundation?.app?.waitlistSmsEnabled === true,
            waitlistChatEnabled: data.brandingFoundation?.app?.waitlistChatEnabled === true,
            reviewAutoPublishMinRating: Number(data.brandingFoundation?.app?.reviewAutoPublishMinRating ?? 5),
            teacherClassFlowContributionEnabled: data.appConfig?.teacherClassFlowContributionEnabled === true,
          },
          bookingFlow: parseStudioBookingFlowConfig(
            data.appConfig?.bookingFlowConfig ?? DEFAULT_STUDIO_BOOKING_FLOW_CONFIG
          ),
          timeOffPolicy: {
            annualLeaveWeeks: Number(data.timeOffPolicy?.annualLeaveWeeks ?? 4),
            paidSickDaysPerYear: Number(data.timeOffPolicy?.paidSickDaysPerYear ?? 5),
            workingDaysPerWeek: Number(data.timeOffPolicy?.workingDaysPerWeek ?? 5),
          },
        })
      } else if (res.status === 401) {
        // Check if logged in as wrong user type
        const sessionRes = await fetch("/api/auth/session")
        const session = await sessionRes.json()
        console.error("Studio settings 401 - Session:", session)
        console.error("You may be logged in as HQ admin instead of a studio owner")
      }
    } catch (error) {
      console.error("Error fetching studio data:", error)
    } finally {
      setLoading(false)
    }
  }

  const fetchStripeStatus = async () => {
    setStripeLoading(true)
    try {
      const res = await fetch("/api/studio/stripe/connect")
      if (res.ok) {
        const data = await res.json()
        setStripeStatus(data)
      }
    } catch (error) {
      console.error("Error fetching Stripe status:", error)
    } finally {
      setStripeLoading(false)
    }
  }

  const fetchLocations = async () => {
    try {
      const res = await fetch("/api/studio/locations")
      if (!res.ok) return
      const data = await res.json()
      if (Array.isArray(data)) {
        setLocations(data.map((location) => ({
          id: String(location.id),
          name: String(location.name || "Location"),
          isActive: location.isActive !== false,
        })))
      }
    } catch (error) {
      console.error("Error fetching locations:", error)
    }
  }

  const fetchMultiStripeAccounts = async () => {
    setMultiStripeLoading(true)
    try {
      const res = await fetch("/api/studio/stripe/accounts", { cache: "no-store" })
      if (!res.ok) return
      const data = await res.json()
      const accounts = Array.isArray(data.accounts) ? data.accounts as StudioStripeAccountRecord[] : []
      setMultiStripe({
        multiStripeAccountsAllowed: data.multiStripeAccountsAllowed === true,
        multiStripeAccountsEnabled: data.multiStripeAccountsEnabled === true,
        legacyAccountId: typeof data.legacyAccountId === "string" ? data.legacyAccountId : null,
        legacyCurrency: String(data.legacyCurrency || "usd"),
        accounts,
      })
      setStripeAccountDrafts(
        accounts.reduce<Record<string, StripeAccountDraft>>((acc, account) => {
          const currency = account.currency?.toLowerCase()
          acc[account.id] = {
            label: account.label || "Payment account",
            locationId: account.locationId || "__default",
            currency: CURRENCY_OPTIONS.includes(currency as CurrencyCode) ? currency as CurrencyCode : "usd",
            country: account.country || "IE",
            isDefault: account.isDefault,
          }
          return acc
        }, {})
      )
    } catch (error) {
      console.error("Error fetching multi-Stripe accounts:", error)
    } finally {
      setMultiStripeLoading(false)
    }
  }

  const locationNameById = (locationId: string | null) => {
    if (!locationId) return "Default studio account"
    return locations.find((location) => location.id === locationId)?.name || "Assigned location"
  }

  const updateStripeAccountDraft = (
    accountId: string,
    patch: Partial<StripeAccountDraft>
  ) => {
    setStripeAccountDrafts((prev) => ({
      ...prev,
      [accountId]: Object.assign(
        {
          label: "",
          locationId: "__default",
          currency: "usd" as CurrencyCode,
          country: "IE",
          isDefault: false,
        },
        prev[accountId],
        patch
      ),
    }))
  }

  const handleCreateStripeAccount = async () => {
    if (createStripeAccountInFlightRef.current) return

    if (isDemoSession) {
      setSaveMessage({ type: "error", text: "Demo account is read-only." })
      return
    }

    createStripeAccountInFlightRef.current = true
    setCreatingStripeAccount(true)
    setSaveMessage(null)
    setStripeAccountMessage(null)
    try {
      const res = await fetch("/api/studio/stripe/accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          label: newStripeAccount.label || `${newStripeAccount.currency.toUpperCase()} payment account`,
          locationId: newStripeAccount.locationId === "__default" ? null : newStripeAccount.locationId,
          currency: newStripeAccount.currency,
          country: newStripeAccount.country,
          isDefault: newStripeAccount.isDefault,
          draftOnly: !createStripeImmediately,
        }),
      })

      const data = await res.json().catch(() => null)
      if (!res.ok || !data?.account?.id) {
        throw new Error(data?.error || "Failed to create Stripe account")
      }

      if (!createStripeImmediately || data.account.isDraft) {
        await fetchMultiStripeAccounts()
        setStripeAccountMessage({
          type: "success",
          text: "Draft Stripe location saved. Use Continue Setup later when Stripe is ready.",
        })
        return
      }

      const onboardingRes = await fetch(`/api/studio/stripe/accounts/${data.account.id}`, {
        method: "POST",
      })
      const onboardingData = await onboardingRes.json().catch(() => null)
      if (onboardingRes.ok && onboardingData?.url) {
        window.location.href = onboardingData.url
        return
      }

      await fetchMultiStripeAccounts()
      setStripeAccountMessage({
        type: "success",
        text: onboardingData?.error
          ? `Stripe account created, but setup link failed: ${onboardingData.error}. Use Continue setup below.`
          : "Stripe account created. Use Continue setup below to finish Stripe onboarding.",
      })
    } catch (error) {
      console.error("Error creating Stripe account:", error)
      setStripeAccountMessage({
        type: "error",
        text: error instanceof Error ? error.message : "Failed to create Stripe account",
      })
    } finally {
      createStripeAccountInFlightRef.current = false
      setCreatingStripeAccount(false)
    }
  }

  const handleSaveStripeAccount = async (accountId: string) => {
    if (isDemoSession) {
      setSaveMessage({ type: "error", text: "Demo account is read-only." })
      return
    }
    const draft = stripeAccountDrafts[accountId]
    if (!draft) return

    setSavingStripeAccountId(accountId)
    setSaveMessage(null)
    setStripeAccountMessage(null)
    try {
      const res = await fetch(`/api/studio/stripe/accounts/${accountId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          label: draft.label,
          locationId: draft.locationId === "__default" ? null : draft.locationId,
          currency: draft.currency,
          isDefault: draft.isDefault,
        }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) {
        throw new Error(data?.error || "Failed to save Stripe account")
      }
      await Promise.all([fetchMultiStripeAccounts(), fetchStripeStatus()])
      setStripeAccountMessage({ type: "success", text: "Stripe account saved" })
    } catch (error) {
      console.error("Error saving Stripe account:", error)
      setStripeAccountMessage({
        type: "error",
        text: error instanceof Error ? error.message : "Failed to save Stripe account",
      })
    } finally {
      setSavingStripeAccountId(null)
    }
  }

  const handleContinueStripeAccountOnboarding = async (accountId: string) => {
    if (isDemoSession) {
      setSaveMessage({ type: "error", text: "Demo account is read-only." })
      return
    }
    setSavingStripeAccountId(accountId)
    setStripeAccountMessage(null)
    try {
      const res = await fetch(`/api/studio/stripe/accounts/${accountId}`, {
        method: "POST",
      })
      const data = await res.json().catch(() => null)
      if (res.ok && data?.url) {
        window.location.href = data.url
        return
      }
      throw new Error(data?.error || "Failed to create onboarding link")
    } catch (error) {
      console.error("Error continuing Stripe account onboarding:", error)
      setStripeAccountMessage({
        type: "error",
        text: error instanceof Error ? error.message : "Failed to continue Stripe setup",
      })
    } finally {
      setSavingStripeAccountId(null)
    }
  }

  const handleDisableStripeAccount = async (account: StudioStripeAccountRecord) => {
    if (isDemoSession) {
      setSaveMessage({ type: "error", text: "Demo account is read-only." })
      return
    }
    const actionLabel = account.isDraft ? "Delete draft" : "Disable"
    const confirmMessage = account.isDraft
      ? `Delete draft ${account.label}? This only removes the saved location/currency setup.`
      : `Disable ${account.label}? Payments will no longer route to this account.`
    if (!confirm(confirmMessage)) return

    setSavingStripeAccountId(account.id)
    setSaveMessage(null)
    setStripeAccountMessage(null)
    try {
      const res = await fetch(`/api/studio/stripe/accounts/${account.id}`, {
        method: "DELETE",
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) {
        throw new Error(data?.error || "Failed to disable Stripe account")
      }
      await Promise.all([fetchMultiStripeAccounts(), fetchStripeStatus()])
      setStripeAccountMessage({
        type: "success",
        text: account.isDraft ? "Draft account deleted" : "Stripe account disabled",
      })
    } catch (error) {
      console.error(`Error ${actionLabel.toLowerCase()} Stripe account:`, error)
      setStripeAccountMessage({
        type: "error",
        text: error instanceof Error ? error.message : `Failed to ${actionLabel.toLowerCase()} Stripe account`,
      })
    } finally {
      setSavingStripeAccountId(null)
    }
  }

  const handleConnectStripe = async () => {
    if (isDemoSession) {
      setSaveMessage({ type: "error", text: "Demo account is read-only." })
      return
    }
    setConnectingStripe(true)
    try {
      const res = await fetch("/api/studio/stripe/connect", {
        method: "POST",
      })
      
      if (res.ok) {
        const data = await res.json()
        // Redirect to Stripe onboarding
        window.location.href = data.url
      } else {
        alert("Failed to create Stripe account")
      }
    } catch (error) {
      console.error("Error connecting Stripe:", error)
      alert("Failed to connect Stripe")
    } finally {
      setConnectingStripe(false)
    }
  }

  const handleDisconnectStripe = async () => {
    if (isDemoSession) {
      setSaveMessage({ type: "error", text: "Demo account is read-only." })
      return
    }
    if (!confirm("Are you sure you want to disconnect your Stripe account? You won't be able to accept payments until you reconnect.")) {
      return
    }

    try {
      const res = await fetch("/api/studio/stripe/connect", {
        method: "DELETE",
      })
      
      if (res.ok) {
        await fetchStripeStatus()
      } else {
        alert("Failed to disconnect Stripe")
      }
    } catch (error) {
      console.error("Error disconnecting Stripe:", error)
    }
  }

  const handleContinueOnboarding = async () => {
    if (isDemoSession) {
      setSaveMessage({ type: "error", text: "Demo account is read-only." })
      return
    }
    setConnectingStripe(true)
    try {
      const res = await fetch("/api/studio/stripe/connect", {
        method: "POST",
      })
      
      const data = await res.json()
      
      if (res.ok && data.url) {
        window.location.href = data.url
      } else {
        console.error("Stripe connect error:", data)
        alert(data.error || "Failed to connect Stripe. Please try again.")
      }
    } catch (error) {
      console.error("Error:", error)
      alert("Failed to connect Stripe. Please check your connection and try again.")
    } finally {
      setConnectingStripe(false)
    }
  }

  const handleSaveOwnerAccount = async () => {
    if (isDemoSession) {
      setOwnerMessage({ type: "error", text: "Demo account is read-only." })
      return
    }

    const firstName = ownerAccount.firstName.trim()
    const lastName = ownerAccount.lastName.trim()
    const email = ownerAccount.email.trim().toLowerCase()

    if (!firstName || !lastName || !email) {
      setOwnerMessage({ type: "error", text: "First name, last name, and email are required" })
      return
    }

    setSavingOwner(true)
    setOwnerMessage(null)

    try {
      const res = await fetch("/api/studio/settings/owner", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ firstName, lastName, email }),
      })
      const data = await res.json().catch(() => null)

      if (!res.ok || !data?.owner) {
        setOwnerMessage({ type: "error", text: data?.error || "Failed to save owner account" })
        return
      }

      setOwnerAccount(data.owner)
      await updateSession({
        user: {
          firstName: data.owner.firstName,
          lastName: data.owner.lastName,
          email: data.owner.email,
        },
      })
      setOwnerMessage({ type: "success", text: "Owner account saved" })
    } catch (error) {
      console.error("Error saving owner account:", error)
      setOwnerMessage({ type: "error", text: "Failed to save owner account" })
    } finally {
      setSavingOwner(false)
    }
  }

  const handleSendClientAccountSetup = async () => {
    if (isDemoSession) {
      setClientAccountSetupMessage({ type: "error", text: "Demo account is read-only." })
      return
    }

    if (!selectedClientAccountSetupClient) {
      setClientAccountSetupMessage({ type: "error", text: "Select the client profile first" })
      return
    }

    const email = clientAccountSetupEmail.trim().toLowerCase()
    if (!email) {
      setClientAccountSetupMessage({ type: "error", text: "Enter the email address to send the setup link to" })
      return
    }

    setSendingClientAccountSetup(true)
    setClientAccountSetupMessage(null)

    try {
      const res = await fetch("/api/studio/clients/account-setup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clientId: selectedClientAccountSetupClient.id, email }),
      })
      const data = await res.json().catch(() => null)

      if (!res.ok) {
        setClientAccountSetupMessage({ type: "error", text: data?.error || "Failed to send setup email" })
        return
      }

      setClientAccountSetupMessage({
        type: "success",
        text: data?.client?.emailUpdated
          ? `Updated ${data.client.name || "client"} to ${data.client.email} and sent the setup link.`
          : `Setup email sent to ${data?.client?.email || email}.`,
      })
      if (data?.client?.email) {
        setSelectedClientAccountSetupClient((current) =>
          current && current.id === selectedClientAccountSetupClient.id
            ? { ...current, email: data.client.email }
            : current
        )
      }
      setClientAccountSetupEmail("")
      setClientAccountSetupSearch("")
      setClientAccountSetupSearchResults([])
      setSelectedClientAccountSetupClient(null)
      await fetchClientAccountSetupClients()
    } catch (error) {
      console.error("Error sending client account setup:", error)
      setClientAccountSetupMessage({ type: "error", text: "Failed to send setup email" })
    } finally {
      setSendingClientAccountSetup(false)
    }
  }

  const saveStudioSettings = async (targetStudio: StudioSettings, successText = "Studio settings saved") => {
    if (isDemoSession) {
      setSaveMessage({ type: "error", text: "Demo account is read-only." })
      return
    }

    setSavingStudio(true)
    setSaveMessage(null)

    try {
      const res = await fetch("/api/studio/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: targetStudio.name,
          primaryColor: targetStudio.primaryColor,
          logoUrl: targetStudio.logoUrl,
          logoScale: targetStudio.logoScale,
          currency: targetStudio.currency,
          requiresClassSwapApproval: targetStudio.requiresClassSwapApproval,
          invoicesEnabled: targetStudio.invoicesEnabled,
          employeesEnabled: targetStudio.employeesEnabled,
          timeOffEnabled: targetStudio.timeOffEnabled,
          teacherInboxEnabled: targetStudio.teacherInboxEnabled,
          teacherReportsEnabled: targetStudio.teacherReportsEnabled,
          nonRefundableCancellationHours: targetStudio.nonRefundableCancellationHours,
          country: targetStudio.country,
          timezone: targetStudio.timezone,
          typography: targetStudio.typography,
          appConfig: {
            ...targetStudio.app,
            featureVisibilityConfig: targetStudio.featureVisibility,
            bookingFlowConfig: targetStudio.bookingFlow,
          },
          timeOffPolicy: targetStudio.timeOffPolicy,
        }),
      })

      if (!res.ok) {
        const data = await res.json().catch(() => null)
        setSaveMessage({ type: "error", text: data?.error || "Failed to save settings" })
        return
      }

      const data = await res.json()
      setStudio((prev) => prev ? ({
        ...prev,
        name: data.name,
        primaryColor: data.primaryColor || "#e3120b",
        logoUrl: typeof data.logoUrl === "string" ? data.logoUrl : null,
        logoScale: typeof data.logoScale === "number" ? data.logoScale : prev.logoScale,
        currency: CURRENCY_OPTIONS.includes((data.stripeCurrency || "usd").toLowerCase())
          ? (data.stripeCurrency || "usd").toLowerCase()
          : "usd",
        requiresClassSwapApproval: data.requiresClassSwapApproval !== false,
        invoicesEnabled: data.invoicesEnabled !== false,
        employeesEnabled: data.employeesEnabled === true,
        timeOffEnabled: data.timeOffEnabled !== false,
        teacherInboxEnabled: data.teacherInboxEnabled !== false,
        teacherReportsEnabled: data.teacherReportsEnabled !== false,
        featureVisibility: resolveStudioFeatureVisibilityConfig(
          data.appConfig?.featureVisibilityConfig ?? prev.featureVisibility ?? DEFAULT_STUDIO_FEATURE_VISIBILITY
        ),
        nonRefundableCancellationHours: Number(data.nonRefundableCancellationHours ?? prev.nonRefundableCancellationHours),
        country: COUNTRY_OPTIONS.includes(data.country) ? data.country : "IE",
        timezone: String(data.timezone || prev.timezone || "Europe/Dublin"),
        typography: {
          displayFontKey: isEmbedFontKey(data.brandingFoundation?.typography?.displayFontKey)
            ? data.brandingFoundation.typography.displayFontKey
            : prev.typography.displayFontKey,
          bodyFontKey: isEmbedFontKey(data.brandingFoundation?.typography?.bodyFontKey)
            ? data.brandingFoundation.typography.bodyFontKey
            : prev.typography.bodyFontKey,
        },
        app: {
          appDisplayName: String(data.brandingFoundation?.app?.appDisplayName || prev.app.appDisplayName),
          supportEmail: String(data.brandingFoundation?.app?.supportEmail || ""),
          supportUrl: String(data.brandingFoundation?.app?.supportUrl || ""),
          privacyPolicyUrl: String(data.brandingFoundation?.app?.privacyPolicyUrl || ""),
          termsUrl: String(data.brandingFoundation?.app?.termsUrl || ""),
          appStoreSubtitle: String(data.brandingFoundation?.app?.appStoreSubtitle || ""),
          expoProjectId: String(data.brandingFoundation?.app?.expoProjectId || ""),
          iconUrl: String(data.brandingFoundation?.app?.iconUrl || ""),
          splashImageUrl: String(data.brandingFoundation?.app?.splashImageUrl || ""),
          splashBackgroundColor: String(data.brandingFoundation?.app?.splashBackgroundColor || "#f9f9f9"),
          iosBundleIdentifier: String(data.brandingFoundation?.app?.iosBundleIdentifier || prev.app.iosBundleIdentifier),
          androidPackageName: String(data.brandingFoundation?.app?.androidPackageName || prev.app.androidPackageName),
          waitlistEmailEnabled: data.brandingFoundation?.app?.waitlistEmailEnabled !== false,
          waitlistSmsEnabled: data.brandingFoundation?.app?.waitlistSmsEnabled === true,
          waitlistChatEnabled: data.brandingFoundation?.app?.waitlistChatEnabled === true,
          reviewAutoPublishMinRating: Number(data.brandingFoundation?.app?.reviewAutoPublishMinRating ?? prev.app.reviewAutoPublishMinRating ?? 5),
          teacherClassFlowContributionEnabled:
            data.appConfig?.teacherClassFlowContributionEnabled ?? prev.app.teacherClassFlowContributionEnabled,
        },
        bookingFlow: parseStudioBookingFlowConfig(
          data.appConfig?.bookingFlowConfig ?? prev.bookingFlow
        ),
        timeOffPolicy: {
          annualLeaveWeeks: Number(data.timeOffPolicy?.annualLeaveWeeks ?? prev.timeOffPolicy.annualLeaveWeeks),
          paidSickDaysPerYear: Number(data.timeOffPolicy?.paidSickDaysPerYear ?? prev.timeOffPolicy.paidSickDaysPerYear),
          workingDaysPerWeek: Number(data.timeOffPolicy?.workingDaysPerWeek ?? prev.timeOffPolicy.workingDaysPerWeek),
        },
      }) : prev)
      setSaveMessage({ type: "success", text: successText })
    } catch (error) {
      console.error("Error saving studio settings:", error)
      setSaveMessage({ type: "error", text: "Failed to save settings" })
    } finally {
      setSavingStudio(false)
    }
  }

  const handleSaveStudioSettings = async () => {
    if (!studio) return
    await saveStudioSettings(studio)
  }

  const updateStudioAndSave = (
    updater: (current: StudioSettings) => StudioSettings,
    successText = "Module settings saved"
  ) => {
    if (!studio) return
    const next = updater(studio)
    setStudio(next)
    void saveStudioSettings(next, successText)
  }

  const handleLogoUpload = async (file: File | null) => {
    if (!file) return
    if (isDemoSession) {
      setSaveMessage({ type: "error", text: "Demo account is read-only." })
      return
    }
    if (!file.type.startsWith("image/")) {
      setSaveMessage({ type: "error", text: "Logo must be an image file" })
      return
    }

    setUploadingLogo(true)
    setSaveMessage(null)

    try {
      const formData = new FormData()
      formData.append("file", file)
      formData.append("folder", "studio-logos")

      const res = await fetch("/api/upload", {
        method: "POST",
        body: formData,
      })

      const data = await res.json().catch(() => null)

      if (!res.ok || !data?.url) {
        setSaveMessage({ type: "error", text: data?.error || "Failed to upload logo" })
        return
      }

      setStudio((prev) => (prev ? { ...prev, logoUrl: data.url } : prev))
      setSaveMessage({ type: "success", text: "Logo uploaded. Click Save Changes to publish it." })
    } catch (error) {
      console.error("Error uploading logo:", error)
      setSaveMessage({ type: "error", text: "Failed to upload logo" })
    } finally {
      setUploadingLogo(false)
    }
  }

  const handleAppAssetUpload = async (
    file: File | null,
    target: "iconUrl" | "splashImageUrl",
    successMessage: string
  ) => {
    if (!file) return
    if (isDemoSession) {
      setSaveMessage({ type: "error", text: "Demo account is read-only." })
      return
    }
    if (!file.type.startsWith("image/")) {
      setSaveMessage({ type: "error", text: "Asset must be an image file" })
      return
    }

    setUploadingLogo(true)
    setSaveMessage(null)

    try {
      const formData = new FormData()
      formData.append("file", file)
      formData.append("folder", `app-branding/${target === "iconUrl" ? "icons" : "splash"}`)

      const res = await fetch("/api/upload", {
        method: "POST",
        body: formData,
      })

      const data = await res.json().catch(() => null)
      if (!res.ok || !data?.url) {
        setSaveMessage({ type: "error", text: data?.error || "Failed to upload asset" })
        return
      }

      setStudio((prev) =>
        prev
          ? {
              ...prev,
              app: {
                ...prev.app,
                [target]: data.url,
              },
            }
          : prev
      )
      setSaveMessage({ type: "success", text: successMessage })
    } catch (error) {
      console.error("Error uploading app asset:", error)
      setSaveMessage({ type: "error", text: "Failed to upload asset" })
    } finally {
      setUploadingLogo(false)
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-violet-600" />
      </div>
    )
  }

  const bookingEmbedCode = studio?.subdomain
    ? `<iframe id="sf-booking-embed-${studio.subdomain}" src="${baseUrl}/${studio.subdomain}/embed${embedFont !== "inter" ? `?font=${encodeURIComponent(embedFont)}` : ""}" width="100%" style="display:block;width:100%;height:1200px;min-height:1200px;border:0 !important;outline:0 !important;box-shadow:none !important;border-radius:0 !important;background:transparent !important;overflow:hidden;" frameborder="0" scrolling="no" loading="eager" fetchpriority="high" allow="payment" allowtransparency="true"></iframe>
<script>
(function () {
  var iframe = document.getElementById("sf-booking-embed-${studio.subdomain}");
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
  setFrameHeight(1200);
  clearFrameChrome();
  window.addEventListener("message", function (event) {
    var data = event.data;
    if (!data || data.type !== "sf-booking-embed-resize") return;
    var height = Math.max(900, Number(data.height) || 0);
    setFrameHeight(height);
    clearFrameChrome();
  });
})();
</script>`
    : (loading ? "Loading..." : "Please log out and log back in to refresh your session")

  const authEmbedCode = studio?.subdomain
    ? `<iframe id="sf-account-embed-${studio.subdomain}" src="${baseUrl}/${studio.subdomain}/embed/account${embedFont !== "inter" ? `?font=${encodeURIComponent(embedFont)}` : ""}" width="100%" style="display:block;width:100%;height:980px;min-height:980px;border:0 !important;outline:0 !important;box-shadow:none !important;border-radius:0 !important;background:transparent !important;overflow:hidden;" frameborder="0" scrolling="no" loading="eager" fetchpriority="high" allow="payment" allowtransparency="true"></iframe>
<script>
(function () {
  var iframe = document.getElementById("sf-account-embed-${studio.subdomain}");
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
  setFrameHeight(980);
  clearFrameChrome();
  window.addEventListener("message", function (event) {
    var data = event.data;
    if (!data || data.type !== "sf-booking-embed-resize") return;
    var height = Math.max(760, Number(data.height) || 0);
    setFrameHeight(height);
    clearFrameChrome();
  });
})();
</script>`
    : (loading ? "Loading..." : "Please log out and log back in to refresh your session")

  const brandingPreviewHeight = Math.round(32 + (((studio?.logoScale ?? 100) - 50) / 150) * 64)
  const activeStripeAccounts = multiStripe?.accounts.filter((account) => account.status !== "DISABLED" && !account.disabledAt) || []
  const disabledStripeAccounts = multiStripe?.accounts.filter((account) => account.status === "DISABLED" || account.disabledAt) || []
  const activeLocations = locations.filter((location) => location.isActive !== false)
  const multiStripeAllowed =
    multiStripe?.multiStripeAccountsAllowed === true ||
    activeStripeAccounts.length > 0 ||
    activeLocations.length > 1

  return (
    <div className="px-3 py-4 sm:px-4 sm:py-5 lg:p-8 bg-gray-50/50 min-h-screen">
      {/* Header */}
      <div className="mb-8">
        <h1 className="text-2xl font-bold text-gray-900">Settings</h1>
        <p className="text-gray-500 mt-1">Manage your studio settings</p>
      </div>

      {/* Success/Refresh message from Stripe */}
      {stripeParam === "success" && (
        <div className="max-w-2xl mb-6 p-4 bg-emerald-50 border border-emerald-200 rounded-lg flex items-center gap-3">
          <CheckCircle className="h-5 w-5 text-emerald-600" />
          <p className="text-emerald-800">Stripe account connected successfully! You can now accept payments.</p>
        </div>
      )}

      <div className="max-w-3xl space-y-6">
        {isDemoSession && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
            Demo mode is read-only. Payment and settings writes are disabled, but the brand color preview is local to
            this browser and resets whenever someone enters the demo again.
          </div>
        )}
        <Card className="border-violet-200 bg-violet-50/50 shadow-sm">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-lg">
              <CreditCard className="h-5 w-5 text-violet-600" />
              Payment processors and location routing
            </CardTitle>
            <CardDescription>
              Add studio-owned accounts for supported processors, rotate credentials, switch providers, and route each location without an app update.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Link href="/studio/settings/payment-providers">
              <Button className="bg-violet-600 hover:bg-violet-700">
                Manage payment processors
                <ChevronRight className="ml-2 h-4 w-4" />
              </Button>
            </Link>
          </CardContent>
        </Card>
        {/* Stripe Payments */}
        <Card className="border-0 shadow-sm">
          <CardHeader className="pb-4">
            <CardTitle className="text-lg flex items-center gap-2">
              <CreditCard className="h-5 w-5 text-gray-400" />
              {multiStripeAllowed ? "Default Stripe Account" : "Payments"}
              {multiStripeAllowed && <Badge variant="outline">Fallback only</Badge>}
            </CardTitle>
            <CardDescription>
              {multiStripeAllowed
                ? "Optional legacy fallback account. Location-specific Stripe accounts below control live booking payments."
                : "Connect your Stripe account to accept payments from clients"}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {multiStripeAllowed && (
              <div className="rounded-lg border border-blue-100 bg-blue-50 p-3 text-sm text-blue-800">
                For multi-location studios, create and manage payment routing in Location Stripe Accounts. Disconnecting
                this fallback account does not remove Donegal, Enniskillen, or other location-specific accounts.
              </div>
            )}
            {stripeLoading ? (
              <div className="flex items-center gap-2 text-gray-500">
                <Loader2 className="h-4 w-4 animate-spin" />
                Checking Stripe status...
              </div>
            ) : stripeStatus?.connected ? (
              <div className="space-y-4">
                {/* Connected Status */}
                <div className="p-4 bg-gray-50 rounded-lg space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <div className="w-10 h-10 bg-violet-100 rounded-lg flex items-center justify-center">
                        <CreditCard className="h-5 w-5 text-violet-600" />
                      </div>
                      <div>
                        <p className="font-medium text-gray-900">
                          {stripeStatus.businessName || "Stripe Account"}
                        </p>
                        <p className="text-sm text-gray-500">{stripeStatus.email}</p>
                      </div>
                    </div>
                    {stripeStatus.onboardingComplete ? (
                      <Badge className="bg-emerald-100 text-emerald-700">
                        <CheckCircle className="h-3 w-3 mr-1" />
                        Active
                      </Badge>
                    ) : (
                      <Badge className="bg-amber-100 text-amber-700">
                        <AlertCircle className="h-3 w-3 mr-1" />
                        Incomplete
                      </Badge>
                    )}
                  </div>

                  {/* Status details */}
                  <div className="grid grid-cols-1 gap-3 pt-3 border-t sm:grid-cols-2">
                    <div className="flex items-center gap-2">
                      {stripeStatus.chargesEnabled ? (
                        <CheckCircle className="h-4 w-4 text-emerald-500" />
                      ) : (
                        <XCircle className="h-4 w-4 text-gray-300" />
                      )}
                      <span className="text-sm text-gray-600">Accept Payments</span>
                    </div>
                    <div className="flex items-center gap-2">
                      {stripeStatus.payoutsEnabled ? (
                        <CheckCircle className="h-4 w-4 text-emerald-500" />
                      ) : (
                        <XCircle className="h-4 w-4 text-gray-300" />
                      )}
                      <span className="text-sm text-gray-600">Receive Payouts</span>
                    </div>
                    <div className="flex items-center gap-2">
                      {stripeStatus.detailsSubmitted ? (
                        <CheckCircle className="h-4 w-4 text-emerald-500" />
                      ) : (
                        <XCircle className="h-4 w-4 text-gray-300" />
                      )}
                      <span className="text-sm text-gray-600">Details Submitted</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm text-gray-600">
                        Currency: <span className="font-medium uppercase">{stripeStatus.currency || "USD"}</span>
                      </span>
                    </div>
                  </div>
                </div>

                {/* Actions */}
                <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                  {!stripeStatus.onboardingComplete && (
                    <Button 
                      onClick={handleContinueOnboarding}
                      disabled={connectingStripe || isDemoSession}
                      className="w-full bg-violet-600 hover:bg-violet-700 sm:w-auto"
                    >
                      {connectingStripe ? (
                        <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                      ) : (
                        <ExternalLink className="h-4 w-4 mr-2" />
                      )}
                      Complete Setup
                    </Button>
                  )}
                  <Button variant="outline" onClick={fetchStripeStatus} className="w-full sm:w-auto">
                    <RefreshCw className="h-4 w-4 mr-2" />
                    Refresh Status
                  </Button>
                  <a 
                    href="https://dashboard.stripe.com" 
                    target="_blank" 
                    rel="noopener noreferrer"
                  >
                    <Button variant="outline" className="w-full sm:w-auto">
                      <ExternalLink className="h-4 w-4 mr-2" />
                      Stripe Dashboard
                    </Button>
                  </a>
                </div>

                {/* Disconnect option */}
                <div className="pt-4 border-t">
                  <button 
                    onClick={handleDisconnectStripe}
                    disabled={isDemoSession}
                    className="text-sm text-red-600 hover:text-red-700"
                  >
                    {multiStripeAllowed ? "Disconnect Default Account" : "Disconnect Stripe Account"}
                  </button>
                  {multiStripeAllowed && (
                    <p className="mt-2 text-xs text-gray-500">
                      This only clears the optional fallback connection. Use Disable on a location account below to stop
                      routing payments to that connected account.
                    </p>
                  )}
                </div>
              </div>
            ) : stripeStatus?.configured === false ? (
              <div className="space-y-4">
                {/* Stripe not configured on platform */}
                <div className="p-6 bg-amber-50 rounded-lg border border-amber-200">
                  <div className="flex items-start gap-3">
                    <AlertCircle className="h-5 w-5 text-amber-600 mt-0.5" />
                    <div>
                      <h3 className="font-medium text-amber-900 mb-1">Stripe Not Configured</h3>
                      <p className="text-sm text-amber-700">
                        The payment system hasn&apos;t been set up yet. Please contact your platform administrator 
                        to configure Stripe payments.
                      </p>
                      <p className="text-xs text-amber-600 mt-2">
                        Admin: Add <code className="bg-amber-100 px-1 rounded">STRIPE_SECRET_KEY</code> to the environment variables.
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                {/* Not connected */}
                {multiStripeAllowed ? (
                  <div className="p-6 bg-gray-50 rounded-lg">
                    <h3 className="font-medium text-gray-900 mb-2">No default fallback connected</h3>
                    <p className="text-sm text-gray-500">
                      This is fine for multi-location studios. Add connected accounts in Location Stripe Accounts below,
                      then assign each one to the correct location and currency.
                    </p>
                  </div>
                ) : (
                  <div className="p-6 bg-gray-50 rounded-lg text-center">
                    <div className="w-16 h-16 bg-gray-100 rounded-full flex items-center justify-center mx-auto mb-4">
                      <CreditCard className="h-8 w-8 text-gray-400" />
                    </div>
                    <h3 className="font-medium text-gray-900 mb-2">Accept Payments Online</h3>
                    <p className="text-sm text-gray-500 mb-4 max-w-md mx-auto">
                      Connect your Stripe account to start accepting credit card payments from your clients.
                      Payments go directly to your bank account.
                    </p>
                    <Button
                      onClick={handleConnectStripe}
                      disabled={connectingStripe || isDemoSession}
                      className="bg-violet-600 hover:bg-violet-700"
                    >
                      {connectingStripe ? (
                        <>
                          <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                          Connecting...
                        </>
                      ) : (
                        <>
                          <CreditCard className="h-4 w-4 mr-2" />
                          Connect with Stripe
                        </>
                      )}
                    </Button>
                  </div>
                )}

                {/* Info */}
                <div className="p-4 bg-blue-50 rounded-lg border border-blue-100">
                  <p className="text-sm text-blue-800">
                    <strong>Why Stripe?</strong> Stripe is a secure payment platform used by millions of businesses. 
                    Your clients&apos; payment information is handled securely by Stripe, never stored on our servers.
                  </p>
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        {multiStripeAllowed && (
          <Card className="border-0 shadow-sm">
            <CardHeader className="pb-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div>
                  <CardTitle className="text-lg flex items-center gap-2">
                    <CreditCard className="h-5 w-5 text-gray-400" />
                    Location Stripe Accounts
                    <Badge className="bg-emerald-100 text-emerald-700">Active routing</Badge>
                  </CardTitle>
                  <CardDescription>
                    Use this for multi-location and multi-currency payments. Class bookings route by selected location first.
                  </CardDescription>
                </div>
                <Button variant="outline" onClick={fetchMultiStripeAccounts} disabled={multiStripeLoading}>
                  {multiStripeLoading ? (
                    <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  ) : (
                    <RefreshCw className="h-4 w-4 mr-2" />
                  )}
                  Refresh
                </Button>
              </div>
            </CardHeader>
            <CardContent className="space-y-5">
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-lg border border-gray-200 bg-white p-3">
                  <p className="text-xs font-medium uppercase text-gray-500">Active accounts</p>
                  <p className="mt-1 text-xl font-semibold text-gray-900">{activeStripeAccounts.length}</p>
                </div>
                <div className="rounded-lg border border-gray-200 bg-white p-3">
                  <p className="text-xs font-medium uppercase text-gray-500">Routing</p>
                  <p className="mt-1 text-sm font-medium text-gray-900">
                    {multiStripe?.multiStripeAccountsEnabled ? "Location/currency active" : "Primary fallback"}
                  </p>
                </div>
                <div className="rounded-lg border border-gray-200 bg-white p-3">
                  <p className="text-xs font-medium uppercase text-gray-500">Disabled hidden</p>
                  <p className="mt-1 text-xl font-semibold text-gray-900">
                    {disabledStripeAccounts.length}
                  </p>
                </div>
              </div>

              <div className="rounded-lg border border-emerald-100 bg-emerald-50 p-3 text-sm text-emerald-800">
                For Reformed-style setups, create one account per payout entity: Donegal Town as IE/EUR and
                Enniskillen as GB/GBP. The Default fallback switch is only used when no location or currency match exists.
              </div>

              <div className="rounded-lg border border-gray-200 bg-gray-50 p-4">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-2 sm:col-span-2">
                    <Label htmlFor="new-stripe-label">Account Label</Label>
                    <Input
                      id="new-stripe-label"
                      value={newStripeAccount.label}
                      placeholder="Northern Ireland GBP"
                      onChange={(event) =>
                        setNewStripeAccount((prev) => ({ ...prev, label: event.target.value }))
                      }
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>Location</Label>
                    <Select
                      value={newStripeAccount.locationId}
                      onValueChange={(value) =>
                        setNewStripeAccount((prev) => ({ ...prev, locationId: value }))
                      }
                    >
                      <SelectTrigger>
                        <SelectValue placeholder="Select location" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__default">Default studio account</SelectItem>
                        {locations.map((location) => (
                          <SelectItem key={location.id} value={location.id}>
                            {location.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label>Currency</Label>
                    <Select
                      value={newStripeAccount.currency}
                      onValueChange={(value) => {
                        if (!CURRENCY_OPTIONS.includes(value as CurrencyCode)) return
                        setNewStripeAccount((prev) => ({ ...prev, currency: value as CurrencyCode }))
                      }}
                    >
                      <SelectTrigger>
                        <SelectValue placeholder="Currency" />
                      </SelectTrigger>
                      <SelectContent>
                        {CURRENCY_OPTIONS.map((option) => (
                          <SelectItem key={option} value={option}>
                            {option.toUpperCase()}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2 sm:col-span-2">
                    <Label>Stripe Country</Label>
                    <Select
                      value={newStripeAccount.country}
                      onValueChange={(value) =>
                        setNewStripeAccount((prev) => ({ ...prev, country: value }))
                      }
                    >
                      <SelectTrigger>
                        <SelectValue placeholder="Stripe country" />
                      </SelectTrigger>
                      <SelectContent>
                        {STRIPE_COUNTRY_OPTIONS.map((option) => (
                          <SelectItem key={option} value={option}>
                            {option}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <p className="text-xs text-gray-500">
                      Use GB for UK/Northern Ireland Stripe accounts and IE for Ireland accounts.
                    </p>
                  </div>
                  <div className="flex items-start justify-between gap-3 rounded-lg border border-gray-200 bg-white p-3 sm:col-span-2">
                    <div>
                      <Label htmlFor="new-stripe-default">Default fallback</Label>
                      <p className="mt-1 text-xs text-gray-500">
                        Use this account when no location or currency-specific account matches.
                      </p>
                    </div>
                    <Switch
                      id="new-stripe-default"
                      checked={newStripeAccount.isDefault}
                      onCheckedChange={(checked) =>
                        setNewStripeAccount((prev) => ({ ...prev, isDefault: checked }))
                      }
                    />
                  </div>
                  <div className="flex items-start justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 p-3 sm:col-span-2">
                    <div>
                      <Label htmlFor="new-stripe-create-now">Create in Stripe now</Label>
                      <p className="mt-1 text-xs text-amber-800">
                        Leave this off to save the location/currency settings only. Turn it on when Stripe Connect is ready.
                      </p>
                    </div>
                    <Switch
                      id="new-stripe-create-now"
                      checked={createStripeImmediately}
                      onCheckedChange={setCreateStripeImmediately}
                    />
                  </div>
                </div>
                <Button
                  type="button"
                  onClick={handleCreateStripeAccount}
                  disabled={creatingStripeAccount || isDemoSession}
                  className="mt-4 bg-violet-600 hover:bg-violet-700"
                >
                  {creatingStripeAccount ? (
                    <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  ) : (
                    <Plus className="h-4 w-4 mr-2" />
                  )}
                  {createStripeImmediately ? "Add Stripe Account" : "Save Draft Account"}
                </Button>
                {stripeAccountMessage && (
                  <div
                    className={`mt-3 rounded-lg border px-3 py-2 text-sm ${
                      stripeAccountMessage.type === "success"
                        ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                        : "border-red-200 bg-red-50 text-red-700"
                    }`}
                  >
                    {stripeAccountMessage.text}
                  </div>
                )}
              </div>

              <div className="space-y-3">
                {multiStripeLoading ? (
                  <div className="flex items-center gap-2 rounded-lg bg-gray-50 p-4 text-sm text-gray-500">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Loading Stripe accounts...
                  </div>
                ) : activeStripeAccounts.length === 0 ? (
                  <div className="rounded-lg bg-amber-50 p-4 text-sm text-amber-800">
                    No active location-specific accounts are configured yet. Add the first account above, then complete
                    Stripe setup. Disabled or disconnected accounts are hidden from this list.
                  </div>
                ) : (
                  activeStripeAccounts.map((account) => {
                    const draft = stripeAccountDrafts[account.id]
                    const isSaving = savingStripeAccountId === account.id
                    return (
                      <div key={account.id} className="rounded-lg border border-gray-200 bg-white p-4">
                        <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <p className="font-medium text-gray-900">{account.label}</p>
                              {account.isDefault && <Badge className="bg-violet-100 text-violet-700">Default</Badge>}
                              {account.isDraft && <Badge className="bg-slate-100 text-slate-700">Draft</Badge>}
                              <Badge className={account.chargesEnabled ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-700"}>
                                {account.chargesEnabled ? "Charge-ready" : account.status.toLowerCase()}
                              </Badge>
                            </div>
                            <p className="mt-1 text-xs text-gray-500">
                              {locationNameById(account.locationId)} · {account.currency.toUpperCase()} ·{" "}
                              {account.isDraft ? "not connected yet" : `acct_...${account.stripeAccountId.slice(-4)}`}
                            </p>
                          </div>
                          <div className="flex flex-col gap-2 sm:flex-row">
                            {!account.onboardingComplete && (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => handleContinueStripeAccountOnboarding(account.id)}
                                disabled={isSaving || isDemoSession}
                              >
                                {isSaving ? (
                                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                                ) : (
                                  <ExternalLink className="h-4 w-4 mr-2" />
                                )}
                                Continue Setup
                              </Button>
                            )}
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => handleDisableStripeAccount(account)}
                              disabled={isSaving || isDemoSession}
                              className="text-red-600 hover:text-red-700"
                            >
                              <Trash2 className="h-4 w-4 mr-2" />
                              {account.isDraft ? "Delete Draft" : "Disable"}
                            </Button>
                          </div>
                        </div>

                        <div className="grid gap-3 sm:grid-cols-2">
                          <div className="space-y-2 sm:col-span-2">
                            <Label>Label</Label>
                            <Input
                              value={draft?.label || ""}
                              onChange={(event) =>
                                updateStripeAccountDraft(account.id, { label: event.target.value })
                              }
                            />
                          </div>
                          <div className="space-y-2">
                            <Label>Location</Label>
                            <Select
                              value={draft?.locationId || "__default"}
                              onValueChange={(value) =>
                                updateStripeAccountDraft(account.id, { locationId: value })
                              }
                            >
                              <SelectTrigger>
                                <SelectValue placeholder="Select location" />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="__default">Default studio account</SelectItem>
                                {locations.map((location) => (
                                  <SelectItem key={location.id} value={location.id}>
                                    {location.name}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                          <div className="space-y-2">
                            <Label>Currency</Label>
                            <Select
                              value={draft?.currency || "usd"}
                              onValueChange={(value) => {
                                if (!CURRENCY_OPTIONS.includes(value as CurrencyCode)) return
                                updateStripeAccountDraft(account.id, { currency: value as CurrencyCode })
                              }}
                            >
                              <SelectTrigger>
                                <SelectValue placeholder="Currency" />
                              </SelectTrigger>
                              <SelectContent>
                                {CURRENCY_OPTIONS.map((option) => (
                                  <SelectItem key={option} value={option}>
                                    {option.toUpperCase()}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                          <div className="flex items-start justify-between gap-3 rounded-lg border border-gray-200 bg-gray-50 p-3 sm:col-span-2">
                            <div>
                              <Label>Default fallback</Label>
                              <p className="mt-1 text-xs text-gray-500">
                                Only one account can be the fallback at a time.
                              </p>
                            </div>
                            <Switch
                              checked={draft?.isDefault || false}
                              onCheckedChange={(checked) =>
                                updateStripeAccountDraft(account.id, { isDefault: checked })
                              }
                            />
                          </div>
                        </div>

                        <Button
                          type="button"
                          onClick={() => handleSaveStripeAccount(account.id)}
                          disabled={isSaving || isDemoSession}
                          className="mt-4 bg-violet-600 hover:bg-violet-700"
                        >
                          {isSaving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                          Save Account
                        </Button>
                      </div>
                    )
                  })
                )}
              </div>
            </CardContent>
          </Card>
        )}

        {/* Modules */}
        <Card className="border-0 shadow-sm">
          <CardHeader className="pb-4">
            <CardTitle className="text-lg flex items-center gap-2">
              <Settings className="h-5 w-5 text-gray-400" />
              Modules
            </CardTitle>
            <CardDescription>Configure workforce modules and country policy defaults.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="rounded-lg border border-gray-200 bg-white p-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <Label htmlFor="invoices-enabled">Enable Invoices</Label>
                  <p className="mt-1 text-xs text-gray-500">
                    Show teacher contractor invoices and related review/payment flows.
                  </p>
                </div>
                <Switch
                  id="invoices-enabled"
                  checked={studio?.invoicesEnabled ?? true}
                  onCheckedChange={(checked) =>
                    updateStudioAndSave((current) => ({ ...current, invoicesEnabled: checked }))
                  }
                />
              </div>
            </div>

            <div className="rounded-lg border border-gray-200 bg-white p-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <Label htmlFor="employees-enabled">Enable Employees</Label>
                  <p className="mt-1 text-xs text-gray-500">
                    Enable Employees workspace and payroll features for staff.
                  </p>
                </div>
                <Switch
                  id="employees-enabled"
                  checked={studio?.employeesEnabled ?? false}
                  onCheckedChange={(checked) =>
                    updateStudioAndSave((current) => ({ ...current, employeesEnabled: checked }))
                  }
                />
              </div>
            </div>

            <div className="rounded-lg border border-gray-200 bg-white p-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <Label htmlFor="timeoff-enabled">Enable Time Off</Label>
                  <p className="mt-1 text-xs text-gray-500">
                    Enable Time Off requests/approvals for teachers (employees and contractors).
                  </p>
                </div>
                <Switch
                  id="timeoff-enabled"
                  checked={studio?.timeOffEnabled ?? true}
                  onCheckedChange={(checked) =>
                    updateStudioAndSave((current) => ({ ...current, timeOffEnabled: checked }))
                  }
                />
              </div>
            </div>

            <div className="rounded-lg border border-gray-200 bg-white p-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <Label htmlFor="teacher-inbox-enabled">Enable Teacher Inbox</Label>
                  <p className="mt-1 text-xs text-gray-500">
                    Show the shared inbox workspace for teachers in their portal.
                  </p>
                </div>
                <Switch
                  id="teacher-inbox-enabled"
                  checked={studio?.teacherInboxEnabled ?? true}
                  onCheckedChange={(checked) =>
                    updateStudioAndSave((current) => ({ ...current, teacherInboxEnabled: checked }))
                  }
                />
              </div>
            </div>

            <div className="rounded-lg border border-gray-200 bg-white p-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <Label htmlFor="teacher-reports-enabled">Enable Teacher Reports</Label>
                  <p className="mt-1 text-xs text-gray-500">
                    Show the reports workspace and reporting shortcut on teacher dashboards.
                  </p>
                </div>
                <Switch
                  id="teacher-reports-enabled"
                  checked={studio?.teacherReportsEnabled ?? true}
                  onCheckedChange={(checked) =>
                    updateStudioAndSave((current) => ({ ...current, teacherReportsEnabled: checked }))
                  }
                />
              </div>
            </div>

            <div className="rounded-lg border border-gray-200 bg-white p-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <Label htmlFor="teacher-leaderboards-enabled">Enable Teacher Leaderboards</Label>
                  <p className="mt-1 text-xs text-gray-500">
                    Show leaderboard navigation and leaderboard pages for teachers in their portal.
                  </p>
                </div>
                <Switch
                  id="teacher-leaderboards-enabled"
                  checked={studio?.featureVisibility.leaderboardsEnabled ?? true}
                  onCheckedChange={(checked) =>
                    updateStudioAndSave((current) => ({
                      ...current,
                      featureVisibility: {
                        ...current.featureVisibility,
                        leaderboardsEnabled: checked,
                      },
                    }))
                  }
                />
              </div>
            </div>

            <div className="rounded-lg border border-gray-200 bg-white p-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <Label htmlFor="teacher-class-flow-contributions">Allow Teachers To Edit Class Flows</Label>
                  <p className="mt-1 text-xs text-gray-500">
                    Give teachers the same category and content editing tools in class flows that studio owners have.
                  </p>
                </div>
                <Switch
                  id="teacher-class-flow-contributions"
                  checked={studio?.app.teacherClassFlowContributionEnabled ?? false}
                  onCheckedChange={(checked) =>
                    updateStudioAndSave((current) => ({
                      ...current,
                      app: {
                        ...current.app,
                        teacherClassFlowContributionEnabled: checked,
                      },
                    }))
                  }
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="non-refundable-cancellation-hours">Late-cancellation window (hours)</Label>
              <Input
                id="non-refundable-cancellation-hours"
                type="number"
                min={1}
                max={72}
                value={studio?.nonRefundableCancellationHours ?? 12}
                onChange={(event) =>
                  setStudio((prev) =>
                    prev
                      ? {
                          ...prev,
                          nonRefundableCancellationHours: Math.min(
                            72,
                            Math.max(1, Number(event.target.value || 12))
                          ),
                        }
                      : prev
                  )
                }
              />
              <p className="text-xs text-gray-500">
                Customer cancellations return a class credit rather than cash. Cancellations inside this window still count toward late-cancellation reporting.
              </p>
            </div>

            <div className="space-y-2">
              <Label htmlFor="country">Country</Label>
              <Select
                value={studio?.country || "IE"}
                onValueChange={(value) => {
                  if (!COUNTRY_OPTIONS.includes(value as CountryCode)) return
                  setStudio((prev) => (prev ? { ...prev, country: value as CountryCode } : prev))
                }}
              >
                <SelectTrigger id="country">
                  <SelectValue placeholder="Select country" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="IE">Ireland</SelectItem>
                  <SelectItem value="UK">United Kingdom</SelectItem>
                  <SelectItem value="US">United States</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="timezone">Studio Timezone</Label>
              <Select
                value={studio?.timezone || "Europe/Dublin"}
                onValueChange={(value) =>
                  setStudio((prev) => (prev ? { ...prev, timezone: value } : prev))
                }
              >
                <SelectTrigger id="timezone">
                  <SelectValue placeholder="Select timezone" />
                </SelectTrigger>
                <SelectContent>
                  {COMMON_TIMEZONE_OPTIONS.map((timeZone) => (
                    <SelectItem key={timeZone} value={timeZone}>
                      {timeZone}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-gray-500">
                Used as the default business timezone for campaigns, reports, and any classes without a location-specific timezone.
              </p>
            </div>

            {studio?.employeesEnabled && studio?.timeOffEnabled && (
              <div className="space-y-4 rounded-lg border border-gray-200 bg-gray-50 p-4">
                <p className="text-sm font-medium text-gray-900">Time Off Policy</p>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <div className="space-y-2">
                    <Label htmlFor="policy-working-days">Working Days / Week</Label>
                    <Input
                      id="policy-working-days"
                      type="number"
                      min={1}
                      max={7}
                      value={studio?.timeOffPolicy.workingDaysPerWeek ?? 5}
                      onChange={(e) =>
                        setStudio((prev) =>
                          prev
                            ? {
                                ...prev,
                                timeOffPolicy: {
                                  ...prev.timeOffPolicy,
                                  workingDaysPerWeek: Number(e.target.value || 5),
                                },
                              }
                            : prev
                        )
                      }
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="policy-annual-weeks">Annual Leave (Weeks)</Label>
                    <Input
                      id="policy-annual-weeks"
                      type="number"
                      min={0}
                      max={12}
                      step={0.5}
                      value={studio?.timeOffPolicy.annualLeaveWeeks ?? 4}
                      onChange={(e) =>
                        setStudio((prev) =>
                          prev
                            ? {
                                ...prev,
                                timeOffPolicy: {
                                  ...prev.timeOffPolicy,
                                  annualLeaveWeeks: Number(e.target.value || 0),
                                },
                              }
                            : prev
                        )
                      }
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="policy-sick-days">Paid Sick Days / Year</Label>
                    <Input
                      id="policy-sick-days"
                      type="number"
                      min={0}
                      max={365}
                      value={studio?.timeOffPolicy.paidSickDaysPerYear ?? 5}
                      onChange={(e) =>
                        setStudio((prev) =>
                          prev
                            ? {
                                ...prev,
                                timeOffPolicy: {
                                  ...prev.timeOffPolicy,
                                  paidSickDaysPerYear: Number(e.target.value || 0),
                                },
                              }
                            : prev
                        )
                      }
                    />
                  </div>
                </div>
              </div>
            )}

            <Button onClick={handleSaveStudioSettings} disabled={savingStudio || isDemoSession} className="bg-violet-600 hover:bg-violet-700">
              {savingStudio && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              Save Changes
            </Button>
          </CardContent>
        </Card>

        {/* Owner Account */}
        <Card className="border-0 shadow-sm">
          <CardHeader className="pb-4">
            <CardTitle className="text-lg flex items-center gap-2">
              <Settings className="h-5 w-5 text-gray-400" />
              Owner Account
            </CardTitle>
            <CardDescription>
              Update the studio owner name and login email.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="owner-first-name">First Name</Label>
                <Input
                  id="owner-first-name"
                  value={ownerAccount.firstName}
                  onChange={(event) =>
                    setOwnerAccount((prev) => ({ ...prev, firstName: event.target.value }))
                  }
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="owner-last-name">Last Name</Label>
                <Input
                  id="owner-last-name"
                  value={ownerAccount.lastName}
                  onChange={(event) =>
                    setOwnerAccount((prev) => ({ ...prev, lastName: event.target.value }))
                  }
                />
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="owner-email">Owner Email</Label>
              <Input
                id="owner-email"
                type="email"
                value={ownerAccount.email}
                onChange={(event) =>
                  setOwnerAccount((prev) => ({ ...prev, email: event.target.value }))
                }
              />
              <p className="text-xs text-gray-500">
                This is the email used to log in and for owner-level Stripe setup.
              </p>
            </div>
            {ownerMessage && (
              <p className={`text-sm ${ownerMessage.type === "success" ? "text-emerald-600" : "text-red-600"}`}>
                {ownerMessage.text}
              </p>
            )}
            <Button
              type="button"
              onClick={handleSaveOwnerAccount}
              disabled={savingOwner || isDemoSession}
              className="bg-violet-600 hover:bg-violet-700"
            >
              {savingOwner && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              Save Owner Account
            </Button>
          </CardContent>
        </Card>

        {/* Studio Info */}
        <Card className="border-0 shadow-sm">
          <CardHeader className="pb-4">
            <CardTitle className="text-lg flex items-center gap-2">
              <Building2 className="h-5 w-5 text-gray-400" />
              Studio Information
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="name">Studio Name</Label>
              <Input
                id="name"
                value={studio?.name || ""}
                onChange={(e) => setStudio((prev) => prev ? ({ ...prev, name: e.target.value }) : prev)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="subdomain">Subdomain</Label>
              <div className="flex items-center gap-2">
                <Input id="subdomain" value={studio?.subdomain || ""} disabled />
                <span className="text-sm text-gray-500 whitespace-nowrap">.current.studio</span>
              </div>
              <p className="text-xs text-gray-500">
                Your booking page: {studio?.subdomain}.current.studio
              </p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="currency">Currency</Label>
              <Select
                value={studio?.currency || "usd"}
                onValueChange={(value) => {
                  if (!CURRENCY_OPTIONS.includes(value as CurrencyCode)) return
                  setStudio((prev) => prev ? ({ ...prev, currency: value as CurrencyCode }) : prev)
                }}
              >
                <SelectTrigger id="currency">
                  <SelectValue placeholder="Select currency" />
                </SelectTrigger>
                <SelectContent>
                  {CURRENCY_OPTIONS.map((option) => (
                    <SelectItem key={option} value={option}>
                      {option.toUpperCase()}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="rounded-lg border border-gray-200 bg-white p-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <Label htmlFor="swap-approval">Require swap approval</Label>
                  <p className="mt-1 text-xs text-gray-500">
                    When enabled, teachers must request owner approval before swapping a class with another teacher.
                  </p>
                </div>
                <Switch
                  id="swap-approval"
                  checked={studio?.requiresClassSwapApproval ?? true}
                  onCheckedChange={(checked) =>
                    setStudio((prev) =>
                      prev ? { ...prev, requiresClassSwapApproval: checked } : prev
                    )
                  }
                />
              </div>
            </div>
            {saveMessage && (
              <p className={`text-sm ${saveMessage.type === "success" ? "text-emerald-600" : "text-red-600"}`}>
                {saveMessage.text}
              </p>
            )}
            <Button onClick={handleSaveStudioSettings} disabled={savingStudio || isDemoSession} className="bg-violet-600 hover:bg-violet-700">
              {savingStudio && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              Save Changes
            </Button>
          </CardContent>
        </Card>

        <div id="booking-settings" className="scroll-mt-6 pt-2">
          <h2 className="text-xl font-semibold text-gray-900">Booking Settings</h2>
          <p className="mt-1 text-sm text-gray-500">
            Manage your public booking page, gift credits and checkout flow.
          </p>
        </div>

        {/* Booking Page */}
        <Card className="border-0 shadow-sm">
          <CardHeader className="pb-4">
            <CardTitle className="text-lg flex items-center gap-2">
              <Globe className="h-5 w-5 text-gray-400" />
              Booking Page
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm text-gray-600">
              Share your booking page with clients or embed it on your website.
            </p>
            <div className="space-y-2">
              <Label>Direct Link</Label>
              <div className="flex items-center gap-2">
                <Input 
                  readOnly 
                  value={studio?.subdomain ? `${baseUrl}/${studio.subdomain}` : (loading ? "Loading..." : "No studio found. Are you logged in as a studio owner?")} 
                  className="bg-gray-50"
                />
                <Button 
                  variant="outline"
                  onClick={() => {
                    if (studio?.subdomain) {
                      navigator.clipboard.writeText(`${baseUrl}/${studio.subdomain}`)
                    }
                  }}
                >
                  Copy
                </Button>
              </div>
            </div>
            <div className="space-y-2">
              <Label>Embed Code</Label>
              <p className="text-xs text-gray-500">
                Embed typography follows the shared Body/UI Font in App Branding.
              </p>
              <textarea 
                readOnly
                className="w-full h-24 p-3 text-sm font-mono bg-gray-50 border rounded-lg resize-none"
                value={bookingEmbedCode}
              />
              <Button 
                variant="outline"
                onClick={() => {
                  if (studio?.subdomain) navigator.clipboard.writeText(bookingEmbedCode)
                }}
              >
                Copy Code
              </Button>
            </div>
            <div className="space-y-2 border-t border-gray-100 pt-4">
              <Label>Account Sign-In Link</Label>
              <div className="flex items-center gap-2">
                <Input
                  readOnly
                  value={studio?.subdomain ? `${baseUrl}/${studio.subdomain}/embed/account` : (loading ? "Loading..." : "No studio found.")}
                  className="bg-gray-50"
                />
                <Button
                  variant="outline"
                  onClick={() => {
                    if (studio?.subdomain) {
                      navigator.clipboard.writeText(`${baseUrl}/${studio.subdomain}/embed/account`)
                    }
                  }}
                >
                  Copy
                </Button>
              </div>
            </div>
            <div className="space-y-2">
              <Label>Account Sign-In Embed Code</Label>
              <textarea
                readOnly
                className="w-full h-24 p-3 text-sm font-mono bg-gray-50 border rounded-lg resize-none"
                value={authEmbedCode}
              />
              <Button
                variant="outline"
                onClick={() => {
                  if (studio?.subdomain) navigator.clipboard.writeText(authEmbedCode)
                }}
              >
                Copy Code
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* Gift Credits */}
        <GiftCreditSettings />

        <Card className="border-0 shadow-sm">
          <CardHeader className="pb-4">
            <CardTitle className="text-lg flex items-center gap-2">
              <Settings className="h-5 w-5 text-gray-400" />
              Booking Flow
            </CardTitle>
            <CardDescription>
              Manage checkout offers, plan structure, and vault/course embeds from the dedicated booking-flow section.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="rounded-2xl border border-gray-200 bg-gray-50 p-5">
              <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                <div className="space-y-2">
                  <p className="text-sm font-semibold text-gray-900">Open the full booking-flow workspace</p>
                  <p className="max-w-2xl text-sm text-gray-600">
                    We moved booking flow into its own section so studios can manage multiple offers, recurring plans, packs, and vault embed settings without digging through general studio settings.
                  </p>
                </div>
                <Button asChild className="bg-red-600 hover:bg-red-700">
                  <Link href="/studio/booking-flow">Open Booking Flow</Link>
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="border-0 shadow-sm">
          <CardHeader className="pb-4">
            <CardTitle className="text-lg flex items-center gap-2">
              <Settings className="h-5 w-5 text-gray-400" />
              App Branding
            </CardTitle>
            <CardDescription>
              Shared identity for web booking, Android, and the upcoming iOS app.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="display-font">Display Font</Label>
                <FontPicker
                  id="display-font"
                  value={studio?.typography.displayFontKey ?? "instrument-serif"}
                  placeholder="Select display font"
                  onChange={(value) => {
                    setStudio((prev) =>
                      prev
                        ? {
                            ...prev,
                            typography: {
                              ...prev.typography,
                              displayFontKey: value,
                            },
                          }
                        : prev
                    )
                  }}
                />
                <p className="text-xs text-gray-500">Used for branded headings across future app surfaces.</p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="body-font">Body/UI Font</Label>
                <FontPicker
                  id="body-font"
                  value={studio?.typography.bodyFontKey ?? "dm-sans"}
                  placeholder="Select body font"
                  onChange={(value) => {
                    setEmbedFont(value)
                    setStudio((prev) =>
                      prev
                        ? {
                            ...prev,
                            typography: {
                              ...prev.typography,
                              bodyFontKey: value,
                            },
                          }
                        : prev
                    )
                  }}
                />
                <p className="text-xs text-gray-500">Also drives the booking embed/body font server-side now.</p>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="app-display-name">App Display Name</Label>
                <Input
                  id="app-display-name"
                  value={studio?.app.appDisplayName ?? ""}
                  onChange={(e) =>
                    setStudio((prev) =>
                      prev ? { ...prev, app: { ...prev.app, appDisplayName: e.target.value } } : prev
                    )
                  }
                  disabled={isDemoSession}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="app-store-subtitle">App Store Subtitle</Label>
                <Input
                  id="app-store-subtitle"
                  value={studio?.app.appStoreSubtitle ?? ""}
                  onChange={(e) =>
                    setStudio((prev) =>
                      prev ? { ...prev, app: { ...prev.app, appStoreSubtitle: e.target.value } } : prev
                    )
                  }
                  disabled={isDemoSession}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="support-email">Support Email</Label>
                <Input
                  id="support-email"
                  value={studio?.app.supportEmail ?? ""}
                  onChange={(e) =>
                    setStudio((prev) =>
                      prev ? { ...prev, app: { ...prev.app, supportEmail: e.target.value } } : prev
                    )
                  }
                  disabled={isDemoSession}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="expo-project-id">Expo Project ID</Label>
                <Input
                  id="expo-project-id"
                  value={studio?.app.expoProjectId ?? ""}
                  onChange={(e) =>
                    setStudio((prev) =>
                      prev ? { ...prev, app: { ...prev.app, expoProjectId: e.target.value } } : prev
                    )
                  }
                  disabled={isDemoSession}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="splash-background-color">Splash Background Color</Label>
                <Input
                  id="splash-background-color"
                  value={studio?.app.splashBackgroundColor ?? "#f9f9f9"}
                  onChange={(e) =>
                    setStudio((prev) =>
                      prev
                        ? { ...prev, app: { ...prev.app, splashBackgroundColor: e.target.value } }
                        : prev
                    )
                  }
                  disabled={isDemoSession}
                />
              </div>
              <div className="space-y-2 sm:col-span-2">
                <Label htmlFor="support-url">Support URL</Label>
                <Input
                  id="support-url"
                  value={studio?.app.supportUrl ?? ""}
                  onChange={(e) =>
                    setStudio((prev) =>
                      prev ? { ...prev, app: { ...prev.app, supportUrl: e.target.value } } : prev
                    )
                  }
                  disabled={isDemoSession}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="privacy-policy-url">Privacy Policy URL</Label>
                <Input
                  id="privacy-policy-url"
                  value={studio?.app.privacyPolicyUrl ?? ""}
                  onChange={(e) =>
                    setStudio((prev) =>
                      prev ? { ...prev, app: { ...prev.app, privacyPolicyUrl: e.target.value } } : prev
                    )
                  }
                  disabled={isDemoSession}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="terms-url">Terms URL</Label>
                <Input
                  id="terms-url"
                  value={studio?.app.termsUrl ?? ""}
                  onChange={(e) =>
                    setStudio((prev) =>
                      prev ? { ...prev, app: { ...prev.app, termsUrl: e.target.value } } : prev
                    )
                  }
                  disabled={isDemoSession}
                />
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-3">
                <Label htmlFor="app-icon-upload">App Icon</Label>
                {studio?.app.iconUrl ? (
                  <div className="rounded-xl border border-gray-200 bg-gray-50 p-4">
                    <img
                      src={studio.app.iconUrl}
                      alt={`${studio.name} app icon`}
                      className="h-20 w-20 rounded-2xl object-cover"
                    />
                  </div>
                ) : (
                  <div className="flex h-28 items-center justify-center rounded-xl border border-dashed border-gray-300 bg-gray-50 text-xs text-gray-400">
                    No app icon uploaded
                  </div>
                )}
                <Input
                  id="app-icon-upload"
                  type="file"
                  accept="image/*"
                  disabled={uploadingLogo || isDemoSession}
                  onChange={(e) => {
                    const file = e.target.files?.[0] ?? null
                    void handleAppAssetUpload(file, "iconUrl", "App icon uploaded. Click Save Changes to publish it.")
                    e.target.value = ""
                  }}
                />
              </div>

              <div className="space-y-3">
                <Label htmlFor="splash-upload">Splash Image</Label>
                <div
                  className="flex min-h-28 items-center justify-center rounded-xl border border-gray-200 p-4"
                  style={{ backgroundColor: studio?.app.splashBackgroundColor || "#f9f9f9" }}
                >
                  {studio?.app.splashImageUrl ? (
                    <img
                      src={studio.app.splashImageUrl}
                      alt={`${studio.name} splash`}
                      className="max-h-20 max-w-full object-contain"
                    />
                  ) : (
                    <span className="text-xs text-gray-400">No splash image uploaded</span>
                  )}
                </div>
                <Input
                  id="splash-upload"
                  type="file"
                  accept="image/*"
                  disabled={uploadingLogo || isDemoSession}
                  onChange={(e) => {
                    const file = e.target.files?.[0] ?? null
                    void handleAppAssetUpload(file, "splashImageUrl", "Splash image uploaded. Click Save Changes to publish it.")
                    e.target.value = ""
                  }}
                />
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label>iOS Bundle Identifier</Label>
                <Input readOnly value={studio?.app.iosBundleIdentifier ?? ""} className="bg-gray-50" />
                <p className="text-xs text-gray-500">Managed from the shared onboarding foundation.</p>
              </div>
              <div className="space-y-2">
                <Label>Android Package Name</Label>
                <Input readOnly value={studio?.app.androidPackageName ?? ""} className="bg-gray-50" />
                <p className="text-xs text-gray-500">Managed from the shared onboarding foundation.</p>
              </div>
            </div>

            <div className="space-y-4 rounded-xl border border-gray-200 bg-gray-50 p-4">
              <div>
                <h3 className="text-sm font-semibold text-gray-900">Waitlist Notifications</h3>
                <p className="text-xs text-gray-500 mt-1">
                  Choose which channels notify the next client when a spot opens. Email uses your studio branding and links directly to the claim flow.
                </p>
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="flex items-center justify-between rounded-lg border border-gray-200 bg-white px-3 py-3">
                  <div>
                    <p className="text-sm font-medium text-gray-900">Email</p>
                    <p className="text-xs text-gray-500">Recommended default</p>
                  </div>
                  <Switch
                    checked={studio?.app.waitlistEmailEnabled ?? true}
                    disabled={isDemoSession}
                    onCheckedChange={(checked) =>
                      setStudio((prev) =>
                        prev ? { ...prev, app: { ...prev.app, waitlistEmailEnabled: checked } } : prev
                      )
                    }
                  />
                </div>
                <div className="flex items-center justify-between rounded-lg border border-gray-200 bg-white px-3 py-3">
                  <div>
                    <p className="text-sm font-medium text-gray-900">SMS</p>
                    <p className="text-xs text-gray-500">Uses studio SMS config</p>
                  </div>
                  <Switch
                    checked={studio?.app.waitlistSmsEnabled ?? false}
                    disabled={isDemoSession}
                    onCheckedChange={(checked) =>
                      setStudio((prev) =>
                        prev ? { ...prev, app: { ...prev.app, waitlistSmsEnabled: checked } } : prev
                      )
                    }
                  />
                </div>
                <div className="flex items-center justify-between rounded-lg border border-gray-200 bg-white px-3 py-3">
                  <div>
                    <p className="text-sm font-medium text-gray-900">Internal chat</p>
                    <p className="text-xs text-gray-500">Drops into the client inbox</p>
                  </div>
                  <Switch
                    checked={studio?.app.waitlistChatEnabled ?? false}
                    disabled={isDemoSession}
                    onCheckedChange={(checked) =>
                      setStudio((prev) =>
                        prev ? { ...prev, app: { ...prev.app, waitlistChatEnabled: checked } } : prev
                      )
                    }
                  />
                </div>
              </div>
            </div>

            <div className="space-y-4 rounded-xl border border-gray-200 bg-gray-50 p-4">
              <div>
                <h3 className="text-sm font-semibold text-gray-900">Teacher Review Moderation</h3>
                <p className="mt-1 text-xs text-gray-500">
                  Choose the minimum star rating that publishes automatically to teacher-facing profiles. Anything below this threshold stays pending for review in studio admin.
                </p>
              </div>
              <div className="grid gap-3 sm:grid-cols-[minmax(0,240px)_1fr] sm:items-center">
                <div className="space-y-2">
                  <Label htmlFor="review-threshold">Auto-publish threshold</Label>
                  <Select
                    value={String(studio?.app.reviewAutoPublishMinRating ?? 5)}
                    onValueChange={(value) =>
                      setStudio((prev) =>
                        prev
                          ? {
                              ...prev,
                              app: {
                                ...prev.app,
                                reviewAutoPublishMinRating: Number(value),
                              },
                            }
                          : prev
                      )
                    }
                    disabled={isDemoSession}
                  >
                    <SelectTrigger id="review-threshold" className="bg-white">
                      <SelectValue placeholder="Choose rating" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="5">5 stars only</SelectItem>
                      <SelectItem value="4">4 stars and up</SelectItem>
                      <SelectItem value="3">3 stars and up</SelectItem>
                      <SelectItem value="2">2 stars and up</SelectItem>
                      <SelectItem value="1">1 star and up</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="rounded-lg border border-dashed border-gray-200 bg-white px-4 py-3 text-sm text-gray-600">
                  Reviews at{" "}
                  <span className="font-semibold text-gray-900">
                    {studio?.app.reviewAutoPublishMinRating ?? 5}+
                  </span>{" "}
                  stars publish automatically. Lower ratings stay private until a studio owner approves them.
                </div>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Email Templates */}
        <Card className="border-0 shadow-sm">
          <CardHeader className="pb-4">
            <CardTitle className="text-lg flex items-center gap-2">
              <Mail className="h-5 w-5 text-gray-400" />
              Email Templates
            </CardTitle>
            <CardDescription>
              Customize automated emails sent to your clients
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Link href="/studio/settings/emails">
              <div className="flex items-center justify-between p-4 bg-gray-50 rounded-lg hover:bg-gray-100 transition-colors cursor-pointer group">
                <div>
                  <p className="font-medium text-gray-900">Manage Email Templates</p>
                  <p className="text-sm text-gray-500 mt-1">
                    Booking confirmations, cancellations, payment receipts, and more
                  </p>
                </div>
                <ChevronRight className="h-5 w-5 text-gray-400 group-hover:text-gray-600 transition-colors" />
              </div>
            </Link>
            <div className="mt-4">
              <div className="p-3 bg-violet-50 rounded-lg inline-block">
                <p className="text-xs text-violet-600 font-medium">Active Templates</p>
                <p className="text-2xl font-bold text-violet-700">{activeTemplates}</p>
              </div>
            </div>
        </CardContent>
      </Card>

        {/* Client Account Access */}
        <Card className="border-0 shadow-sm">
          <CardHeader className="pb-4">
            <CardTitle className="text-lg flex items-center gap-2">
              <Mail className="h-5 w-5 text-gray-400" />
              Client Account Access
            </CardTitle>
            <CardDescription>
              Send a fresh 30-day password setup link to a client who has not activated their account.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {clientAccountSetupMessage ? (
              <div
                className={`rounded-lg border p-3 text-sm ${
                  clientAccountSetupMessage.type === "success"
                    ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                    : "border-red-200 bg-red-50 text-red-700"
                }`}
              >
                {clientAccountSetupMessage.text}
              </div>
            ) : null}

            <div className="rounded-lg border border-gray-200 bg-gray-50 px-4 py-3 text-sm text-gray-600">
              {loadingClientAccountSetup ? (
                <span className="inline-flex items-center gap-2">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Checking client activation status...
                </span>
              ) : (
                <>
                  <span className="font-semibold text-gray-900">{clientAccountSetupClients.length}</span>{" "}
                  active clients have not set a password yet.
                </>
              )}
            </div>

            <div className="space-y-3">
              <Label htmlFor="client-account-setup-search">Find client profile</Label>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Input
                  id="client-account-setup-search"
                  type="search"
                  placeholder="Search by client name or email"
                  value={clientAccountSetupSearch}
                  onChange={(event) => setClientAccountSetupSearch(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault()
                      void handleClientAccountSetupSearch()
                    }
                  }}
                  disabled={isDemoSession || searchingClientAccountSetup || sendingClientAccountSetup}
                  className="bg-white"
                />
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleClientAccountSetupSearch}
                  disabled={isDemoSession || searchingClientAccountSetup || sendingClientAccountSetup || clientAccountSetupSearch.trim().length < 2}
                  className="bg-white sm:min-w-32"
                >
                  {searchingClientAccountSetup ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <Search className="mr-2 h-4 w-4" />
                  )}
                  Search
                </Button>
              </div>

              {clientAccountSetupSearchResults.length > 0 ? (
                <div className="max-h-72 overflow-y-auto rounded-lg border border-gray-200 bg-white">
                  {clientAccountSetupSearchResults.map((client) => {
                    const name = `${client.firstName} ${client.lastName}`.trim() || "Unnamed client"
                    const isSelected = selectedClientAccountSetupClient?.id === client.id
                    return (
                      <button
                        key={client.id}
                        type="button"
                        onClick={() => selectClientAccountSetupClient(client)}
                        className={`flex w-full items-center justify-between gap-3 border-b border-gray-100 px-4 py-3 text-left last:border-b-0 hover:bg-gray-50 ${
                          isSelected ? "bg-violet-50" : ""
                        }`}
                      >
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-medium text-gray-900">{name}</span>
                          <span className="block truncate text-xs text-gray-500">{client.email || "No email on profile"}</span>
                          {client.phone ? (
                            <span className="block truncate text-xs text-gray-400">{client.phone}</span>
                          ) : null}
                        </span>
                        <Badge variant={client.hasPassword ? "outline" : "secondary"} className="shrink-0">
                          {client.hasPassword ? "Password on file" : "Needs setup"}
                        </Badge>
                      </button>
                    )
                  })}
                </div>
              ) : clientAccountSetupSearch.trim().length >= 2 && !searchingClientAccountSetup ? (
                <p className="text-xs text-gray-500">No matching clients loaded yet. Search to find a profile.</p>
              ) : null}
            </div>

            <div className="space-y-2">
              <Label htmlFor="client-account-setup-email">Send setup link to</Label>
              {selectedClientAccountSetupClient ? (
                <div className="rounded-lg border border-violet-100 bg-violet-50 px-4 py-3 text-sm">
                  <p className="font-medium text-violet-950">
                    {`${selectedClientAccountSetupClient.firstName} ${selectedClientAccountSetupClient.lastName}`.trim() || "Selected client"}
                  </p>
                  <p className="mt-1 text-violet-700">
                    Current profile email: {selectedClientAccountSetupClient.email || "No email on profile"}
                  </p>
                  {selectedClientAccountSetupClient.hasPassword ? (
                    <p className="mt-2 text-violet-700">
                      A password is already on this profile. You can still send a fresh setup link.
                    </p>
                  ) : null}
                </div>
              ) : (
                <p className="rounded-lg border border-dashed border-gray-200 px-4 py-3 text-sm text-gray-500">
                  Select the client profile first so the email and setup token attach to the right account.
                </p>
              )}
              <div className="flex flex-col gap-2 sm:flex-row">
                <Input
                  id="client-account-setup-email"
                  type="email"
                  placeholder="client@example.com"
                  value={clientAccountSetupEmail}
                  onChange={(event) => setClientAccountSetupEmail(event.target.value)}
                  disabled={isDemoSession || sendingClientAccountSetup || !selectedClientAccountSetupClient}
                  className="bg-white"
                />
                <Button
                  type="button"
                  onClick={handleSendClientAccountSetup}
                  disabled={
                    isDemoSession ||
                    sendingClientAccountSetup ||
                    !selectedClientAccountSetupClient ||
                    !clientAccountSetupEmail.trim()
                  }
                  className="bg-violet-600 hover:bg-violet-700 sm:min-w-40"
                >
                  {sendingClientAccountSetup ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <Mail className="mr-2 h-4 w-4" />
                  )}
                  Send Link
                </Button>
              </div>
              <p className="text-xs text-gray-500">
                If this email is different from the selected profile, Current updates the profile email before sending.
                The setup link expires after 30 days.
              </p>
            </div>
          </CardContent>
        </Card>

        {/* Forms & Waivers */}
        <Card className="border-0 shadow-sm">
          <CardHeader className="pb-4">
            <CardTitle className="text-lg flex items-center gap-2">
              <FileSignature className="h-5 w-5 text-gray-400" />
              Forms & Waivers
            </CardTitle>
            <CardDescription>
              Build reusable templates for waivers, onboarding, and compliance forms that attach back to client profiles.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Link href="/studio/settings/forms">
              <div className="flex items-center justify-between rounded-lg bg-gray-50 p-4 transition-colors hover:bg-gray-100 cursor-pointer group">
                <div>
                  <p className="font-medium text-gray-900">Manage Forms</p>
                  <p className="mt-1 text-sm text-gray-500">
                    Set up editable templates, send them from client profiles, and keep signed responses on file.
                  </p>
                </div>
                <ChevronRight className="h-5 w-5 text-gray-400 transition-colors group-hover:text-gray-600" />
              </div>
            </Link>
          </CardContent>
        </Card>

        {/* Branding */}
        <Card className="border-0 shadow-sm">
          <CardHeader className="pb-4">
            <CardTitle className="text-lg flex items-center gap-2">
              <Palette className="h-5 w-5 text-gray-400" />
              Branding
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="logo-upload">Studio Logo</Label>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                {studio?.logoUrl ? (
                  <div className="rounded-lg bg-gray-50 px-3 py-4">
                    <img
                      src={studio.logoUrl}
                      alt={`${studio?.name || "Studio"} logo`}
                      className="block max-w-full object-contain"
                      style={{ height: `${brandingPreviewHeight}px`, width: "auto" }}
                    />
                  </div>
                ) : (
                  <div className="flex h-16 min-w-24 items-center justify-center rounded-lg border border-dashed border-gray-300 bg-gray-50 px-3 text-xs font-medium text-gray-400">
                    No logo
                  </div>
                )}
                <div className="flex-1 space-y-2">
                  <Input
                    id="logo-upload"
                    type="file"
                    accept="image/*"
                    disabled={uploadingLogo || isDemoSession}
                    onChange={(e) => {
                      const file = e.target.files?.[0] ?? null
                      void handleLogoUpload(file)
                      e.target.value = ""
                    }}
                  />
                  <div className="flex flex-wrap gap-2">
                    <p className="text-xs text-gray-500">The logo keeps its natural aspect ratio in the sidebar.</p>
                    {uploadingLogo && (
                      <span className="inline-flex items-center gap-1 text-xs text-gray-500">
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        Uploading...
                      </span>
                    )}
                  </div>
                  {studio?.logoUrl && (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <Label htmlFor="logo-scale" className="text-xs text-gray-600">
                          Logo Size
                        </Label>
                        <span className="text-xs font-medium text-gray-500">{studio.logoScale}%</span>
                      </div>
                      <input
                        id="logo-scale"
                        type="range"
                        min={50}
                        max={200}
                        step={5}
                        value={studio.logoScale}
                        disabled={isDemoSession}
                        onChange={(e) =>
                          setStudio((prev) =>
                            prev ? { ...prev, logoScale: Number(e.target.value) } : prev
                          )
                        }
                        className="w-full accent-violet-600"
                      />
                    </div>
                  )}
                  {studio?.logoUrl && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={isDemoSession}
                      onClick={() => {
                        setStudio((prev) => (prev ? { ...prev, logoUrl: null } : prev))
                        setSaveMessage({ type: "success", text: "Logo removed. Click Save Changes to publish it." })
                      }}
                    >
                      Remove Logo
                    </Button>
                  )}
                </div>
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="color">Primary Color</Label>
              <div className="flex items-center gap-3">
                <input 
                  type="color" 
                  id="color" 
                  value={studio?.primaryColor || "#e3120b"}
                  onChange={(e) => setStudio((prev) => prev ? ({ ...prev, primaryColor: e.target.value }) : prev)}
                  className="w-12 h-10 rounded border cursor-pointer"
                />
                <Input 
                  value={studio?.primaryColor || "#e3120b"}
                  onChange={(e) => setStudio((prev) => prev ? ({ ...prev, primaryColor: e.target.value }) : prev)}
                  className="w-32"
                />
              </div>
              {isDemoSession ? (
                <p className="text-xs text-amber-700">
                  Demo-only preview. This color is private to this browser and resets on the next demo entry.
                </p>
              ) : null}
            </div>
            {saveMessage && (
              <p className={`text-sm ${saveMessage.type === "success" ? "text-emerald-600" : "text-red-600"}`}>
                {saveMessage.text}
              </p>
            )}
            <Button onClick={handleSaveStudioSettings} disabled={savingStudio || isDemoSession} className="bg-violet-600 hover:bg-violet-700">Save Changes</Button>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
