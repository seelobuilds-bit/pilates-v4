"use client"

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useSession } from "next-auth/react"
import {
  AlertCircle,
  ArrowRightLeft,
  CheckCircle,
  CreditCard,
  Download,
  Loader2,
  Search,
  Settings,
  UserRound,
  Wallet,
} from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { describeStatus, friendlyErrorMessage } from "@/lib/plain-words"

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

type ProviderRoutePurpose = "ON_SESSION" | "SAVED_METHOD_SETUP" | "OFF_SESSION"

type ProviderRouteRecord = {
  id: string
  providerAccountId: string
  locationId: string | null
  currency: string
  purpose: ProviderRoutePurpose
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

type ProviderReport = {
  currencies: Array<{
    currency: string
    grossMinor: number
    refundedMinor: number
    netMinor: number
    payments: number
  }>
  breakdown: Array<{
    provider: string
    providerAccountId: string | null
    accountLabel: string
    locationName: string
    currency: string
    grossMinor: number
    refundedMinor: number
    netMinor: number
    payments: number
    succeeded: number
    failed: number
    inFlight: number
  }>
  operations: Record<string, number>
  webhooks: Record<string, number> | null
  anomalies: Array<{ paymentId: string; reason: string }>
}

type ClientRecord = {
  id: string
  firstName: string
  lastName: string
  email: string
}

const REQUIRED_ROUTE_PURPOSES: readonly ProviderRoutePurpose[] = [
  "ON_SESSION",
  "SAVED_METHOD_SETUP",
  "OFF_SESSION",
]

function providerName(value: string) {
  return value
    .toLowerCase()
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ")
}

function formatMinorAmount(amountMinor: number, currency: string) {
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency: currency.toUpperCase(),
    }).format(amountMinor / 100)
  } catch {
    return `${(amountMinor / 100).toFixed(2)} ${currency.toUpperCase()}`
  }
}

