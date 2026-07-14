"use client"

import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { AlertCircle, CheckCircle2, Circle, ExternalLink, Loader2, MapPin, RefreshCw, Route, ShieldCheck, WalletCards } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"

type RyftAccount = {
  id: string
  providerAccountId: string
  isDraft: boolean
  label: string
  currency: string
  country: string | null
  businessName: string | null
  isDefault: boolean
  status: "PENDING" | "ACTION_REQUIRED" | "ACTIVE" | "RESTRICTED" | "DISABLED"
  chargesEnabled: boolean
  payoutsEnabled: boolean
  detailsSubmitted: boolean
  onboardingComplete: boolean
  disabledAt: string | null
  locationId: string | null
  updatedAt: string
}

type AccountsResponse = {
  configured: boolean
  studio: {
    id: string
    name: string
    paymentProvider: "STRIPE" | "RYFT"
    currency: string
    country: "IE" | "UK" | "US"
  }
  locations: Array<{ id: string; name: string }>
  accounts: RyftAccount[]
}

const RYFT_CURRENCY_OPTIONS = [
  "GBP", "USD", "EUR", "CHF", "CAD", "AUD", "NZD", "AED", "PLN",
  "RON", "DKK", "HKD", "ZAR", "SEK", "NOK", "CZK", "TRY", "HUF",
] as const

function providerCountry(country: AccountsResponse["studio"]["country"] | undefined) {
  return country === "UK" ? "GB" : country || "GB"
}

function maskAccountId(value: string) {
  if (value.startsWith("pending_")) return "Provisioning record"
  return value.length > 12 ? `${value.slice(0, 3)}…${value.slice(-6)}` : value
}

function accountIsReady(account: RyftAccount) {
  return account.status === "ACTIVE" && account.chargesEnabled && account.payoutsEnabled && account.onboardingComplete
}

function ReadinessItem({ complete, title, description }: { complete: boolean; title: string; description: string }) {
  return (
    <div className="flex gap-3 rounded-xl border bg-white p-4">
      {complete ? (
        <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
      ) : (
        <Circle className="mt-0.5 h-5 w-5 shrink-0 text-gray-300" />
      )}
      <div>
        <p className="font-medium text-gray-900">{title}</p>
        <p className="mt-1 text-xs leading-5 text-gray-500">{description}</p>
      </div>
    </div>
  )
}

async function responseJson(response: Response) {
  const value = await response.json().catch(() => null)
  if (!response.ok) throw new Error(value?.error || "Ryft request failed")
  return value
}

