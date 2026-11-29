"use client"

import Link from "next/link"
import { useEffect, useMemo, useState } from "react"
import { AlertTriangle, ArrowLeft, CheckCircle2, Copy, Loader2, RefreshCw, ShieldAlert } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { friendlyErrorMessage } from "@/lib/plain-words"
import { formatLocalDateTime } from "@/lib/date-locale"

type ProviderName =
  | "STRIPE" | "REVOLUT" | "MOLLIE" | "SQUARE" | "PAYPAL" | "SUMUP"
type HistoricalProviderName = ProviderName | "RYFT" | "PAYPAL_BRAINTREE" | "CHECKOUT_COM" | "ADYEN" | "WORLDPAY"
type Environment = "SANDBOX" | "LIVE"
type RoutePurpose = "ON_SESSION" | "SAVED_METHOD_SETUP" | "OFF_SESSION"
type SandboxReadiness = "USABLE" | "NOT_AVAILABLE"
type LiveReadiness = "USABLE" | "CERTIFICATION_GATED" | "NOT_AVAILABLE"

type FlowReadiness = {
  flow: string
  label: string
  description: string
  adapterImplemented: boolean
  clientImplemented: boolean
  sandboxStatus: SandboxReadiness
  liveStatus: LiveReadiness
  limitation: string | null
}

type ProviderReadiness = {
  provider: HistoricalProviderName
  liveEnabled: boolean
  usableSandboxFlowCount: number
  totalFlowCount: number
  flows: FlowReadiness[]
}

type CatalogEntry = {
  provider: ProviderName
  displayName: string
  credentialMode: string
  hostedCheckoutFallback: boolean
  accountVerificationAvailable: boolean
  configured: boolean
  readiness: ProviderReadiness
}
type Account = {
  id: string
  provider: HistoricalProviderName
  environment: Environment
  externalMerchantAccountId: string
  label: string
  status: string
  acceptsNewPayments: boolean
  defaultCurrency: string | null
  supportedCurrencies: string[]
  lastValidatedAt: string | null
  capabilities: Array<{ capability: string; status: string }>
  credentialVersions: Array<{
    version: number
    authScheme: string
    publicConfig?: Record<string, unknown> | null
    status: string
    expiresAt: string | null
  }>
}
type PaymentRoute = {
  id: string
  locationId: string | null
  currency: string
  purpose: RoutePurpose
  environment: Environment
  version: number
  status: string
  providerAccountId: string
  providerAccount?: { provider?: HistoricalProviderName; label?: string }
}
type Location = { id: string; name: string; isActive?: boolean }

type AuthDefinition = { scheme: string; fields: string[] }
const AUTH: Record<ProviderName, AuthDefinition[]> = {
  STRIPE: [{ scheme: "API_KEY", fields: ["secretKey", "webhookSecret"] }, { scheme: "OAUTH2", fields: ["accessToken", "accessTokenExpiresAt", "refreshToken", "refreshTokenExpiresAt", "tokenType", "webhookSecret"] }],
  REVOLUT: [{ scheme: "API_KEY", fields: ["apiKey", "webhookSecret"] }],
  MOLLIE: [{ scheme: "API_KEY", fields: ["apiKey"] }, { scheme: "OAUTH2", fields: ["accessToken", "accessTokenExpiresAt", "refreshToken", "refreshTokenExpiresAt", "tokenType"] }],
  SQUARE: [{ scheme: "OAUTH2", fields: ["accessToken", "accessTokenExpiresAt", "clientId", "clientSecret", "refreshToken", "refreshTokenExpiresAt", "tokenType", "webhookSecret"] }],
  PAYPAL: [{ scheme: "KEY_PAIR", fields: ["clientId", "clientSecret", "webhookId"] }],
  SUMUP: [{ scheme: "API_KEY", fields: ["apiKey"] }, { scheme: "OAUTH2", fields: ["accessToken", "accessTokenExpiresAt", "clientId", "clientSecret", "refreshToken", "refreshTokenExpiresAt", "tokenType"] }],
}
const ONBOARDING_AUTH: Record<ProviderName, AuthDefinition[]> = {
  ...AUTH,
  STRIPE: [AUTH.STRIPE[0]],
  MOLLIE: [AUTH.MOLLIE[0]],
}
const DEDICATED_WEBHOOK_SECRET_PROVIDERS = new Set<HistoricalProviderName>([
  "STRIPE", "REVOLUT", "SQUARE", "PAYPAL",
])
const PUBLIC_FIELDS: Partial<Record<ProviderName, string[]>> = {
  STRIPE: ["publishableKey"],
  REVOLUT: ["publicToken"],
  SQUARE: ["applicationId", "merchantCountry"],
  SUMUP: ["merchantCountry", "googlePayMerchantId", "googlePayMerchantName"],
}
const PURPOSE_CAPABILITIES: Record<RoutePurpose, string[]> = {
  ON_SESSION: ["PAYMENTS", "HOSTED_CHECKOUT", "EMBEDDED_CHECKOUT", "FULL_REFUNDS", "PARTIAL_REFUNDS", "WEBHOOKS", "PAYMENT_RECONCILIATION"],
  SAVED_METHOD_SETUP: ["CUSTOMERS", "SAVED_PAYMENT_METHODS", "WEBHOOKS"],
  OFF_SESSION: ["PAYMENTS", "CUSTOMERS", "SAVED_PAYMENT_METHODS", "OFF_SESSION_PAYMENTS", "FULL_REFUNDS", "PARTIAL_REFUNDS", "WEBHOOKS", "PAYMENT_RECONCILIATION"],
}
const REQUIRED_ROUTE_PURPOSES: readonly RoutePurpose[] = [
  "ON_SESSION",
  "SAVED_METHOD_SETUP",
  "OFF_SESSION",
]

