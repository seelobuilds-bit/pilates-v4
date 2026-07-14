"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { AlertCircle, ExternalLink, Loader2, RefreshCw, ShieldCheck, WalletCards } from "lucide-react"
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

function providerCountry(country: AccountsResponse["studio"]["country"] | undefined) {
  return country === "UK" ? "GB" : country || "GB"
}

function maskAccountId(value: string) {
  if (value.startsWith("pending_")) return "Provisioning record"
  return value.length > 12 ? `${value.slice(0, 3)}…${value.slice(-6)}` : value
}

async function responseJson(response: Response) {
  const value = await response.json().catch(() => null)
  if (!response.ok) throw new Error(value?.error || "Ryft request failed")
  return value
}

export function RyftAccountManager() {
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
      const next = await responseJson(await fetch("/api/studio/ryft/accounts", { cache: "no-store" })) as AccountsResponse
      setData(next)
      setDraft((current) => ({
        ...current,
        currency: current.currency || next.studio.currency || "gbp",
        country: current.country || providerCountry(next.studio.country),
      }))
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed to load Ryft accounts")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void load() }, [load])

  const activeDefault = useMemo(
    () =>
      data?.accounts.find(
        (account) =>
          account.isDefault &&
          account.status === "ACTIVE" &&
          account.chargesEnabled &&
          account.payoutsEnabled &&
          account.onboardingComplete
      ),
    [data],
  )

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
    if (data?.studio.paymentProvider !== "RYFT" || !activeDefault) return
    const timeout = window.setTimeout(() => {
      void loadClients(clientSearch).catch((caught) => {
        setManualFeedback(caught instanceof Error ? caught.message : "Failed to load clients")
      })
    }, 200)
    return () => window.clearTimeout(timeout)
  }, [activeDefault, clientSearch, data?.studio.paymentProvider, loadClients])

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

  async function accountAction(account: RyftAccount, action: "sync" | "activate" | "portal") {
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
      setMessage(action === "activate" ? "Ryft is now the studio payment provider." : "Ryft account status refreshed.")
      await load()
    })
  }

  async function selectProvider(provider: "STRIPE" | "RYFT") {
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
            <h1 className="text-2xl font-bold text-gray-900">Ryft payments</h1>
            <Badge className={data?.studio.paymentProvider === "RYFT" ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-800"}>
              {data?.studio.paymentProvider === "RYFT" ? "Active for new payments" : "Test setup"}
            </Badge>
          </div>
          <p className="text-gray-500">Onboard accounts, validate routing, and control the guarded cutover.</p>
        </div>
        <Button asChild variant="outline"><Link href="/studio/payments?provider=stripe">Legacy Stripe dashboard</Link></Button>
      </div>

      {!data?.configured ? (
        <div className="mb-6 flex gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" />
          <div><p className="font-medium">Ryft is disabled in this environment</p><p>Set the server and public Ryft sandbox variables before provisioning or charging.</p></div>
        </div>
      ) : null}
      {error ? <div role="alert" className="mb-6 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div> : null}
      {message ? <div className="mb-6 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">{message}</div> : null}

      <div className="grid gap-6 xl:grid-cols-[1.35fr_0.65fr]">
        <div className="space-y-4">
          {data?.accounts.length ? data.accounts.map((account) => (
            <Card key={account.id} className="border-0 shadow-sm">
              <CardContent className="p-5">
                <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                  <div className="min-w-0">
                    <div className="mb-2 flex flex-wrap items-center gap-2">
                      <p className="font-semibold text-gray-900">{account.label}</p>
                      <Badge variant="outline">{account.status.replaceAll("_", " ")}</Badge>
                      {account.isDefault ? <Badge className="bg-violet-100 text-violet-700">Default</Badge> : null}
                    </div>
                    <p className="text-sm text-gray-500">{maskAccountId(account.providerAccountId)} · {account.currency.toUpperCase()} · {account.locationId ? data.locations.find((item) => item.id === account.locationId)?.name || "Location" : "All locations"}</p>
                    <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-600">
                      <span className={account.chargesEnabled ? "text-emerald-700" : ""}>Charges {account.chargesEnabled ? "ready" : "pending"}</span>
                      <span className={account.payoutsEnabled ? "text-emerald-700" : ""}>Payouts {account.payoutsEnabled ? "ready" : "pending"}</span>
                      <span>Details {account.detailsSubmitted ? "submitted" : "required"}</span>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button variant="outline" size="sm" disabled={busy !== null || account.isDraft} onClick={() => void accountAction(account, "sync")}>
                      {busy === `sync:${account.id}` ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}Refresh
                    </Button>
                    <Button variant="outline" size="sm" disabled={busy !== null || account.isDraft} onClick={() => void accountAction(account, "portal")}>
                      <ExternalLink className="mr-2 h-4 w-4" />Open Ryft Portal
                    </Button>
                    {account.isDefault && account.onboardingComplete && data.studio.paymentProvider !== "RYFT" ? (
                      <Button size="sm" disabled={busy !== null} onClick={() => void accountAction(account, "activate")}>
                        <ShieldCheck className="mr-2 h-4 w-4" />Activate Ryft
                      </Button>
                    ) : null}
                  </div>
                </div>
              </CardContent>
            </Card>
          )) : (
            <Card className="border-0 shadow-sm"><CardContent className="p-8 text-center"><WalletCards className="mx-auto mb-3 h-10 w-10 text-gray-400" /><p className="font-medium text-gray-900">No Ryft account yet</p><p className="mt-1 text-sm text-gray-500">Create a hosted sandbox account to begin the onboarding flow.</p></CardContent></Card>
          )}
        </div>

        <div className="space-y-6">
          <Card className="border-0 shadow-sm">
            <CardHeader><CardTitle className="text-lg">Create hosted account</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2"><Label htmlFor="ryft-label">Label</Label><Input id="ryft-label" value={draft.label} onChange={(event) => setDraft({ ...draft, label: event.target.value })} /></div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-2"><Label htmlFor="ryft-currency">Currency</Label><Input id="ryft-currency" maxLength={3} value={draft.currency} onChange={(event) => setDraft({ ...draft, currency: event.target.value })} /></div>
                <div className="space-y-2"><Label htmlFor="ryft-country">Country</Label><Input id="ryft-country" maxLength={2} value={draft.country} onChange={(event) => setDraft({ ...draft, country: event.target.value })} /></div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="ryft-location">Location routing</Label>
                <select id="ryft-location" value={draft.locationId} onChange={(event) => setDraft({ ...draft, locationId: event.target.value })} className="w-full rounded-lg border bg-white px-3 py-2 text-sm">
                  <option value="">Default / all locations</option>
                  {data?.locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}
                </select>
              </div>
              <label className="flex items-center gap-2 text-sm text-gray-700"><input type="checkbox" checked={draft.isDefault} onChange={(event) => setDraft({ ...draft, isDefault: event.target.checked })} />Use as default Ryft route</label>
              <Button className="w-full" disabled={!data?.configured || busy !== null || !draft.label.trim()} onClick={() => void createAccount()}>
                {busy === "create" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <ExternalLink className="mr-2 h-4 w-4" />}Create and onboard
              </Button>
            </CardContent>
          </Card>

          <Card className="border-0 shadow-sm">
            <CardHeader><CardTitle className="text-lg">Cutover control</CardTitle></CardHeader>
            <CardContent className="space-y-3 text-sm text-gray-600">
              <p>Switching affects only newly created payments. Historical Stripe payments remain pinned to Stripe for refunds and reconciliation.</p>
              {data?.studio.paymentProvider === "RYFT" ? (
                <Button variant="outline" className="w-full" disabled={busy !== null} onClick={() => void selectProvider("STRIPE")}>Roll new payments back to Stripe</Button>
              ) : (
                <Button className="w-full" disabled={busy !== null || !activeDefault} onClick={() => void selectProvider("RYFT")}>Activate verified Ryft route</Button>
              )}
              {!activeDefault && data?.studio.paymentProvider !== "RYFT" ? <p className="text-xs text-amber-700">A default account with verified charges and a valid payout method is required.</p> : null}
            </CardContent>
          </Card>

          {data?.studio.paymentProvider === "RYFT" ? (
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