export function RyftAccountManager() {
  const searchParams = useSearchParams()
  const onboardingSyncAttempted = useRef(false)
  const [data, setData] = useState<AccountsResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [clientSearch, setClientSearch] = useState("")
  const [clients, setClients] = useState<Array<{
    id: string
    firstName: string
    lastName: string
    email: string
  }>>([])
  const [selectedClientId, setSelectedClientId] = useState("")
  const [manualAmount, setManualAmount] = useState("")
  const [manualDescription, setManualDescription] = useState("")
  const [manualRequestId, setManualRequestId] = useState<string | null>(null)
  const [manualFeedback, setManualFeedback] = useState<string | null>(null)
  const [stripeEmergencyFallbackEnabled, setStripeEmergencyFallbackEnabled] = useState(false)
  const [routeLocationDrafts, setRouteLocationDrafts] = useState<Record<string, string>>({})
  const [routeDefaultDrafts, setRouteDefaultDrafts] = useState<Record<string, boolean>>({})
  const [draft, setDraft] = useState({
    label: "Primary Ryft account",
    locationId: "",
    currency: "gbp",
    country: "GB",
    isDefault: true,
  })

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [accountsResponse, providerResponse] = await Promise.all([
        fetch("/api/studio/ryft/accounts", { cache: "no-store" }),
        fetch("/api/studio/ryft/provider", { cache: "no-store" }),
      ])
      const next = await responseJson(accountsResponse) as AccountsResponse
      const providerControls = providerResponse.ok
        ? await providerResponse.json().catch(() => null)
        : null
      setStripeEmergencyFallbackEnabled(providerControls?.stripeEmergencyFallbackEnabled === true)
      setData(next)
      setRouteLocationDrafts({})
      setRouteDefaultDrafts({})
      setDraft((current) => ({
        ...current,
        currency: current.currency || next.studio.currency || "gbp",
        country: current.country || providerCountry(next.studio.country),
        isDefault: next.accounts.some(
          (account) => account.isDefault && !account.locationId && account.status !== "DISABLED"
        )
          ? false
          : true,
      }))
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed to load Ryft accounts")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void load() }, [load])

  useEffect(() => {
    if (searchParams.get("onboarding") !== "return" || !data || onboardingSyncAttempted.current) return
    onboardingSyncAttempted.current = true
    const returnedPaymentAccountId = searchParams.get("paymentAccount")
    const returnedProviderAccountId = searchParams.get("account")
    const returnedPaymentAccount = returnedPaymentAccountId
      ? data.accounts.find((account) => account.id === returnedPaymentAccountId)
      : null
    if (returnedPaymentAccountId && !returnedPaymentAccount) {
      setError("The Ryft return did not match one of this studio's payment accounts. No routing was changed.")
      return
    }
    if (
      returnedPaymentAccount &&
      returnedProviderAccountId &&
      returnedPaymentAccount.providerAccountId !== returnedProviderAccountId
    ) {
      setError("Ryft signed in to a different account. No routing was changed; choose the intended account in Ryft and try again.")
      return
    }
    const accountsToSync = returnedPaymentAccount
      ? (!returnedPaymentAccount.isDraft && !accountIsReady(returnedPaymentAccount)
          ? [returnedPaymentAccount]
          : [])
      : data.accounts.filter((account) => !account.isDraft && !accountIsReady(account))
    if (accountsToSync.length === 0) {
      setMessage("Welcome back from Ryft. Your account status is up to date.")
      return
    }

    const syncReturnedAccounts = async () => {
      setBusy("onboarding-sync")
      setError(null)
      setMessage("Welcome back from Ryft. Checking your account status now…")
      try {
        const syncResults = await Promise.all(accountsToSync.map(async (account) => {
          return responseJson(await fetch(`/api/studio/ryft/accounts/${account.id}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "sync" }),
          }))
        }))
        await load()
        const recoveryWarning = syncResults.find(
          (result) => typeof result?.payoutEventRecoveryWarning === "string",
        )?.payoutEventRecoveryWarning
        setMessage(
          recoveryWarning ||
            "Ryft account status refreshed. Review the readiness steps below.",
        )
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : "Could not refresh the Ryft account status")
      } finally {
        setBusy(null)
      }
    }

    void syncReturnedAccounts()
  }, [data, load, searchParams])

  const activeDefault = useMemo(
    () =>
      data?.accounts.find(
        (account) =>
          account.isDefault && !account.locationId && accountIsReady(account)
      ),
    [data],
  )
  const enabledAccounts = useMemo(
    () => data?.accounts.filter((account) => account.status !== "DISABLED" && !account.disabledAt) || [],
    [data],
  )
  const readyAccounts = useMemo(
    () => enabledAccounts.filter(accountIsReady),
    [enabledAccounts],
  )
  const soleGlobalDefaultId = useMemo(() => {
    const globalDefaults = enabledAccounts.filter(
      (account) => account.isDefault && !account.locationId
    )
    return globalDefaults.length === 1 ? globalDefaults[0].id : null
  }, [enabledAccounts])
  const hasGlobalDefault = enabledAccounts.some((account) => account.isDefault && !account.locationId)
  const ryftProviderSelected = data?.studio.paymentProvider === "RYFT"
  const ryftIsActive = ryftProviderSelected && Boolean(activeDefault)

  const loadClients = useCallback(async (search: string) => {
    const params = new URLSearchParams()
    if (search.trim()) params.set("search", search.trim())
    const result = await responseJson(
      await fetch(`/api/studio/payments/charge?${params.toString()}`, {
        cache: "no-store",
      })
    )
    const nextClients = Array.isArray(result.clients) ? result.clients : []
    setClients(nextClients)
    setSelectedClientId((current) =>
      current && nextClients.some((client: { id: string }) => client.id === current)
        ? current
        : nextClients[0]?.id || ""
    )
  }, [])

  useEffect(() => {
    if (!ryftIsActive) return
    const timeout = window.setTimeout(() => {
      void loadClients(clientSearch).catch((caught) => {
        setManualFeedback(caught instanceof Error ? caught.message : "Failed to load clients")
      })
    }, 200)
    return () => window.clearTimeout(timeout)
  }, [clientSearch, loadClients, ryftIsActive])

  async function run(key: string, action: () => Promise<void>) {
    setBusy(key)
    setError(null)
    setMessage(null)
    try {
      await action()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Ryft request failed")
    } finally {
      setBusy(null)
    }
  }

  async function createAccount() {
    await run("create", async () => {
      const result = await responseJson(await fetch("/api/studio/ryft/accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...draft,
          locationId: draft.locationId || null,
          currency: draft.currency.toLowerCase(),
          country: draft.country.toUpperCase(),
        }),
      }))
      if (result.onboardingUrl) {
        window.location.assign(result.onboardingUrl)
        return
      }
      setMessage(result.onboardingLinkError || "Ryft account created. Continue setup from the account card.")
      await load()
    })
  }

  async function accountAction(account: RyftAccount, action: "sync" | "portal") {
    await run(`${action}:${account.id}`, async () => {
      const path = action === "portal"
        ? `/api/studio/ryft/accounts/${account.id}/portal`
        : `/api/studio/ryft/accounts/${account.id}`
      const result = await responseJson(await fetch(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: action === "portal" ? undefined : JSON.stringify({ action }),
      }))
      if (action === "portal" && result.url) {
        window.location.assign(result.url)
        return
      }
      setMessage(result.payoutEventRecoveryWarning || "Ryft account status refreshed.")
      await load()
    })
  }

  async function updateAccountRoute(account: RyftAccount, event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    await run(`update:${account.id}`, async () => {
      await responseJson(await fetch(`/api/studio/ryft/accounts/${account.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          label: String(fields.get("label") || "").trim(),
          locationId: String(fields.get("locationId") || "") || null,
          currency: String(fields.get("currency") || account.currency).toLowerCase(),
          isDefault: fields.has("isDefault"),
        }),
      }))
      setMessage("Payment route updated. If you changed currency, complete any new payout checks before using this route.")
      await load()
    })
  }

  async function selectProvider(provider: "STRIPE" | "RYFT") {
    if (provider === "STRIPE" && !window.confirm(
      "Emergency fallback only: send all newly created payments to Stripe? Existing Ryft payments will still finish and remain with Ryft."
    )) return

    await run(`provider:${provider}`, async () => {
      await responseJson(await fetch("/api/studio/ryft/provider", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider }),
      }))
      setMessage(provider === "RYFT" ? "Ryft is active for new payments." : "New payments have been rolled back to Stripe.")
      await load()
    })
  }

  async function chargeSavedRyftCard() {
    const amount = Number(manualAmount)
    if (!selectedClientId) {
      setManualFeedback("Select a client first.")
      return
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      setManualFeedback("Enter a valid amount.")
      return
    }
    const requestId = manualRequestId || crypto.randomUUID()
    setManualRequestId(requestId)
    setManualFeedback(null)
    setBusy("manual-charge")
    try {
      const response = await fetch("/api/studio/payments/charge", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": requestId,
        },
        body: JSON.stringify({
          requestId,
          clientId: selectedClientId,
          amount,
          description: manualDescription,
          mode: "CARD_ON_FILE",
        }),
      })
      const result = await response.json().catch(() => ({}))
      if (!response.ok) {
        if (result.retryableWithNewRequest === true) setManualRequestId(null)
        setManualFeedback(
          result.error ||
            "The charge outcome is still being reconciled. Recheck this same request before doing anything else."
        )
        return
      }
      setManualFeedback(`Charge completed. Payment ${result.payment?.id || "recorded"}.`)
      setManualRequestId(null)
      setManualAmount("")
      setManualDescription("")
    } catch {
      setManualFeedback(
        "The network response is uncertain. Do not create another charge; use Recheck safe charge to reconcile this same request."
      )
    } finally {
      setBusy(null)
    }
  }

  if (loading && !data) {
    return <div className="flex min-h-[50vh] items-center justify-center"><Loader2 className="h-8 w-8 animate-spin text-violet-600" /></div>
  }

  return (
    <div className="min-h-screen bg-gray-50/50 px-3 py-4 sm:px-4 sm:py-5 lg:p-8">
      <div className="mb-7 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold text-gray-900">Payments &amp; payouts</h1>
            <Badge className={ryftIsActive ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-800"}>
              {ryftIsActive ? "Ryft active for new payments" : "Setup not finished"}
            </Badge>
          </div>
          <p className="max-w-2xl text-gray-500">
            Ryft is the primary setup for new customer payments. Each location can have one assigned account; use the Any location account as the default for everything else.
          </p>
        </div>
        <Badge variant="outline" className="w-fit px-3 py-1.5">Powered by Ryft</Badge>
      </div>

      {!data?.configured ? (
        <div className="mb-6 flex gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" />
          <div>
            <p className="font-medium">Ryft needs platform configuration</p>
            <p>Your platform administrator must connect the Ryft account before you can onboard payment accounts.</p>
          </div>
        </div>
      ) : null}
      {error ? <div role="alert" className="mb-6 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div> : null}
      {message ? <div className="mb-6 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">{message}</div> : null}

      <Card className="mb-7 border-0 shadow-sm">
        <CardHeader className="pb-3">
          <CardTitle className="text-lg">Your setup</CardTitle>
          <p className="text-sm text-gray-500">Complete these three steps before testing a customer payment.</p>
        </CardHeader>
        <CardContent className="grid gap-3 md:grid-cols-3">
          <ReadinessItem
            complete={enabledAccounts.length > 0}
            title="1. Add an account"
            description="Create the Ryft account that will receive money, with at most one assigned account per location."
          />
          <ReadinessItem
            complete={Boolean(activeDefault)}
            title="2. Finish verification"
            description="The default account must use Any location and show payments, payouts, and details ready."
          />
          <ReadinessItem
            complete={ryftIsActive}
            title="3. Turn on Ryft"
            description="Once active, all newly created payments use your verified Ryft routes."
          />
        </CardContent>
      </Card>

      <div className="grid gap-6 xl:grid-cols-[1.35fr_0.65fr]">
        <div className="space-y-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-semibold text-gray-900">Payment accounts &amp; routing</h2>
              <Badge variant="outline">{readyAccounts.length} ready</Badge>
            </div>
            <p className="mt-1 text-sm text-gray-500">
              A location-specific route wins first; the default route catches payments that do not have an exact match.
            </p>
          </div>
          {enabledAccounts.length ? enabledAccounts.map((account) => (
            <Card key={account.id} className="border-0 shadow-sm">
              <CardContent className="p-5">
                <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                  <div className="min-w-0">
                    <div className="mb-2 flex flex-wrap items-center gap-2">
                      <p className="font-semibold text-gray-900">{account.label}</p>
                      <Badge className={accountIsReady(account) ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-800"}>
                        {accountIsReady(account) ? "Ready" : "Needs attention"}
                      </Badge>
                      {account.isDefault && !account.locationId ? <Badge className="bg-violet-100 text-violet-700">Default route</Badge> : null}
                      {account.isDefault && account.locationId ? <Badge className="bg-red-100 text-red-700">Fix default location</Badge> : null}
                    </div>
                    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-gray-500">
                      <span>{maskAccountId(account.providerAccountId)}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-medium text-gray-700">{account.currency.toUpperCase()}</span>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="h-3.5 w-3.5" />
                        {account.locationId ? data?.locations.find((item) => item.id === account.locationId)?.name || "Assigned location" : "All locations"}
                      </span>
                    </p>
                    <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-600">
                      <span className={account.chargesEnabled ? "text-emerald-700" : "text-amber-700"}>Payments {account.chargesEnabled ? "ready" : "not ready"}</span>
                      <span className={account.payoutsEnabled ? "text-emerald-700" : "text-amber-700"}>Payouts {account.payoutsEnabled ? "ready" : "not ready"}</span>
                      <span className={account.detailsSubmitted ? "text-emerald-700" : "text-amber-700"}>Business details {account.detailsSubmitted ? "submitted" : "required"}</span>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button variant="outline" size="sm" disabled={busy !== null || account.isDraft} onClick={() => void accountAction(account, "sync")}>
                      {busy === `sync:${account.id}` ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}Check status
                    </Button>
                    <Button variant="outline" size="sm" disabled={busy !== null || account.isDraft} onClick={() => void accountAction(account, "portal")}>
                      <ExternalLink className="mr-2 h-4 w-4" />{account.detailsSubmitted ? "Open Ryft Portal" : "Continue setup"}
                    </Button>
                  </div>
                </div>
                <details className="mt-4 rounded-xl border border-gray-200 bg-gray-50 p-3">
                  <summary className="cursor-pointer text-sm font-medium text-gray-700">Edit this route</summary>
                  <form className="mt-4 grid gap-3 border-t pt-4 sm:grid-cols-2" onSubmit={(event) => void updateAccountRoute(account, event)}>
                    <div className="space-y-2 sm:col-span-2">
                      <Label htmlFor={`ryft-route-label-${account.id}`}>Account name</Label>
                      <Input id={`ryft-route-label-${account.id}`} name="label" defaultValue={account.label} required />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor={`ryft-route-location-${account.id}`}>Location</Label>
                      <select
                        id={`ryft-route-location-${account.id}`}
                        name="locationId"
                        value={routeLocationDrafts[account.id] ?? account.locationId ?? ""}
                        disabled={soleGlobalDefaultId === account.id}
                        onChange={(event) => {
                          const locationId = event.target.value
                          setRouteLocationDrafts((current) => ({ ...current, [account.id]: locationId }))
                          if (locationId) setRouteDefaultDrafts((current) => ({ ...current, [account.id]: false }))
                        }}
                        className="w-full rounded-lg border bg-white px-3 py-2 text-sm disabled:cursor-not-allowed disabled:bg-gray-100 disabled:text-gray-500"
                      >
                        <option value="">Any location without its own route</option>
                        {data?.locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}
                      </select>
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor={`ryft-route-currency-${account.id}`}>Currency</Label>
                      <select id={`ryft-route-currency-${account.id}`} name="currency" defaultValue={account.currency.toLowerCase()} className="w-full rounded-lg border bg-white px-3 py-2 text-sm">
                        {RYFT_CURRENCY_OPTIONS.map((currency) => <option key={currency} value={currency.toLowerCase()}>{currency}</option>)}
                        {!RYFT_CURRENCY_OPTIONS.some((currency) => currency.toLowerCase() === account.currency.toLowerCase()) ? <option value={account.currency.toLowerCase()}>{account.currency.toUpperCase()}</option> : null}
                      </select>
                      <p className="text-xs leading-5 text-amber-700">Changing currency pauses this route until payout readiness is checked again.</p>
                    </div>
                    <label className="flex items-start gap-2 rounded-lg border bg-white p-3 text-sm text-gray-700 sm:col-span-2">
                      {soleGlobalDefaultId === account.id ? <input type="hidden" name="isDefault" value="true" /> : null}
                      <input
                        className="mt-1"
                        name="isDefault"
                        type="checkbox"
                        checked={(routeDefaultDrafts[account.id] ?? account.isDefault) && !(routeLocationDrafts[account.id] ?? account.locationId)}
                        disabled={soleGlobalDefaultId === account.id || Boolean(routeLocationDrafts[account.id] ?? account.locationId)}
                        onChange={(event) => setRouteDefaultDrafts((current) => ({ ...current, [account.id]: event.target.checked }))}
                      />
                      <span>
                        <span className="font-medium">Default route</span>
                        <span className="mt-0.5 block text-xs text-gray-500">
                          {soleGlobalDefaultId === account.id
                            ? "This is your only global default. To change it, mark another Any location account as the default and save that account first."
                            : "The default must use “Any location”; a location-specific route cannot also be the fallback."}
                        </span>
                      </span>
                    </label>
                    <Button type="submit" size="sm" className="w-full sm:col-span-2" disabled={busy !== null}>
                      {busy === `update:${account.id}` ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}Save route
                    </Button>
                  </form>
                </details>
              </CardContent>
            </Card>
          )) : (
            <Card className="border-0 shadow-sm"><CardContent className="p-8 text-center"><WalletCards className="mx-auto mb-3 h-10 w-10 text-gray-400" /><p className="font-medium text-gray-900">No payment account yet</p><p className="mt-1 text-sm text-gray-500">Use the form to add your first Ryft account, then complete the secure business verification.</p></CardContent></Card>
          )}
        </div>

        <div className="space-y-6">
          <Card className="border-0 shadow-sm">
            <CardHeader className="pb-3">
              <CardTitle className="text-lg">Add a payment account</CardTitle>
              <p className="text-sm leading-5 text-gray-500">
                Add one per bank payout destination. For example, use an IE / EUR account for an Irish studio and a GB / GBP account for a UK studio.
              </p>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2"><Label htmlFor="ryft-label">Account name</Label><Input id="ryft-label" value={draft.label} placeholder="London studio GBP" onChange={(event) => setDraft({ ...draft, label: event.target.value })} /></div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-2">
                  <Label htmlFor="ryft-currency">Currency</Label>
                  <select id="ryft-currency" value={draft.currency.toLowerCase()} onChange={(event) => setDraft({ ...draft, currency: event.target.value })} className="w-full rounded-lg border bg-white px-3 py-2 text-sm">
                    {RYFT_CURRENCY_OPTIONS.map((currency) => <option key={currency} value={currency.toLowerCase()}>{currency}</option>)}
                  </select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="ryft-country">Business country</Label>
                  <select id="ryft-country" value={draft.country.toUpperCase()} onChange={(event) => setDraft({ ...draft, country: event.target.value })} className="w-full rounded-lg border bg-white px-3 py-2 text-sm">
                    <option value="GB">United Kingdom</option>
                    <option value="IE">Ireland</option>
                    <option value="US">United States</option>
                  </select>
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="ryft-location">Send payments from</Label>
                <select id="ryft-location" value={draft.locationId} disabled={!hasGlobalDefault} onChange={(event) => setDraft({ ...draft, locationId: event.target.value, isDefault: event.target.value ? false : draft.isDefault })} className="w-full rounded-lg border bg-white px-3 py-2 text-sm disabled:bg-gray-100">
                  <option value="">{hasGlobalDefault ? "Any location without its own route" : "Create the Any location default first"}</option>
                  {data?.locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}
                </select>
                {!hasGlobalDefault ? <p className="text-xs leading-5 text-amber-700">Your first account must be the Any location default. Add location-specific accounts after it is created.</p> : null}
              </div>
              <label className="flex items-start gap-2 text-sm text-gray-700">
                <input className="mt-1" type="checkbox" checked={draft.isDefault} disabled={!hasGlobalDefault || Boolean(draft.locationId)} onChange={(event) => setDraft({ ...draft, isDefault: event.target.checked })} />
                <span><span className="font-medium">Use as the default route</span><span className="mt-0.5 block text-xs leading-5 text-gray-500">The default must use “Any location” so it can catch payments without a matching location route.</span></span>
              </label>
              <Button className="w-full" disabled={!data?.configured || busy !== null || !draft.label.trim()} onClick={() => void createAccount()}>
                {busy === "create" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <ExternalLink className="mr-2 h-4 w-4" />}Add account and verify
              </Button>
            </CardContent>
          </Card>

          <Card className="border-0 shadow-sm">
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-lg"><Route className="h-5 w-5 text-gray-400" />New payment routing</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 text-sm text-gray-600">
              <div className={`rounded-xl border p-4 ${ryftIsActive ? "border-emerald-200 bg-emerald-50" : "border-amber-200 bg-amber-50"}`}>
                <p className={`font-semibold ${ryftIsActive ? "text-emerald-900" : "text-amber-900"}`}>
                  {ryftIsActive ? "Ryft is accepting new payments" : "Ryft is not active yet"}
                </p>
                <p className={`mt-1 text-xs leading-5 ${ryftIsActive ? "text-emerald-800" : "text-amber-800"}`}>
                  {ryftIsActive
                    ? "New bookings and purchases are sent to the matching Ryft account."
                    : ryftProviderSelected
                      ? "Ryft is selected, but new payments stay blocked until the default account is fully ready."
                      : "Finish the default account verification, then turn on Ryft below."}
                </p>
              </div>
              {!ryftProviderSelected ? (
                <Button className="w-full" disabled={busy !== null || !activeDefault} onClick={() => void selectProvider("RYFT")}>
                  <ShieldCheck className="mr-2 h-4 w-4" />Turn on Ryft for new payments
                </Button>
              ) : null}
              {!activeDefault ? <p className="text-xs text-amber-700">Before Ryft can accept new payments, the default route must use “Any location” and show payments ready, payouts ready, and business details submitted.</p> : null}

              <details className="rounded-xl border border-gray-200 bg-gray-50 p-3">
                <summary className="cursor-pointer font-medium text-gray-700">Emergency &amp; historical Stripe controls</summary>
                <div className="mt-3 space-y-3 border-t pt-3 text-xs leading-5 text-gray-600">
                  <p>
                    Old payments stay with the provider that originally processed them. Use these controls only to reconcile an old Stripe payment or if support tells you to temporarily stop new Ryft payments.
                  </p>
                  <Button asChild variant="outline" size="sm" className="w-full">
                    <Link href="/studio/payments?provider=stripe">Open historical Stripe dashboard</Link>
                  </Button>
                  {ryftProviderSelected && stripeEmergencyFallbackEnabled ? (
                    <Button variant="outline" size="sm" className="w-full border-red-200 text-red-700 hover:bg-red-50 hover:text-red-800" disabled={busy !== null} onClick={() => void selectProvider("STRIPE")}>
                      Emergency: send new payments to Stripe
                    </Button>
                  ) : null}
                  {ryftProviderSelected && !stripeEmergencyFallbackEnabled ? (
                    <p className="rounded-lg border border-gray-200 bg-white p-2.5 text-gray-600">
                      Emergency rerouting is locked. A platform operator must arm the Stripe fallback before this studio can use it.
                    </p>
                  ) : null}
                </div>
              </details>
            </CardContent>
          </Card>

          <Card className="border-0 shadow-sm">
            <CardHeader className="pb-3"><CardTitle className="text-lg">Quick sandbox check</CardTitle></CardHeader>
            <CardContent className="space-y-3 text-sm text-gray-600">
              <p><span className="font-medium text-gray-900">1.</span> Confirm the account above says <strong>Ready</strong> and Ryft says <strong>active</strong>.</p>
              <p><span className="font-medium text-gray-900">2.</span> Open the customer booking page and complete one small sandbox card payment.</p>
              <p><span className="font-medium text-gray-900">3.</span> Open the Ryft Portal from the matching route and confirm the amount, currency, location, and captured status.</p>
            </CardContent>
          </Card>

          {ryftIsActive ? (
            <Card className="border-0 shadow-sm">
              <CardHeader><CardTitle className="text-lg">Charge an authorized saved card</CardTitle></CardHeader>
              <CardContent className="space-y-4">
                <p className="text-sm text-gray-600">
                  This only works after the client has explicitly authorized reusable Ryft charges. An uncertain response is reconciled against the same request and is never submitted as a second charge.
                </p>
                <div className="space-y-2">
                  <Label htmlFor="ryft-client-search">Find client</Label>
                  <Input
                    id="ryft-client-search"
                    value={clientSearch}
                    disabled={manualRequestId !== null}
                    onChange={(event) => setClientSearch(event.target.value)}
                    placeholder="Name or email"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="ryft-charge-client">Client</Label>
                  <select
                    id="ryft-charge-client"
                    value={selectedClientId}
                    disabled={manualRequestId !== null}
                    onChange={(event) => setSelectedClientId(event.target.value)}
                    className="w-full rounded-lg border bg-white px-3 py-2 text-sm"
                  >
                    {clients.length === 0 ? <option value="">No matching clients</option> : null}
                    {clients.map((client) => (
                      <option key={client.id} value={client.id}>
                        {client.firstName} {client.lastName} · {client.email}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-[0.7fr_1.3fr] gap-3">
                  <div className="space-y-2">
                    <Label htmlFor="ryft-charge-amount">Amount ({data.studio.currency.toUpperCase()})</Label>
                    <Input
                      id="ryft-charge-amount"
                      type="number"
                      min="0.30"
                      step="0.01"
                      value={manualAmount}
                      disabled={manualRequestId !== null}
                      onChange={(event) => setManualAmount(event.target.value)}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="ryft-charge-description">Description</Label>
                    <Input
                      id="ryft-charge-description"
                      value={manualDescription}
                      disabled={manualRequestId !== null}
                      onChange={(event) => setManualDescription(event.target.value)}
                      placeholder="In-studio purchase"
                    />
                  </div>
                </div>
                {manualFeedback ? (
                  <div role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                    {manualFeedback}
                  </div>
                ) : null}
                <Button
                  className="w-full"
                  disabled={busy !== null || !selectedClientId || !manualAmount}
                  onClick={() => void chargeSavedRyftCard()}
                >
                  {busy === "manual-charge" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <WalletCards className="mr-2 h-4 w-4" />}
                  {manualRequestId ? "Recheck safe charge" : "Charge saved Ryft card"}
                </Button>
              </CardContent>
            </Card>
          ) : null}
        </div>
      </div>
    </div>
  )
}