function label(value: string) {
  return value
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replaceAll("_", " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase())
}

function accountHasClientRoutableCredential(account: Account) {
  if (!(account.provider in AUTH)) return false
  const activeCredentials = account.credentialVersions.filter(
    (credential) => credential.status === "ACTIVE"
  )
  return (
    activeCredentials.length === 1 &&
    ONBOARDING_AUTH[account.provider as ProviderName].some(
      (definition) => definition.scheme === activeCredentials[0].authScheme
    )
  )
}

function accountSupportsRoutePurpose(account: Account, purpose: RoutePurpose) {
  const available = new Set(
    account.capabilities
      .filter((capability) => capability.status === "AVAILABLE")
      .map((capability) => capability.capability)
  )
  return PURPOSE_CAPABILITIES[purpose].every((capability) => available.has(capability))
}

function accountSupportsAllPaymentFunctions(account: Account) {
  return REQUIRED_ROUTE_PURPOSES.every((purpose) =>
    accountSupportsRoutePurpose(account, purpose)
  )
}

// Can take every one-off payment, but can't save cards or renew yet (for
// example SumUp before it approves saved cards). Memberships are then sold
// one paid period at a time.
function accountSupportsOneOffPaymentsOnly(account: Account) {
  return (
    !accountSupportsAllPaymentFunctions(account) &&
    accountSupportsRoutePurpose(account, "ON_SESSION")
  )
}

function accountReadinessLabel(account: Account) {
  if (!account.acceptsNewPayments) return "New payments stopped"
  if (accountSupportsOneOffPaymentsOnly(account)) {
    return "Ready for one-off payments. Memberships are paid once until saved cards and renewals are approved"
  }
  if (!accountSupportsAllPaymentFunctions(account)) {
    return "Connected, but complete location routing is blocked by missing capabilities"
  }
  return "Ready for complete location routing"
}

function locationSwitchBlockerMessage(value: unknown) {
  const blocker = String(value)
  if (
    blocker ===
    "PROVIDER_MANAGED_SUBSCRIPTIONS_BLOCK_LOCATION_SWITCH_UNTIL_EXTERNAL_AUDIT_MIGRATION_OR_CANCELLATION"
  ) {
    return "Processor-managed subscriptions must be externally audited and then migrated or confirmed cancelled before this entire location switch can continue"
  }
  return label(blocker)
}

async function responseJson(response: Response) {
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data.error || "The payment provider request failed")
  return data
}

