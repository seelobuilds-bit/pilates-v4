"use client"

import { useState, useEffect, useCallback } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { useSession } from "next-auth/react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  ConnectPayments,
  ConnectPayouts,
  ConnectBalances,
  ConnectNotificationBanner,
  ConnectComponentsProvider,
} from "@stripe/react-connect-js"
import { loadConnectAndInitialize } from "@stripe/connect-js/pure"
import { 
  CreditCard, 
  Loader2, 
  CheckCircle, 
  AlertCircle,
  ExternalLink,
  Settings,
  Banknote,
  ArrowRightLeft,
  Wallet,
  Smartphone,
  UserRound,
  Search
} from "lucide-react"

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
}

type StripeConnectInstance = Awaited<ReturnType<typeof loadConnectAndInitialize>>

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
}

type ProviderAccountRecord = {
  id: string
  provider: string
  environment: "SANDBOX" | "LIVE"
  label: string
  status: string
  acceptsNewPayments: boolean
  defaultCurrency: string
  supportedCurrencies: string[]
}

type ProviderRouteRecord = {
  id: string
  providerAccountId: string
  locationId: string | null
  currency: string
  purpose: "ON_SESSION" | "OFF_SESSION" | "CARD_PRESENT"
  environment: "SANDBOX" | "LIVE"
  status: string
  effectiveFrom: string
  effectiveUntil: string | null
  location: { id: string; name: string; isActive: boolean } | null
  providerAccount: {
    id: string
    provider: string
    environment: "SANDBOX" | "LIVE"
    label: string
    status: string
    acceptsNewPayments: boolean
  }
}

type StudioLocationRecord = {
  id: string
  name: string
  isActive: boolean
}

function providerName(value: string) {
  return value
    .toLowerCase()
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ")
}

function maskStripeAccountId(accountId: string | null | undefined) {
  if (!accountId) return "Not connected"
  if (accountId.startsWith("pending_")) return "Draft account"
  return `acct_...${accountId.slice(-4)}`
}

