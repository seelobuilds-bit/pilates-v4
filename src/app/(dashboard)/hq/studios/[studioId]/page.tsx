"use client"

import { useState, useEffect, use } from "react"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { Switch } from "@/components/ui/switch"
import { StudioFeaturesPanel } from "@/components/hq/studio-features-panel"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { 
  ArrowLeft, 
  Mail, 
  Phone, 
  MapPin, 
  Users, 
  Calendar, 
  CheckCircle, 
  XCircle,
  AlertCircle,
  Loader2,
  Save,
  Building,
  Settings,
  SlidersHorizontal,
  BarChart3,
  MessageSquare,
  Globe,
  Clock,
  Copy,
  RefreshCw,
  Check,
  X,
  ShipWheel,
  Download,
  CreditCard,
  ShieldCheck
} from "lucide-react"
import {
  DEFAULT_STUDIO_FEATURE_VISIBILITY,
  STUDIO_FEATURE_VISIBILITY_FIELDS,
  resolveStudioFeatureVisibilityConfig,
  type StudioFeatureVisibilityConfig,
  type StudioFeatureVisibilityField,
} from "@/lib/studio-feature-visibility"

interface Studio {
  id: string
  name: string
  subdomain: string
  primaryColor: string
  backupStripeEnabled: boolean
  multiStripeAccountsAllowed: boolean
  multiStripeAccountsEnabled: boolean
  locationScopedCreditsEnabled: boolean
  supportAccessAllowed: boolean
  createdAt: string
  owner: {
    firstName: string
    lastName: string
    email: string
  }
  locations: Array<{
    id: string
    name: string
    address: string
    city: string
    state: string
    zipCode: string
    isActive: boolean
  }>
  teachers: Array<{
    id: string
    isActive: boolean
    user: {
      firstName: string
      lastName: string
      email: string
    }
  }>
  _count: {
    clients: number
    classSessions: number
    bookings: number
  }
  onboardingConfig?: {
    sourceSystem: "MINDBODY" | "MOMENCE" | "OTHER" | null
    sourceLabel: string | null
    exportReceived: boolean
    importValidated: boolean
    historicalDataImported: boolean
    cutoverScheduled: boolean
    notes: string | null
  } | null
  appConfig?: {
    featureVisibilityConfig?: unknown
  } | null
}

interface ManifestRequirement {
  key: string
  label: string
  value: string | null
  ready: boolean
  description: string
}

interface StudioOnboardingManifestPreview {
  generatedAt: string
  links: {
    appBaseUrl: string
  }
  payments?: {
    multiStripeAccountsAllowed: boolean
    multiStripeAccountsEnabled: boolean
    locationScopedCreditsEnabled: boolean
    ready: boolean
    defaultCurrency: string | null
    accounts: Array<{
      id: string
      label: string
      locationName: string | null
      currency: string
      isDefault: boolean
      status: string
      chargesEnabled: boolean
      onboardingComplete: boolean
      accountIdLast4: string
    }>
  }
  appPackageRequirements: {
    ready: boolean
    validationErrors: Array<{
      key: string
      label: string
      message: string
    }>
    required: ManifestRequirement[]
    recommended: ManifestRequirement[]
    commands: {
      exportManifest: string
      prepareAppsDryRun: string
      prepareApps: string
    }
    artifacts: Array<{
      key: string
      label: string
      path: string
      status: "planned"
      required: boolean
      generatedBy: string
      description: string
    }>
    releaseChecklistLinks: Array<{
      key: string
      label: string
      path: string
      description: string
    }>
  }
}

interface EmailConfig {
  id?: string
  fromName: string
  fromEmail: string
  replyToEmail: string
  domain: string | null
  domainStatus: string
  dnsRecords: Array<{
    type: string
    name: string
    value: string
    priority?: number
    status: "pending" | "verified" | "failed"
  }> | null
  verifiedAt: string | null
}

interface SmsConfig {
  id?: string
  provider: string
  accountSid: string
  authToken: string
  fromNumber: string
  isVerified: boolean
  monthlyLimit: number
  currentMonthUsage: number
}

interface BackupStripeControlStatus {
  studioId: string
  studioName: string
  subdomain: string
  enabled: boolean
  masterEnabled: boolean
  configurationReady: boolean
  accountVerified: boolean
  accountVerificationError: string | null
  effectiveRouting: "PRIMARY" | "BACKUP" | "BLOCKED"
  backupAccountLast4: string | null
  blockingReasons: string[]
}