export default function PaymentProviderSettingsPage() {
  const [catalog, setCatalog] = useState<CatalogEntry[]>([])
  const [accounts, setAccounts] = useState<Account[]>([])
  const [routes, setRoutes] = useState<PaymentRoute[]>([])
  const [runtimeEnvironment, setRuntimeEnvironment] = useState<Environment | null>(null)
  const [locations, setLocations] = useState<Location[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null)

  const [editingAccountId, setEditingAccountId] = useState<string | null>(null)
  const [provider, setProvider] = useState<ProviderName>("STRIPE")
  const [environment, setEnvironment] = useState<Environment>("SANDBOX")
  const [merchantId, setMerchantId] = useState("")
  const [accountLabel, setAccountLabel] = useState("")
  const [currency, setCurrency] = useState("EUR")
  const [authScheme, setAuthScheme] = useState("API_KEY")
  const [secrets, setSecrets] = useState<Record<string, string>>({})
  const [publicConfig, setPublicConfig] = useState<Record<string, string>>({})
  const [sumupRecurringCertified, setSumupRecurringCertified] = useState(false)

  const [routeAccountId, setRouteAccountId] = useState("")
  const [routeLocationId, setRouteLocationId] = useState("GLOBAL")
  const [routeCurrency, setRouteCurrency] = useState("EUR")
  const [switchSourceAccountId, setSwitchSourceAccountId] = useState("")
  const [switchReplacementAccountId, setSwitchReplacementAccountId] = useState("")
  const [switchLocationId, setSwitchLocationId] = useState("")
  const [switchCurrency, setSwitchCurrency] = useState("EUR")
  const [readinessProvider, setReadinessProvider] = useState<ProviderName>("STRIPE")

  const authDefinitions = (editingAccountId ? AUTH : ONBOARDING_AUTH)[provider]
  const activeAuth = authDefinitions.find((item) => item.scheme === authScheme) || authDefinitions[0]
  const selectedRouteAccount = accounts.find((account) => account.id === routeAccountId)
  const selectedReadiness = catalog.find((item) => item.provider === readinessProvider) || catalog[0]
  const eligibleRouteAccounts = useMemo(
    () => accounts.filter(
      (account) =>
        account.status === "ACTIVE" &&
        account.environment === runtimeEnvironment &&
        accountHasClientRoutableCredential(account) &&
        accountSupportsAllPaymentFunctions(account)
    ),
    [accounts, runtimeEnvironment]
  )
  const locationRouteAccounts = useMemo(
    () => accounts.filter(
      (account) =>
        account.status === "ACTIVE" &&
        account.environment === runtimeEnvironment &&
        accountHasClientRoutableCredential(account) &&
        (accountSupportsAllPaymentFunctions(account) ||
          accountSupportsOneOffPaymentsOnly(account))
    ),
    [accounts, runtimeEnvironment]
  )

  async function reload() {
    setLoading(true)
    try {
      const [catalogResponse, accountsResponse, routesResponse, locationsResponse] = await Promise.all([
        fetch("/api/studio/payment-providers", { cache: "no-store" }),
        fetch("/api/studio/payment-providers/accounts", { cache: "no-store" }),
        fetch("/api/studio/payment-providers/routes", { cache: "no-store" }),
        fetch("/api/studio/locations", { cache: "no-store" }),
      ])
      const [catalogData, accountsData, routesData, locationsData] = await Promise.all([
        responseJson(catalogResponse), responseJson(accountsResponse), responseJson(routesResponse), responseJson(locationsResponse),
      ])
      const loadedAccounts: Account[] = Array.isArray(accountsData.accounts) ? accountsData.accounts : []
      const loadedRuntimeEnvironment: Environment | null =
        routesData.runtimeEnvironment === "LIVE" || routesData.runtimeEnvironment === "SANDBOX"
          ? routesData.runtimeEnvironment
          : null
      setCatalog(catalogData.providers || [])
      setAccounts(loadedAccounts)
      setRoutes(routesData.routes || [])
      setRuntimeEnvironment(loadedRuntimeEnvironment)
      setLocations((Array.isArray(locationsData) ? locationsData : []).filter((item) => item.isActive !== false))
      const routableAccounts = loadedAccounts.filter(
        (account) =>
          account.status === "ACTIVE" &&
          account.environment === loadedRuntimeEnvironment &&
          accountHasClientRoutableCredential(account) &&
          accountSupportsAllPaymentFunctions(account)
      )
      setRouteAccountId((current) =>
        routableAccounts.some((account) => account.id === current)
          ? current
          : routableAccounts[0]?.id || ""
      )
      setSwitchSourceAccountId((current) =>
        routableAccounts.some((account) => account.id === current)
          ? current
          : routableAccounts[0]?.id || ""
      )
      setSwitchReplacementAccountId((current) =>
        routableAccounts.some((account) => account.id === current)
          ? current
          : routableAccounts[1]?.id || ""
      )
      setSwitchLocationId((current) =>
        (Array.isArray(locationsData) ? locationsData : []).some(
          (location) => location.id === current && location.isActive !== false
        )
          ? current
          : (Array.isArray(locationsData) ? locationsData : []).find(
              (location) => location.isActive !== false
            )?.id || ""
      )
    } catch (error) {
      setNotice({ kind: "error", text: friendlyErrorMessage(error, "Unable to load payment providers") })
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { void reload() }, [])

  useEffect(() => {
    if (editingAccountId) return
    const first = AUTH[provider][0]
    setAuthScheme(first.scheme)
    setSecrets({})
    setPublicConfig({})
    setSumupRecurringCertified(false)
  }, [editingAccountId, provider])

  useEffect(() => {
    if (!selectedRouteAccount) return
    setRouteCurrency((selectedRouteAccount.defaultCurrency || selectedRouteAccount.supportedCurrencies[0] || "EUR").toUpperCase())
  }, [selectedRouteAccount?.id])

  useEffect(() => {
    if (locationRouteAccounts.some((account) => account.id === routeAccountId)) return
    setRouteAccountId(locationRouteAccounts[0]?.id || "")
  }, [locationRouteAccounts, routeAccountId])

  const accountNames = useMemo(
    () => new Map(accounts.map((account) => [account.id, `${account.label} · ${label(account.provider)}`])),
    [accounts]
  )
  const routeBundles = useMemo(() => {
    const grouped = new Map<string, PaymentRoute[]>()
    for (const route of routes) {
      if (
        route.status !== "ACTIVE" ||
        !REQUIRED_ROUTE_PURPOSES.includes(route.purpose)
      ) continue
      const key = [
        route.environment,
        route.locationId || "GLOBAL",
        route.currency.toUpperCase(),
      ].join(":")
      const current = grouped.get(key) || []
      current.push(route)
      grouped.set(key, current)
    }
    return [...grouped.entries()].map(([key, bundleRoutes]) => {
      const accountIds = new Set(bundleRoutes.map((route) => route.providerAccountId))
      const purposes = new Set(bundleRoutes.map((route) => route.purpose))
      const oneOffOnly =
        accountIds.size === 1 && purposes.size === 1 && purposes.has("ON_SESSION")
      return {
        key,
        routes: bundleRoutes,
        representative: bundleRoutes[0],
        providerAccountId: accountIds.size === 1
          ? bundleRoutes[0].providerAccountId
          : null,
        oneOffOnly,
        ready:
          oneOffOnly ||
          (accountIds.size === 1 &&
            REQUIRED_ROUTE_PURPOSES.every((purpose) => purposes.has(purpose))),
      }
    })
  }, [routes])

  function resetAccountForm() {
    setEditingAccountId(null)
    setProvider("STRIPE")
    setEnvironment("SANDBOX")
    setMerchantId("")
    setAccountLabel("")
    setCurrency("EUR")
    setSecrets({})
    setPublicConfig({})
    setSumupRecurringCertified(false)
  }

  function beginRotation(account: Account) {
    if (!(account.provider in AUTH)) {
      setNotice({ kind: "error", text: "This retired processor cannot be reconnected. Switch its routes to one of the supported processors." })
      return
    }
    setEditingAccountId(account.id)
    setProvider(account.provider as ProviderName)
    setEnvironment(account.environment)
    setMerchantId(account.externalMerchantAccountId)
    setAccountLabel(account.label)
    setCurrency((account.defaultCurrency || "EUR").toUpperCase())
    const definitions = AUTH[account.provider as ProviderName]
    const scheme = definitions.find((item) => item.scheme === account.credentialVersions[0]?.authScheme)?.scheme || definitions[0].scheme
    setAuthScheme(scheme)
    setSecrets({})
    setPublicConfig(Object.fromEntries(
      Object.entries(account.credentialVersions[0]?.publicConfig || {})
        .filter((entry): entry is [string, string] => typeof entry[1] === "string")
    ))
    setSumupRecurringCertified(
      account.credentialVersions[0]?.publicConfig?.recurringPaymentsCertified === true
    )
    window.scrollTo({ top: 0, behavior: "smooth" })
  }

  async function saveAccount() {
    setBusy("account")
    setNotice(null)
    try {
      const credential = {
        authScheme,
        secrets: Object.fromEntries(
          activeAuth.fields
            .map((field) => [field, (secrets[field] || "").trim()] as const)
            .filter(([, value]) => value.length > 0)
        ),
      }
      const publicFields = PUBLIC_FIELDS[provider] || []
      const cleanPublic: Record<string, unknown> = Object.fromEntries(publicFields.filter((field) => publicConfig[field]?.trim()).map((field) => [field, publicConfig[field].trim()]))
      if (provider === "SUMUP") {
        cleanPublic.recurringPaymentsCertified = sumupRecurringCertified
      }
      const response = await fetch(
        editingAccountId
          ? `/api/studio/payment-providers/accounts/${encodeURIComponent(editingAccountId)}/rotate`
          : "/api/studio/payment-providers/accounts",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(editingAccountId
            ? { credential, ...(Object.keys(cleanPublic).length ? { publicConfig: cleanPublic } : {}) }
            : {
                provider, environment, externalMerchantAccountId: merchantId.trim(), label: accountLabel.trim(),
                defaultCurrency: currency.trim().toUpperCase(), credential,
                ...(Object.keys(cleanPublic).length ? { publicConfig: cleanPublic } : {}),
              }),
        }
      )
      await responseJson(response)
      const hasWebhookCredential = provider === "PAYPAL"
        ? Boolean(credential.secrets.webhookId)
        : Boolean(credential.secrets.webhookSecret)
      setNotice({ kind: "ok", text: editingAccountId ? "Credentials checked and rotated. Webhook verification is pending until the processor sends a valid event with the current verification credential." : DEDICATED_WEBHOOK_SECRET_PROVIDERS.has(provider) && !hasWebhookCredential ? "Studio-owned processor account added. Copy its webhook URL, register that URL in the processor, then use Rotate credentials to save the generated webhook verification credential." : "Studio-owned processor account checked and added. Webhook verification is pending until the processor sends its first valid event." })
      resetAccountForm()
      await reload()
    } catch (error) {
      setNotice({ kind: "error", text: friendlyErrorMessage(error, "Unable to save processor account") })
    } finally {
      setBusy(null)
    }
  }

  async function accountAction(account: Account, action: "revalidate" | "transition", mode?: "PLANNED_SWITCH" | "ACCOUNT_LOST") {
    setBusy(`${action}:${account.id}`)
    setNotice(null)
    try {
      if (action === "revalidate") {
        await responseJson(await fetch(`/api/studio/payment-providers/accounts/${encodeURIComponent(account.id)}/revalidate`, { method: "POST" }))
        setNotice({ kind: "ok", text: `${account.label} was revalidated.` })
      } else {
        const transitionMode = mode || "PLANNED_SWITCH"
        const preview = await responseJson(await fetch(`/api/studio/payment-providers/accounts/${encodeURIComponent(account.id)}/transition?mode=${transitionMode}`, { cache: "no-store" }))
        if (
          transitionMode === "PLANNED_SWITCH" &&
          preview.plan?.locationScopedSwitchRequired
        ) {
          throw new Error(
            "This account is shared by multiple locations or another billing scope. Use Finish a location switch below. If the selected scope has processor-managed subscriptions, that entire location switch stays blocked until every external schedule is audited and then migrated or confirmed cancelled."
          )
        }
        if (transitionMode === "PLANNED_SWITCH" && preview.plan?.canExecute === false) {
          const reasons = Array.isArray(preview.plan?.blockingReasons)
            ? preview.plan.blockingReasons.map((reason: unknown) => label(String(reason)))
            : []
          throw new Error(
            reasons.includes(label("VAULT_BUNDLE_MANUAL_MIGRATION_REQUIRED"))
              ? "This account has a Vault bundle subscription that cannot be moved automatically. Reconcile or end that bundle at an explicit billing boundary before switching the processor account."
              : `This account switch is blocked${reasons.length ? `: ${reasons.join(", ")}` : "."}`
          )
        }
        const snapshot = preview.plan?.snapshot || {}
        const warnings = Array.isArray(preview.plan?.warnings)
          ? preview.plan.warnings.map((warning: unknown) => label(String(warning)))
          : []
        const accepted = window.confirm(
          `${transitionMode === "ACCOUNT_LOST" ? "Mark this account lost" : "Stop new payments on this account"}?\n\n` +
          `Active routes: ${snapshot.activeRoutes || 0}\nIn-flight payments: ${snapshot.inFlightOperations || 0}\nUnknown payments: ${snapshot.outcomeUnknownOperations || 0}\nProvider-managed subscriptions: ${snapshot.providerManagedAgreements || 0}\nMemberships affected: ${snapshot.affectedMemberships || 0}\nVault subscriptions affected: ${snapshot.affectedVaultSubscriptions || 0}\n` +
          (warnings.length > 0 ? `\nSafety warnings:\n- ${warnings.join("\n- ")}\n` : "") +
          `\nCredits stay in Current. Saved cards will not be copied. In-flight and uncertain transactions remain pinned to this old account until their exact outcomes settle.`
        )
        if (!accepted) return
        const phrase = transitionMode === "ACCOUNT_LOST" ? "MARK ACCOUNT LOST" : "STOP NEW PAYMENTS"
        const confirmation = window.prompt(`Type exactly: ${phrase}`)
        if (confirmation !== phrase) throw new Error("Confirmation did not match; nothing was changed.")
        await responseJson(await fetch(`/api/studio/payment-providers/accounts/${encodeURIComponent(account.id)}/transition`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ mode: transitionMode, confirmation }),
        }))
        setNotice({ kind: "ok", text: "New routes stopped. Existing transactions stayed pinned and affected renewals now require new payment details." })
      }
      await reload()
    } catch (error) {
      setNotice({ kind: "error", text: friendlyErrorMessage(error, "Account action failed") })
    } finally {
      setBusy(null)
    }
  }

  // SumUp has no dashboard "send test event", so a new account would wait for a
  // notification that only a real payment can trigger. This sends one for a
  // checkout nobody pays, through the same public webhook URL SumUp uses.
  async function checkConnection(account: Account) {
    setBusy(`connection:${account.id}`)
    setNotice(null)
    try {
      const data = await responseJson(await fetch(`/api/studio/payment-providers/accounts/${encodeURIComponent(account.id)}/webhook`, { method: "POST" }))
      setNotice(data.verified
        ? { kind: "ok", text: `${account.label} is connected. Payment notifications are working, and no one was charged.` }
        : { kind: "error", text: "The check reached SumUp but Current could not confirm the notification yet. Try again in a minute." })
      await reload()
    } catch (error) {
      setNotice({ kind: "error", text: friendlyErrorMessage(error, "Connection check failed") })
    } finally {
      setBusy(null)
    }
  }

  async function copyWebhook(account: Account) {
    setBusy(`webhook:${account.id}`)
    try {
      const data = await responseJson(await fetch(`/api/studio/payment-providers/accounts/${encodeURIComponent(account.id)}/webhook`, { cache: "no-store" }))
      await navigator.clipboard.writeText(data.url)
      const readiness = data.endpoint?.status === "ACTIVE" && data.endpoint?.lastVerifiedAt
        ? "This webhook has received a verified event."
        : DEDICATED_WEBHOOK_SECRET_PROVIDERS.has(account.provider)
          ? "Now register it in the processor, then use Rotate credentials to add the generated webhook verification credential. It stays pending until Current verifies an event with that current credential."
          : "It stays pending until Current receives and verifies the first event."
      setNotice({ kind: "ok", text: `Webhook URL copied. Add it in the processor dashboard with the required payment, refund, subscription, and saved-method events. ${readiness}` })
    } catch (error) {
      setNotice({ kind: "error", text: friendlyErrorMessage(error, "Unable to copy webhook URL") })
    } finally {
      setBusy(null)
    }
  }

  async function activateRoute() {
    if (!selectedRouteAccount || !runtimeEnvironment) {
      setNotice({ kind: "error", text: "The server payment mode is unavailable. Refresh before activating a route." })
      return
    }
    if (
      selectedRouteAccount.status !== "ACTIVE" ||
      selectedRouteAccount.environment !== runtimeEnvironment ||
      !accountHasClientRoutableCredential(selectedRouteAccount) ||
      !(accountSupportsAllPaymentFunctions(selectedRouteAccount) ||
        accountSupportsOneOffPaymentsOnly(selectedRouteAccount))
    ) {
      setNotice({ kind: "error", text: `Choose an active ${runtimeEnvironment === "LIVE" ? "live" : "sandbox / test"} processor account for this server.` })
      return
    }
    const oneOffOnly = accountSupportsOneOffPaymentsOnly(selectedRouteAccount)
    if (oneOffOnly && !window.confirm("This account can't save cards or take renewals yet. It will take every payment at this location, and new memberships will be paid once and end at the end of their period. Continue?")) return
    setBusy("route")
    try {
      await responseJson(await fetch("/api/studio/payment-providers/routes", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          providerAccountId: selectedRouteAccount.id,
          locationId: routeLocationId === "GLOBAL" ? null : routeLocationId,
          currency: routeCurrency.trim().toUpperCase(),
          environment: runtimeEnvironment,
          ...(oneOffOnly
            ? { paymentFunctions: "ONE_OFF_ONLY" }
            : { applyToAllPaymentFunctions: true }),
        }),
      }))
      setNotice({
        kind: "ok",
        text: oneOffOnly
          ? "This account now takes every payment, refund and report for the selected location. Memberships are paid once until saved cards and renewals are approved; then use this button again to switch renewals on."
          : "This account now handles checkout, saved cards, renewals, refunds, and reporting for the selected location. No app release is needed.",
      })
      await reload()
    } catch (error) {
      setNotice({ kind: "error", text: friendlyErrorMessage(error, "Unable to activate route") })
    } finally {
      setBusy(null)
    }
  }

  async function retireRouteBundle(route: PaymentRoute) {
    if (!window.confirm("Stop this processor account for every new payment function at this location? Existing payments, refunds, and subscriptions remain pinned to their original account.")) return
    setBusy(`route:${route.id}`)
    try {
      await responseJson(await fetch(`/api/studio/payment-providers/routes/${encodeURIComponent(route.id)}`, { method: "DELETE" }))
      setNotice({ kind: "ok", text: "This location no longer has an active processor account for new payments." })
      await reload()
    } catch (error) {
      setNotice({ kind: "error", text: friendlyErrorMessage(error, "Unable to retire route") })
    } finally {
      setBusy(null)
    }
  }

  async function executeLocationSwitch() {
    if (
      !runtimeEnvironment ||
      !switchSourceAccountId ||
      !switchReplacementAccountId ||
      !switchLocationId ||
      switchSourceAccountId === switchReplacementAccountId
    ) {
      setNotice({
        kind: "error",
        text: "Choose two different active processor accounts and one location.",
      })
      return
    }
    setBusy("location-switch")
    setNotice(null)
    try {
      const query = new URLSearchParams({
        replacementProviderAccountId: switchReplacementAccountId,
        locationId: switchLocationId,
        currency: switchCurrency.trim().toUpperCase(),
        environment: runtimeEnvironment,
      })
      const preview = await responseJson(
        await fetch(
          `/api/studio/payment-providers/accounts/${encodeURIComponent(switchSourceAccountId)}/location-switch?${query.toString()}`,
          { cache: "no-store" }
        )
      )
      const plan = preview.plan || {}
      const snapshot = plan.snapshot || {}
      const blockers = Array.isArray(plan.blockers)
        ? plan.blockers.map(locationSwitchBlockerMessage)
        : []
      const warnings = Array.isArray(plan.warnings)
        ? plan.warnings.map((warning: unknown) => label(String(warning)))
        : []
      const summary =
        `${preview.plan?.locationName || "Selected location"}\n\n` +
        `Current-scheduled plans to pause: ${snapshot.currentScheduledAgreements || 0}\n` +
        `Customers needing new payment details: ${snapshot.clientsRequiringNewAuthority || 0}\n` +
        `External processor-managed subscriptions blocking this switch: ${snapshot.providerManagedAgreements || 0}\n` +
        `Future unpaid reservations released: ${snapshot.releasableFutureMembershipReservations || 0}\n` +
        `Other-location agreements unchanged: ${snapshot.unaffectedOtherLocationAgreements || 0}\n` +
        `Vault agreements unchanged: ${snapshot.unaffectedVaultAgreements || 0}`
      if (!plan.canExecute) {
        const externalScheduleMessage =
          typeof plan.externalProviderManagedSubscriptions?.ownerMessage === "string"
            ? `\n\n${plan.externalProviderManagedSubscriptions.ownerMessage}`
            : ""
        throw new Error(
          `${summary}${externalScheduleMessage}\n\nThis entire location switch is blocked until these items are resolved:\n- ${blockers.join("\n- ")}`
        )
      }
      const accepted = window.confirm(
        `${summary}\n\n${warnings.length ? `Safety notes:\n- ${warnings.join("\n- ")}\n\n` : ""}` +
          "Continue? Existing credits, payments, refunds, saved cards, other locations, and Vault subscriptions will not be moved or changed. This confirmation is available only when no external processor-managed subscription still blocks the location switch."
      )
      if (!accepted) return
      const phrase = `SWITCH LOCATION ${switchLocationId} TO ${switchReplacementAccountId}`
      const confirmation = window.prompt(`Type exactly: ${phrase}`)
      if (confirmation !== phrase) {
        throw new Error("Confirmation did not match; nothing was changed.")
      }
      await responseJson(
        await fetch(
          `/api/studio/payment-providers/accounts/${encodeURIComponent(switchSourceAccountId)}/location-switch`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              replacementProviderAccountId: switchReplacementAccountId,
              locationId: switchLocationId,
              currency: switchCurrency.trim().toUpperCase(),
              environment: runtimeEnvironment,
              confirmation,
            }),
          }
        )
      )
      setNotice({
        kind: "ok",
        text: "That location now requires new recurring payment authorisation on the replacement account. Other locations, credits, saved cards, transactions, and Vault billing were left unchanged. CURRENT found no locally recorded processor-managed schedule still able to charge in this location scope; the processor audit remains the source of truth.",
      })
      await reload()
    } catch (error) {
      setNotice({
        kind: "error",
        text:
          friendlyErrorMessage(error, "Unable to finish the location switch"),
      })
    } finally {
      setBusy(null)
    }
  }

  if (loading && accounts.length === 0) {
    return <div className="flex min-h-[50vh] items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-violet-600" /></div>
  }

  return (
    <div className="min-h-screen bg-gray-50/50 px-3 py-5 sm:px-5 lg:p-8">
      <div className="mx-auto max-w-5xl space-y-6">
        <div>
          <Link href="/studio/settings" className="mb-3 inline-flex items-center gap-2 text-sm text-gray-500 hover:text-gray-900"><ArrowLeft className="h-4 w-4" />Back to settings</Link>
          <h1 className="text-2xl font-bold text-gray-900">Payment processors and routing</h1>
          <p className="mt-1 text-gray-600">Every merchant account belongs to your studio. Current stores encrypted credentials and routes each location to the account you choose.</p>
        </div>

        {notice && <div className={`rounded-lg border p-4 text-sm ${notice.kind === "ok" ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-red-200 bg-red-50 text-red-800"}`}>{notice.text}</div>}

        <Card className="border-amber-200 bg-amber-50/60">
          <CardContent className="flex gap-3 pt-6 text-sm text-amber-900"><ShieldAlert className="mt-0.5 h-5 w-5 shrink-0" /><p>Changing a route affects new transactions only. Existing refunds, uncertain payments, subscriptions, and saved cards stay tied to the old merchant account. A location switch is blocked when an external processor-managed subscription still exists in that scope; audit every such schedule and migrate it or confirm its cancellation first. Cards are never copied between processors.</p></CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>What each processor can do today</CardTitle>
            <CardDescription>This is generated from the code that is actually wired end to end. “Sandbox usable” means the flow is implemented; a real account must still pass its own health, currency, and webhook checks. “Live certification gated” means the server has not enabled that processor for live traffic.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-[minmax(0,280px)_1fr] sm:items-end">
              <div className="space-y-2">
                <Label>Processor readiness</Label>
                <Select value={readinessProvider} onValueChange={(value) => setReadinessProvider(value as ProviderName)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{catalog.map((item) => <SelectItem key={item.provider} value={item.provider}>{item.displayName} · {item.readiness.usableSandboxFlowCount}/{item.readiness.totalFlowCount} flows</SelectItem>)}</SelectContent>
                </Select>
              </div>
              {selectedReadiness && <p className="text-sm text-gray-600"><span className="font-medium text-gray-900">{selectedReadiness.displayName}:</span> {selectedReadiness.readiness.usableSandboxFlowCount} of {selectedReadiness.readiness.totalFlowCount} listed flows are usable in sandbox. {selectedReadiness.readiness.liveEnabled ? "This server also permits its implemented flows in live mode." : "Its implemented live flows remain certification gated on this server."}</p>}
            </div>
            {selectedReadiness && <div className="grid gap-3 md:grid-cols-2">
              {selectedReadiness.readiness.flows.map((flow) => {
                const adapterOnly = flow.adapterImplemented && !flow.clientImplemented
                return <div key={flow.flow} className="rounded-lg border bg-white p-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <p className="font-medium text-gray-900">{flow.label}</p>
                    <div className="flex flex-wrap gap-1.5">
                      <Badge className={flow.sandboxStatus === "USABLE" ? "bg-emerald-100 text-emerald-800" : adapterOnly ? "bg-blue-100 text-blue-800" : "bg-gray-100 text-gray-700"}>{flow.sandboxStatus === "USABLE" ? "Sandbox usable" : adapterOnly ? "Adapter only" : "Not implemented"}</Badge>
                      {flow.liveStatus === "USABLE" && <Badge className="bg-emerald-100 text-emerald-800">Live usable</Badge>}
                      {flow.liveStatus === "CERTIFICATION_GATED" && <Badge className="bg-amber-100 text-amber-800">Live certification gated</Badge>}
                    </div>
                  </div>
                  <p className="mt-1 text-xs text-gray-600">{flow.description}</p>
                  {flow.limitation && <p className="mt-2 text-xs text-amber-800">{flow.limitation}</p>}
                </div>
              })}
            </div>}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>{editingAccountId ? "Rotate account credentials" : "Add a studio-owned processor account"}</CardTitle><CardDescription>Credentials are sent once to the server, encrypted in the configured vault, and never returned to this page.</CardDescription></CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div className="space-y-2"><Label>Processor</Label><Select disabled={Boolean(editingAccountId)} value={provider} onValueChange={(value) => setProvider(value as ProviderName)}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{catalog.map((item) => <SelectItem key={item.provider} value={item.provider}>{item.displayName}{!item.accountVerificationAvailable ? " (unavailable)" : ""}</SelectItem>)}</SelectContent></Select></div>
              <div className="space-y-2"><Label>Environment</Label><Select disabled={Boolean(editingAccountId)} value={environment} onValueChange={(value) => setEnvironment(value as Environment)}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="SANDBOX">Sandbox / test</SelectItem><SelectItem value="LIVE">Live</SelectItem></SelectContent></Select></div>
              {!editingAccountId && <div className="space-y-2"><Label>Currency</Label><Input value={currency} maxLength={3} onChange={(event) => setCurrency(event.target.value.toUpperCase())} /></div>}
              {!editingAccountId && <><div className="space-y-2"><Label>Account label</Label><Input value={accountLabel} onChange={(event) => setAccountLabel(event.target.value)} placeholder="Dublin studio" /></div><div className="space-y-2 sm:col-span-2"><Label>Processor merchant/account ID</Label><Input value={merchantId} onChange={(event) => setMerchantId(event.target.value)} placeholder="The exact account or merchant identifier" /></div></>}
              <div className="space-y-2"><Label>Credential type</Label><Select value={authScheme} onValueChange={(value) => { setAuthScheme(value); setSecrets({}) }}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{authDefinitions.map((item) => <SelectItem key={item.scheme} value={item.scheme}>{label(item.scheme)}</SelectItem>)}</SelectContent></Select></div>
              {activeAuth.fields.map((field) => {
                const isExpiry = field.endsWith("ExpiresAt")
                const isSecret = !isExpiry && (
                  field.toLowerCase().includes("token") ||
                  field.toLowerCase().includes("key") ||
                  field.toLowerCase().includes("secret") ||
                  field === "password"
                )
                const expiryHelp = provider === "SUMUP"
                  ? "required ISO timestamp"
                  : provider === "SQUARE"
                    ? "required only for expiring OAuth tokens"
                    : "optional ISO timestamp"
                return <div key={field} className={`space-y-2 ${field === "privateKey" ? "sm:col-span-2" : ""}`}><Label>{label(field)}{(field === "webhookSecret" || field === "webhookId") && <span className="ml-1 text-xs font-normal text-gray-500">({editingAccountId ? "required to finish webhook setup" : "optional for initial add"})</span>}{isExpiry && <span className="ml-1 text-xs font-normal text-gray-500">({expiryHelp})</span>}</Label>{field === "privateKey" ? <Textarea value={secrets[field] || ""} onChange={(event) => setSecrets((current) => ({ ...current, [field]: event.target.value }))} rows={4} autoComplete="off" /> : <Input type={isSecret ? "password" : "text"} placeholder={isExpiry ? "2026-09-30T12:00:00.000Z" : undefined} value={secrets[field] || ""} onChange={(event) => setSecrets((current) => ({ ...current, [field]: event.target.value }))} autoComplete="off" />}</div>
              })}
              {(PUBLIC_FIELDS[provider] || []).map((field) => <div key={field} className="space-y-2"><Label>{label(field)} <span className="text-xs text-gray-500">(public)</span></Label><Input value={publicConfig[field] || ""} onChange={(event) => setPublicConfig((current) => ({ ...current, [field]: event.target.value }))} /></div>)}
              {provider === "SUMUP" && <div className="space-y-2 sm:col-span-2 lg:col-span-3"><label className="flex items-start gap-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950"><input type="checkbox" className="mt-0.5 h-4 w-4" checked={sumupRecurringCertified} onChange={(event) => setSumupRecurringCertified(event.target.checked)} /><span><span className="block font-medium">SumUp recurring payments are approved and certified</span><span className="mt-1 block text-xs">Only select this after SumUp has approved saved-card tokenisation and merchant-initiated recurring payments for this exact account, and a real sandbox card setup plus one off-session charge has passed. Until then, CURRENT will allow one-time payments and refunds but will block this account from membership routing.</span></span></label></div>}
            </div>
            {provider === "SQUARE" && <p className="text-xs text-gray-600">For the simplest studio-owned Square connection, enter the studio application&apos;s personal or Sandbox access token, public Application ID, and the two-letter country of the Square seller account (for example IE or GB). The country is required for Apple Pay and Google Pay. Leave the expiry, client secret and refresh-token fields blank for a non-expiring personal or Sandbox token. If the studio supplies an expiring OAuth token instead, its exact expiry, client ID, client secret and refresh token are all required so Current can renew it safely.</p>}
            {provider === "REVOLUT" && <p className="text-xs text-gray-600">Enter the Merchant API public key as Public Token. Current uses it only in the browser to render eligible Revolut Pay, Apple Pay and Google Pay buttons; the Sandbox secret API key stays encrypted server-side.</p>}
            {provider === "SUMUP" && authScheme === "API_KEY" && <p className="text-xs text-gray-600">For a studio-owned SumUp account, enter the merchant&apos;s own API key. It remains server-side and is encrypted in the credential vault. SumUp can be connected for one-time payments and refunds while recurring approval is pending, but it cannot become a complete location route until saved cards and an off-session charge are certified.</p>}
            {provider === "SUMUP" && authScheme === "OAUTH2" && <p className="text-xs text-gray-600">For delegated SumUp OAuth, use a merchant-user authorization-code token. Access-token expiry, client ID, client secret and refresh token are required; a client-credentials token is not accepted.</p>}
            {provider === "SUMUP" && <p className="text-xs text-gray-600">For SumUp wallets, enter the studio&apos;s two-letter merchant country. Google Pay also requires the Google merchant ID and merchant name issued during SumUp/Google wallet onboarding; enter both or leave both blank. Apple Pay and Google Pay only appear when SumUp returns them for this exact checkout, device and verified staging or live domain.</p>}
            {!editingAccountId && DEDICATED_WEBHOOK_SECRET_PROVIDERS.has(provider) && <p className="text-xs text-gray-600">Two-step webhook setup: you may add the merchant account without its webhook verification credential, copy the generated webhook URL below, register it in the processor dashboard, then choose Rotate credentials and save the processor-generated secret or webhook ID. The webhook remains pending until Current verifies a real event.</p>}
            <div className="flex flex-wrap gap-2"><Button onClick={saveAccount} disabled={busy === "account"}>{busy === "account" && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{editingAccountId ? "Verify and rotate" : "Verify and add account"}</Button>{editingAccountId && <Button variant="outline" onClick={resetAccountForm}>Cancel rotation</Button>}</div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><div className="flex items-start justify-between gap-3"><div><CardTitle>Connected studio accounts</CardTitle><CardDescription>Health, capabilities, webhook URL, credential rotation, and safe switch controls.</CardDescription></div><Button variant="outline" size="sm" onClick={() => void reload()}><RefreshCw className="mr-2 h-4 w-4" />Refresh</Button></div></CardHeader>
          <CardContent className="space-y-3">
            {accounts.length === 0 ? <p className="text-sm text-gray-500">No provider-neutral account has been added.</p> : accounts.map((account) => {
              const available = account.capabilities.filter((capability) => capability.status === "AVAILABLE").length
              const webhookCapability = account.capabilities.find((capability) => capability.capability === "WEBHOOKS")
              const retiredProvider = !(account.provider in AUTH)
              const credentialExpiry = account.credentialVersions[0]?.expiresAt
              const credentialExpiryTime = credentialExpiry ? Date.parse(credentialExpiry) : null
              const credentialExpiresSoon = credentialExpiryTime !== null && credentialExpiryTime <= Date.now() + 7 * 24 * 60 * 60 * 1000
              return <div key={account.id} className="rounded-lg border bg-white p-4"><div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between"><div><div className="flex flex-wrap items-center gap-2"><p className="font-semibold text-gray-900">{account.label}</p><Badge variant="outline">{label(account.provider)}</Badge><Badge className={account.status === "ACTIVE" ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"}>{label(account.status)}</Badge><Badge variant="outline">{account.environment}</Badge>{retiredProvider && <Badge className="bg-red-100 text-red-800">Retired processor</Badge>}{webhookCapability && <Badge className={webhookCapability.status === "AVAILABLE" ? "bg-emerald-100 text-emerald-800" : webhookCapability.status === "PENDING" ? "bg-amber-100 text-amber-800" : "bg-red-100 text-red-800"}>Webhook {webhookCapability.status === "AVAILABLE" ? "verified" : label(webhookCapability.status).toLowerCase()}</Badge>}{credentialExpiresSoon && <Badge className="bg-red-100 text-red-800">OAuth token {credentialExpiryTime! <= Date.now() ? "expired" : "expires soon"}</Badge>}</div><p className="mt-1 text-xs text-gray-500">{account.externalMerchantAccountId} · {available} verified capabilities · credential v{account.credentialVersions[0]?.version || "?"}</p><p className="mt-1 text-xs text-gray-500">{accountReadinessLabel(account)}{account.lastValidatedAt ? ` · checked ${formatLocalDateTime(new Date(account.lastValidatedAt))}` : ""}{credentialExpiry ? ` · token expires ${formatLocalDateTime(new Date(credentialExpiry))}` : ""}</p>{retiredProvider && <p className="mt-2 text-xs text-red-700">This processor is retained only so old transactions, refunds, and reports stay readable. It cannot receive new routes or credential rotations. Switch active routes to a supported processor.</p>}</div><div className="flex flex-wrap gap-2"><Button size="sm" variant="outline" onClick={() => void accountAction(account, "revalidate")} disabled={retiredProvider || busy === `revalidate:${account.id}`}>Revalidate</Button><Button size="sm" variant="outline" onClick={() => beginRotation(account)} disabled={retiredProvider}>Rotate credentials</Button><Button size="sm" variant="outline" onClick={() => void copyWebhook(account)}><Copy className="mr-1 h-3.5 w-3.5" />Webhook URL</Button>{account.provider === "SUMUP" && account.status === "ACTIVE" && webhookCapability?.status === "PENDING" && <Button size="sm" onClick={() => void checkConnection(account)} disabled={busy === `connection:${account.id}`}>{busy === `connection:${account.id}` && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />}Check connection</Button>}{account.acceptsNewPayments && <><Button size="sm" variant="outline" onClick={() => void accountAction(account, "transition", "PLANNED_SWITCH")}>Switch away</Button><Button size="sm" variant="outline" className="border-red-200 text-red-700" onClick={() => void accountAction(account, "transition", "ACCOUNT_LOST")}><AlertTriangle className="mr-1 h-3.5 w-3.5" />Account lost</Button></>}</div></div></div>
            })}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Processor account for each location</CardTitle><CardDescription>Choose one account. It will handle card payments, saved cards, Current-managed memberships, credit packs, refunds, and reporting for that location.</CardDescription>{runtimeEnvironment ? <p className="text-sm text-gray-600">This server is in <span className="font-medium text-gray-900">{runtimeEnvironment === "LIVE" ? "live" : "sandbox / test"}</span> payment mode. An account that can&apos;t save cards yet can still take one-off payments.</p> : <p className="text-sm text-red-700">The server payment mode could not be confirmed. Account activation is disabled.</p>}</CardHeader>
          <CardContent className="space-y-5">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="space-y-2 lg:col-span-2"><Label>Processor account</Label><Select value={routeAccountId} onValueChange={setRouteAccountId}><SelectTrigger><SelectValue placeholder="Choose an account" /></SelectTrigger><SelectContent>{locationRouteAccounts.map((account) => <SelectItem key={account.id} value={account.id}>{account.label} · {label(account.provider)} · {account.environment}{accountSupportsOneOffPaymentsOnly(account) ? " · one-off payments only" : ""}</SelectItem>)}</SelectContent></Select></div>
              <div className="space-y-2"><Label>Location</Label><Select value={routeLocationId} onValueChange={setRouteLocationId}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="GLOBAL">Studio-level / transactions without a location</SelectItem>{locations.map((location) => <SelectItem key={location.id} value={location.id}>{location.name}</SelectItem>)}</SelectContent></Select></div>
              <div className="space-y-2"><Label>Currency</Label><Input value={routeCurrency} maxLength={3} onChange={(event) => setRouteCurrency(event.target.value.toUpperCase())} /></div>
            </div>
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">One click applies this account to customer checkout, securely saving or replacing a card, and automatic rebilling. Those functions cannot be split across processors.</div>
            <Button onClick={activateRoute} disabled={!selectedRouteAccount || !runtimeEnvironment || selectedRouteAccount.status !== "ACTIVE" || selectedRouteAccount.environment !== runtimeEnvironment || !accountHasClientRoutableCredential(selectedRouteAccount) || !(accountSupportsAllPaymentFunctions(selectedRouteAccount) || accountSupportsOneOffPaymentsOnly(selectedRouteAccount)) || busy === "route"}>{busy === "route" && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Use this account for the location</Button>
            <div className="space-y-2 border-t pt-4">{routeBundles.length === 0 ? <p className="text-sm text-gray-500">No location processor accounts configured.</p> : routeBundles.map((bundle) => {
              const route = bundle.representative
              return <div key={bundle.key} className={`flex flex-col gap-2 rounded-lg border p-3 sm:flex-row sm:items-center sm:justify-between ${bundle.ready ? "bg-white" : "border-red-200 bg-red-50"}`}><div className="text-sm"><div className="flex flex-wrap items-center gap-2"><span className="font-medium">{bundle.providerAccountId ? accountNames.get(bundle.providerAccountId) || bundle.providerAccountId : "Conflicting processor accounts"}</span><Badge className={bundle.ready ? "bg-emerald-100 text-emerald-800" : "bg-red-100 text-red-800"}>{bundle.oneOffOnly ? "One-off payments (memberships paid once)" : bundle.ready ? "Everything active" : "Needs repair"}</Badge></div><p className="mt-1 text-xs text-gray-500">{locations.find((location) => location.id === route.locationId)?.name || "Studio-level / transactions without a location"} · {route.currency.toUpperCase()} · {route.environment}</p>{!bundle.ready && <p className="mt-1 text-xs text-red-700">Checkout, saved-card setup, and rebilling are not all pinned to one account. Re-activate the intended account to repair this safely.</p>}</div><Button size="sm" variant="outline" onClick={() => void retireRouteBundle(route)} disabled={busy === `route:${route.id}`}>Stop for this location</Button></div>
            })}</div>
            <div className="space-y-4 border-t pt-5">
              <div>
                <p className="font-medium text-gray-900">Finish a location switch safely</p>
                <p className="mt-1 text-sm text-gray-600">First select the replacement account above; Current activates every new-payment function together. Then use this step to pause the old Current-scheduled plans at this location. It will not disable a shared account or move saved cards. If an external processor-managed subscription still exists in this location scope, the switch is blocked until every schedule is audited and then migrated or confirmed cancelled with the processor.</p>
              </div>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div className="space-y-2"><Label>Old processor account</Label><Select value={switchSourceAccountId} onValueChange={setSwitchSourceAccountId}><SelectTrigger><SelectValue placeholder="Choose old account" /></SelectTrigger><SelectContent>{eligibleRouteAccounts.map((account) => <SelectItem key={account.id} value={account.id}>{account.label} · {label(account.provider)}</SelectItem>)}</SelectContent></Select></div>
                <div className="space-y-2"><Label>Replacement account</Label><Select value={switchReplacementAccountId} onValueChange={setSwitchReplacementAccountId}><SelectTrigger><SelectValue placeholder="Choose replacement" /></SelectTrigger><SelectContent>{eligibleRouteAccounts.filter((account) => account.id !== switchSourceAccountId).map((account) => <SelectItem key={account.id} value={account.id}>{account.label} · {label(account.provider)}</SelectItem>)}</SelectContent></Select></div>
                <div className="space-y-2"><Label>Location</Label><Select value={switchLocationId} onValueChange={setSwitchLocationId}><SelectTrigger><SelectValue placeholder="Choose location" /></SelectTrigger><SelectContent>{locations.map((location) => <SelectItem key={location.id} value={location.id}>{location.name}</SelectItem>)}</SelectContent></Select></div>
                <div className="space-y-2"><Label>Currency</Label><Input value={switchCurrency} maxLength={3} onChange={(event) => setSwitchCurrency(event.target.value.toUpperCase())} /></div>
              </div>
              <Button variant="outline" onClick={executeLocationSwitch} disabled={!runtimeEnvironment || !switchSourceAccountId || !switchReplacementAccountId || !switchLocationId || switchSourceAccountId === switchReplacementAccountId || busy === "location-switch"}>{busy === "location-switch" && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Preview and finish location switch</Button>
            </div>
          </CardContent>
        </Card>

        <div className="rounded-lg border border-blue-200 bg-blue-50 p-4 text-sm text-blue-900"><div className="flex gap-3"><CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" /><p>Before going live, test each account in sandbox, add its webhook URL in the processor dashboard, verify the required capabilities, and exercise a payment, failed payment, refund, and renewal. Account health and webhook readiness are separate: a webhook is only marked verified after Current accepts a valid event using the current secret.</p></div></div>
      </div>
    </div>
  )
}