export default function PaymentsPage() {
  const { data: session } = useSession()
  const isDemoSession = session?.user?.isDemoSession === true
  const [providerAccounts, setProviderAccounts] = useState<ProviderAccountRecord[]>([])
  const [providerRoutes, setProviderRoutes] = useState<ProviderRouteRecord[]>([])
  const [providerEnvironment, setProviderEnvironment] = useState<"SANDBOX" | "LIVE">("SANDBOX")
  const [studioLocations, setStudioLocations] = useState<StudioLocationRecord[]>([])
  const [providerLoading, setProviderLoading] = useState(true)
  const [reportLoading, setReportLoading] = useState(true)
  const [report, setReport] = useState<ProviderReport | null>(null)
  const [reportError, setReportError] = useState<string | null>(null)
  const [activeTab, setActiveTab] = useState<"overview" | "collection">("overview")
  const [clientSearch, setClientSearch] = useState("")
  const [clients, setClients] = useState<ClientRecord[]>([])
  const [selectedClientId, setSelectedClientId] = useState("")
  const [manualAmount, setManualAmount] = useState("")
  const [manualDescription, setManualDescription] = useState("")
  const [selectedCollectionLocationId, setSelectedCollectionLocationId] = useState("__studio__")
  const [submittingCharge, setSubmittingCharge] = useState(false)
  const [manualChargeAttemptId, setManualChargeAttemptId] = useState("")
  const [chargeFeedback, setChargeFeedback] = useState<string | null>(null)
  const [membershipBillingActionCount, setMembershipBillingActionCount] = useState(0)
  const [membershipBillingBacklog, setMembershipBillingBacklog] = useState({
    total: 0,
    agedBeyondWindow: 0,
    rolloutExcluded: 0,
    broken: 0,
    truncated: false,
    scanLimitPerSource: 0,
  })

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
  const selectedProviderRoute =
    activeProviderRoutes.find(
      (route) =>
        route.locationId === (selectedCollectionLocation?.id || null) &&
        route.purpose === "OFF_SESSION"
    ) || null
  const hasProviderPaymentAccount = activeProviderAccounts.length > 0
  const completeRouteBundleCount = useMemo(() => {
    const bundles = new Map<string, Set<ProviderRoutePurpose>>()
    for (const route of activeProviderRoutes) {
      const key = [route.locationId || "studio", route.currency, route.providerAccountId].join(":")
      const purposes = bundles.get(key) || new Set<ProviderRoutePurpose>()
      purposes.add(route.purpose)
      bundles.set(key, purposes)
    }
    return [...bundles.values()].filter((purposes) =>
      REQUIRED_ROUTE_PURPOSES.every((purpose) => purposes.has(purpose))
    ).length
  }, [activeProviderRoutes])

  useEffect(() => {
    void fetchProviderContext()
    void fetchProviderReport()
    void fetch("/api/studio/membership-billing-attempts", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        setMembershipBillingActionCount(data?.actionRequiredCount || 0)
        setMembershipBillingBacklog({
          total: data?.billingBacklog?.counts?.total || 0,
          agedBeyondWindow: data?.billingBacklog?.counts?.agedBeyondWindow || 0,
          rolloutExcluded: data?.billingBacklog?.counts?.rolloutExcluded || 0,
          broken: data?.billingBacklog?.counts?.broken || 0,
          truncated: data?.billingBacklog?.scanned?.truncated === true,
          scanLimitPerSource: data?.billingBacklog?.scanned?.scanLimitPerSource || 0,
        })
      })
      .catch((error) => console.error("Error fetching membership billing alerts:", error))
  }, [])

  useEffect(() => {
    if (hasProviderPaymentAccount) void fetchClients(clientSearch)
  }, [hasProviderPaymentAccount, clientSearch])

  useEffect(() => {
    setManualChargeAttemptId("")
  }, [selectedClientId, manualAmount, manualDescription, selectedCollectionLocationId])

  async function fetchProviderContext() {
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
          ? data.filter(
              (location): location is StudioLocationRecord =>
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

  async function fetchProviderReport() {
    setReportLoading(true)
    setReportError(null)
    try {
      const response = await fetch("/api/studio/payment-providers/reporting?limit=25", {
        cache: "no-store",
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || "Unable to load the payment report.")
      setReport(data)
    } catch (error) {
      setReportError(friendlyErrorMessage(error, "Unable to load the payment report."))
    } finally {
      setReportLoading(false)
    }
  }

  async function fetchClients(search = "") {
    try {
      const params = new URLSearchParams()
      if (search.trim()) params.set("search", search.trim())
      const response = await fetch(`/api/studio/payment-providers/charge?${params.toString()}`)
      if (!response.ok) return
      const data = await response.json()
      setClients(data.clients || [])
      if (!selectedClientId && data.clients?.[0]?.id) setSelectedClientId(data.clients[0].id)
    } catch (error) {
      console.error("Error fetching clients:", error)
    }
  }

  async function handleCreateCharge() {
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
    if (!selectedProviderRoute) {
      setChargeFeedback("Set up one payment processor for this location before charging a saved card.")
      return
    }

    setSubmittingCharge(true)
    try {
      const chargeAttemptId = manualChargeAttemptId || window.crypto.randomUUID()
      if (!manualChargeAttemptId) setManualChargeAttemptId(chargeAttemptId)
      const response = await fetch("/api/studio/payment-providers/charge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clientId: selectedClientId,
          amount,
          description: manualDescription,
          mode: "CARD_ON_FILE",
          locationId: selectedCollectionLocation?.id || null,
          chargeAttemptId,
        }),
      })
      const data = await response.json()
      if (!response.ok) {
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
        return
      }
      setChargeFeedback(`Charge sent. Payment: ${describeStatus("payment", data.payment?.status || "PROCESSING").toLowerCase()}.`)
      setManualAmount("")
      setManualDescription("")
      setManualChargeAttemptId("")
      void fetchProviderReport()
    } catch (error) {
      console.error("Error creating charge:", error)
      setChargeFeedback("Failed to create charge.")
    } finally {
      setSubmittingCharge(false)
    }
  }

  if (providerLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-violet-600" />
      </div>
    )
  }

  const billingNeedsAttention =
    membershipBillingActionCount > 0 || membershipBillingBacklog.total > 0

  return (
    <div className="min-h-screen bg-gray-50/50 px-3 py-4 sm:px-4 sm:py-5 lg:p-8">
      <div className="mb-8 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Payments</h1>
          <p className="mt-1 text-gray-500">All processors use the same safe server-side routing.</p>
        </div>
        <div className="flex items-center gap-3">
          <Badge className={hasProviderPaymentAccount ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-800"}>
            {hasProviderPaymentAccount ? <CheckCircle className="mr-1 h-3 w-3" /> : <AlertCircle className="mr-1 h-3 w-3" />}
            {hasProviderPaymentAccount
              ? `${activeProviderAccounts.length} active processor account${activeProviderAccounts.length === 1 ? "" : "s"}`
              : "No processor account ready"}
          </Badge>
          <Button variant="outline" size="sm" asChild>
            <Link href="/studio/settings/payment-providers">
              <Settings className="mr-2 h-4 w-4" />
              Settings
            </Link>
          </Button>
        </div>
      </div>

      {billingNeedsAttention && (
        <div className="mb-6 flex flex-col gap-3 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <p>
              <strong>Membership billing needs attention.</strong>{" "}
              {membershipBillingActionCount > 0 && `${membershipBillingActionCount} recorded attempt${membershipBillingActionCount === 1 ? "" : "s"} require action. `}
              {membershipBillingBacklog.total > 0 && `${membershipBillingBacklog.total} subscription${membershipBillingBacklog.total === 1 ? "" : "s"} appear overdue or uncharged. `}
              {membershipBillingBacklog.agedBeyondWindow > 0 && `${membershipBillingBacklog.agedBeyondWindow} are too old for an automatic catch-up charge. `}
              {membershipBillingBacklog.rolloutExcluded > 0 && `${membershipBillingBacklog.rolloutExcluded} are outside the enabled billing rollout. `}
              {membershipBillingBacklog.broken > 0 && `${membershipBillingBacklog.broken} have broken billing data. `}
              Attempt and backlog counts describe different checks; these counts can overlap. {" "}
              {membershipBillingBacklog.truncated && `The scan hit its ${membershipBillingBacklog.scanLimitPerSource}-record limit; backlog totals are minimums. `}
              Review these before enabling automatic renewals or granting credits.
            </p>
          </div>
          <Button variant="outline" size="sm" asChild>
            <Link href="/api/studio/membership-billing-attempts?format=csv" prefetch={false}>Export billing review</Link>
          </Button>
        </div>
      )}

      {!hasProviderPaymentAccount && (
        <Card className="mb-6 border-amber-200 bg-amber-50 shadow-sm">
          <CardContent className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="font-semibold text-amber-950">Connect a payment processor to start staging QA.</p>
              <p className="mt-1 text-sm text-amber-900">The old Stripe-only setup is disabled here, so missing routes stop safely instead of taking money through an old account.</p>
            </div>
            <Button asChild>
              <Link href="/studio/settings/payment-providers">Set up processors</Link>
            </Button>
          </CardContent>
        </Card>
      )}

      <Card className="mb-6 border-0 shadow-sm">
        <CardContent className="flex flex-col gap-4 p-5 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <p className="font-semibold text-gray-900">Processor and location routing</p>
            <p className="mt-1 max-w-3xl text-sm text-gray-600">
              Each location uses one processor account for checkout, saving cards, memberships, credits, refunds and reporting. Changing it is a server setting; clients do not need an app update.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {activeProviderAccounts.map((account) => (
                <Badge key={account.id} variant="outline">
                  {providerName(account.provider)} · {account.label} · {account.environment.toLowerCase()}
                </Badge>
              ))}
              <Badge variant="outline">{completeRouteBundleCount} complete location route{completeRouteBundleCount === 1 ? "" : "s"}</Badge>
            </div>
          </div>
          <Button variant="outline" size="sm" asChild>
            <Link href="/studio/settings/payment-providers">Manage accounts and locations</Link>
          </Button>
        </CardContent>
      </Card>

      <div className="mb-6 flex gap-2 overflow-x-auto whitespace-nowrap">
        <button
          onClick={() => setActiveTab("overview")}
          className={`shrink-0 rounded-lg px-4 py-2 text-sm font-medium ${activeTab === "overview" ? "bg-violet-600 text-white" : "bg-white text-gray-600 hover:bg-gray-100"}`}
        >
          <Wallet className="mr-2 inline h-4 w-4" />
          Overview
        </button>
        <button
          onClick={() => setActiveTab("collection")}
          className={`shrink-0 rounded-lg px-4 py-2 text-sm font-medium ${activeTab === "collection" ? "bg-violet-600 text-white" : "bg-white text-gray-600 hover:bg-gray-100"}`}
        >
          <CreditCard className="mr-2 inline h-4 w-4" />
          Charge saved card
        </button>
      </div>

      {activeTab === "overview" ? (
        <div className="space-y-6">
          <Card className="border-0 shadow-sm">
            <CardHeader className="flex-row items-center justify-between space-y-0">
              <CardTitle className="text-lg">Last 90 days</CardTitle>
              <Button variant="outline" size="sm" asChild>
                <Link href="/api/studio/payment-providers/reporting?format=csv" prefetch={false}>
                  <Download className="mr-2 h-4 w-4" />
                  Export CSV
                </Link>
              </Button>
            </CardHeader>
            <CardContent>
              {reportLoading ? (
                <div className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" />Loading report…</div>
              ) : reportError ? (
                <p className="text-sm text-red-700">{reportError}</p>
              ) : report?.currencies.length ? (
                <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                  {report.currencies.map((row) => (
                    <div key={row.currency} className="rounded-xl border bg-white p-4">
                      <p className="text-xs font-medium uppercase tracking-wide text-gray-500">{row.currency}</p>
                      <p className="mt-2 text-xl font-semibold text-gray-900">{formatMinorAmount(row.netMinor, row.currency)} net</p>
                      <p className="mt-1 text-sm text-gray-500">{formatMinorAmount(row.grossMinor, row.currency)} paid · {formatMinorAmount(row.refundedMinor, row.currency)} refunded</p>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-gray-600">No provider-neutral payment activity has been recorded in this period.</p>
              )}
              <p className="mt-4 text-xs text-gray-500">This report is successful payments minus successful refunds. Processor fees and payout timing stay in the processor dashboard.</p>
            </CardContent>
          </Card>

          <Card className="border-0 shadow-sm">
            <CardHeader><CardTitle className="text-lg">By processor and location</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              {report?.breakdown.length ? report.breakdown.map((row) => (
                <div key={[row.provider, row.providerAccountId || "legacy", row.locationName, row.currency].join(":")} className="flex flex-col gap-2 rounded-xl border bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="font-medium text-gray-900">{providerName(row.provider)} · {row.accountLabel}</p>
                    <p className="text-sm text-gray-500">{row.locationName} · {row.currency.toUpperCase()}</p>
                  </div>
                  <div className="text-sm text-gray-600 sm:text-right">
                    <p>{formatMinorAmount(row.netMinor, row.currency)} net</p>
                    <p>{row.succeeded} succeeded · {row.failed} failed · {row.inFlight} in flight</p>
                  </div>
                </div>
              )) : <p className="text-sm text-gray-600">No transactions to show yet.</p>}
              {(report?.anomalies.length || 0) > 0 && (
                <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{report?.anomalies.length} reporting record{report?.anomalies.length === 1 ? " needs" : "s need"} manual review.</p>
              )}
            </CardContent>
          </Card>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1.1fr_0.9fr]">
          <Card className="border-0 shadow-sm">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-lg"><ArrowRightLeft className="h-5 w-5 text-gray-400" />Charge a client&apos;s saved card</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="client-search">Find client</Label>
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                  <Input id="client-search" value={clientSearch} onChange={(event) => setClientSearch(event.target.value)} placeholder="Search by client name or email" className="pl-9" />
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="client-picker">Client</Label>
                <select id="client-picker" value={selectedClientId} onChange={(event) => setSelectedClientId(event.target.value)} className="w-full rounded-lg border bg-white px-3 py-2 text-sm">
                  <option value="">Select a client</option>
                  {clients.map((client) => <option key={client.id} value={client.id}>{client.firstName} {client.lastName} • {client.email}</option>)}
                </select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="collection-location">Payment location</Label>
                <select id="collection-location" value={selectedCollectionLocationId} onChange={(event) => setSelectedCollectionLocationId(event.target.value)} className="w-full rounded-lg border bg-white px-3 py-2 text-sm">
                  <option value="__studio__">Studio default</option>
                  {studioLocations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}
                </select>
              </div>
              <div className={`rounded-lg border px-3 py-3 text-sm ${selectedProviderRoute ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-amber-200 bg-amber-50 text-amber-900"}`}>
                {selectedProviderRoute
                  ? `The server will use ${providerName(selectedProviderRoute.providerAccount.provider)} account “${selectedProviderRoute.providerAccount.label}” for ${selectedCollectionLocation?.name || "the studio default"}.`
                  : `No complete processor route is active for ${selectedCollectionLocation?.name || "the studio default"}. The charge will stop safely.`}
              </div>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="space-y-2"><Label htmlFor="charge-amount">Amount</Label><Input id="charge-amount" type="number" min="0" step="0.01" value={manualAmount} onChange={(event) => setManualAmount(event.target.value)} placeholder="49.00" /></div>
                <div className="space-y-2"><Label htmlFor="charge-description">Description</Label><Input id="charge-description" value={manualDescription} onChange={(event) => setManualDescription(event.target.value)} placeholder="Custom sale" /></div>
              </div>
              <p className="text-sm text-gray-600">The client must have saved a card and consented on this exact processor account. Saved cards cannot be moved between processors.</p>
              {chargeFeedback && <div className="rounded-lg border border-violet-200 bg-violet-50 px-3 py-2 text-sm text-violet-800">{chargeFeedback}</div>}
              <Button onClick={handleCreateCharge} disabled={submittingCharge || isDemoSession || !selectedProviderRoute} className="bg-violet-600 hover:bg-violet-700">
                {submittingCharge ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <CreditCard className="mr-2 h-4 w-4" />}
                Charge saved card
              </Button>
            </CardContent>
          </Card>

          <div className="space-y-6">
            <Card className="border-0 shadow-sm">
              <CardHeader><CardTitle className="flex items-center gap-2 text-lg"><Wallet className="h-5 w-5 text-gray-400" />How it works</CardTitle></CardHeader>
              <CardContent className="space-y-3 text-sm text-gray-600">
                <p>The location chooses the processor account before money is requested.</p>
                <p>If the result is uncertain, CURRENT records it for review and never silently retries through another processor.</p>
                <p>Refunds always go back through the original processor account.</p>
              </CardContent>
            </Card>
            <Card className="border-0 shadow-sm">
              <CardHeader><CardTitle className="flex items-center gap-2 text-lg"><UserRound className="h-5 w-5 text-gray-400" />Clients</CardTitle></CardHeader>
              <CardContent className="space-y-3">
                {clients.slice(0, 5).map((client) => (
                  <div key={client.id} className="rounded-xl border bg-white p-3">
                    <p className="font-medium text-gray-900">{client.firstName} {client.lastName}</p>
                    <p className="text-sm text-gray-500">{client.email}</p>
                    <p className="mt-1 text-xs text-gray-500">The server checks for a saved method on the selected processor account.</p>
                  </div>
                ))}
              </CardContent>
            </Card>
          </div>
        </div>
      )}
    </div>
  )
}