export default function StudioDetailPage({
  params,
}: {
  params: Promise<{ studioId: string }>
}) {
  const { studioId } = use(params)
  
  const [studio, setStudio] = useState<Studio | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [activeTab, setActiveTab] = useState("overview")
  const [deleting, setDeleting] = useState(false)
  const [suspending, setSuspending] = useState(false)
  const [savingOnboarding, setSavingOnboarding] = useState(false)
  const [manifestPreview, setManifestPreview] = useState<StudioOnboardingManifestPreview | null>(null)
  const [manifestLoading, setManifestLoading] = useState(false)
  const [manifestError, setManifestError] = useState<string | null>(null)
  const [savingFeatureVisibility, setSavingFeatureVisibility] = useState(false)
  const [savingPaymentAccess, setSavingPaymentAccess] = useState(false)
  const [backupStripeControl, setBackupStripeControl] = useState<BackupStripeControlStatus | null>(null)
  const [backupStripeControlLoading, setBackupStripeControlLoading] = useState(true)
  const [togglingBackupStripe, setTogglingBackupStripe] = useState(false)
  const [supportAccessOpen, setSupportAccessOpen] = useState(false)
  const [supportAccessPassword, setSupportAccessPassword] = useState("")
  const [supportAccessReason, setSupportAccessReason] = useState("")
  const [startingSupportAccess, setStartingSupportAccess] = useState(false)
  const [supportAccessError, setSupportAccessError] = useState<string | null>(null)
  const [featureVisibility, setFeatureVisibility] = useState<StudioFeatureVisibilityConfig>(
    DEFAULT_STUDIO_FEATURE_VISIBILITY
  )
  
  // Communication configs
  const [emailConfig, setEmailConfig] = useState<EmailConfig>({
    fromName: "",
    fromEmail: "",
    replyToEmail: "",
    domain: null,
    domainStatus: "not_started",
    dnsRecords: null,
    verifiedAt: null,
  })
  const [savingEmail, setSavingEmail] = useState(false)
  const [verifyingDomain, setVerifyingDomain] = useState(false)
  const [emailMessage, setEmailMessage] = useState<{ type: "success" | "error"; text: string } | null>(null)
  const [copiedRecord, setCopiedRecord] = useState<string | null>(null)
  
  const [smsConfig, setSmsConfig] = useState<SmsConfig>({
    provider: "twilio",
    accountSid: "",
    authToken: "",
    fromNumber: "",
    isVerified: false,
    monthlyLimit: 1000,
    currentMonthUsage: 0,
  })

  useEffect(() => {
    fetchStudio()
    fetchCommunicationSettings()
    fetchOnboardingManifest()
    fetchBackupStripeControl()
  }, [studioId])

  useEffect(() => {
    if (!studio) return
    setFeatureVisibility(resolveStudioFeatureVisibilityConfig(studio.appConfig?.featureVisibilityConfig))
  }, [studio])

  const fetchStudio = async () => {
    try {
      const res = await fetch(`/api/hq/studios/${studioId}`, {
        credentials: 'include'
      })
      const data = await res.json()
      if (res.ok) {
        setStudio(data)
      } else {
        console.error("Error fetching studio:", data.error)
        // Show error to user
        alert(`Error: ${data.error || 'Failed to load studio'}`)
      }
    } catch (error) {
      console.error("Error fetching studio:", error)
    } finally {
      setLoading(false)
    }
  }

  const handleStartSupportAccess = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (startingSupportAccess) return

    setStartingSupportAccess(true)
    setSupportAccessError(null)
    try {
      const response = await fetch(`/api/hq/studios/${studioId}/support-access`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          password: supportAccessPassword,
          reason: supportAccessReason,
        }),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) {
        throw new Error(data.error || "Could not start studio support access")
      }

      window.location.assign(typeof data.redirectTo === "string" ? data.redirectTo : "/studio")
    } catch (error) {
      setSupportAccessError(error instanceof Error ? error.message : "Could not start studio support access")
    } finally {
      setStartingSupportAccess(false)
    }
  }

  const fetchBackupStripeControl = async () => {
    setBackupStripeControlLoading(true)
    try {
      const res = await fetch(`/api/hq/studios/${studioId}/backup-stripe`, {
        credentials: "include",
        cache: "no-store",
      })
      const data = await res.json()
      if (!res.ok) {
        throw new Error(data.error || "Failed to load backup Stripe status")
      }
      setBackupStripeControl(data)
    } catch (error) {
      console.error("Error fetching backup Stripe status:", error)
      setBackupStripeControl(null)
    } finally {
      setBackupStripeControlLoading(false)
    }
  }

  const fetchOnboardingManifest = async () => {
    setManifestLoading(true)
    setManifestError(null)
    try {
      const res = await fetch(`/api/hq/studios/${studioId}/onboarding-manifest`, {
        credentials: "include",
      })
      const data = await res.json()
      if (!res.ok) {
        throw new Error(data.error || "Failed to load onboarding manifest")
      }
      setManifestPreview(data)
    } catch (error) {
      console.error("Error fetching onboarding manifest:", error)
      setManifestError(error instanceof Error ? error.message : "Failed to load onboarding manifest")
    } finally {
      setManifestLoading(false)
    }
  }

  const fetchCommunicationSettings = async () => {
    try {
      // Fetch email config
      const emailRes = await fetch(`/api/hq/studios/${studioId}/email-config`)
      if (emailRes.ok) {
        const data = await emailRes.json()
        if (data.config) {
          setEmailConfig({
            ...data.config,
            dnsRecords: data.config.dnsRecords || null
          })
        } else {
          // Set default from name from studio
          setEmailConfig(prev => ({
            ...prev,
            fromName: studio?.name || ""
          }))
        }
      }

      // Fetch SMS config (legacy)
      const smsRes = await fetch(`/api/hq/studios/${studioId}/communications`)
      if (smsRes.ok) {
        const data = await smsRes.json()
        if (data.smsConfig) {
          setSmsConfig(data.smsConfig)
        }
      }
    } catch (error) {
      console.error("Error fetching communication settings:", error)
    }
  }

  const handleSaveEmailConfig = async () => {
    if (!emailConfig.replyToEmail) {
      setEmailMessage({ type: "error", text: "Reply-To email is required" })
      return
    }

    setSavingEmail(true)
    setEmailMessage(null)

    try {
      const res = await fetch(`/api/hq/studios/${studioId}/email-config`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fromName: emailConfig.fromName,
          fromEmail: emailConfig.fromEmail || null,
          replyToEmail: emailConfig.replyToEmail,
          domain: emailConfig.domain || null
        })
      })

      const data = await res.json()

      if (res.ok) {
        setEmailConfig(data.config)
        setEmailMessage({ type: "success", text: data.message || "Settings saved!" })
      } else {
        setEmailMessage({ type: "error", text: data.error || "Failed to save" })
      }
    } catch {
      setEmailMessage({ type: "error", text: "Failed to save settings" })
    } finally {
      setSavingEmail(false)
    }
  }

  const handleVerifyDomain = async () => {
    setVerifyingDomain(true)
    setEmailMessage(null)

    try {
      const res = await fetch(`/api/hq/studios/${studioId}/email-config`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "verify" })
      })

      const data = await res.json()

      if (res.ok) {
        setEmailConfig(data.config)
        if (data.status === "verified") {
          setEmailMessage({ type: "success", text: "Domain verified successfully! 🎉" })
        } else {
          setEmailMessage({ type: "error", text: "DNS records not yet propagated. Please wait a few minutes and try again." })
        }
      } else {
        setEmailMessage({ type: "error", text: data.error || "Verification failed" })
      }
    } catch {
      setEmailMessage({ type: "error", text: "Verification check failed" })
    } finally {
      setVerifyingDomain(false)
    }
  }

  const copyToClipboard = (text: string, recordName: string) => {
    navigator.clipboard.writeText(text)
    setCopiedRecord(recordName)
    setTimeout(() => setCopiedRecord(null), 2000)
  }

  const getEmailStatusBadge = (status: string) => {
    switch (status) {
      case "verified":
        return <Badge className="bg-green-100 text-green-700"><CheckCircle className="w-3 h-3 mr-1" /> Verified</Badge>
      case "pending":
        return <Badge className="bg-amber-100 text-amber-700"><Clock className="w-3 h-3 mr-1" /> Pending</Badge>
      case "failed":
        return <Badge className="bg-red-100 text-red-700"><AlertCircle className="w-3 h-3 mr-1" /> Failed</Badge>
      default:
        return <Badge variant="secondary">Not Started</Badge>
    }
  }

  const getPreviewEmail = () => {
    if (emailConfig.domainStatus === "verified" && emailConfig.domain) {
      return `${emailConfig.fromEmail || "hello"}@${emailConfig.domain}`
    }
    return `${studio?.subdomain}@notify.thecurrent.app`
  }

  const saveCommunicationSettings = async () => {
    if (!emailConfig.replyToEmail) {
      setEmailMessage({ type: "error", text: "Reply-To email is required" })
      return
    }

    setSaving(true)
    setEmailMessage(null)
    try {
      const emailRes = await fetch(`/api/hq/studios/${studioId}/email-config`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fromName: emailConfig.fromName,
          fromEmail: emailConfig.fromEmail || null,
          replyToEmail: emailConfig.replyToEmail,
          domain: emailConfig.domain || null
        }),
      })

      const emailData = await emailRes.json()
      if (!emailRes.ok) {
        throw new Error(emailData.error || "Failed to save email settings")
      }
      if (emailData.config) {
        setEmailConfig(emailData.config)
      }

      const res = await fetch(`/api/hq/studios/${studioId}/communications`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ smsConfig }),
      })
      
      if (res.ok) {
        // Refetch to get updated masked values
        await fetchCommunicationSettings()
        setEmailMessage({ type: "success", text: "Communication settings saved successfully!" })
      } else {
        const data = await res.json()
        throw new Error(data.error || "Failed to save settings")
      }
    } catch (error) {
      console.error("Error saving settings:", error)
      const message = error instanceof Error ? error.message : "Failed to save settings"
      setEmailMessage({ type: "error", text: message })
    } finally {
      setSaving(false)
    }
  }

  const handleDeleteStudio = async () => {
    if (!confirm(`Are you sure you want to DELETE "${studio?.name}"? This will permanently delete all studio data including clients, bookings, and classes. This action CANNOT be undone.`)) {
      return
    }

    // Double confirm for safety
    if (!confirm(`FINAL WARNING: Type "delete" mentally and click OK to permanently delete ${studio?.name}.`)) {
      return
    }

    setDeleting(true)
    try {
      const res = await fetch(`/api/hq/studios/${studioId}`, {
        method: "DELETE",
        credentials: 'include'
      })

      if (res.ok) {
        alert("Studio deleted successfully")
        window.location.href = "/hq/studios"
      } else {
        const data = await res.json()
        alert(`Failed to delete studio: ${data.error || 'Unknown error'}`)
      }
    } catch (error) {
      console.error("Error deleting studio:", error)
      alert("Failed to delete studio")
    } finally {
      setDeleting(false)
    }
  }

  const handleSuspendStudio = async () => {
    if (!confirm(`Are you sure you want to SUSPEND "${studio?.name}"? The studio owner will not be able to access their account until you unsuspend it.`)) {
      return
    }

    setSuspending(true)
    try {
      const res = await fetch(`/api/hq/studios/${studioId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: 'include',
        body: JSON.stringify({ isActive: false })
      })

      if (res.ok) {
        alert("Studio suspended successfully")
        await fetchStudio()
      } else {
        const data = await res.json()
        alert(`Failed to suspend studio: ${data.error || 'Unknown error'}`)
      }
    } catch (error) {
      console.error("Error suspending studio:", error)
      alert("Failed to suspend studio")
    } finally {
      setSuspending(false)
    }
  }

  const handleSaveOnboarding = async () => {
    if (!studio) return

    setSavingOnboarding(true)
    try {
      const res = await fetch(`/api/hq/studios/${studioId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          onboardingConfig: {
            sourceSystem: studio.onboardingConfig?.sourceSystem ?? null,
            sourceLabel: studio.onboardingConfig?.sourceLabel ?? null,
            exportReceived: studio.onboardingConfig?.exportReceived ?? false,
            importValidated: studio.onboardingConfig?.importValidated ?? false,
            historicalDataImported: studio.onboardingConfig?.historicalDataImported ?? false,
            cutoverScheduled: studio.onboardingConfig?.cutoverScheduled ?? false,
            notes: studio.onboardingConfig?.notes ?? null,
          },
        }),
      })

      if (!res.ok) {
        const data = await res.json().catch(() => ({ error: "Failed to save onboarding settings" }))
        alert(data.error || "Failed to save onboarding settings")
        return
      }

      const updatedStudio = await res.json()
      setStudio(updatedStudio)
      await fetchOnboardingManifest()
    } catch (error) {
      console.error("Error saving onboarding settings:", error)
      alert("Failed to save onboarding settings")
    } finally {
      setSavingOnboarding(false)
    }
  }

  const handleFeatureVisibilityChange = (field: StudioFeatureVisibilityField, checked: boolean) => {
    setFeatureVisibility((prev) => ({
      ...prev,
      [field]: checked,
    }))
  }

  const allStudioFeaturesEnabled = STUDIO_FEATURE_VISIBILITY_FIELDS.every((field) => featureVisibility[field])

  const handleSaveFeatureVisibility = async () => {
    setSavingFeatureVisibility(true)
    try {
      const res = await fetch(`/api/hq/studios/${studioId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          featureVisibilityConfig: featureVisibility,
        }),
      })

      if (!res.ok) {
        const data = await res.json().catch(() => ({ error: "Failed to save feature visibility" }))
        throw new Error(data.error || "Failed to save feature visibility")
      }

      const updatedStudio = await res.json()
      setStudio(updatedStudio)
    } catch (error) {
      console.error("Error saving feature visibility:", error)
      alert(error instanceof Error ? error.message : "Failed to save feature visibility")
    } finally {
      setSavingFeatureVisibility(false)
    }
  }

  const handlePaymentAccessChange = (checked: boolean) => {
    setStudio((current) =>
      current
        ? {
            ...current,
            multiStripeAccountsAllowed: checked,
          }
        : current
    )
  }

  const handleLocationScopedCreditsChange = (checked: boolean) => {
    setStudio((current) =>
      current
        ? {
            ...current,
            locationScopedCreditsEnabled: checked,
          }
        : current
    )
  }

  const handleSavePaymentAccess = async () => {
    if (!studio) return

    setSavingPaymentAccess(true)
    try {
      const res = await fetch(`/api/hq/studios/${studioId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          multiStripeAccountsAllowed: studio.multiStripeAccountsAllowed,
          locationScopedCreditsEnabled: studio.locationScopedCreditsEnabled,
        }),
      })

      if (!res.ok) {
        const data = await res.json().catch(() => ({ error: "Failed to save payment access" }))
        throw new Error(data.error || "Failed to save payment access")
      }

      const updatedStudio = await res.json()
      setStudio(updatedStudio)
      await fetchOnboardingManifest()
    } catch (error) {
      console.error("Error saving payment access:", error)
      alert(error instanceof Error ? error.message : "Failed to save payment access")
    } finally {
      setSavingPaymentAccess(false)
    }
  }

  const handleBackupStripeToggle = async (enabled: boolean) => {
    if (!studio || togglingBackupStripe) return

    const confirmed = window.confirm(
      enabled
        ? `Enable emergency backup Stripe for ${studio.name}? New payment attempts will go to the standalone backup account and will not create Connect transfers. Existing automatic renewals will pause. Any membership bought on backup covers one period only and must be re-authorised on the permanent processor.`
        : `Disable emergency backup Stripe for ${studio.name}? New attempts will return to normal routing, but payment attempts already created on backup Stripe may still complete. Paid backup credits stay in place and active backup memberships move to ending at their current period boundary.`
    )
    if (!confirmed) return

    setTogglingBackupStripe(true)
    try {
      const res = await fetch(`/api/hq/studios/${studioId}/backup-stripe`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ enabled }),
      })
      const data = await res.json().catch(() => ({ error: "Failed to update backup Stripe" }))
      if (!res.ok) {
        const reasons = Array.isArray(data.blockingReasons)
          ? ` ${data.blockingReasons.join(" ")}`
          : ""
        throw new Error(`${data.error || "Failed to update backup Stripe"}${reasons}`)
      }

      setBackupStripeControl(data)
      setStudio((current) =>
        current ? { ...current, backupStripeEnabled: data.enabled === true } : current
      )
    } catch (error) {
      console.error("Error updating backup Stripe:", error)
      alert(error instanceof Error ? error.message : "Failed to update backup Stripe")
    } finally {
      setTogglingBackupStripe(false)
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <Loader2 className="h-8 w-8 animate-spin text-violet-600" />
      </div>
    )
  }

  if (!studio) {
    return (
      <div className="px-3 py-4 sm:px-4 sm:py-5 lg:p-8">
        <p>Studio not found</p>
      </div>
    )
  }

  return (
    <div className="px-3 py-4 sm:px-4 sm:py-5 lg:p-8 bg-gray-50/50 min-h-screen">
      <Link href="/hq/studios" className="inline-flex items-center text-sm text-gray-500 hover:text-gray-900 mb-6">
        <ArrowLeft className="h-4 w-4 mr-2" />
        Back to Studios
      </Link>

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between mb-8">
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-bold text-gray-900">{studio.name}</h1>
            <Badge variant="secondary">{studio.subdomain}</Badge>
          </div>
          <p className="text-gray-500 mt-1">
            Created {new Date(studio.createdAt).toLocaleDateString()}
          </p>
        </div>
        <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
          {studio.supportAccessAllowed ? (
            <Button
              type="button"
              className="w-full bg-violet-700 text-white hover:bg-violet-800 sm:w-auto"
              onClick={() => {
                setSupportAccessError(null)
                setSupportAccessPassword("")
                setSupportAccessReason("")
                setSupportAccessOpen(true)
              }}
            >
              <ShieldCheck className="mr-2 h-4 w-4" />
              Enter studio admin
            </Button>
          ) : null}
          <Button variant="outline" className="w-full sm:w-auto">Edit Studio</Button>
        </div>
      </div>

      <Dialog open={supportAccessOpen} onOpenChange={setSupportAccessOpen}>
        <DialogContent>
          <form className="space-y-5" onSubmit={handleStartSupportAccess}>
            <DialogHeader>
              <DialogTitle>Enter {studio.name} with full access</DialogTitle>
              <DialogDescription>
                This creates an audited, time-limited support session with the same permissions as the studio owner,
                including payments, payouts, account connections, communications, and destructive settings.
              </DialogDescription>
            </DialogHeader>

            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
              You remain identified as the HQ actor. Every non-read request is recorded against this session.
            </div>

            <div className="space-y-2">
              <Label htmlFor="support-access-reason">Reason for access</Label>
              <Textarea
                id="support-access-reason"
                value={supportAccessReason}
                onChange={(event) => setSupportAccessReason(event.target.value)}
                placeholder="For example: Investigating payout issue reported in support ticket 1234"
                maxLength={500}
                required
              />
              <p className="text-xs text-gray-500">Minimum 10 characters. This is retained in the audit record.</p>
            </div>

            <div className="space-y-2">
              <Label htmlFor="support-access-password">Confirm your HQ password</Label>
              <Input
                id="support-access-password"
                type="password"
                autoComplete="current-password"
                value={supportAccessPassword}
                onChange={(event) => setSupportAccessPassword(event.target.value)}
                required
              />
            </div>

            {supportAccessError ? (
              <p role="alert" className="text-sm font-medium text-red-600">{supportAccessError}</p>
            ) : null}

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setSupportAccessOpen(false)}>
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={
                  startingSupportAccess ||
                  supportAccessReason.trim().length < 10 ||
                  supportAccessPassword.length === 0
                }
              >
                {startingSupportAccess ? (
                  <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Confirming...</>
                ) : (
                  "Start full-access session"
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-6">
        <TabsList className="app-scrollbar w-fit max-w-full justify-start overflow-x-auto bg-white border shadow-sm">
          <TabsTrigger value="overview" className="flex items-center gap-2">
            <Building className="h-4 w-4" />
            Overview
          </TabsTrigger>
          <TabsTrigger value="communications" className="flex items-center gap-2">
            <MessageSquare className="h-4 w-4" />
            Communications
          </TabsTrigger>
          <TabsTrigger value="usage" className="flex items-center gap-2">
            <BarChart3 className="h-4 w-4" />
            Usage & Stats
          </TabsTrigger>
          <TabsTrigger value="settings" className="flex items-center gap-2">
            <Settings className="h-4 w-4" />
            Settings
          </TabsTrigger>
          <TabsTrigger value="features" className="flex items-center gap-2">
            <SlidersHorizontal className="h-4 w-4" />
            Features &amp; rules
          </TabsTrigger>
          <TabsTrigger value="onboarding" className="flex items-center gap-2">
            <ShipWheel className="h-4 w-4" />
            Onboarding
          </TabsTrigger>
        </TabsList>

        {/* Overview Tab */}
        <TabsContent value="overview" className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <Card className="border-0 shadow-sm">
              <CardContent className="p-5">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-lg bg-blue-100 flex items-center justify-center">
                    <Users className="h-5 w-5 text-blue-600" />
                  </div>
                  <div>
                    <p className="text-2xl font-bold text-gray-900">{studio._count.clients}</p>
                    <p className="text-sm text-gray-500">Clients</p>
                  </div>
                </div>
              </CardContent>
            </Card>
            <Card className="border-0 shadow-sm">
              <CardContent className="p-5">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-lg bg-violet-100 flex items-center justify-center">
                    <Calendar className="h-5 w-5 text-violet-600" />
                  </div>
                  <div>
                    <p className="text-2xl font-bold text-gray-900">{studio._count.classSessions}</p>
                    <p className="text-sm text-gray-500">Classes</p>
                  </div>
                </div>
              </CardContent>
            </Card>
            <Card className="border-0 shadow-sm">
              <CardContent className="p-5">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-lg bg-emerald-100 flex items-center justify-center">
                    <CheckCircle className="h-5 w-5 text-emerald-600" />
                  </div>
                  <div>
                    <p className="text-2xl font-bold text-gray-900">{studio._count.bookings}</p>
                    <p className="text-sm text-gray-500">Bookings</p>
                  </div>
                </div>
              </CardContent>
            </Card>
            <Card className="border-0 shadow-sm">
              <CardContent className="p-5">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-lg bg-amber-100 flex items-center justify-center">
                    <MapPin className="h-5 w-5 text-amber-600" />
                  </div>
                  <div>
                    <p className="text-2xl font-bold text-gray-900">{studio.locations.length}</p>
                    <p className="text-sm text-gray-500">Locations</p>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card className="border-0 shadow-sm">
              <CardHeader>
                <CardTitle>Owner</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="flex items-center gap-3 sm:gap-4">
                  <div className="w-12 h-12 rounded-full bg-violet-100 flex items-center justify-center text-violet-700 font-medium">
                    {studio.owner.firstName[0]}{studio.owner.lastName[0]}
                  </div>
                  <div className="min-w-0">
                    <p className="font-medium text-gray-900 truncate">{studio.owner.firstName} {studio.owner.lastName}</p>
                    <p className="text-sm text-gray-500 truncate">{studio.owner.email}</p>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card className="border-0 shadow-sm">
              <CardHeader>
                <CardTitle>Communication Status</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Mail className="h-4 w-4 text-gray-400" />
                    <span className="text-sm">Email</span>
                  </div>
                  {emailConfig.fromEmail ? (
                    <div className="flex items-center gap-2">
                      {emailConfig.domainStatus === "verified" ? (
                        <Badge className="bg-emerald-100 text-emerald-700">Verified</Badge>
                      ) : (
                        <Badge className="bg-amber-100 text-amber-700">Pending</Badge>
                      )}
                    </div>
                  ) : (
                    <Badge className="bg-gray-100 text-gray-600">Not configured</Badge>
                  )}
                </div>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Phone className="h-4 w-4 text-gray-400" />
                    <span className="text-sm">SMS</span>
                  </div>
                  {smsConfig.fromNumber ? (
                    <div className="flex items-center gap-2">
                      {smsConfig.isVerified ? (
                        <Badge className="bg-emerald-100 text-emerald-700">Verified</Badge>
                      ) : (
                        <Badge className="bg-amber-100 text-amber-700">Pending</Badge>
                      )}
                    </div>
                  ) : (
                    <Badge className="bg-gray-100 text-gray-600">Not configured</Badge>
                  )}
                </div>
              </CardContent>
            </Card>
          </div>

          <Card className="border-0 shadow-sm">
            <CardHeader>
              <CardTitle>Locations</CardTitle>
            </CardHeader>
            <CardContent>
              {studio.locations.length > 0 ? (
                <div className="space-y-3">
                  {studio.locations.map((location) => (
                    <div key={location.id} className="flex items-center justify-between p-4 bg-gray-50 rounded-lg">
                      <div className="flex items-center gap-3">
                        <MapPin className="h-5 w-5 text-gray-400" />
                        <div>
                          <p className="font-medium text-gray-900">{location.name}</p>
                          <p className="text-sm text-gray-500">
                            {location.address}, {location.city}, {location.state} {location.zipCode}
                          </p>
                        </div>
                      </div>
                      <Badge className={location.isActive ? "bg-emerald-100 text-emerald-700" : "bg-gray-100 text-gray-600"}>
                        {location.isActive ? "Active" : "Inactive"}
                      </Badge>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-gray-500">No locations configured</p>
              )}
            </CardContent>
          </Card>

          <Card className="border border-amber-200 bg-amber-50/40 shadow-sm">
            <CardHeader>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <CardTitle className="flex items-center gap-2">
                      <AlertCircle className="h-5 w-5 text-amber-600" />
                      Emergency backup Stripe
                    </CardTitle>
                    <Badge
                      variant={
                        backupStripeControl?.effectiveRouting === "BACKUP"
                          ? "warning"
                          : backupStripeControl?.effectiveRouting === "BLOCKED"
                            ? "destructive"
                            : "secondary"
                      }
                    >
                      {backupStripeControl?.effectiveRouting === "BACKUP"
                        ? "BACKUP ACTIVE"
                        : backupStripeControl?.effectiveRouting === "BLOCKED"
                          ? "BACKUP BLOCKED"
                          : "PRIMARY ACTIVE"}
                    </Badge>
                  </div>
                  <CardDescription className="mt-2">
                    Routes new payment attempts for this studio through the standalone backup account. Existing payments, refunds, and webhooks stay with the account that created them. Automatic renewals pause; backup memberships cover one paid period only.
                  </CardDescription>
                </div>
                <Switch
                  checked={backupStripeControl?.enabled ?? studio.backupStripeEnabled}
                  onCheckedChange={handleBackupStripeToggle}
                  disabled={backupStripeControlLoading || togglingBackupStripe}
                  aria-label={`Toggle emergency backup Stripe for ${studio.name}`}
                />
              </div>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              {backupStripeControlLoading ? (
                <div className="flex items-center gap-2 text-gray-600">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Checking backup Stripe configuration...
                </div>
              ) : backupStripeControl ? (
                <>
                  <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
                    <div className="rounded-lg border border-amber-100 bg-white p-3">
                      <p className="font-medium text-gray-900">Global switch</p>
                      <p className="mt-1 text-gray-600">
                        {backupStripeControl.masterEnabled ? "Armed in Vercel" : "Off in Vercel"}
                      </p>
                    </div>
                    <div className="rounded-lg border border-amber-100 bg-white p-3">
                      <p className="font-medium text-gray-900">Credentials</p>
                      <p className="mt-1 text-gray-600">
                        {backupStripeControl.configurationReady ? "Configured" : "Not ready"}
                      </p>
                    </div>
                    <div className="rounded-lg border border-amber-100 bg-white p-3">
                      <p className="font-medium text-gray-900">Backup account</p>
                      <p className="mt-1 text-gray-600">
                        {backupStripeControl.backupAccountLast4
                          ? `Account ending ${backupStripeControl.backupAccountLast4}`
                          : "Not configured"}
                      </p>
                    </div>
                    <div className="rounded-lg border border-amber-100 bg-white p-3">
                      <p className="font-medium text-gray-900">Stripe verification</p>
                      <p className="mt-1 text-gray-600">
                        {backupStripeControl.accountVerified
                          ? "Account matched; charges enabled"
                          : "Not verified"}
                      </p>
                    </div>
                  </div>
                  {backupStripeControl.blockingReasons.length > 0 && (
                    <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-red-800">
                      <p className="font-medium">Backup cannot be enabled yet</p>
                      <ul className="mt-1 list-disc space-y-1 pl-5">
                        {backupStripeControl.blockingReasons.map((reason) => (
                          <li key={reason}>{reason}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  <p className="text-gray-600">
                    Backup receipts remain in the standalone account for manual studio settlement. Turning this off preserves paid credits and the current membership period, but customers still need a new recurring method on the permanent processor.
                  </p>
                </>
              ) : (
                <p className="text-red-700">Unable to load backup Stripe status.</p>
              )}
            </CardContent>
          </Card>

          <Card className="border-0 shadow-sm">
            <CardHeader>
              <CardTitle>Teachers</CardTitle>
            </CardHeader>
            <CardContent>
              {studio.teachers.length > 0 ? (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {studio.teachers.map((teacher) => (
                    <div key={teacher.id} className="flex items-center gap-3 p-4 bg-gray-50 rounded-lg">
                      <div className="w-10 h-10 rounded-full bg-violet-100 flex items-center justify-center text-violet-700 font-medium text-sm">
                        {teacher.user.firstName[0]}{teacher.user.lastName[0]}
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="font-medium text-gray-900 truncate">{teacher.user.firstName} {teacher.user.lastName}</p>
                        <p className="text-xs text-gray-500 truncate">{teacher.user.email}</p>
                      </div>
                      {teacher.isActive ? (
                        <CheckCircle className="h-4 w-4 text-emerald-500" />
                      ) : (
                        <XCircle className="h-4 w-4 text-gray-400" />
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-gray-500">No teachers yet</p>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Communications Tab */}
        <TabsContent value="communications" className="space-y-6">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-lg font-semibold text-gray-900">Communication Settings</h2>
              <p className="text-sm text-gray-500">Configure email and SMS for this studio</p>
            </div>
            <Button onClick={saveCommunicationSettings} disabled={saving} className="bg-violet-600 hover:bg-violet-700">
              {saving ? (
                <>
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  Saving...
                </>
              ) : (
                <>
                  <Save className="h-4 w-4 mr-2" />
                  Save Changes
                </>
              )}
            </Button>
          </div>

          {/* Email Message */}
          {emailMessage && (
            <div className={`p-4 rounded-lg flex items-center gap-2 ${
              emailMessage.type === "success" ? "bg-green-50 text-green-700" : "bg-red-50 text-red-700"
            }`}>
              {emailMessage.type === "success" ? (
                <CheckCircle className="h-4 w-4" />
              ) : (
                <AlertCircle className="h-4 w-4" />
              )}
              <span>{emailMessage.text}</span>
            </div>
          )}

          {/* Email Preview Card */}
          <Card className="border-0 shadow-sm">
            <CardHeader className="pb-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 bg-violet-100 rounded-lg flex items-center justify-center">
                    <Mail className="h-5 w-5 text-violet-600" />
                  </div>
                  <div>
                    <CardTitle className="text-lg">Email Preview</CardTitle>
                    <CardDescription>How emails will appear to clients</CardDescription>
                  </div>
                </div>
                {getEmailStatusBadge(emailConfig.domainStatus)}
              </div>
            </CardHeader>
            <CardContent>
              <div className="bg-gray-50 rounded-lg p-4 border">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 bg-violet-600 rounded-full flex items-center justify-center text-white font-semibold">
                    {(emailConfig.fromName || studio?.name || "S").charAt(0)}
                  </div>
                  <div>
                    <p className="font-medium text-gray-900">{emailConfig.fromName || studio?.name}</p>
                    <p className="text-sm text-gray-500">&lt;{getPreviewEmail()}&gt;</p>
                  </div>
                </div>
              </div>
              
              {emailConfig.domainStatus !== "verified" && (
                <div className="mt-4 flex items-start gap-2 text-sm text-amber-700 bg-amber-50 p-3 rounded-lg">
                  <AlertCircle className="h-4 w-4 mt-0.5 flex-shrink-0" />
                  <p>
                    Without a verified domain, emails are sent from <strong>{studio?.subdomain}@notify.thecurrent.app</strong>. 
                    Add a custom domain below for branded emails.
                  </p>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Sender Details Card */}
          <Card className="border-0 shadow-sm">
            <CardHeader>
              <CardTitle>Sender Details</CardTitle>
              <CardDescription>Basic information shown on outgoing emails</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="fromName">From Name *</Label>
                  <Input
                    id="fromName"
                    value={emailConfig.fromName}
                    onChange={(e) => setEmailConfig({ ...emailConfig, fromName: e.target.value })}
                    placeholder="Zenith Pilates"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="replyToEmail">Reply-To Email *</Label>
                  <Input
                    id="replyToEmail"
                    type="email"
                    value={emailConfig.replyToEmail}
                    onChange={(e) => setEmailConfig({ ...emailConfig, replyToEmail: e.target.value })}
                    placeholder="hello@zenithpilates.com"
                  />
                  <p className="text-xs text-gray-500">Where client replies are sent (e.g., their Gmail)</p>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Custom Domain Card */}
          <Card className="border-0 shadow-sm">
            <CardHeader>
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 bg-emerald-100 rounded-lg flex items-center justify-center">
                  <Globe className="h-5 w-5 text-emerald-600" />
                </div>
                <div>
                  <CardTitle>Custom Domain</CardTitle>
                  <CardDescription>Send emails from the studio&apos;s own domain for better branding</CardDescription>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="domain">Domain</Label>
                  <Input
                    id="domain"
                    value={emailConfig.domain || ""}
                    onChange={(e) => setEmailConfig({ ...emailConfig, domain: e.target.value })}
                    placeholder="notify.zenithpilates.com"
                    disabled={emailConfig.domainStatus === "verified"}
                  />
                  <p className="text-xs text-gray-500">Usually a subdomain like notify.theirdomain.com</p>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="fromEmail">From Address</Label>
                  <div className="flex">
                    <Input
                      id="fromEmail"
                      value={emailConfig.fromEmail}
                      onChange={(e) => setEmailConfig({ ...emailConfig, fromEmail: e.target.value })}
                      placeholder="hello"
                      className="rounded-r-none"
                    />
                    <span className="flex items-center px-3 bg-gray-100 border border-l-0 rounded-r-md text-sm text-gray-500">
                      @{emailConfig.domain || "domain.com"}
                    </span>
                  </div>
                </div>
              </div>

              {/* DNS Records */}
              {emailConfig.dnsRecords && emailConfig.dnsRecords.length > 0 && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <h4 className="font-medium text-gray-900">DNS Records to Add</h4>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={handleVerifyDomain}
                      disabled={verifyingDomain}
                    >
                      {verifyingDomain ? (
                        <>
                          <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                          Checking...
                        </>
                      ) : (
                        <>
                          <RefreshCw className="h-4 w-4 mr-2" />
                          Verify Records
                        </>
                      )}
                    </Button>
                  </div>
                  
                  <p className="text-sm text-gray-600">
                    Add these records to the studio&apos;s DNS settings. Takes 5-10 minutes to propagate.
                  </p>

                  <div className="border rounded-lg overflow-hidden">
                    <table className="w-full text-sm">
                      <thead className="bg-gray-50">
                        <tr>
                          <th className="px-4 py-3 text-left font-medium text-gray-500">Type</th>
                          <th className="px-4 py-3 text-left font-medium text-gray-500">Name</th>
                          <th className="px-4 py-3 text-left font-medium text-gray-500">Value</th>
                          <th className="px-4 py-3 text-left font-medium text-gray-500">Status</th>
                          <th className="px-4 py-3"></th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {emailConfig.dnsRecords.map((record, index) => (
                          <tr key={index}>
                            <td className="px-4 py-3">
                              <Badge variant="secondary">{record.type}</Badge>
                            </td>
                            <td className="px-4 py-3 font-mono text-xs break-all max-w-[200px]">
                              {record.name}
                            </td>
                            <td className="px-4 py-3 font-mono text-xs break-all max-w-[300px]">
                              {record.value.substring(0, 50)}...
                            </td>
                            <td className="px-4 py-3">
                              {record.status === "verified" ? (
                                <Check className="h-5 w-5 text-green-600" />
                              ) : record.status === "failed" ? (
                                <X className="h-5 w-5 text-red-600" />
                              ) : (
                                <Clock className="h-5 w-5 text-amber-600" />
                              )}
                            </td>
                            <td className="px-4 py-3">
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => copyToClipboard(record.value, record.name)}
                              >
                                {copiedRecord === record.name ? (
                                  <Check className="h-4 w-4 text-green-600" />
                                ) : (
                                  <Copy className="h-4 w-4" />
                                )}
                              </Button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Save Button */}
              <div className="flex justify-end">
                <Button
                  onClick={handleSaveEmailConfig}
                  disabled={savingEmail || !emailConfig.fromName}
                  className="bg-violet-600 hover:bg-violet-700"
                >
                  {savingEmail ? (
                    <>
                      <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                      Saving...
                    </>
                  ) : (
                    <>
                      <Save className="h-4 w-4 mr-2" />
                      Save Email Settings
                    </>
                  )}
                </Button>
              </div>
            </CardContent>
          </Card>

          {/* SMS Configuration */}
          <Card className="border-0 shadow-sm">
            <CardHeader>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-lg bg-emerald-100 flex items-center justify-center">
                    <Phone className="h-5 w-5 text-emerald-600" />
                  </div>
                  <div>
                    <CardTitle>SMS Configuration</CardTitle>
                    <CardDescription>Setup SMS sending for reminders and communications</CardDescription>
                  </div>
                </div>
                {smsConfig.isVerified ? (
                  <Badge className="bg-emerald-100 text-emerald-700">
                    <CheckCircle className="h-3 w-3 mr-1" />
                    Verified
                  </Badge>
                ) : smsConfig.fromNumber ? (
                  <Badge className="bg-amber-100 text-amber-700">
                    <AlertCircle className="h-3 w-3 mr-1" />
                    Pending Verification
                  </Badge>
                ) : null}
              </div>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>SMS Provider</Label>
                  <Select
                    value={smsConfig.provider}
                    onValueChange={(value) => setSmsConfig({ ...smsConfig, provider: value })}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="twilio">Twilio (Recommended)</SelectItem>
                      <SelectItem value="messagebird">MessageBird</SelectItem>
                      <SelectItem value="vonage">Vonage (Nexmo)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label>From Phone Number</Label>
                  <Input
                    placeholder="+1234567890"
                    value={smsConfig.fromNumber}
                    onChange={(e) => setSmsConfig({ ...smsConfig, fromNumber: e.target.value })}
                  />
                  <p className="text-xs text-gray-500">Must be a verified number from your provider</p>
                </div>
              </div>

              {/* Provider-specific setup instructions */}
              {smsConfig.provider === "twilio" && (
                <div className="p-4 bg-red-50 rounded-lg border border-red-100">
                  <p className="text-sm font-medium text-red-800 mb-2">📱 Twilio Setup</p>
                  <ol className="text-sm text-red-700 space-y-1 list-decimal list-inside">
                    <li>Go to <span className="font-mono">twilio.com</span> and create an account</li>
                    <li>Buy a phone number (or use trial number)</li>
                    <li>Find Account SID and Auth Token on the Console Dashboard</li>
                    <li>Enter credentials below</li>
                  </ol>
                  <p className="text-xs text-red-600 mt-2">Trial: Free with +$15 credit • Paid: ~$0.0075/SMS</p>
                </div>
              )}

              {smsConfig.provider === "messagebird" && (
                <div className="p-4 bg-sky-50 rounded-lg border border-sky-100">
                  <p className="text-sm font-medium text-sky-800 mb-2">📱 MessageBird Setup</p>
                  <ol className="text-sm text-sky-700 space-y-1 list-decimal list-inside">
                    <li>Go to <span className="font-mono">messagebird.com</span> and create an account</li>
                    <li>Buy a virtual number</li>
                    <li>Get API key from Dashboard → Developers → API access</li>
                    <li>Enter credentials below</li>
                  </ol>
                </div>
              )}

              {smsConfig.provider === "vonage" && (
                <div className="p-4 bg-purple-50 rounded-lg border border-purple-100">
                  <p className="text-sm font-medium text-purple-800 mb-2">📱 Vonage Setup</p>
                  <ol className="text-sm text-purple-700 space-y-1 list-decimal list-inside">
                    <li>Go to <span className="font-mono">vonage.com</span> and create an account</li>
                    <li>Buy a virtual number</li>
                    <li>Get API Key and Secret from Dashboard</li>
                    <li>Enter credentials below</li>
                  </ol>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>{smsConfig.provider === "twilio" ? "Account SID" : "API Key"}</Label>
                  <Input
                    type="password"
                    placeholder={smsConfig.provider === "twilio" ? "ACxxxxxxxxxxxxxxxx" : "Enter API key"}
                    value={smsConfig.accountSid}
                    onChange={(e) => setSmsConfig({ ...smsConfig, accountSid: e.target.value })}
                  />
                </div>
                <div className="space-y-2">
                  <Label>{smsConfig.provider === "twilio" ? "Auth Token" : "API Secret"}</Label>
                  <Input
                    type="password"
                    placeholder="Enter auth token"
                    value={smsConfig.authToken}
                    onChange={(e) => setSmsConfig({ ...smsConfig, authToken: e.target.value })}
                  />
                </div>
              </div>

              <div className="p-4 bg-gray-50 rounded-lg space-y-4">
                <p className="text-sm font-medium text-gray-700">Usage Limits</p>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label>Monthly SMS Limit</Label>
                    <Input
                      type="number"
                      value={smsConfig.monthlyLimit}
                      onChange={(e) => setSmsConfig({ ...smsConfig, monthlyLimit: parseInt(e.target.value) || 1000 })}
                    />
                    <p className="text-xs text-gray-500">Maximum SMS messages per month</p>
                  </div>
                  <div className="space-y-2">
                    <Label>Current Month Usage</Label>
                    <div className="p-3 bg-white rounded border">
                      <p className="text-lg font-semibold text-gray-900">
                        {smsConfig.currentMonthUsage} / {smsConfig.monthlyLimit}
                      </p>
                      <div className="mt-2 w-full bg-gray-200 rounded-full h-2">
                        <div 
                          className="bg-emerald-500 h-2 rounded-full transition-all"
                          style={{ width: `${Math.min((smsConfig.currentMonthUsage / smsConfig.monthlyLimit) * 100, 100)}%` }}
                        />
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex gap-2">
                <Button variant="outline" size="sm">
                  Send Test SMS
                </Button>
                <Button variant="outline" size="sm">
                  Verify Number
                </Button>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* Usage Tab */}
        <TabsContent value="usage" className="space-y-6">
          <Card className="border-0 shadow-sm">
            <CardHeader>
              <CardTitle>Usage Statistics</CardTitle>
              <CardDescription>Communication metrics for this studio</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                <div className="p-4 bg-gray-50 rounded-lg text-center">
                  <p className="text-3xl font-bold text-gray-900">0</p>
                  <p className="text-sm text-gray-500">Emails Sent</p>
                </div>
                <div className="p-4 bg-gray-50 rounded-lg text-center">
                  <p className="text-3xl font-bold text-gray-900">0</p>
                  <p className="text-sm text-gray-500">SMS Sent</p>
                </div>
                <div className="p-4 bg-gray-50 rounded-lg text-center">
                  <p className="text-3xl font-bold text-gray-900">0%</p>
                  <p className="text-sm text-gray-500">Email Open Rate</p>
                </div>
                <div className="p-4 bg-gray-50 rounded-lg text-center">
                  <p className="text-3xl font-bold text-gray-900">0%</p>
                  <p className="text-sm text-gray-500">SMS Delivery Rate</p>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* Settings Tab */}
        <TabsContent value="settings" className="space-y-6">
          <Card className="border-0 shadow-sm">
            <CardHeader>
              <CardTitle>Studio Settings</CardTitle>
              <CardDescription>General configuration for this studio</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center justify-between p-4 bg-gray-50 rounded-lg">
                <div>
                  <p className="font-medium text-gray-900">Subdomain</p>
                  <p className="text-sm text-gray-500">{studio.subdomain}.pilates.app</p>
                </div>
                <Button variant="outline" size="sm">Edit</Button>
              </div>
              <div className="flex items-center justify-between p-4 bg-gray-50 rounded-lg">
                <div>
                  <p className="font-medium text-gray-900">Primary Color</p>
                  <div className="flex items-center gap-2 mt-1">
                    <div 
                      className="w-6 h-6 rounded-full border"
                      style={{ backgroundColor: studio.primaryColor }}
                    />
                    <span className="text-sm text-gray-500">{studio.primaryColor}</span>
                  </div>
                </div>
                <Button variant="outline" size="sm">Edit</Button>
              </div>
            </CardContent>
          </Card>

          <Card className="border-0 shadow-sm">
            <CardHeader>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    <CreditCard className="h-5 w-5 text-gray-400" />
                    Payment Access
                  </CardTitle>
                  <CardDescription>
                    Control whether this studio can use multiple Stripe accounts and multiple currencies.
                  </CardDescription>
                </div>
                <Button onClick={handleSavePaymentAccess} disabled={savingPaymentAccess}>
                  {savingPaymentAccess ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      Saving...
                    </>
                  ) : (
                    <>
                      <Save className="mr-2 h-4 w-4" />
                      Save Access
                    </>
                  )}
                </Button>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-start justify-between gap-4 rounded-xl border border-gray-100 bg-gray-50 p-4">
                <div>
                  <p className="font-medium text-gray-900">Allow multiple Stripe accounts and currencies</p>
                  <p className="mt-1 text-sm text-gray-500">
                    When off, this studio routes all payments through its single primary Stripe account and studio currency.
                  </p>
                </div>
                <Switch
                  checked={studio.multiStripeAccountsAllowed}
                  onCheckedChange={handlePaymentAccessChange}
                />
              </div>
              <div className="flex items-start justify-between gap-4 rounded-xl border border-gray-100 bg-gray-50 p-4">
                <div>
                  <p className="font-medium text-gray-900">Keep class credits separate by location</p>
                  <p className="mt-1 text-sm text-gray-500">
                    Use only for studios where packages must stay tied to a specific location and payment account.
                  </p>
                </div>
                <Switch
                  checked={studio.locationScopedCreditsEnabled}
                  onCheckedChange={handleLocationScopedCreditsChange}
                />
              </div>
              <div className="grid gap-3 text-sm md:grid-cols-2">
                <div className="rounded-lg border border-gray-100 bg-white p-4">
                  <p className="font-medium text-gray-900">HQ permission</p>
                  <p className="mt-1 text-gray-500">
                    {studio.multiStripeAccountsAllowed ? "Enabled for this studio" : "Restricted to one account"}
                  </p>
                </div>
                <div className="rounded-lg border border-gray-100 bg-white p-4">
                  <p className="font-medium text-gray-900">Routing mode</p>
                  <p className="mt-1 text-gray-500">
                    {studio.multiStripeAccountsAllowed && studio.multiStripeAccountsEnabled
                      ? "Location and currency routing active"
                      : "Single account and studio currency"}
                  </p>
                </div>
                <div className="rounded-lg border border-gray-100 bg-white p-4">
                  <p className="font-medium text-gray-900">Credit balances</p>
                  <p className="mt-1 text-gray-500">
                    {studio.locationScopedCreditsEnabled
                      ? "Separate balances per location"
                      : "Single studio-wide balance"}
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card className="border-0 shadow-sm">
            <CardHeader>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <CardTitle>Feature Visibility</CardTitle>
                  <CardDescription>
                    Hide unfinished areas for this studio immediately across studio, teacher, and client-facing dashboards.
                  </CardDescription>
                </div>
                <Button onClick={handleSaveFeatureVisibility} disabled={savingFeatureVisibility}>
                  {savingFeatureVisibility ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      Saving...
                    </>
                  ) : (
                    <>
                      <Save className="mr-2 h-4 w-4" />
                      Save Visibility
                    </>
                  )}
                </Button>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-start justify-between gap-4 rounded-xl border border-gray-100 bg-gray-50 p-4">
                <div>
                  <p className="font-medium text-gray-900">Enable all features for this studio</p>
                  <p className="mt-1 text-sm text-gray-500">Quickly show or hide every unfinished feature for this studio only.</p>
                </div>
                <Switch
                  checked={allStudioFeaturesEnabled}
                  onCheckedChange={(checked: boolean) =>
                    setFeatureVisibility({
                      classFlowsEnabled: checked,
                      reportsEnabled: checked,
                      inboxEnabled: checked,
                      formsEnabled: checked,
                      storeEnabled: checked,
                      marketingEnabled: checked,
                      communityEnabled: checked,
                      socialEnabled: checked,
                      leaderboardsEnabled: checked,
                      vaultEnabled: checked,
                      taskTrackerEnabled: checked,
                    })
                  }
                />
              </div>
              <div className="grid gap-4 md:grid-cols-2">
              {[
                {
                  key: "classFlowsEnabled",
                  title: "Class Flows",
                  description: "Studio and teacher class flow editing surfaces.",
                },
                {
                  key: "reportsEnabled",
                  title: "Reports",
                  description: "Studio reports, teacher report cards, and mobile reporting surfaces.",
                },
                {
                  key: "inboxEnabled",
                  title: "Inbox",
                  description: "Studio, teacher, and client messaging surfaces.",
                },
                {
                  key: "formsEnabled",
                  title: "Forms & Waivers",
                  description: "Client profile forms, waivers, and send/sign flows.",
                },
                {
                  key: "storeEnabled",
                  title: "Store & Commerce",
                  description: "Store links plus client-linked purchase panels.",
                },
                {
                  key: "marketingEnabled",
                  title: "Marketing",
                  description: "Marketing, campaigns, and automations surfaces.",
                },
                {
                  key: "communityEnabled",
                  title: "Community",
                  description: "Community navigation and related collaboration areas.",
                },
                {
                  key: "socialEnabled",
                  title: "Social Media",
                  description: "Teacher social media area and related social workflows.",
                },
                {
                  key: "leaderboardsEnabled",
                  title: "Leaderboards",
                  description: "Leaderboard views for studio and teacher portals.",
                },
                {
                  key: "vaultEnabled",
                  title: "Vault",
                  description: "Vault navigation and client-facing vault access.",
                },
                {
                  key: "taskTrackerEnabled",
                  title: "Task Tracker",
                  description: "The studio's private Task Tracker page and sidebar link. Only CURRENT can change this; CURRENT keeps its own HQ view either way.",
                },
              ].map((feature) => {
                const key = feature.key as StudioFeatureVisibilityField
                return (
                  <div key={feature.key} className="flex items-start justify-between gap-4 rounded-xl border border-gray-100 bg-gray-50 p-4">
                    <div>
                      <p className="font-medium text-gray-900">{feature.title}</p>
                      <p className="mt-1 text-sm text-gray-500">{feature.description}</p>
                    </div>
                    <Switch
                      checked={featureVisibility[key]}
                      onCheckedChange={(checked: boolean) => handleFeatureVisibilityChange(key, checked)}
                    />
                  </div>
                )
              })}
              </div>
            </CardContent>
          </Card>

          <Card className="border-0 shadow-sm border-red-200">
            <CardHeader>
              <CardTitle className="text-red-600">Danger Zone</CardTitle>
              <CardDescription>Irreversible actions</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center justify-between p-4 bg-red-50 rounded-lg">
                <div>
                  <p className="font-medium text-gray-900">Suspend Studio</p>
                  <p className="text-sm text-gray-500">Temporarily disable this studio</p>
                </div>
                <Button 
                  variant="outline" 
                  size="sm" 
                  className="text-red-600 border-red-200 hover:bg-red-50"
                  onClick={handleSuspendStudio}
                  disabled={suspending}
                >
                  {suspending ? <><Loader2 className="h-4 w-4 animate-spin mr-2" /> Suspending...</> : "Suspend"}
                </Button>
              </div>
              <div className="flex items-center justify-between p-4 bg-red-50 rounded-lg">
                <div>
                  <p className="font-medium text-gray-900">Delete Studio</p>
                  <p className="text-sm text-gray-500">Permanently delete this studio and all data</p>
                </div>
                <Button 
                  variant="destructive" 
                  size="sm"
                  onClick={handleDeleteStudio}
                  disabled={deleting}
                >
                  {deleting ? <><Loader2 className="h-4 w-4 animate-spin mr-2" /> Deleting...</> : "Delete"}
                </Button>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="features" className="space-y-6">
          {activeTab === "features" && <StudioFeaturesPanel studioId={studioId} />}
        </TabsContent>

        <TabsContent value="onboarding" className="space-y-6">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-lg font-semibold text-gray-900">Migration & Onboarding</h2>
              <p className="text-sm text-gray-500">
                Track competitor migration, import validation, and cutover readiness for this studio.
              </p>
            </div>
            <div className="flex items-center gap-3">
              <Button
                variant="outline"
                asChild
              >
                <a href={`/api/hq/studios/${studioId}/onboarding-manifest`} target="_blank" rel="noreferrer">
                  <Download className="mr-2 h-4 w-4" />
                  View Manifest
                </a>
              </Button>
              <Button onClick={handleSaveOnboarding} disabled={savingOnboarding}>
                {savingOnboarding ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    Saving...
                  </>
                ) : (
                  <>
                    <Save className="mr-2 h-4 w-4" />
                    Save Onboarding
                  </>
                )}
              </Button>
            </div>
          </div>

          <Card className="border-0 shadow-sm">
            <CardHeader>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <CardTitle>Studio App Package Requirements</CardTitle>
                  <CardDescription>
                    Manifest-derived readiness for preparing the private iOS and Android app package inputs.
                  </CardDescription>
                </div>
                {manifestPreview ? (
                  <Badge
                    className={
                      manifestPreview.appPackageRequirements.ready
                        ? "bg-emerald-100 text-emerald-700"
                        : "bg-amber-100 text-amber-700"
                    }
                  >
                    {manifestPreview.appPackageRequirements.ready ? "Required inputs ready" : "Missing required inputs"}
                  </Badge>
                ) : null}
              </div>
            </CardHeader>
            <CardContent className="space-y-5">
              {manifestLoading ? (
                <div className="flex items-center gap-2 rounded-lg bg-gray-50 p-4 text-sm text-gray-600">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Loading manifest requirements...
                </div>
              ) : manifestError ? (
                <div className="flex items-center gap-2 rounded-lg bg-red-50 p-4 text-sm text-red-700">
                  <AlertCircle className="h-4 w-4" />
                  {manifestError}
                </div>
              ) : manifestPreview ? (
                <>
                  {manifestPreview.appPackageRequirements.validationErrors.length ? (
                    <div className="rounded-xl border border-amber-100 bg-amber-50 p-4">
                      <div className="flex items-start gap-3">
                        <AlertCircle className="mt-0.5 h-4 w-4 text-amber-600" />
                        <div>
                          <p className="font-medium text-amber-950">Validation errors</p>
                          <div className="mt-2 space-y-1">
                            {manifestPreview.appPackageRequirements.validationErrors.map((error) => (
                              <p key={error.key} className="text-sm text-amber-800">
                                {error.message}
                              </p>
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 rounded-xl border border-emerald-100 bg-emerald-50 p-4 text-sm text-emerald-800">
                      <CheckCircle className="h-4 w-4" />
                      Required app package inputs are ready for dry-run validation.
                    </div>
                  )}

                  <div>
                    <div className="mb-3 flex items-center justify-between gap-3">
                      <h3 className="font-medium text-gray-900">Required for package prep</h3>
                      <span className="text-xs text-gray-500">
                        Generated {new Date(manifestPreview.generatedAt).toLocaleString()}
                      </span>
                    </div>
                    <div className="grid gap-3 md:grid-cols-2">
                      {manifestPreview.appPackageRequirements.required.map((item) => (
                        <div key={item.key} className="rounded-lg border border-gray-100 bg-gray-50 p-4">
                          <div className="flex items-start justify-between gap-3">
                            <div>
                              <p className="font-medium text-gray-900">{item.label}</p>
                              <p className="mt-1 text-xs text-gray-500">{item.description}</p>
                            </div>
                            {item.ready ? (
                              <CheckCircle className="h-4 w-4 text-emerald-600" />
                            ) : (
                              <AlertCircle className="h-4 w-4 text-amber-600" />
                            )}
                          </div>
                          <p className="mt-3 break-all font-mono text-xs text-gray-700">{item.value || "Missing"}</p>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div>
                    <h3 className="mb-3 font-medium text-gray-900">Recommended before release submission</h3>
                    <div className="grid gap-3 md:grid-cols-2">
                      {manifestPreview.appPackageRequirements.recommended.map((item) => (
                        <div key={item.key} className="rounded-lg border border-gray-100 bg-white p-4">
                          <div className="flex items-start justify-between gap-3">
                            <div>
                              <p className="font-medium text-gray-900">{item.label}</p>
                              <p className="mt-1 text-xs text-gray-500">{item.description}</p>
                            </div>
                            {item.ready ? (
                              <CheckCircle className="h-4 w-4 text-emerald-600" />
                            ) : (
                              <Clock className="h-4 w-4 text-gray-400" />
                            )}
                          </div>
                          <p className="mt-3 break-all font-mono text-xs text-gray-700">{item.value || "Not set"}</p>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div>
                    <div className="mb-3 flex items-center justify-between gap-3">
                      <h3 className="font-medium text-gray-900">Payment account readiness</h3>
                      <Badge
                        className={
                          manifestPreview.payments?.ready
                            ? "bg-emerald-100 text-emerald-700"
                            : "bg-amber-100 text-amber-700"
                        }
                      >
                        {manifestPreview.payments?.ready ? "Default account charge-ready" : "Payment setup needed"}
                      </Badge>
                    </div>
                    <div className="rounded-xl border border-gray-100 bg-white p-4">
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                        <div>
                          <p className="text-sm font-medium text-gray-900">
                            Multiple Stripe accounts {manifestPreview.payments?.multiStripeAccountsEnabled ? "enabled" : "disabled"}
                          </p>
                          <p className="text-xs text-gray-500">
                            HQ access: {manifestPreview.payments?.multiStripeAccountsAllowed ? "allowed" : "restricted"}
                          </p>
                          <p className="text-xs text-gray-500">
                            Default currency: {(manifestPreview.payments?.defaultCurrency || "not set").toUpperCase()}
                          </p>
                        </div>
                        <p className="text-xs text-gray-500">
                          {manifestPreview.payments?.accounts.length || 0} account{manifestPreview.payments?.accounts.length === 1 ? "" : "s"} configured
                        </p>
                      </div>
                      {manifestPreview.payments?.accounts.length ? (
                        <div className="mt-4 grid gap-3 md:grid-cols-2">
                          {manifestPreview.payments.accounts.map((account) => (
                            <div key={account.id} className="rounded-lg border border-gray-100 bg-gray-50 p-3">
                              <div className="flex items-start justify-between gap-2">
                                <div>
                                  <p className="font-medium text-gray-900">{account.label}</p>
                                  <p className="text-xs text-gray-500">
                                    {account.locationName || "Default studio account"} · {account.currency.toUpperCase()} · acct_...{account.accountIdLast4}
                                  </p>
                                </div>
                                <Badge className={account.chargesEnabled ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-700"}>
                                  {account.chargesEnabled ? "charge-ready" : account.status.toLowerCase()}
                                </Badge>
                              </div>
                              {account.isDefault ? <p className="mt-2 text-xs text-gray-500">Default fallback account</p> : null}
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="mt-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
                          No Stripe account records are configured yet. Connect the default account, then add location-specific accounts for multi-currency studios.
                        </p>
                      )}
                    </div>
                  </div>

                  <div>
                    <h3 className="mb-3 font-medium text-gray-900">Artifact status</h3>
                    <div className="grid gap-3 md:grid-cols-2">
                      {manifestPreview.appPackageRequirements.artifacts.map((artifact) => (
                        <div key={artifact.key} className="rounded-lg border border-gray-100 bg-white p-4">
                          <div className="flex items-start justify-between gap-3">
                            <div>
                              <p className="font-medium text-gray-900">{artifact.label}</p>
                              <p className="mt-1 text-xs text-gray-500">{artifact.description}</p>
                            </div>
                            <Badge className={artifact.required ? "bg-blue-100 text-blue-700" : "bg-gray-100 text-gray-600"}>
                              {artifact.required ? "required" : "optional"}
                            </Badge>
                          </div>
                          <p className="mt-3 break-all font-mono text-xs text-gray-700">{artifact.path}</p>
                          <p className="mt-2 text-xs text-gray-500">
                            Status: {artifact.status}; generated by {artifact.generatedBy}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div>
                    <h3 className="mb-3 font-medium text-gray-900">Release checklist links</h3>
                    <div className="grid gap-3 md:grid-cols-2">
                      {manifestPreview.appPackageRequirements.releaseChecklistLinks.map((link) => (
                        <div key={link.key} className="rounded-lg border border-gray-100 bg-white p-4">
                          <p className="font-medium text-gray-900">{link.label}</p>
                          <p className="mt-1 text-xs text-gray-500">{link.description}</p>
                          <p className="mt-3 break-all font-mono text-xs text-gray-700">{link.path}</p>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="rounded-xl border border-blue-100 bg-blue-50 p-4">
                    <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                      <div>
                        <p className="font-medium text-blue-950">Operator commands</p>
                        <p className="mt-1 text-sm text-blue-800">
                          These prepare local release inputs only. They do not build binaries or upload to app stores.
                        </p>
                      </div>
                      <Button variant="outline" size="sm" onClick={fetchOnboardingManifest} disabled={manifestLoading}>
                        {manifestLoading ? (
                          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                        ) : (
                          <RefreshCw className="mr-2 h-4 w-4" />
                        )}
                        Refresh
                      </Button>
                    </div>
                    <div className="mt-4 space-y-2">
                      {Object.entries(manifestPreview.appPackageRequirements.commands).map(([key, command]) => (
                        <div key={key} className="flex flex-col gap-2 rounded-lg bg-white p-3 sm:flex-row sm:items-center sm:justify-between">
                          <code className="break-all text-xs text-gray-800">{command}</code>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => copyToClipboard(command, `manifest-command-${key}`)}
                            className="shrink-0"
                          >
                            {copiedRecord === `manifest-command-${key}` ? (
                              <Check className="h-4 w-4 text-green-600" />
                            ) : (
                              <Copy className="h-4 w-4" />
                            )}
                          </Button>
                        </div>
                      ))}
                    </div>
                  </div>
                </>
              ) : null}
            </CardContent>
          </Card>

          <Card className="border-0 shadow-sm">
            <CardHeader>
              <CardTitle>Migration Source</CardTitle>
              <CardDescription>
                Capture the current provider and any labeling the onboarding team needs for import/cutover.
              </CardDescription>
            </CardHeader>
            <CardContent className="grid gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <Label>Source System</Label>
                <Select
                  value={studio.onboardingConfig?.sourceSystem ?? "NONE"}
                  onValueChange={(value) =>
                    setStudio((current) =>
                      current
                        ? {
                            ...current,
                            onboardingConfig: {
                              sourceSystem: value === "NONE" ? null : (value as "MINDBODY" | "MOMENCE" | "OTHER"),
                              sourceLabel: current.onboardingConfig?.sourceLabel ?? null,
                              exportReceived: current.onboardingConfig?.exportReceived ?? false,
                              importValidated: current.onboardingConfig?.importValidated ?? false,
                              historicalDataImported: current.onboardingConfig?.historicalDataImported ?? false,
                              cutoverScheduled: current.onboardingConfig?.cutoverScheduled ?? false,
                              notes: current.onboardingConfig?.notes ?? null,
                            },
                          }
                        : current
                    )
                  }
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Choose provider" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="NONE">No provider selected</SelectItem>
                    <SelectItem value="MINDBODY">Mindbody</SelectItem>
                    <SelectItem value="MOMENCE">Momence</SelectItem>
                    <SelectItem value="OTHER">Other</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="sourceLabel">Source Label</Label>
                <Input
                  id="sourceLabel"
                  placeholder="e.g. Momence export from Jan 2026"
                  value={studio.onboardingConfig?.sourceLabel ?? ""}
                  onChange={(event) =>
                    setStudio((current) =>
                      current
                        ? {
                            ...current,
                            onboardingConfig: {
                              sourceSystem: current.onboardingConfig?.sourceSystem ?? null,
                              sourceLabel: event.target.value,
                              exportReceived: current.onboardingConfig?.exportReceived ?? false,
                              importValidated: current.onboardingConfig?.importValidated ?? false,
                              historicalDataImported: current.onboardingConfig?.historicalDataImported ?? false,
                              cutoverScheduled: current.onboardingConfig?.cutoverScheduled ?? false,
                              notes: current.onboardingConfig?.notes ?? null,
                            },
                          }
                        : current
                    )
                  }
                />
              </div>
            </CardContent>
          </Card>

          <Card className="border-0 shadow-sm">
            <CardHeader>
              <CardTitle>Cutover Checklist</CardTitle>
              <CardDescription>
                These flags feed the canonical onboarding manifest used for app prep and studio go-live.
              </CardDescription>
            </CardHeader>
            <CardContent className="grid gap-4 md:grid-cols-2">
              {[
                ["exportReceived", "Export received from competitor"],
                ["importValidated", "Import validated"],
                ["historicalDataImported", "Historical data imported"],
                ["cutoverScheduled", "Cutover scheduled"],
              ].map(([key, label]) => (
                <label key={key} className="flex items-center gap-3 rounded-lg bg-gray-50 p-4">
                  <input
                    type="checkbox"
                    className="h-4 w-4"
                    checked={Boolean(studio.onboardingConfig?.[key as keyof NonNullable<Studio["onboardingConfig"]>])}
                    onChange={(event) =>
                      setStudio((current) =>
                        current
                          ? {
                              ...current,
                              onboardingConfig: {
                                sourceSystem: current.onboardingConfig?.sourceSystem ?? null,
                                sourceLabel: current.onboardingConfig?.sourceLabel ?? null,
                                exportReceived:
                                  key === "exportReceived"
                                    ? event.target.checked
                                    : current.onboardingConfig?.exportReceived ?? false,
                                importValidated:
                                  key === "importValidated"
                                    ? event.target.checked
                                    : current.onboardingConfig?.importValidated ?? false,
                                historicalDataImported:
                                  key === "historicalDataImported"
                                    ? event.target.checked
                                    : current.onboardingConfig?.historicalDataImported ?? false,
                                cutoverScheduled:
                                  key === "cutoverScheduled"
                                    ? event.target.checked
                                    : current.onboardingConfig?.cutoverScheduled ?? false,
                                notes: current.onboardingConfig?.notes ?? null,
                              },
                            }
                          : current
                      )
                    }
                  />
                  <div>
                    <p className="font-medium text-gray-900">{label}</p>
                    <p className="text-sm text-gray-500">
                      {key === "exportReceived" && "Competitor export has been received and is ready for mapping."}
                      {key === "importValidated" && "Imported data has been checked for accuracy."}
                      {key === "historicalDataImported" && "Historic clients, bookings, and classes are in Current."}
                      {key === "cutoverScheduled" && "The studio has a defined switchover date."}
                    </p>
                  </div>
                </label>
              ))}
            </CardContent>
          </Card>

          <Card className="border-0 shadow-sm">
            <CardHeader>
              <CardTitle>Migration Notes</CardTitle>
              <CardDescription>
                Operational notes for data mapping, exceptions, and go-live details. These flow into the onboarding manifest.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Textarea
                value={studio.onboardingConfig?.notes ?? ""}
                onChange={(event) =>
                  setStudio((current) =>
                    current
                      ? {
                          ...current,
                          onboardingConfig: {
                            sourceSystem: current.onboardingConfig?.sourceSystem ?? null,
                            sourceLabel: current.onboardingConfig?.sourceLabel ?? null,
                            exportReceived: current.onboardingConfig?.exportReceived ?? false,
                            importValidated: current.onboardingConfig?.importValidated ?? false,
                            historicalDataImported: current.onboardingConfig?.historicalDataImported ?? false,
                            cutoverScheduled: current.onboardingConfig?.cutoverScheduled ?? false,
                            notes: event.target.value,
                          },
                        }
                      : current
                  )
                }
                rows={8}
                placeholder="Any field mapping edge cases, class pack quirks, membership conversion notes, or go-live constraints..."
              />
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  )
}