export default function PaymentsPage() {
  const { data: session } = useSession()
  const router = useRouter()
  const isDemoSession = session?.user?.isDemoSession === true
  const [stripeStatus, setStripeStatus] = useState<StripeStatus | null>(null)
  const [stripeAccounts, setStripeAccounts] = useState<StudioStripeAccountRecord[]>([])
  const [providerAccounts, setProviderAccounts] = useState<ProviderAccountRecord[]>([])
  const [providerRoutes, setProviderRoutes] = useState<ProviderRouteRecord[]>([])
  const [providerEnvironment, setProviderEnvironment] = useState<"SANDBOX" | "LIVE">(
    process.env.NODE_ENV === "production" ? "LIVE" : "SANDBOX"
  )
  const [studioLocations, setStudioLocations] = useState<StudioLocationRecord[]>([])
  const [selectedAccountRecordId, setSelectedAccountRecordId] = useState("")
  const [loading, setLoading] = useState(true)
  const [accountsLoading, setAccountsLoading] = useState(true)
  const [providerLoading, setProviderLoading] = useState(true)
  const [stripeConnectInstance, setStripeConnectInstance] = useState<StripeConnectInstance | null>(null)
  const [activeTab, setActiveTab] = useState<"overview" | "payments" | "payouts" | "collection">("overview")
  const [connectingStripe, setConnectingStripe] = useState(false)
  const [clientSearch, setClientSearch] = useState("")
  const [clients, setClients] = useState<Array<{ id: string; firstName: string; lastName: string; email: string; stripeCustomerId: string | null }>>([])
  const [selectedClientId, setSelectedClientId] = useState("")
  const [manualAmount, setManualAmount] = useState("")
  const [manualDescription, setManualDescription] = useState("")
  const [collectionMode, setCollectionMode] = useState<"CARD_ON_FILE" | "TAP_TO_PAY">("CARD_ON_FILE")
  const [selectedCollectionLocationId, setSelectedCollectionLocationId] = useState("__studio__")
  const [submittingCharge, setSubmittingCharge] = useState(false)
  const [manualChargeAttemptId, setManualChargeAttemptId] = useState("")
  const [chargeFeedback, setChargeFeedback] = useState<string | null>(null)
  const [membershipBillingActionCount, setMembershipBillingActionCount] = useState(0)
  const [membershipBillingBacklog, setMembershipBillingBacklog] = useState<{
    total: number
    agedBeyondWindow: number
    rolloutExcluded: number
    broken: number
    truncated: boolean
    scanLimitPerSource: number
  }>({
    total: 0,
    agedBeyondWindow: 0,
    rolloutExcluded: 0,
    broken: 0,
    truncated: false,
    scanLimitPerSource: 0,
  })

  const activeStripeAccounts = stripeAccounts.filter((account) => account.status !== "DISABLED" && !account.disabledAt)
  const selectedStripeAccount =
    activeStripeAccounts.find((account) => account.id === selectedAccountRecordId) ||
    activeStripeAccounts.find((account) => account.isDefault) ||
    activeStripeAccounts[0] ||
    null
  const activeProviderAccounts = providerAccounts.filter(
    (account) =>
      account.environment === providerEnvironment &&
      account.status === "ACTIVE" &&
      account.acceptsNewPayments
  )
  const activeProviderRoutes = providerRoutes.filter(
    (route) =>
      route.status === "ACTIVE" &&
      route.environment === providerEnvironment &&
      route.providerAccount.environment === providerEnvironment &&
      route.providerAccount.status === "ACTIVE" &&
      route.providerAccount.acceptsNewPayments &&
      Date.parse(route.effectiveFrom) <= Date.now() &&
      (!route.effectiveUntil || Date.parse(route.effectiveUntil) > Date.now())
  )
  const selectedCollectionLocation =
    selectedCollectionLocationId === "__studio__"
      ? null
      : studioLocations.find((location) => location.id === selectedCollectionLocationId) || null
  const selectedCollectionPurpose =
    collectionMode === "CARD_ON_FILE" ? "OFF_SESSION" : "CARD_PRESENT"
  const selectedProviderRoute =
    activeProviderRoutes.find(
      (route) =>
        route.locationId === (selectedCollectionLocation?.id || null) &&
        route.purpose === selectedCollectionPurpose
    ) || null
  const selectedSessionAccountRecordId =
    selectedStripeAccount && !selectedStripeAccount.isDraft && selectedStripeAccount.stripeAccountId !== stripeStatus?.accountId
      ? selectedStripeAccount.id
      : null
  const hasProviderPaymentAccount =
    activeProviderAccounts.length > 0 || activeProviderRoutes.length > 0
  const hasPaymentAccount = Boolean(
    stripeStatus?.connected || selectedStripeAccount || hasProviderPaymentAccount
  )
  const selectedAccountReady = selectedStripeAccount
    ? selectedStripeAccount.onboardingComplete && !selectedStripeAccount.isDraft
    : stripeStatus?.onboardingComplete === true
  const selectedChargesEnabled = selectedStripeAccount?.chargesEnabled ?? stripeStatus?.chargesEnabled ?? false
  const selectedPayoutsEnabled = selectedStripeAccount?.payoutsEnabled ?? stripeStatus?.payoutsEnabled ?? false
  const selectedDetailsSubmitted = selectedStripeAccount?.detailsSubmitted ?? stripeStatus?.detailsSubmitted ?? false

  const fetchAccountSession = useCallback(async (accountRecordId?: string | null) => {
    const res = await fetch("/api/studio/stripe/account-session", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(accountRecordId ? { accountRecordId } : {}),
    })
    if (!res.ok) {
      throw new Error("Failed to create account session")
    }
    const data = await res.json()
    return data.clientSecret
  }, [])

  useEffect(() => {
    fetchStripeStatus()
    fetchStripeAccounts()
    void fetchProviderContext()
    void fetch("/api/studio/membership-billing-attempts", { cache: "no-store" })
      .then((response) => response.ok ? response.json() : null)
      .then((data) => {
        setMembershipBillingActionCount(data?.actionRequiredCount || 0)
        setMembershipBillingBacklog({
          total: data?.billingBacklog?.counts?.total || 0,
          agedBeyondWindow:
            data?.billingBacklog?.counts?.agedBeyondWindow || 0,
          rolloutExcluded:
            data?.billingBacklog?.counts?.rolloutExcluded || 0,
          broken: data?.billingBacklog?.counts?.broken || 0,
          truncated: data?.billingBacklog?.scanned?.truncated === true,
          scanLimitPerSource:
            data?.billingBacklog?.scanned?.scanLimitPerSource || 0,
        })
      })
      .catch((error) => console.error("Error fetching membership billing alerts:", error))
  }, [])

  useEffect(() => {
    if (hasProviderPaymentAccount && !selectedAccountReady) {
      setActiveTab("collection")
    }
  }, [hasProviderPaymentAccount, selectedAccountReady])

  useEffect(() => {
    if (selectedAccountReady) {
      initializeStripeConnect(selectedSessionAccountRecordId)
    } else {
      setStripeConnectInstance(null)
    }
  }, [selectedAccountReady, selectedSessionAccountRecordId])

  useEffect(() => {
    if (selectedAccountReady || hasProviderPaymentAccount) {
      void fetchClients(clientSearch)
    }
  }, [selectedAccountReady, hasProviderPaymentAccount, clientSearch])

  useEffect(() => {
    setManualChargeAttemptId("")
  }, [
    selectedClientId,
    manualAmount,
    manualDescription,
    collectionMode,
    selectedCollectionLocationId,
  ])

  const fetchProviderContext = async () => {
    setProviderLoading(true)
    try {
      const [accountsResponse, routesResponse, locationsResponse] = await Promise.all([
        fetch("/api/studio/payment-providers/accounts", { cache: "no-store" }),
        fetch("/api/studio/payment-providers/routes", { cache: "no-store" }),
        fetch("/api/studio/locations", { cache: "no-store" }),
      ])
      if (accountsResponse.ok) {
        const data = await accountsResponse.json()
        setProviderAccounts(Array.isArray(data.accounts) ? data.accounts : [])
      }
      if (routesResponse.ok) {
        const data = await routesResponse.json()
        setProviderRoutes(Array.isArray(data.routes) ? data.routes : [])
        if (data.runtimeEnvironment === "SANDBOX" || data.runtimeEnvironment === "LIVE") {
          setProviderEnvironment(data.runtimeEnvironment)
        }
      }
      if (locationsResponse.ok) {
        const data = await locationsResponse.json()
        const locations = Array.isArray(data)
          ? data.filter((location): location is StudioLocationRecord =>
              Boolean(location?.id && location?.name && location?.isActive !== false)
            )
          : []
        setStudioLocations(locations)
        setSelectedCollectionLocationId((current) =>
          current === "__studio__" || locations.some((location) => location.id === current)
            ? current
            : "__studio__"
        )
      }
    } catch (error) {
      console.error("Error fetching provider payment context:", error)
    } finally {
      setProviderLoading(false)
    }
  }

  const fetchStripeStatus = async () => {
    try {
      const res = await fetch("/api/studio/stripe/connect")
      if (res.ok) {
        const data = await res.json()
        setStripeStatus(data)
      }
    } catch (error) {
      console.error("Error fetching Stripe status:", error)
    } finally {
      setLoading(false)
    }
  }

  const fetchStripeAccounts = async () => {
    setAccountsLoading(true)
    try {
      const res = await fetch("/api/studio/stripe/accounts", { cache: "no-store" })
      if (!res.ok) return
      const data = await res.json()
      const accounts = Array.isArray(data.accounts) ? data.accounts as StudioStripeAccountRecord[] : []
      setStripeAccounts(accounts)
      setSelectedAccountRecordId((current) => {
        if (current && accounts.some((account) => account.id === current)) return current
        const activeAccounts = accounts.filter((account) => account.status !== "DISABLED" && !account.disabledAt)
        return activeAccounts.find((account) => account.isDefault)?.id || activeAccounts[0]?.id || ""
      })
    } catch (error) {
      console.error("Error fetching Stripe accounts:", error)
    } finally {
      setAccountsLoading(false)
    }
  }

  const initializeStripeConnect = async (accountRecordId?: string | null) => {
    try {
      const instance = await loadConnectAndInitialize({
        publishableKey: process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY!,
        fetchClientSecret: () => fetchAccountSession(accountRecordId),
        appearance: {
          overlays: "dialog",
          variables: {
            colorPrimary: "#e3120b",
            colorBackground: "#ffffff",
            fontFamily: "Inter, system-ui, sans-serif",
            borderRadius: "8px",
          },
        },
      })
      setStripeConnectInstance(instance)
    } catch (error) {
      console.error("Error initializing Stripe Connect:", error)
    }
  }

  const fetchClients = async (search = "") => {
    try {
      const params = new URLSearchParams()
      if (search.trim()) params.set("search", search.trim())
      const res = await fetch(`/api/studio/stripe/charge?${params.toString()}`)
      if (res.ok) {
        const data = await res.json()
        setClients(data.clients || [])
        if (!selectedClientId && data.clients?.[0]?.id) {
          setSelectedClientId(data.clients[0].id)
        }
      }
    } catch (error) {
      console.error("Error fetching clients:", error)
    }
  }

  const handleCreateCharge = async () => {
    setChargeFeedback(null)
    if (!selectedClientId) {
      setChargeFeedback("Select a client first.")
      return
    }

    const amount = Number(manualAmount)
    if (!Number.isFinite(amount) || amount <= 0) {
      setChargeFeedback("Enter a valid amount.")
      return
    }

    setSubmittingCharge(true)
    try {
      const chargeAttemptId = manualChargeAttemptId || window.crypto.randomUUID()
      if (!manualChargeAttemptId) setManualChargeAttemptId(chargeAttemptId)
      const res = await fetch("/api/studio/stripe/charge", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          clientId: selectedClientId,
          amount,
          description: manualDescription,
          mode: collectionMode,
          locationId: selectedCollectionLocation?.id || null,
          chargeAttemptId,
        }),
      })

      const data = await res.json()
      if (!res.ok) {
        if (
          data.code === "PROVIDER_MANUAL_CHARGE_TERMINAL_FAILED" ||
          data.code === "PROVIDER_MANUAL_CHARGE_CANCELED" ||
          data.code === "SAVED_METHOD_AUTHORITY_MISSING" ||
          data.code === "SAVED_METHOD_AUTHORITY_AMBIGUOUS" ||
          data.code === "SAVED_METHOD_UNSUPPORTED"
        ) {
          setManualChargeAttemptId("")
        }
        setChargeFeedback(data.error || "Failed to create charge.")
        setSubmittingCharge(false)
        return
      }

      if (collectionMode === "TAP_TO_PAY") {
        setChargeFeedback(`In-person collection created. Reference: ${data.payment?.mobileTapToPayReference || "pending"}`)
      } else {
        setChargeFeedback(`Charge created successfully. Status: ${data.payment?.status || "PROCESSING"}`)
      }
      setManualAmount("")
      setManualDescription("")
      setManualChargeAttemptId("")
    } catch (error) {
      console.error("Error creating charge:", error)
      setChargeFeedback("Failed to create charge.")
    } finally {
      setSubmittingCharge(false)
    }
  }

  const handleConnectStripe = async () => {
    if (isDemoSession) {
      alert("Demo account is read-only.")
      return
    }
    setConnectingStripe(true)
    try {
      const res = await fetch("/api/studio/stripe/connect", {
        method: "POST",
      })
      
      if (res.ok) {
        const data = await res.json()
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

  const handleContinueOnboarding = async () => {
    if (isDemoSession) {
      alert("Demo account is read-only.")
      return
    }
    setConnectingStripe(true)
    try {
      const useSelectedAccountOnboarding =
        selectedStripeAccount && selectedStripeAccount.stripeAccountId !== stripeStatus?.accountId
      const res = useSelectedAccountOnboarding
        ? await fetch(`/api/studio/stripe/accounts/${selectedStripeAccount.id}`, {
            method: "POST",
          })
        : await fetch("/api/studio/stripe/connect", {
            method: "POST",
          })
      
      if (res.ok) {
        const data = await res.json()
        window.location.href = data.url
      }
    } catch (error) {
      console.error("Error:", error)
    } finally {
      setConnectingStripe(false)
    }
  }

  const membershipBillingAlert =
    membershipBillingActionCount > 0 || membershipBillingBacklog.total > 0 ? (
    <div className="mb-6 flex flex-col gap-3 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-start gap-2">
        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
        <p>
          <strong>Membership billing needs attention.</strong>{" "}
          {membershipBillingActionCount > 0
            ? `${membershipBillingActionCount} recorded billing attempt${membershipBillingActionCount === 1 ? "" : "s"} require action. `
            : ""}
          {membershipBillingBacklog.total > 0
            ? `${membershipBillingBacklog.total} subscription${membershipBillingBacklog.total === 1 ? "" : "s"} appear in the separate overdue/backlog scan; these counts can overlap. `
            : ""}
          {membershipBillingBacklog.agedBeyondWindow > 0
            ? `${membershipBillingBacklog.agedBeyondWindow} are too old for an automatic catch-up charge. `
            : ""}
          {membershipBillingBacklog.rolloutExcluded > 0
            ? `${membershipBillingBacklog.rolloutExcluded} are outside the enabled billing rollout. `
            : ""}
          {membershipBillingBacklog.truncated
            ? `The scan reached its ${membershipBillingBacklog.scanLimitPerSource}-record per-source limit, so backlog totals are minimums. `
            : ""}
          Review these before collecting money or granting new credits.
        </p>
      </div>
      <Button variant="outline" size="sm" asChild>
        <Link href="/api/studio/membership-billing-attempts?format=csv">Export recorded attempts</Link>
      </Button>
    </div>
  ) : null

  if (loading || providerLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-violet-600" />
      </div>
    )
  }

  // Not configured
  if (stripeStatus?.configured === false && !hasProviderPaymentAccount) {
    return (
      <div className="px-3 py-4 sm:px-4 sm:py-5 lg:p-8 bg-gray-50/50 min-h-screen">
        <div className="mb-8">
          <h1 className="text-2xl font-bold text-gray-900">Payments</h1>
          <p className="text-gray-500 mt-1">Accept payments from your clients</p>
        </div>

        {membershipBillingAlert}

        {isDemoSession && (
          <div className="mb-6 max-w-xl rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
            Demo mode is read-only. Stripe onboarding is disabled here.
          </div>
        )}

        <Card className="border-0 shadow-sm max-w-xl">
          <CardContent className="p-6 sm:p-8">
            <div className="flex items-start gap-3">
              <AlertCircle className="h-6 w-6 text-amber-600 mt-0.5" />
              <div>
                <h3 className="font-medium text-amber-900 mb-1">Stripe Not Configured</h3>
                <p className="text-sm text-amber-700">
                  The payment system hasn&apos;t been set up yet. Please contact your platform administrator.
                </p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
    )
  }

  if (accountsLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-violet-600" />
      </div>
    )
  }

  // Not connected
  if (!hasPaymentAccount && !accountsLoading) {
    return (
      <div className="px-3 py-4 sm:px-4 sm:py-5 lg:p-8 bg-gray-50/50 min-h-screen">
        <div className="mb-8">
          <h1 className="text-2xl font-bold text-gray-900">Payments</h1>
          <p className="text-gray-500 mt-1">Accept payments from your clients</p>
        </div>

        {membershipBillingAlert}

        <Card className="border-0 shadow-sm max-w-xl">
          <CardContent className="p-6 text-center sm:p-8">
            <div className="w-20 h-20 bg-violet-100 rounded-full flex items-center justify-center mx-auto mb-6">
              <CreditCard className="h-10 w-10 text-violet-600" />
            </div>
            <h2 className="text-xl font-semibold text-gray-900 mb-2">Start Accepting Payments</h2>
            <p className="text-gray-500 mb-6 max-w-md mx-auto">
              Connect your Stripe account to start accepting credit card payments from your clients. 
              Setup takes just a few minutes.
            </p>
            <Button 
              onClick={handleConnectStripe}
              disabled={connectingStripe || isDemoSession}
              size="lg"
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

            <div className="mt-8 pt-6 border-t">
              <div className="grid grid-cols-1 gap-4 text-center sm:grid-cols-3">
                <div>
                  <div className="w-10 h-10 bg-emerald-100 rounded-lg flex items-center justify-center mx-auto mb-2">
                    <CheckCircle className="h-5 w-5 text-emerald-600" />
                  </div>
                  <p className="text-xs text-gray-500">Secure payments</p>
                </div>
                <div>
                  <div className="w-10 h-10 bg-blue-100 rounded-lg flex items-center justify-center mx-auto mb-2">
                    <Banknote className="h-5 w-5 text-blue-600" />
                  </div>
                  <p className="text-xs text-gray-500">Fast payouts</p>
                </div>
                <div>
                  <div className="w-10 h-10 bg-violet-100 rounded-lg flex items-center justify-center mx-auto mb-2">
                    <ArrowRightLeft className="h-5 w-5 text-violet-600" />
                  </div>
                  <p className="text-xs text-gray-500">All cards accepted</p>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
    )
  }

  // Onboarding incomplete
  if (!selectedAccountReady && !hasProviderPaymentAccount) {
    return (
      <div className="px-3 py-4 sm:px-4 sm:py-5 lg:p-8 bg-gray-50/50 min-h-screen">
        <div className="mb-8">
          <h1 className="text-2xl font-bold text-gray-900">Payments</h1>
          <p className="text-gray-500 mt-1">Accept payments from your clients</p>
        </div>

        {membershipBillingAlert}

        {isDemoSession && (
          <div className="mb-6 max-w-xl rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
            Demo mode is read-only. Stripe onboarding is disabled here.
          </div>
        )}

        <Card className="border-0 shadow-sm max-w-xl">
          <CardContent className="p-6 text-center sm:p-8">
            <div className="w-20 h-20 bg-amber-100 rounded-full flex items-center justify-center mx-auto mb-6">
              <AlertCircle className="h-10 w-10 text-amber-600" />
            </div>
            <h2 className="text-xl font-semibold text-gray-900 mb-2">Complete Your Setup</h2>
            <p className="text-gray-500 mb-6 max-w-md mx-auto">
              Your Stripe account is connected but setup isn&apos;t complete.
              Finish the onboarding to start accepting payments.
            </p>

            <div className="mb-6 grid max-w-xs grid-cols-1 gap-4 text-left mx-auto sm:grid-cols-2">
              <div className="flex items-center gap-2">
                {selectedChargesEnabled ? (
                  <CheckCircle className="h-4 w-4 text-emerald-500" />
                ) : (
                  <div className="h-4 w-4 rounded-full border-2 border-gray-300" />
                )}
                <span className="text-sm text-gray-600">Payments</span>
              </div>
              <div className="flex items-center gap-2">
                {selectedPayoutsEnabled ? (
                  <CheckCircle className="h-4 w-4 text-emerald-500" />
                ) : (
                  <div className="h-4 w-4 rounded-full border-2 border-gray-300" />
                )}
                <span className="text-sm text-gray-600">Payouts</span>
              </div>
              <div className="flex items-center gap-2">
                {selectedDetailsSubmitted ? (
                  <CheckCircle className="h-4 w-4 text-emerald-500" />
                ) : (
                  <div className="h-4 w-4 rounded-full border-2 border-gray-300" />
                )}
                <span className="text-sm text-gray-600">Details</span>
              </div>
            </div>

            <Button 
              onClick={handleContinueOnboarding}
              disabled={connectingStripe || isDemoSession}
              size="lg"
              className="bg-violet-600 hover:bg-violet-700"
            >
              {connectingStripe ? (
                <>
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  Loading...
                </>
              ) : (
                <>
                  <ExternalLink className="h-4 w-4 mr-2" />
                  Continue Setup
                </>
              )}
            </Button>
          </CardContent>
        </Card>
      </div>
    )
  }

  // Connected - show dashboard
  return (
    <div className="px-3 py-4 sm:px-4 sm:py-5 lg:p-8 bg-gray-50/50 min-h-screen">
      <div className="mb-8 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Payments</h1>
          <p className="text-gray-500 mt-1">Manage your payments and payouts</p>
        </div>
        <div className="flex items-center gap-3">
          <Badge className="bg-emerald-100 text-emerald-700">
            <CheckCircle className="h-3 w-3 mr-1" />
            {hasProviderPaymentAccount
              ? `${activeProviderAccounts.length} active provider account${activeProviderAccounts.length === 1 ? "" : "s"}`
              : "Stripe connected"}
          </Badge>
          <Button 
            variant="outline" 
            size="sm"
            onClick={() =>
              router.push(
                hasProviderPaymentAccount
                  ? "/studio/settings/payment-providers"
                  : "/studio/settings"
              )
            }
          >
            <Settings className="h-4 w-4 mr-2" />
            Settings
          </Button>
        </div>
      </div>

      {membershipBillingAlert}

      {selectedAccountReady && <Card className="mb-6 border-0 shadow-sm">
        <CardContent className="p-4 sm:p-5">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="min-w-0">
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <p className="font-semibold text-gray-900">
                  {selectedStripeAccount?.label || stripeStatus?.businessName || "Primary Stripe account"}
                </p>
                <Badge className="bg-emerald-100 text-emerald-700">
                  <CheckCircle className="h-3 w-3 mr-1" />
                  Active
                </Badge>
                {selectedStripeAccount?.isDefault && <Badge variant="outline">Default</Badge>}
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-gray-500">
                <span>{maskStripeAccountId(selectedStripeAccount?.stripeAccountId || stripeStatus?.accountId)}</span>
                <span>Currency: {(selectedStripeAccount?.currency || stripeStatus?.currency || "usd").toUpperCase()}</span>
                {(selectedStripeAccount?.businessName || stripeStatus?.email) && (
                  <span>{selectedStripeAccount?.businessName || stripeStatus?.email}</span>
                )}
              </div>
            </div>

            {activeStripeAccounts.length > 1 && (
              <div className="w-full lg:w-80">
                <Label htmlFor="stripe-account-view" className="mb-2 block text-xs font-medium uppercase text-gray-500">
                  View Stripe account
                </Label>
                <select
                  id="stripe-account-view"
                  value={selectedStripeAccount?.id || ""}
                  onChange={(event) => {
                    setStripeConnectInstance(null)
                    setSelectedAccountRecordId(event.target.value)
                  }}
                  className="w-full rounded-lg border bg-white px-3 py-2 text-sm"
                >
                  {activeStripeAccounts.map((account) => (
                    <option key={account.id} value={account.id}>
                      {account.label} · {account.currency.toUpperCase()} · {maskStripeAccountId(account.stripeAccountId)}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        </CardContent>
      </Card>}

      {hasProviderPaymentAccount && (
        <Card className="mb-6 border-0 shadow-sm">
          <CardContent className="p-4 sm:p-5">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  <p className="font-semibold text-gray-900">Server-routed payment accounts</p>
                  <Badge className="bg-emerald-100 text-emerald-700">
                    <CheckCircle className="mr-1 h-3 w-3" />
                    Active
                  </Badge>
                </div>
                <p className="max-w-3xl text-sm text-gray-600">
                  The server chooses the processor account from the payment location below. Saved cards stay with the account where the client originally saved them and are never copied to a replacement provider.
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {activeProviderAccounts.map((account) => (
                    <Badge key={account.id} variant="outline">
                      {providerName(account.provider)} · {account.label} · {account.environment.toLowerCase()}
                    </Badge>
                  ))}
                </div>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => router.push("/studio/settings/payment-providers")}
              >
                <Settings className="mr-2 h-4 w-4" />
                Manage routes
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Tabs */}
      <div className="mb-6 flex gap-2 overflow-x-auto whitespace-nowrap">
        {selectedAccountReady && (
          <>
            <button
              onClick={() => setActiveTab("overview")}
              className={`shrink-0 px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
                activeTab === "overview"
                  ? "bg-violet-600 text-white"
                  : "bg-white text-gray-600 hover:bg-gray-100"
              }`}
            >
              <Wallet className="h-4 w-4 inline mr-2" />
              Overview
            </button>
            <button
              onClick={() => setActiveTab("payments")}
              className={`shrink-0 px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
                activeTab === "payments"
                  ? "bg-violet-600 text-white"
                  : "bg-white text-gray-600 hover:bg-gray-100"
              }`}
            >
              <CreditCard className="h-4 w-4 inline mr-2" />
              Payments
            </button>
            <button
              onClick={() => setActiveTab("payouts")}
              className={`shrink-0 px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
                activeTab === "payouts"
                  ? "bg-violet-600 text-white"
                  : "bg-white text-gray-600 hover:bg-gray-100"
              }`}
            >
              <Banknote className="h-4 w-4 inline mr-2" />
              Payouts
            </button>
          </>
        )}
        <button
          onClick={() => setActiveTab("collection")}
          className={`shrink-0 px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
            activeTab === "collection"
              ? "bg-violet-600 text-white"
              : "bg-white text-gray-600 hover:bg-gray-100"
          }`}
        >
          <Smartphone className="h-4 w-4 inline mr-2" />
          Collection Modes
        </button>
      </div>

      {activeTab === "collection" ? (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1.1fr_0.9fr]">
          <Card className="border-0 shadow-sm">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-lg">
                <ArrowRightLeft className="h-5 w-5 text-gray-400" />
                Charge a client account
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="client-search">Find client</Label>
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                  <Input
                    id="client-search"
                    value={clientSearch}
                    onChange={(event) => setClientSearch(event.target.value)}
                    placeholder="Search by client name or email"
                    className="pl-9"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="client-picker">Client</Label>
                <select
                  id="client-picker"
                  value={selectedClientId}
                  onChange={(event) => setSelectedClientId(event.target.value)}
                  className="w-full rounded-lg border bg-white px-3 py-2 text-sm"
                >
                  <option value="">Select a client</option>
                  {clients.map((client) => (
                    <option key={client.id} value={client.id}>
                      {client.firstName} {client.lastName} • {client.email}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="collection-location">Payment location</Label>
                  <select
                    id="collection-location"
                    value={selectedCollectionLocationId}
                    onChange={(event) => setSelectedCollectionLocationId(event.target.value)}
                    className="w-full rounded-lg border bg-white px-3 py-2 text-sm"
                  >
                    <option value="__studio__">Studio default</option>
                    {studioLocations.map((location) => (
                      <option key={location.id} value={location.id}>
                        {location.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="collection-mode">Collection mode</Label>
                  <select
                    id="collection-mode"
                    value={collectionMode}
                    onChange={(event) =>
                      setCollectionMode(
                        event.target.value as "CARD_ON_FILE" | "TAP_TO_PAY"
                      )
                    }
                    className="w-full rounded-lg border bg-white px-3 py-2 text-sm"
                  >
                    <option value="CARD_ON_FILE">Charge saved payment method</option>
                    <option value="TAP_TO_PAY">Card present / in person</option>
                  </select>
                </div>
              </div>

              <div
                className={`rounded-lg border px-3 py-3 text-sm ${
                  selectedProviderRoute
                    ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                    : "border-amber-200 bg-amber-50 text-amber-900"
                }`}
              >
                {selectedProviderRoute ? (
                  <>
                    The server will use {providerName(selectedProviderRoute.providerAccount.provider)} account “{selectedProviderRoute.providerAccount.label}” for {selectedCollectionLocation?.name || "the studio default"} ({selectedProviderRoute.currency.toUpperCase()}, {selectedProviderRoute.environment.toLowerCase()}).
                  </>
                ) : hasProviderPaymentAccount ? (
                  <>
                    No active {collectionMode === "CARD_ON_FILE" ? "saved-card" : "card-present"} route is shown for {selectedCollectionLocation?.name || "the studio default"}. The server will use a legacy Stripe route only when this exact scope has no provider route; otherwise it stops safely.
                  </>
                ) : (
                  <>
                    This uses the existing Stripe account assigned to {selectedCollectionLocation?.name || "the studio default"}.
                  </>
                )}
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="charge-amount">Amount</Label>
                  <Input
                    id="charge-amount"
                    type="number"
                    min="0"
                    step="0.01"
                    value={manualAmount}
                    onChange={(event) => setManualAmount(event.target.value)}
                    placeholder="49.00"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="charge-description">Description</Label>
                  <Input
                    id="charge-description"
                    value={manualDescription}
                    onChange={(event) => setManualDescription(event.target.value)}
                    placeholder="Matcha order, socks, or custom sale"
                  />
                </div>
              </div>

              {collectionMode === "CARD_ON_FILE" && hasProviderPaymentAccount && (
                <p className="text-sm text-gray-600">
                  The client must have an active saved payment method and consent on this exact provider account. A card saved with another processor or location account will not be reused.
                </p>
              )}

              {chargeFeedback && (
                <div className="rounded-lg border border-violet-200 bg-violet-50 px-3 py-2 text-sm text-violet-800">
                  {chargeFeedback}
                </div>
              )}

              <Button
                onClick={handleCreateCharge}
                disabled={submittingCharge || isDemoSession}
                className="bg-violet-600 hover:bg-violet-700"
              >
                {submittingCharge ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <CreditCard className="mr-2 h-4 w-4" />
                )}
                {collectionMode === "TAP_TO_PAY"
                  ? "Start in-person collection"
                  : "Charge client account"}
              </Button>
            </CardContent>
          </Card>

          <div className="space-y-6">
            <Card className="border-0 shadow-sm">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-lg">
                  <Wallet className="h-5 w-5 text-gray-400" />
                  How routing works
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 text-sm text-gray-600">
                <p>Choose the location first. The server pins the matching processor account and credentials before it asks the provider to collect money.</p>
                <p>If the result is uncertain, CURRENT records it for review and will not silently send the same attempt to another provider.</p>
                <p>Card-present routes require a verified terminal handoff. This screen stops safely when that handoff is not available.</p>
              </CardContent>
            </Card>

            <Card className="border-0 shadow-sm">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-lg">
                  <UserRound className="h-5 w-5 text-gray-400" />
                  Clients
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {clients.slice(0, 5).map((client) => (
                  <div key={client.id} className="rounded-xl border bg-white p-3">
                    <p className="font-medium text-gray-900">
                      {client.firstName} {client.lastName}
                    </p>
                    <p className="text-sm text-gray-500">{client.email}</p>
                    <p className="mt-1 text-xs text-gray-500">
                      {hasProviderPaymentAccount
                        ? "The server checks for a saved method on the selected provider account."
                        : client.stripeCustomerId
                          ? "Legacy Stripe customer profile is available."
                          : "No legacy Stripe customer profile yet."}
                    </p>
                  </div>
                ))}
              </CardContent>
            </Card>
          </div>
        </div>
      ) : stripeConnectInstance ? (
        <ConnectComponentsProvider connectInstance={stripeConnectInstance}>
          <div className="mb-6">
            <ConnectNotificationBanner />
          </div>

          {activeTab === "overview" && (
            <div className="space-y-6">
              <Card className="border-0 shadow-sm">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-lg">
                    <Wallet className="h-5 w-5 text-gray-400" />
                    Balance
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <ConnectBalances />
                </CardContent>
              </Card>
              <Card className="border-0 shadow-sm">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-lg">
                    <CreditCard className="h-5 w-5 text-gray-400" />
                    Recent Payments
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <ConnectPayments />
                </CardContent>
              </Card>
            </div>
          )}

          {activeTab === "payments" && (
            <Card className="border-0 shadow-sm">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-lg">
                  <CreditCard className="h-5 w-5 text-gray-400" />
                  All Payments
                </CardTitle>
              </CardHeader>
              <CardContent>
                <ConnectPayments />
              </CardContent>
            </Card>
          )}

          {activeTab === "payouts" && (
            <Card className="border-0 shadow-sm">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-lg">
                  <Banknote className="h-5 w-5 text-gray-400" />
                  Payouts
                </CardTitle>
              </CardHeader>
              <CardContent>
                <ConnectPayouts />
              </CardContent>
            </Card>
          )}
        </ConnectComponentsProvider>
      ) : (
        <Card className="border-0 shadow-sm">
          <CardContent className="p-6 text-sm text-gray-600">
            Stripe account reporting is unavailable. Manual collection remains available from the Collection Modes tab.
          </CardContent>
        </Card>
      )}
    </div>
  )
}
