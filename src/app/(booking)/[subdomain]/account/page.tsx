"use client"

import { useState, useEffect, useRef, useMemo, useCallback } from "react"
import { ClientPersonalNotes } from "@/components/booking/client-personal-notes"
import {
  BookingWaiverPanel,
  bookingWaiverAcceptancePayload,
  isBookingWaiverAgreementComplete,
  type BookingWaiverAgreement,
  type PublicBookingWaiver,
} from "@/components/booking/booking-waiver-panel"
import Image from "next/image"
import { useParams, useRouter, useSearchParams } from "next/navigation"
import Link from "next/link"
import { loadStripe } from "@stripe/stripe-js"
import RevolutCheckout, { type RevolutCheckoutCardField } from "@revolut/checkout"
import { Elements, PaymentElement, ExpressCheckoutElement, useStripe, useElements } from "@stripe/react-stripe-js"
import { Button } from "@/components/ui/button"
import {
  abandonProviderCheckout,
  ProviderEmbeddedCheckout,
  type ProviderCheckoutEnvelope,
} from "@/components/payments/provider-embedded-checkout"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ReferFriendCard } from "@/components/booking/refer-friend-card"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Switch } from "@/components/ui/switch"
import { resolveStudioPrimaryColor } from "@/lib/brand-color"
import { toMajorCurrencyAmount } from "@/lib/currency-minor-units"
import { resolveEmbedFontFamily, resolveEmbedFontGoogleHref, resolveEmbedFontKey } from "@/lib/embed-fonts"
import { formatCurrency, getCurrencySymbol } from "@/lib/utils"
import { buildStripePaymentReturnUrl } from "@/lib/stripe-payment-return"
import type { ClientCreditSnapshot } from "@/lib/client-credit-snapshot"
import {
  PROVIDER_RECURRING_CONSENT_TEXT,
  PROVIDER_RECURRING_CONSENT_VERSION,
} from "@/lib/payments/provider-recurring-consent"
import {
  clearExpiredClientSession,
  clearStoredClientToken,
  fetchFreshClientProfile,
  readStoredClientToken,
  storeClientToken,
  storedClientAuthHeaders,
} from "@/lib/client-browser-session"
import { providerCheckoutReturnNotice } from "@/lib/payments/provider-checkout-return-notice"
import { ClientPasswordSettings } from "@/components/booking/client-password-settings"
import { ClientReceiptsPanel } from "@/components/booking/client-receipts-panel"
import { VaultWatchAtHomeCard, useVaultVideoFolders } from "@/components/vault/vault-watch-at-home-card"
import { MembershipPauseRestart } from "@/components/booking/membership-pause-restart"
import { 
  Calendar, 
  MapPin, 
  Clock, 
  LogOut, 
  User, 
  CreditCard, 
  BookOpen,
  MessageSquare,
  ShoppingBag,
  Package,
  Crown,
  Play,
  CheckCircle,
  Loader2,
  Mail,
  Phone,
  Edit,
  Save,
  X,
  GraduationCap,
  Home,
  Zap,
  Lock,
  AlertCircle,
  Video,
  Users,
  Wallet,
  Send,
  RefreshCw,
  Receipt
} from "lucide-react"

type RevolutCardSubmit = NonNullable<
  Parameters<RevolutCheckoutCardField["submit"]>[0]
>
type RevolutCountryCode = NonNullable<
  RevolutCardSubmit["billingAddress"]
>["countryCode"]

function getStoredClientAuthHeaders(subdomain: string): Record<string, string> {
  return storedClientAuthHeaders(subdomain)
}

// Stripe Payment Wrapper for subscriptions
function SubscriptionPaymentWrapper({
  clientSecret,
  publishableKey,
  connectedAccountId,
  subdomain,
  paymentId,
  savedCard,
  amount,
  currency,
  planName,
  interval,
  primaryColor,
  onSuccess,
  onCancel,
}: {
  clientSecret: string
  publishableKey: string
  connectedAccountId: string | null
  subdomain: string
  paymentId: string
  savedCard: SavedCard | null
  amount: number
  currency: string
  planName: string
  interval: string
  primaryColor: string
  onSuccess: () => void
  onCancel: () => void
}) {
  const stripePromise = useMemo(
    () =>
      loadStripe(
        publishableKey,
        connectedAccountId ? { stripeAccount: connectedAccountId } : undefined
      ),
    [publishableKey, connectedAccountId]
  )

  if (!stripePromise) {
    return (
      <div className="text-center py-8">
        <Loader2 className="w-8 h-8 text-violet-600 animate-spin mx-auto mb-3" />
        <p className="text-gray-500">Loading payment form...</p>
      </div>
    )
  }

  return (
    <Elements 
      key={`${publishableKey}:${connectedAccountId || "direct"}:${clientSecret}`}
      stripe={stripePromise} 
      options={{ 
        clientSecret,
        appearance: {
          theme: 'stripe',
          variables: {
            colorPrimary: primaryColor,
            borderRadius: '8px',
          },
        },
      }}
    >
      <SubscriptionPaymentForm 
        subdomain={subdomain}
        paymentId={paymentId}
        savedCard={savedCard}
        amount={amount}
        currency={currency}
        planName={planName}
        interval={interval}
        onSuccess={onSuccess}
        onCancel={onCancel}
      />
    </Elements>
  )
}

// Subscription Payment Form Component
function SubscriptionPaymentForm({ 
  subdomain,
  paymentId,
  savedCard,
  amount,
  currency,
  planName,
  interval,
  onSuccess,
  onCancel,
}: { 
  subdomain: string
  paymentId: string
  savedCard: SavedCard | null
  amount: number
  currency: string
  planName: string
  interval: string
  onSuccess: () => void
  onCancel: () => void
}) {
  const stripe = useStripe()
  const elements = useElements()
  const [processing, setProcessing] = useState(false)
  const [savedCardProcessing, setSavedCardProcessing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const formattedAmount = useMemo(() => {
    try {
      return new Intl.NumberFormat(undefined, {
        style: "currency",
        currency: (currency || "usd").toUpperCase(),
      }).format(toMajorCurrencyAmount(amount, currency))
    } catch {
      return `${toMajorCurrencyAmount(amount, currency)}`
    }
  }, [amount, currency])

  async function handlePaymentSuccess(paymentIntentId: string) {
    try {
      const res = await fetch(`/api/booking/${subdomain}/confirm-subscription`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getStoredClientAuthHeaders(subdomain) },
        body: JSON.stringify({
          paymentIntentId,
          paymentId,
        })
      })

      if (!res.ok) {
        const data = await res.json()
        throw new Error(data.error || "Failed to complete subscription")
      }

      onSuccess()
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to complete subscription")
      setProcessing(false)
    }
  }

  async function handleExpressCheckoutConfirm() {
    if (!stripe || !elements) return

    setProcessing(true)
    setError(null)

    const { error: submitError } = await elements.submit()
    if (submitError) {
      setError(submitError.message || "Payment failed")
      setProcessing(false)
      return
    }

    const { error: confirmError, paymentIntent } = await stripe.confirmPayment({
      elements,
      confirmParams: {
        return_url: buildStripePaymentReturnUrl({
          origin: window.location.origin,
          subdomain,
          paymentId,
          kind: "subscription",
          source: "account",
        }),
      },
      redirect: "if_required",
    })

    if (confirmError) {
      setError(confirmError.message || "Payment failed")
      setProcessing(false)
      return
    }

    if (paymentIntent && paymentIntent.status === "succeeded") {
      await handlePaymentSuccess(paymentIntent.id)
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()

    if (!stripe || !elements) {
      return
    }

    setProcessing(true)
    setError(null)

    const { error: stripeError, paymentIntent } = await stripe.confirmPayment({
      elements,
      confirmParams: {
        return_url: buildStripePaymentReturnUrl({
          origin: window.location.origin,
          subdomain,
          paymentId,
          kind: "subscription",
          source: "account",
        }),
      },
      redirect: "if_required",
    })

    if (stripeError) {
      setError(stripeError.message || "Payment failed")
      setProcessing(false)
      return
    }

    if (paymentIntent && paymentIntent.status === "succeeded") {
      await handlePaymentSuccess(paymentIntent.id)
    } else {
      setProcessing(false)
    }
  }

  async function handleSavedCardSubmit() {
    if (!savedCard || savedCardProcessing || processing) return

    setSavedCardProcessing(true)
    setError(null)

    try {
      const res = await fetch(`/api/booking/${subdomain}/charge-saved-card`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getStoredClientAuthHeaders(subdomain) },
        body: JSON.stringify({ paymentId }),
      })
      const data = await res.json().catch(() => null)

      if (!res.ok) {
        throw new Error(data?.error || "Saved card payment could not be completed")
      }

      await handlePaymentSuccess(data.paymentIntentId)
      setSavedCardProcessing(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Saved card payment could not be completed")
      setSavedCardProcessing(false)
    }
  }

  return (
    <div>
      {/* Order Summary */}
      <div className="bg-gray-50 rounded-lg p-4 mb-6">
        <h4 className="font-medium text-gray-900 mb-2">Order Summary</h4>
        <div className="flex flex-col gap-1 text-sm sm:flex-row sm:items-center sm:justify-between">
          <span className="text-gray-600">{planName} ({interval})</span>
          <span className="font-semibold text-gray-900">{formattedAmount}</span>
        </div>
      </div>

      {savedCard?.last4 ? (
        <div className="mb-4 rounded-xl border border-gray-200 bg-gray-50 p-4">
          <div className="mb-3 flex items-center justify-between gap-3">
            <div>
              <p className="text-sm font-medium text-gray-900">Saved card</p>
              <p className="text-xs text-gray-500">
                {savedCard.brand ? `${savedCard.brand.toUpperCase()} ` : ""}ending in {savedCard.last4}
              </p>
            </div>
            <CreditCard className="h-5 w-5 text-gray-400" />
          </div>
          <Button
            type="button"
            disabled={savedCardProcessing || processing}
            onClick={handleSavedCardSubmit}
            className="h-11 w-full bg-gray-900 text-white hover:bg-gray-800"
          >
            {savedCardProcessing ? (
              <>
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                Charging...
              </>
            ) : (
              <>
                <CreditCard className="w-4 h-4 mr-2" />
                Charge card ending in {savedCard.last4}
              </>
            )}
          </Button>
        </div>
      ) : null}

      {/* Express Checkout */}
      <div className="mb-4">
        <ExpressCheckoutElement 
          onConfirm={handleExpressCheckoutConfirm}
          options={{
            buttonType: {
              applePay: "subscribe",
              googlePay: "subscribe",
            },
            buttonTheme: {
              applePay: "black",
              googlePay: "black",
            },
            layout: {
              maxColumns: 2,
              maxRows: 1,
            },
          }}
        />
      </div>

      {/* Divider */}
      <div className="relative mb-4">
        <div className="absolute inset-0 flex items-center">
          <div className="w-full border-t border-gray-200" />
        </div>
        <div className="relative flex justify-center text-sm">
          <span className="px-3 bg-white text-gray-500">
            {savedCard?.last4 ? "Or pay another way" : "Or pay with card"}
          </span>
        </div>
      </div>

      {/* Card Form */}
      <form onSubmit={handleSubmit}>
        <div className="mb-4">
          <PaymentElement 
            options={{
              layout: "tabs",
            }}
          />
        </div>
        
        {error && (
          <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-lg text-red-600 text-sm flex items-center gap-2">
            <AlertCircle className="h-4 w-4 flex-shrink-0" />
            {error}
          </div>
        )}

        <div className="flex flex-col gap-3 sm:flex-row">
          <Button
            type="button"
            variant="outline"
            onClick={onCancel}
            disabled={processing}
            className="flex-1"
          >
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={!stripe || processing || savedCardProcessing}
            className="flex-1 bg-violet-600 hover:bg-violet-700"
          >
            {processing ? (
              <>
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                Processing...
              </>
            ) : (
              <>
                <Lock className="w-4 h-4 mr-2" />
                Pay {formattedAmount}
              </>
            )}
          </Button>
        </div>

        <div className="mt-3 flex items-center justify-center gap-2 text-xs text-gray-400">
          <Lock className="w-3 h-3" />
          <span>Secured by Stripe</span>
        </div>
      </form>
    </div>
  )
}

function SumUpPaymentMethodSetup({
  checkoutId,
  subdomain,
  planId,
  vaultSubscriberId,
  operationId,
  providerSetupId,
  onSuccess,
  onCancel,
}: {
  checkoutId: string
  subdomain: string
  planId: string | null
  vaultSubscriberId?: string | null
  operationId: string
  providerSetupId: string
  onSuccess: (message: string) => void
  onCancel: () => void
}) {
  const mountId = useMemo(
    () => `sumup-method-${operationId.replace(/[^A-Za-z0-9_-]/g, "")}`,
    [operationId]
  )
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  const confirmSetup = useCallback(async () => {
    setSubmitting(true)
    const endpoint = vaultSubscriberId
      ? `/api/booking/${subdomain}/vault/provider-payment-method`
      : `/api/booking/${subdomain}/provider-payment-method`
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...getStoredClientAuthHeaders(subdomain),
        },
        body: JSON.stringify({
          action: "confirm",
          ...(vaultSubscriberId
            ? { vaultSubscriberId }
            : { planId: planId as string }),
          operationId,
          providerSetupId,
        }),
      })
      const data = await response.json().catch(() => null)
      if (response.ok) {
        onSuccess(data.message)
        return
      }
      if (data?.code !== "SETUP_NOT_CONFIRMED" || attempt === 4) {
        throw new Error(data?.error || "SumUp did not confirm the saved card.")
      }
      await new Promise((resolve) => window.setTimeout(resolve, 1200))
    }
  }, [operationId, onSuccess, planId, providerSetupId, subdomain, vaultSubscriberId])

  useEffect(() => {
    let active = true
    const mount = () => {
      if (!active) return
      const sumup = (window as unknown as {
        SumUpCard?: { mount(options: Record<string, unknown>): void }
      }).SumUpCard
      if (!sumup) {
        setError("SumUp's secure card form could not be loaded.")
        return
      }
      sumup.mount({
        id: mountId,
        checkoutId,
        onResponse: (type: unknown) => {
          if (type === "success") {
            void confirmSetup().catch((caught) => {
              setSubmitting(false)
              setError(caught instanceof Error ? caught.message : "SumUp did not confirm the saved card.")
            })
          } else if (type === "error") {
            setError("SumUp could not verify this card. Check the details and try again.")
          }
        },
      })
    }
    const existing = document.querySelector<HTMLScriptElement>(
      'script[data-current-sumup-card="true"]'
    )
    if (existing) {
      if ((window as unknown as { SumUpCard?: unknown }).SumUpCard) mount()
      else existing.addEventListener("load", mount, { once: true })
    } else {
      const script = document.createElement("script")
      script.src = "https://gateway.sumup.com/gateway/ecom/card/v2/sdk.js"
      script.async = true
      script.dataset.currentSumupCard = "true"
      script.addEventListener("load", mount, { once: true })
      script.addEventListener("error", () => setError("SumUp's secure card form could not be loaded."), { once: true })
      document.head.appendChild(script)
    }
    return () => { active = false }
  }, [checkoutId, confirmSetup, mountId])

  return <div className="space-y-4">
    <p className="text-sm text-gray-600">SumUp will make a small temporary authorisation and immediately reverse it while verifying this card for future renewals.</p>
    <div id={mountId} />
    {submitting && <p className="flex items-center text-sm text-gray-600"><Loader2 className="mr-2 h-4 w-4 animate-spin" />Confirming the saved card…</p>}
    {error && <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}
    <Button type="button" variant="outline" onClick={onCancel} disabled={submitting} className="w-full">Cancel</Button>
  </div>
}

async function confirmEmbeddedProviderSetup(input: {
  subdomain: string
  planId: string | null
  vaultSubscriberId?: string | null
  operationId: string
  providerSetupId: string
  providerConfirmationToken?: string
}) {
  const endpoint = input.vaultSubscriberId
    ? `/api/booking/${input.subdomain}/vault/provider-payment-method`
    : `/api/booking/${input.subdomain}/provider-payment-method`
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...getStoredClientAuthHeaders(input.subdomain),
      },
      body: JSON.stringify({
        action: "confirm",
        ...(input.vaultSubscriberId
          ? { vaultSubscriberId: input.vaultSubscriberId }
          : { planId: input.planId as string }),
        operationId: input.operationId,
        providerSetupId: input.providerSetupId,
        ...(input.providerConfirmationToken
          ? { providerConfirmationToken: input.providerConfirmationToken }
          : {}),
      }),
    })
    const data = await response.json().catch(() => null)
    if (response.ok) return String(data.message || "Payment method verified.")
    if (data?.code !== "SETUP_NOT_CONFIRMED" || attempt === 4) {
      throw new Error(data?.error || "The processor did not confirm the saved payment method.")
    }
    await new Promise((resolve) => window.setTimeout(resolve, 1200))
  }
  throw new Error("The processor did not confirm the saved payment method.")
}

type EmbeddedPaymentMethodSetupProps = {
  clientSecret: string
  publicKey: string
  providerConfig?: Record<string, unknown>
  subdomain: string
  planId: string | null
  vaultSubscriberId?: string | null
  operationId: string
  providerSetupId: string
  onSuccess: (message: string) => void
  onCancel: () => void
}

function SquarePaymentMethodSetup(props: EmbeddedPaymentMethodSetupProps) {
  const mountId = useMemo(
    () => `square-method-${props.operationId.replace(/[^A-Za-z0-9_-]/g, "")}`,
    [props.operationId]
  )
  const cardRef = useRef<{
    attach(target: string): Promise<void>
    tokenize(details: Record<string, unknown>): Promise<{ status?: string; token?: string; errors?: unknown }>
    destroy?(): Promise<void> | void
  } | null>(null)
  const [ready, setReady] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const squareEnvironment = props.providerConfig?.environment === "SANDBOX"
    ? "SANDBOX"
    : "LIVE"
  const squareLocationId = typeof props.providerConfig?.locationId === "string"
    ? props.providerConfig.locationId
    : ""
  const squareCustomerName = typeof props.providerConfig?.customerName === "string"
    ? props.providerConfig.customerName.trim()
    : ""
  const squareCustomerEmail = typeof props.providerConfig?.customerEmail === "string"
    ? props.providerConfig.customerEmail.trim()
    : ""
  const [billingAddress, setBillingAddress] = useState({
    countryCode: "",
    postalCode: "",
    city: "",
    street: "",
  })
  const billingAddressIsValid = Boolean(
    /^[A-Z]{2}$/.test(billingAddress.countryCode.trim().toUpperCase()) &&
    billingAddress.postalCode.trim() &&
    billingAddress.city.trim() &&
    billingAddress.street.trim()
  )

  useEffect(() => {
    let active = true
    const source = squareEnvironment === "SANDBOX"
      ? "https://sandbox.web.squarecdn.com/v1/square.js"
      : "https://web.squarecdn.com/v1/square.js"
    const initialise = async () => {
      if (!active) return
      const square = (window as unknown as {
        Square?: { payments(applicationId: string, locationId: string): Promise<{ card(): Promise<NonNullable<typeof cardRef.current>> }> }
      }).Square
      if (!square || !squareLocationId) {
        setError("Square's secure card form could not be loaded.")
        return
      }
      try {
        const payments = await square.payments(props.publicKey, squareLocationId)
        const card = await payments.card()
        await card.attach(`#${mountId}`)
        if (!active) {
          await card.destroy?.()
          return
        }
        cardRef.current = card
        setReady(true)
      } catch {
        if (active) setError("Square's secure card form could not be opened.")
      }
    }
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${source}"]`)
    if (existing) {
      if ((window as unknown as { Square?: unknown }).Square) void initialise()
      else existing.addEventListener("load", () => void initialise(), { once: true })
    } else {
      const script = document.createElement("script")
      script.src = source
      script.async = true
      script.dataset.currentSquarePayments = squareEnvironment
      script.addEventListener("load", () => void initialise(), { once: true })
      script.addEventListener("error", () => setError("Square's secure card form could not be loaded."), { once: true })
      document.head.appendChild(script)
    }
    return () => {
      active = false
      const card = cardRef.current
      cardRef.current = null
      void card?.destroy?.()
    }
  }, [mountId, props.publicKey, squareEnvironment, squareLocationId])

  const submit = async () => {
    const card = cardRef.current
    if (!card) return
    setSubmitting(true)
    setError(null)
    try {
      const [givenName = "", ...familyNameParts] = squareCustomerName.split(/\s+/)
      const token = await card.tokenize({
        intent: "STORE",
        customerInitiated: true,
        sellerKeyedIn: false,
        billingContact: {
          givenName,
          familyName: familyNameParts.join(" "),
          email: squareCustomerEmail,
          countryCode: billingAddress.countryCode.trim().toUpperCase(),
          postalCode: billingAddress.postalCode.trim(),
          city: billingAddress.city.trim(),
          addressLines: [billingAddress.street.trim()],
        },
      })
      if (token.status !== "OK" || !token.token) {
        throw new Error("Square could not verify this card. Check the details and try again.")
      }
      const message = await confirmEmbeddedProviderSetup({
        ...props,
        providerConfirmationToken: token.token,
      })
      props.onSuccess(message)
    } catch (caught) {
      setSubmitting(false)
      setError(caught instanceof Error ? caught.message : "Square could not save this card.")
    }
  }

  return <div className="space-y-4">
    <p className="text-sm text-gray-600">Square will securely verify and store this card for renewals. A due membership payment can follow after verification.</p>
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="space-y-1">
        <Label htmlFor={`${mountId}-country`}>Billing country code</Label>
        <Input
          id={`${mountId}-country`}
          value={billingAddress.countryCode}
          onChange={(event) => setBillingAddress((current) => ({
            ...current,
            countryCode: event.target.value.toUpperCase().slice(0, 2),
          }))}
          placeholder="IE"
          autoComplete="country"
          maxLength={2}
          required
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor={`${mountId}-postcode`}>Billing postcode</Label>
        <Input
          id={`${mountId}-postcode`}
          value={billingAddress.postalCode}
          onChange={(event) => setBillingAddress((current) => ({
            ...current,
            postalCode: event.target.value,
          }))}
          autoComplete="postal-code"
          required
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor={`${mountId}-city`}>Billing city</Label>
        <Input
          id={`${mountId}-city`}
          value={billingAddress.city}
          onChange={(event) => setBillingAddress((current) => ({
            ...current,
            city: event.target.value,
          }))}
          autoComplete="address-level2"
          required
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor={`${mountId}-street`}>Billing street</Label>
        <Input
          id={`${mountId}-street`}
          value={billingAddress.street}
          onChange={(event) => setBillingAddress((current) => ({
            ...current,
            street: event.target.value,
          }))}
          autoComplete="address-line1"
          required
        />
      </div>
    </div>
    <div id={mountId} className="min-h-12" />
    {error && <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}
    <div className="flex gap-2">
      <Button type="button" variant="outline" onClick={props.onCancel} disabled={submitting} className="flex-1">Cancel</Button>
      <Button type="button" onClick={() => void submit()} disabled={!ready || !billingAddressIsValid || submitting} className="flex-1">
        {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save card
      </Button>
    </div>
  </div>
}

function RevolutPaymentMethodSetup(props: EmbeddedPaymentMethodSetupProps) {
  const mountRef = useRef<HTMLDivElement>(null)
  const fieldRef = useRef<RevolutCheckoutCardField | null>(null)
  const propsRef = useRef(props)
  const [ready, setReady] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [cardholderName, setCardholderName] = useState(
    typeof props.providerConfig?.customerName === "string"
      ? props.providerConfig.customerName
      : ""
  )
  const [email, setEmail] = useState(
    typeof props.providerConfig?.customerEmail === "string"
      ? props.providerConfig.customerEmail
      : ""
  )
  const [countryCode, setCountryCode] = useState("")
  const [postcode, setPostcode] = useState("")
  const [city, setCity] = useState("")
  const [streetLine1, setStreetLine1] = useState("")
  const revolutEnvironment = props.providerConfig?.environment === "SANDBOX"
    ? "sandbox"
    : "prod"

  useEffect(() => {
    propsRef.current = props
  }, [props])

  useEffect(() => {
    let active = true
    void RevolutCheckout(props.clientSecret, revolutEnvironment).then((instance) => {
      if (!active || !mountRef.current) {
        instance.destroy()
        return
      }
      fieldRef.current = instance.createCardField({
        target: mountRef.current,
        onSuccess: () => {
          const current = propsRef.current
          void confirmEmbeddedProviderSetup(current).then(current.onSuccess).catch((caught) => {
            setSubmitting(false)
            setError(caught instanceof Error ? caught.message : "Revolut did not confirm the saved card.")
          })
        },
        onError: () => {
          setSubmitting(false)
          setError("Revolut could not verify this card. Check the details and try again.")
        },
        onCancel: () => {
          setSubmitting(false)
          setError("The Revolut card authorisation was cancelled.")
        },
      })
      setReady(true)
    }).catch(() => {
      if (active) setError("Revolut's secure card form could not be loaded.")
    })
    return () => {
      active = false
      fieldRef.current?.destroy()
      fieldRef.current = null
    }
  }, [props.clientSecret, revolutEnvironment])

  return <div className="space-y-4">
    <p className="text-sm text-gray-600">Revolut will verify this card with a zero-value authorisation. A due membership payment can follow after verification.</p>
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="space-y-1 sm:col-span-2">
        <Label htmlFor={`revolut-name-${props.operationId}`}>Name on card</Label>
        <Input id={`revolut-name-${props.operationId}`} value={cardholderName} onChange={(event) => setCardholderName(event.target.value)} autoComplete="cc-name" />
      </div>
      <div className="space-y-1 sm:col-span-2">
        <Label htmlFor={`revolut-email-${props.operationId}`}>Email</Label>
        <Input id={`revolut-email-${props.operationId}`} type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" />
      </div>
      <div className="space-y-1">
        <Label htmlFor={`revolut-country-${props.operationId}`}>Billing country code</Label>
        <Input id={`revolut-country-${props.operationId}`} value={countryCode} onChange={(event) => setCountryCode(event.target.value.toUpperCase().slice(0, 2))} placeholder="IE" autoComplete="country" maxLength={2} />
      </div>
      <div className="space-y-1">
        <Label htmlFor={`revolut-postcode-${props.operationId}`}>Billing postcode</Label>
        <Input id={`revolut-postcode-${props.operationId}`} value={postcode} onChange={(event) => setPostcode(event.target.value)} autoComplete="postal-code" />
      </div>
      <div className="space-y-1">
        <Label htmlFor={`revolut-city-${props.operationId}`}>Billing city</Label>
        <Input id={`revolut-city-${props.operationId}`} value={city} onChange={(event) => setCity(event.target.value)} autoComplete="address-level2" />
      </div>
      <div className="space-y-1">
        <Label htmlFor={`revolut-street-${props.operationId}`}>Billing street</Label>
        <Input id={`revolut-street-${props.operationId}`} value={streetLine1} onChange={(event) => setStreetLine1(event.target.value)} autoComplete="address-line1" />
      </div>
    </div>
    <div ref={mountRef} className="min-h-12" />
    {error && <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}
    <div className="flex gap-2">
      <Button type="button" variant="outline" onClick={props.onCancel} disabled={submitting} className="flex-1">Cancel</Button>
      <Button type="button" disabled={!ready || submitting} className="flex-1" onClick={() => {
        const normalizedName = cardholderName.trim()
        const normalizedEmail = email.trim()
        const normalizedCountry = countryCode.trim().toUpperCase()
        const normalizedPostcode = postcode.trim()
        const normalizedCity = city.trim()
        const normalizedStreet = streetLine1.trim()
        if (
          !normalizedName ||
          !/^\S+@\S+\.\S+$/.test(normalizedEmail) ||
          !/^[A-Z]{2}$/.test(normalizedCountry) ||
          !normalizedPostcode ||
          !normalizedCity ||
          !normalizedStreet
        ) {
          setError("Enter the cardholder name, email and complete billing address.")
          return
        }
        setSubmitting(true)
        setError(null)
        fieldRef.current?.submit({
          savePaymentMethodFor: "merchant",
          name: normalizedName,
          email: normalizedEmail,
          billingAddress: {
            countryCode: normalizedCountry as RevolutCountryCode,
            postcode: normalizedPostcode,
            city: normalizedCity,
            streetLine1: normalizedStreet,
          },
        })
      }}>
        {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Authorise card
      </Button>
    </div>
  </div>
}

function PayPalPaymentMethodSetup(props: EmbeddedPaymentMethodSetupProps) {
  const suffix = useMemo(
    () => props.operationId.replace(/[^A-Za-z0-9_-]/g, ""),
    [props.operationId]
  )
  const fieldsRef = useRef<{ submit(): Promise<void> } | null>(null)
  const propsRef = useRef(props)
  const [ready, setReady] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const paypalCurrency = String(props.providerConfig?.currency || "EUR")

  useEffect(() => {
    propsRef.current = props
  }, [props])

  useEffect(() => {
    let active = true
    const source = `https://www.paypal.com/sdk/js?components=card-fields&client-id=${encodeURIComponent(props.publicKey)}&currency=${encodeURIComponent(paypalCurrency)}`
    const initialise = () => {
      if (!active) return
      const paypal = (window as unknown as { paypal?: {
        CardFields(options: Record<string, unknown>): {
          isEligible(): boolean
          NameField(): { render(target: string): Promise<void> }
          NumberField(): { render(target: string): Promise<void> }
          ExpiryField(): { render(target: string): Promise<void> }
          CVVField(): { render(target: string): Promise<void> }
          submit(): Promise<void>
        }
      } }).paypal
      if (!paypal) {
        setError("PayPal's secure card form could not be loaded.")
        return
      }
      const fields = paypal.CardFields({
        createVaultSetupToken: async () => propsRef.current.clientSecret,
        onApprove: (data: unknown) => {
          const token = data && typeof data === "object" && "vaultSetupToken" in data
            ? String((data as { vaultSetupToken: unknown }).vaultSetupToken)
            : ""
          if (!token) {
            setSubmitting(false)
            setError("PayPal did not return the approved card reference.")
            return
          }
          const current = propsRef.current
          void confirmEmbeddedProviderSetup({
            ...current,
            providerConfirmationToken: token,
          }).then(current.onSuccess).catch((caught) => {
            setSubmitting(false)
            setError(caught instanceof Error ? caught.message : "PayPal did not confirm the saved card.")
          })
        },
        onError: () => {
          setSubmitting(false)
          setError("PayPal could not verify this card. Check the details and try again.")
        },
        onCancel: () => {
          setSubmitting(false)
          setError("The PayPal card verification was cancelled.")
        },
      })
      if (!fields.isEligible()) {
        setError("This PayPal account is not enabled for vaulted card payments.")
        return
      }
      fieldsRef.current = fields
      void Promise.all([
        fields.NameField().render(`#paypal-name-${suffix}`),
        fields.NumberField().render(`#paypal-number-${suffix}`),
        fields.ExpiryField().render(`#paypal-expiry-${suffix}`),
        fields.CVVField().render(`#paypal-cvv-${suffix}`),
      ]).then(() => active && setReady(true)).catch(() => {
        if (active) setError("PayPal's secure card fields could not be opened.")
      })
    }
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${source}"]`)
    if (existing) {
      if ((window as unknown as { paypal?: unknown }).paypal) initialise()
      else existing.addEventListener("load", initialise, { once: true })
    } else {
      const script = document.createElement("script")
      script.src = source
      script.async = true
      script.dataset.currentPaypalCardFields = "true"
      script.addEventListener("load", initialise, { once: true })
      script.addEventListener("error", () => setError("PayPal's secure card form could not be loaded."), { once: true })
      document.head.appendChild(script)
    }
    return () => {
      active = false
      fieldsRef.current = null
    }
  }, [paypalCurrency, props.publicKey, suffix])

  const fieldClass = "min-h-12 rounded-md border border-gray-300 px-3 py-2"
  return <div className="space-y-4">
    <p className="text-sm text-gray-600">PayPal will securely save this card for renewals. A due membership payment can follow after verification.</p>
    <div id={`paypal-name-${suffix}`} className={fieldClass} />
    <div id={`paypal-number-${suffix}`} className={fieldClass} />
    <div className="grid grid-cols-2 gap-2">
      <div id={`paypal-expiry-${suffix}`} className={fieldClass} />
      <div id={`paypal-cvv-${suffix}`} className={fieldClass} />
    </div>
    {error && <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}
    <div className="flex gap-2">
      <Button type="button" variant="outline" onClick={props.onCancel} disabled={submitting} className="flex-1">Cancel</Button>
      <Button type="button" disabled={!ready || submitting} className="flex-1" onClick={() => {
        setSubmitting(true)
        setError(null)
        void fieldsRef.current?.submit().catch(() => {
          setSubmitting(false)
          setError("PayPal could not submit this card. Check the details and try again.")
        })
      }}>
        {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save card
      </Button>
    </div>
  </div>
}

function MembershipPaymentMethodUpdate({
  clientSecret,
  publishableKey,
  connectedAccountId,
  subdomain,
  planId,
  vaultSubscriberId,
  operationId,
  providerSetupId,
  providerNeutral,
  provider,
  providerConfig,
  primaryColor,
  onSuccess,
  onCancel,
}: {
  clientSecret: string
  publishableKey: string
  connectedAccountId: string | null
  subdomain: string
  planId: string | null
  vaultSubscriberId?: string | null
  operationId: string | null
  providerSetupId: string | null
  providerNeutral: boolean
  provider?: string | null
  providerConfig?: Record<string, unknown>
  primaryColor: string
  onSuccess: (message: string) => void
  onCancel: () => void
}) {
  const stripePromise = useMemo(
    () => ["SUMUP", "SQUARE", "REVOLUT", "PAYPAL"].includes(provider || "")
      ? Promise.resolve(null)
      : loadStripe(
          publishableKey,
          connectedAccountId ? { stripeAccount: connectedAccountId } : undefined
        ),
    [provider, publishableKey, connectedAccountId]
  )
  if (
    providerNeutral &&
    provider === "SUMUP" &&
    operationId &&
    providerSetupId
  ) {
    return <SumUpPaymentMethodSetup
      checkoutId={clientSecret}
      subdomain={subdomain}
      planId={planId}
      vaultSubscriberId={vaultSubscriberId}
      operationId={operationId}
      providerSetupId={providerSetupId}
      onSuccess={onSuccess}
      onCancel={onCancel}
    />
  }
  if (
    providerNeutral &&
    provider === "SQUARE" &&
    operationId &&
    providerSetupId
  ) {
    return <SquarePaymentMethodSetup
      clientSecret={clientSecret}
      publicKey={publishableKey}
      providerConfig={providerConfig}
      subdomain={subdomain}
      planId={planId}
      vaultSubscriberId={vaultSubscriberId}
      operationId={operationId}
      providerSetupId={providerSetupId}
      onSuccess={onSuccess}
      onCancel={onCancel}
    />
  }
  if (
    providerNeutral &&
    provider === "REVOLUT" &&
    operationId &&
    providerSetupId
  ) {
    return <RevolutPaymentMethodSetup
      clientSecret={clientSecret}
      publicKey={publishableKey}
      providerConfig={providerConfig}
      subdomain={subdomain}
      planId={planId}
      vaultSubscriberId={vaultSubscriberId}
      operationId={operationId}
      providerSetupId={providerSetupId}
      onSuccess={onSuccess}
      onCancel={onCancel}
    />
  }
  if (
    providerNeutral &&
    provider === "PAYPAL" &&
    operationId &&
    providerSetupId
  ) {
    return <PayPalPaymentMethodSetup
      clientSecret={clientSecret}
      publicKey={publishableKey}
      providerConfig={providerConfig}
      subdomain={subdomain}
      planId={planId}
      vaultSubscriberId={vaultSubscriberId}
      operationId={operationId}
      providerSetupId={providerSetupId}
      onSuccess={onSuccess}
      onCancel={onCancel}
    />
  }
  return (
    <Elements
      key={`membership-method:${connectedAccountId || "direct"}:${clientSecret}`}
      stripe={stripePromise}
      options={{
        clientSecret,
        appearance: {
          theme: "stripe",
          variables: { colorPrimary: primaryColor, borderRadius: "8px" },
        },
      }}
    >
      <MembershipPaymentMethodForm
        subdomain={subdomain}
        planId={planId}
        vaultSubscriberId={vaultSubscriberId}
        operationId={operationId}
        providerSetupId={providerSetupId}
        providerNeutral={providerNeutral}
        onSuccess={onSuccess}
        onCancel={onCancel}
      />
    </Elements>
  )
}

function MembershipPaymentMethodForm({
  subdomain,
  planId,
  vaultSubscriberId,
  operationId,
  providerSetupId,
  providerNeutral,
  onSuccess,
  onCancel,
}: {
  subdomain: string
  planId: string | null
  vaultSubscriberId?: string | null
  operationId: string | null
  providerSetupId: string | null
  providerNeutral: boolean
  onSuccess: (message: string) => void
  onCancel: () => void
}) {
  const stripe = useStripe()
  const elements = useElements()
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    if (!stripe || !elements) return
    setSubmitting(true)
    setError(null)

    const { error: submitError } = await elements.submit()
    if (submitError) {
      setError(submitError.message || "Check the payment details and try again.")
      setSubmitting(false)
      return
    }
    const returnUrl = new URL(`/${subdomain}/account`, window.location.origin)
    returnUrl.searchParams.set("tab", "subscriptions")
    const billingResourceId = vaultSubscriberId || planId
    if (!billingResourceId) {
      setError("The billing subscription reference is missing.")
      setSubmitting(false)
      return
    }
    returnUrl.searchParams.set("billingAction", billingResourceId)
    if (vaultSubscriberId) returnUrl.searchParams.set("billingResource", "vault")
    if (providerNeutral && operationId) {
      returnUrl.searchParams.set("billingOwner", "provider-neutral")
      returnUrl.searchParams.set("billingOperation", operationId)
    }
    const { error: stripeError, setupIntent } = await stripe.confirmSetup({
      elements,
      confirmParams: { return_url: returnUrl.toString() },
      redirect: "if_required",
    })
    if (stripeError) {
      setError(stripeError.message || "The payment method could not be verified.")
      setSubmitting(false)
      return
    }
    if (!setupIntent || setupIntent.status !== "succeeded") {
      setError("Stripe has not confirmed this payment method yet.")
      setSubmitting(false)
      return
    }
    if (providerNeutral && setupIntent.id !== providerSetupId) {
      setError("The verified payment method does not match this recovery attempt.")
      setSubmitting(false)
      return
    }
    const endpoint = vaultSubscriberId
      ? `/api/booking/${subdomain}/vault/provider-payment-method`
      : providerNeutral
        ? `/api/booking/${subdomain}/provider-payment-method`
        : `/api/booking/${subdomain}/membership-payment-method`
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...getStoredClientAuthHeaders(subdomain) },
      body: JSON.stringify({
        action: "confirm",
        ...(vaultSubscriberId
          ? { vaultSubscriberId }
          : { planId: planId as string }),
        setupIntentId: setupIntent.id,
        providerSetupId: setupIntent.id,
        operationId,
      }),
    })
    const data = await response.json().catch(() => null)
    if (!response.ok) {
      setError(data?.error || "The payment method could not be saved.")
      setSubmitting(false)
      return
    }
    onSuccess(data.message)
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <p className="text-sm text-gray-600">
        {providerNeutral
          ? "This verifies your recurring payment details. If your paid membership period has ended, the next payment can be taken after verification and starts a new period. Missed periods are not collected."
          : "This updates the saved card only. It does not charge the card or restart automatic billing."}
      </p>
      <PaymentElement options={{ layout: "tabs" }} />
      {error && (
        <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          <AlertCircle className="h-4 w-4 shrink-0" />
          {error}
        </div>
      )}
      <div className="flex flex-col gap-2 sm:flex-row">
        <Button type="button" variant="outline" onClick={onCancel} disabled={submitting} className="flex-1">
          Cancel
        </Button>
        <Button type="submit" disabled={!stripe || !elements || submitting} className="flex-1">
          {submitting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <CreditCard className="mr-2 h-4 w-4" />}
          {providerNeutral ? "Authorise payment method" : "Save payment method"}
        </Button>
      </div>
    </form>
  )
}

// Client Community Chat Component
interface ChatMessage {
  id: string
  content: string
  type: string
  createdAt: string
  member: {
    role: string
    subscriber: {
      client?: { firstName: string; lastName: string } | null
      teacher?: { user: { firstName: string; lastName: string } } | null
      user?: { firstName: string; lastName: string } | null
    }
  }
}

interface ClientInboxMessage {
  id: string
  channel: "CHAT" | "EMAIL" | "SMS"
  direction: "INBOUND" | "OUTBOUND"
  subject?: string | null
  body: string
  fromName?: string | null
  toName?: string | null
  createdAt: string
}

function ClientInbox({ subdomain, primaryColor }: { subdomain: string; primaryColor: string }) {
  const [loading, setLoading] = useState(true)
  const [messages, setMessages] = useState<ClientInboxMessage[]>([])
  const [newMessage, setNewMessage] = useState("")
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const messagesEndRef = useRef<HTMLDivElement>(null)

  const fetchInbox = useCallback(async () => {
    try {
      const res = await fetch(`/api/booking/${subdomain}/inbox`, {
        headers: getStoredClientAuthHeaders(subdomain),
      })
      if (!res.ok) {
        throw new Error("Failed to load inbox")
      }
      const data = await res.json()
      setMessages(data.messages || [])
      setError(null)
    } catch (err) {
      console.error("Failed to fetch client inbox:", err)
      setError("Failed to load inbox")
    } finally {
      setLoading(false)
    }
  }, [subdomain])

  useEffect(() => {
    void fetchInbox()
    const interval = setInterval(() => {
      void fetchInbox()
    }, 5000)
    return () => clearInterval(interval)
  }, [fetchInbox])

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" })
  }, [messages])

  async function sendMessage(e: React.FormEvent) {
    e.preventDefault()
    if (!newMessage.trim() || sending) return

    setSending(true)
    try {
      const res = await fetch(`/api/booking/${subdomain}/inbox`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getStoredClientAuthHeaders(subdomain) },
        body: JSON.stringify({
          message: newMessage.trim(),
        }),
      })

      if (!res.ok) {
        throw new Error("Failed to send message")
      }

      setNewMessage("")
      await fetchInbox()
    } catch (err) {
      console.error("Failed to send client inbox message:", err)
      setError("Failed to send message")
    } finally {
      setSending(false)
    }
  }

  if (loading) {
    return (
      <div className="p-8 text-center">
        <Loader2 className="h-6 w-6 animate-spin mx-auto" style={{ color: primaryColor }} />
      </div>
    )
  }

  return (
    <Card className="border-0 shadow-sm">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-lg">
          <MessageSquare className="h-5 w-5" style={{ color: primaryColor }} />
          Inbox
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="rounded-xl border bg-gray-50 p-4 h-[420px] overflow-y-auto space-y-4">
          {messages.length === 0 ? (
            <div className="h-full flex items-center justify-center text-center">
              <div>
                <MessageSquare className="h-10 w-10 mx-auto text-gray-300 mb-2" />
                <p className="text-gray-500 text-sm">No messages yet. Start the conversation.</p>
              </div>
            </div>
          ) : (
            messages.map((msg) => (
              <div key={msg.id} className={`flex ${msg.direction === "INBOUND" ? "justify-end" : "justify-start"}`}>
                <div
                  className={`max-w-[85%] rounded-2xl px-4 py-3 ${
                    msg.direction === "INBOUND"
                      ? "text-white rounded-br-md"
                      : "bg-white border rounded-bl-md"
                  }`}
                  style={msg.direction === "INBOUND" ? { backgroundColor: primaryColor } : undefined}
                >
                  <div className={`flex items-center gap-2 mb-1 text-xs ${msg.direction === "INBOUND" ? "text-white/75" : "text-gray-500"}`}>
                    <Badge
                      variant="outline"
                      className={msg.direction === "INBOUND" ? "border-white/30 text-white/85" : ""}
                    >
                      {msg.channel === "EMAIL" ? "Email" : msg.channel === "SMS" ? "SMS" : "Chat"}
                    </Badge>
                    <span>{msg.direction === "INBOUND" ? "You" : msg.fromName || "Studio"}</span>
                  </div>
                  {msg.subject ? (
                    <p className={`font-medium text-sm mb-1 ${msg.direction === "INBOUND" ? "text-white" : "text-gray-900"}`}>
                      {msg.subject}
                    </p>
                  ) : null}
                  <p className={`text-sm whitespace-pre-wrap ${msg.direction === "INBOUND" ? "text-white" : "text-gray-700"}`}>
                    {msg.body}
                  </p>
                  <p className={`text-xs mt-2 ${msg.direction === "INBOUND" ? "text-white/65" : "text-gray-400"}`}>
                    {new Date(msg.createdAt).toLocaleString()}
                  </p>
                </div>
              </div>
            ))
          )}
          <div ref={messagesEndRef} />
        </div>

        {error ? (
          <div className="flex items-center gap-2 rounded-lg border border-red-100 bg-red-50 px-3 py-2 text-sm text-red-600">
            <AlertCircle className="h-4 w-4" />
            {error}
          </div>
        ) : null}

        <form onSubmit={sendMessage} className="flex flex-col gap-2 sm:flex-row">
          <Textarea
            value={newMessage}
            onChange={(e) => setNewMessage(e.target.value)}
            placeholder="Send a message to your studio..."
            rows={3}
            className="flex-1"
            disabled={sending}
          />
          <Button
            type="submit"
            disabled={!newMessage.trim() || sending}
            className="w-full sm:w-auto sm:self-end"
            style={{ backgroundColor: primaryColor }}
          >
            {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          </Button>
        </form>
      </CardContent>
    </Card>
  )
}

function ClientCommunityChat({ planId, subdomain }: { planId: string; subdomain: string }) {
  const [loading, setLoading] = useState(true)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [memberCount, setMemberCount] = useState(0)
  const [newMessage, setNewMessage] = useState("")
  const [sending, setSending] = useState(false)
  const messagesEndRef = useRef<HTMLDivElement>(null)

  const fetchChat = useCallback(async () => {
    try {
      const res = await fetch(`/api/booking/${subdomain}/community-chat?planId=${planId}`, {
        headers: getStoredClientAuthHeaders(subdomain),
      })
      if (res.ok) {
        const data = await res.json()
        setMessages(data.messages || [])
        setMemberCount(data.memberCount || 0)
      }
    } catch (err) {
      console.error("Failed to fetch chat:", err)
    }
    setLoading(false)
  }, [planId, subdomain])

  useEffect(() => {
    const poll = () => {
      void fetchChat()
    }
    const init = setTimeout(poll, 0)
    const interval = setInterval(poll, 5000)
    return () => {
      clearTimeout(init)
      clearInterval(interval)
    }
  }, [fetchChat])

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" })
  }, [messages])

  async function sendMessage(e: React.FormEvent) {
    e.preventDefault()
    if (!newMessage.trim() || sending) return

    setSending(true)
    try {
      const res = await fetch(`/api/booking/${subdomain}/community-chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getStoredClientAuthHeaders(subdomain) },
        body: JSON.stringify({
          planId,
          content: newMessage.trim(),
          type: "text"
        })
      })

      if (res.ok) {
        const message = await res.json()
        setMessages([...messages, message])
        setNewMessage("")
      }
    } catch (err) {
      console.error("Failed to send message:", err)
    }
    setSending(false)
  }

  function getMessageAuthor(msg: ChatMessage) {
    const sub = msg.member.subscriber
    if (sub.teacher?.user) return `${sub.teacher.user.firstName} ${sub.teacher.user.lastName}`
    if (sub.client) return `${sub.client.firstName} ${sub.client.lastName}`
    if (sub.user) return `${sub.user.firstName} ${sub.user.lastName}`
    return "Member"
  }

  if (loading) {
    return (
      <div className="p-8 text-center">
        <Loader2 className="h-6 w-6 animate-spin mx-auto text-violet-600" />
      </div>
    )
  }

  return (
    <div className="flex flex-col h-[400px]">
      {/* Chat Header */}
      <div className="px-4 py-2 bg-white border-b flex items-center justify-between">
        <span className="text-sm text-gray-500">{memberCount} members</span>
      </div>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4 bg-gray-50">
        {messages.length === 0 ? (
          <div className="text-center py-8">
            <MessageSquare className="h-10 w-10 mx-auto text-gray-300 mb-2" />
            <p className="text-gray-500 text-sm">No messages yet. Start the conversation!</p>
          </div>
        ) : (
          messages.map((msg) => (
            <div key={msg.id} className="flex gap-3">
              <Avatar className="h-8 w-8 flex-shrink-0">
                <AvatarFallback className="text-xs bg-violet-100 text-violet-700">
                  {getMessageAuthor(msg).split(" ").map(n => n[0]).join("")}
                </AvatarFallback>
              </Avatar>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-medium text-sm text-gray-900">{getMessageAuthor(msg)}</span>
                  {msg.member.role === "admin" && (
                    <Badge className="text-[10px] px-1.5 py-0 bg-violet-100 text-violet-700 border-0">Admin</Badge>
                  )}
                  {msg.member.role === "moderator" && (
                    <Badge className="text-[10px] px-1.5 py-0 bg-blue-100 text-blue-700 border-0">Mod</Badge>
                  )}
                  <span className="text-xs text-gray-400">
                    {new Date(msg.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                  </span>
                </div>
                <p className="text-sm text-gray-700 mt-0.5">{msg.content}</p>
              </div>
            </div>
          ))
        )}
        <div ref={messagesEndRef} />
      </div>

      {/* Message Input */}
      <form onSubmit={sendMessage} className="flex flex-col gap-2 border-t bg-white p-3 sm:flex-row">
        <Input
          value={newMessage}
          onChange={(e) => setNewMessage(e.target.value)}
          placeholder="Type a message..."
          className="flex-1"
          disabled={sending}
        />
        <Button type="submit" disabled={!newMessage.trim() || sending} size="sm" className="w-full sm:w-auto">
          {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <MessageSquare className="h-4 w-4" />}
        </Button>
      </form>
    </div>
  )
}

interface ClientInfo {
  id: string
  firstName: string
  lastName: string
  email: string
  phone?: string
  healthIssues?: string | null
  classNotes?: string | null
  marketingEmailOptIn: boolean
  marketingSmsOptIn: boolean
  credits?: number
  creditSnapshot: ClientCreditSnapshot
}

interface Booking {
  id: string
  status: string
  createdAt: string
  membershipCreditPlanId?: string | null
  membershipCreditStatus?: string | null
  membershipCreditIntervalStart?: string | null
  membershipCreditIntervalEnd?: string | null
  canCancel?: boolean
  cancellationInfo?: string
  // 25 Sep sprint: guest places, "Add a person" and which balance paid.
  attendeeName?: string | null
  paidWith?: { title: string; places: number } | null
  canAddPerson?: boolean
  cancellationPolicy?: {
    type: "FREE" | "LATE" | "NO_REFUND"
    lateFeePercent: number
    refundAmount: number
    refundCurrency: string
    refundStatus: string
    creditRestored: boolean
  } | null
  classSession: {
    id: string
    startTime: string
    endTime: string
    classType: { name: string }
    teacher: { user: { firstName: string; lastName: string } }
    location: { name: string; address: string }
  }
}

interface Subscription {
  id: string
  status: string
  interval: string
  currentPeriodEnd: string
  cancelledAt?: string | null
  providerPaymentRecovery?: {
    eligible: boolean
    reason: string
    message: string
    paidAccessUntil: string
    resumesAt?: string | null
  } | null
  plan: {
    id: string
    name: string
    audience: string
    monthlyPrice: number
    features: string[]
    communityChat?: {
      id: string
      isEnabled: boolean
    } | null
  }
}

interface VaultBundleSubscription {
  id: string
  status: string
  startedAt: string
  cancelledAt?: string | null
  currentPeriodStart: string
  currentPeriodEnd: string
  bundle: {
    id: string
    title: string
    currency: string
    subscriptionInterval?: string | null
    isSubscription: boolean
  }
  providerPaymentRecovery?: {
    eligible: false
    reason: string
    message: string
    paidAccessUntil: string
  } | null
}

interface BookingPlan {
  id: string
  kind: "PACK" | "WEEKLY" | "RECURRING" | "MEMBERSHIP"
  status: string
  title: string
  description?: string | null
  autoRenew: boolean
  creditsPerRenewal?: number | null
  remainingCredits?: number | null // Grant-backed for current plans; counter fallback for legacy plans.
  creditsPerInterval?: number | null
  creditsUsedInInterval?: number
  currentIntervalBonusCredits?: number
  currentIntervalCreditAllowance?: number
  pricePerCycle?: number | null
  currency: string
  billingInterval?: string | null
  billingIntervalCount?: number | null
  currentIntervalEnd?: string | null
  nextChargeAt?: string | null
  nextIntervalStart?: string | null
  nextIntervalEnd?: string | null
  nextIntervalReservedCredits?: number
  nextIntervalAvailableCredits?: number
  membershipPause?: {
    intervalStart: string
    intervalEnd: string
    requestedAt: string
    periodOffset: number
    reason?: string | null
  } | null
  membershipPauseStatus?:
    | { state: "none" }
    | { state: "scheduled" | "in_progress"; intervalStart: string; intervalEnd: string }
  restartPreview?: {
    available: boolean
    amount: number | null
    currency: string
    credits: number | null
    periodStart: string
    periodEnd: string | null
    laterBookings?: number
  } | null
  classTypeName?: string | null
  teacherName?: string | null
  locationName?: string | null
  billingFailureMessage?: string | null
  stripeProcessor?: string | null
}

function addBookingPlanInterval(date: Date, interval?: string | null, intervalCount?: number | null) {
  const next = new Date(date)
  const count = Number.isFinite(Number(intervalCount)) && Number(intervalCount) > 0 ? Math.round(Number(intervalCount)) : 1
  if (interval === "month") {
    next.setMonth(next.getMonth() + count)
  } else {
    next.setDate(next.getDate() + count * 7)
  }
  return next
}

function getBookingPlanPauseWindow(plan: BookingPlan, periodOffset: number) {
  if (!plan.nextChargeAt || !plan.billingInterval) return null
  let intervalStart = new Date(plan.nextChargeAt)
  if (Number.isNaN(intervalStart.getTime())) return null
  for (let index = 0; index < periodOffset; index += 1) {
    intervalStart = addBookingPlanInterval(intervalStart, plan.billingInterval, plan.billingIntervalCount)
  }
  const intervalEnd = addBookingPlanInterval(intervalStart, plan.billingInterval, plan.billingIntervalCount)
  return { intervalStart, intervalEnd }
}

interface Course {
  id: string
  title: string
  slug: string
  thumbnailUrl: string | null
  _count: { modules: number }
  progressPercent?: number
}

interface Order {
  id: string
  orderNumber: string
  status: string
  totalAmount: number
  currency: string
  createdAt: string
  items: Array<{
    quantity: number
    product: { name: string }
  }>
}

interface WaitlistEntry {
  id: string
  position: number
  status: string
  notifiedAt?: string | null
  expiresAt?: string | null
  canClaim: boolean
  createdAt: string
  classSession: {
    id: string
    startTime: string
    endTime: string
    classType: string
    teacher: string
    location: string
  }
}

interface Studio {
  id: string
  name: string
  primaryColor: string
  bookingFontKey?: string | null
  bookingFeatures?: { waiver?: "off" | "signup" | "firstBooking" }
  waiver?: PublicBookingWaiver | null
  stripeCurrency?: string
  hasStore?: boolean
  hasVault?: boolean
  stripeEnabled?: boolean
}

interface SavedCard {
  brand: string | null
  last4: string | null
  expMonth?: number | null
  expYear?: number | null
}

interface SubscriptionPlan {
  id: string
  name: string
  audience: string
  monthlyPrice: number
  yearlyPrice: number | null
  currency?: string
  description: string
  features: string[]
  communityChat: { id: string; isEnabled: boolean } | null
}

export default function AccountPage() {
  const params = useParams()
  const router = useRouter()
  const searchParams = useSearchParams()
  const subdomain = params.subdomain as string
  const queryFontParam = searchParams.get("font")
  const requestSource = searchParams.get("source")
  const accountIntent = searchParams.get("intent")
  const showDeletionRequestPanel = requestSource === "mobile" && accountIntent === "deletion-request"

  const [client, setClient] = useState<ClientInfo | null>(null)
  // Video folders (free and paid) from the Vault; the tab shows for them even without a Vault plan.
  const vaultVideoFolders = useVaultVideoFolders(subdomain, client?.id)
  const [studio, setStudio] = useState<Studio | null>(null)
  const [bookings, setBookings] = useState<Booking[]>([])
  const [subscriptions, setSubscriptions] = useState<Subscription[]>([])
  const [bundleSubscriptions, setBundleSubscriptions] = useState<VaultBundleSubscription[]>([])
  const [bookingPlans, setBookingPlans] = useState<BookingPlan[]>([])
  const [memberCanEndPauseEarly, setMemberCanEndPauseEarly] = useState(false)
  const [enrolledCourses, setEnrolledCourses] = useState<Course[]>([])
  const [availablePlans, setAvailablePlans] = useState<SubscriptionPlan[]>([])
  const [orders, setOrders] = useState<Order[]>([])
  const [waitlistEntries, setWaitlistEntries] = useState<WaitlistEntry[]>([])
  const [activeTab, setActiveTab] = useState("bookings")
  const [loading, setLoading] = useState(true)
  const [bookingsLoading, setBookingsLoading] = useState(false)
  const [bookingsError, setBookingsError] = useState<string | null>(null)
  
  // Auth state
  const [authMode, setAuthMode] = useState<"login" | "register">("login")
  const [signupWaiverAgreement, setSignupWaiverAgreement] = useState<BookingWaiverAgreement>({ accepted: false, signatureName: "" })
  const [authForm, setAuthForm] = useState({
    email: "",
    password: "",
    firstName: "",
    lastName: "",
    phone: "",
    healthIssues: "",
    classNotes: "",
    // Marketing opt-ins start on at every sign-up; the member can switch either off.
    marketingEmailOptIn: true,
    marketingSmsOptIn: true,
  })
  const [authError, setAuthError] = useState<string | null>(null)
  const [authLoading, setAuthLoading] = useState(false)
  const authRequestVersionRef = useRef(0)

  // Edit profile state
  const [editingProfile, setEditingProfile] = useState(false)
  const [profileForm, setProfileForm] = useState({
    firstName: "",
    lastName: "",
    phone: "",
    marketingEmailOptIn: false,
    marketingSmsOptIn: false,
  })
  const [savingProfile, setSavingProfile] = useState(false)

  // Subscription modal state
  const [showSubscriptionModal, setShowSubscriptionModal] = useState(false)
  const [selectedPlan, setSelectedPlan] = useState<SubscriptionPlan | null>(null)
  const [selectedInterval, setSelectedInterval] = useState<"monthly" | "yearly">("monthly")
  
  // Stripe payment state
  const [clientSecret, setClientSecret] = useState<string | null>(null)
  const [providerCheckout, setProviderCheckout] = useState<ProviderCheckoutEnvelope | null>(null)
  const [stripePublishableKey, setStripePublishableKey] = useState<string | null>(null)
  const [paymentId, setPaymentId] = useState<string | null>(null)
  const [connectedAccountId, setConnectedAccountId] = useState<string | null>(null)
  const [savedCard, setSavedCard] = useState<SavedCard | null>(null)
  const [paymentAmount, setPaymentAmount] = useState<number>(0)
  const [creatingPaymentIntent, setCreatingPaymentIntent] = useState(false)
  const [paymentError, setPaymentError] = useState<string | null>(null)
  const vaultCheckoutReturnHandledRef = useRef<string | null>(null)
  const vaultCheckoutRequestVersionRef = useRef(0)
  const [paymentMethodUpdate, setPaymentMethodUpdate] = useState<{
    plan: BookingPlan
    provider: string | null
    clientSecret: string
    publishableKey: string
    connectedAccountId: string | null
    operationId: string | null
    providerSetupId: string | null
    providerConfig: Record<string, unknown>
    providerNeutral: boolean
  } | null>(null)
  const [vaultPaymentMethodUpdate, setVaultPaymentMethodUpdate] = useState<{
    subscription: Subscription
    provider: string
    clientSecret: string
    publishableKey: string
    connectedAccountId: string | null
    operationId: string
    providerSetupId: string
    providerConfig: Record<string, unknown>
  } | null>(null)
  const [paymentMethodConsentPlan, setPaymentMethodConsentPlan] = useState<BookingPlan | null>(null)
  const [paymentMethodConsentVaultSubscription, setPaymentMethodConsentVaultSubscription] = useState<Subscription | null>(null)
  const [paymentMethodRecoveryConsentAccepted, setPaymentMethodRecoveryConsentAccepted] = useState(false)
  const [paymentMethodUpdateLoadingId, setPaymentMethodUpdateLoadingId] = useState<string | null>(null)
  const [paymentMethodUpdateMessage, setPaymentMethodUpdateMessage] = useState<string | null>(null)
  const setupIntentReturnHandledRef = useRef<string | null>(null)

  // Cancel subscription state
  const [showCancelModal, setShowCancelModal] = useState(false)
  const [subscriptionToCancel, setSubscriptionToCancel] = useState<Subscription | null>(null)
  const [bookingPlanToCancel, setBookingPlanToCancel] = useState<BookingPlan | null>(null)
  const [showPauseModal, setShowPauseModal] = useState(false)
  const [bookingPlanToPause, setBookingPlanToPause] = useState<BookingPlan | null>(null)
  const [pausePeriodOffset, setPausePeriodOffset] = useState(0)
  const [pausingMembership, setPausingMembership] = useState(false)
  const [bookingToCancel, setBookingToCancel] = useState<Booking | null>(null)
  const [cancelBookingError, setCancelBookingError] = useState<string | null>(null)
  const [cancelling, setCancelling] = useState(false)
  const [renewingSubscriptionId, setRenewingSubscriptionId] = useState<string | null>(null)
  const [selectedBooking, setSelectedBooking] = useState<Booking | null>(null)
  const [bookingFontFamily, setBookingFontFamily] = useState(resolveEmbedFontFamily("inter"))
  const [bookingFontHref, setBookingFontHref] = useState<string | null>(null)
  const [showDeleteAccountDialog, setShowDeleteAccountDialog] = useState(false)
  const [deletingAccount, setDeletingAccount] = useState(false)
  const [deleteAccountError, setDeleteAccountError] = useState<string | null>(null)

  useEffect(() => {
    if (typeof window === "undefined") return
    const stored = window.localStorage.getItem(`embed-font:${subdomain}`)
    const fontKey =
      (queryFontParam ? resolveEmbedFontKey(queryFontParam) : null) ||
      (studio?.bookingFontKey ? resolveEmbedFontKey(studio.bookingFontKey) : null) ||
      (stored ? resolveEmbedFontKey(stored) : null) ||
      "inter"
    setBookingFontFamily(resolveEmbedFontFamily(fontKey))
    setBookingFontHref(resolveEmbedFontGoogleHref(fontKey))
  }, [queryFontParam, studio?.bookingFontKey, subdomain])

  useEffect(() => {
    if (searchParams.get("tab") === "subscriptions") setActiveTab("subscriptions")
    if (searchParams.get("tab") === "receipts") setActiveTab("receipts")
  }, [searchParams])

  const [checkoutReturnNoticeDismissed, setCheckoutReturnNoticeDismissed] = useState(false)
  const checkoutReturnNotice = useMemo(
    () =>
      checkoutReturnNoticeDismissed
        ? null
        : providerCheckoutReturnNotice({
            purpose: searchParams.get("provider_checkout_purpose"),
            status: searchParams.get("provider_checkout_status"),
          }),
    [checkoutReturnNoticeDismissed, searchParams]
  )

  useEffect(() => {
    if (searchParams.get("recurring_setup") !== "required") return
    setActiveTab("subscriptions")
    setPaymentMethodUpdateMessage(
      searchParams.get("payment_view") === "vault"
        ? "Your first Vault payment is confirmed and your paid access stays available, but automatic renewal remains off until you finish the secure payment-method setup shown below."
        : "Your first payment is being confirmed. Your paid booking or credits stay available, but automatic renewal remains off until you finish the secure payment-method setup shown below."
    )
  }, [searchParams])

  useEffect(() => {
    const setupIntentId = searchParams.get("setup_intent")
    const providerSetupReturn = searchParams.get("billingReturn") === "provider-setup"
    const billingResourceId = searchParams.get("billingAction")
    const billingResource = searchParams.get("billingResource")
    const providerNeutral = searchParams.get("billingOwner") === "provider-neutral"
    const operationId = searchParams.get("billingOperation")
    const returnIdentity = setupIntentId || (providerSetupReturn ? operationId : null)
    if (!client || !returnIdentity || !billingResourceId || setupIntentReturnHandledRef.current === returnIdentity) return
    if (providerNeutral && !operationId) return
    setupIntentReturnHandledRef.current = returnIdentity
    const endpoint = billingResource === "vault"
      ? `/api/booking/${subdomain}/vault/provider-payment-method`
      : providerNeutral
        ? `/api/booking/${subdomain}/provider-payment-method`
        : `/api/booking/${subdomain}/membership-payment-method`
    void fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...getStoredClientAuthHeaders(subdomain) },
      body: JSON.stringify({
        action: "confirm",
        ...(billingResource === "vault"
          ? { vaultSubscriberId: billingResourceId }
          : { planId: billingResourceId }),
        ...(setupIntentId
          ? { setupIntentId, providerSetupId: setupIntentId }
          : {}),
        operationId,
      }),
    })
      .then(async (response) => {
        const data = await response.json().catch(() => null)
        if (!response.ok) throw new Error(data?.error || "The payment method could not be saved.")
        setPaymentMethodUpdateMessage(data.message)
        await fetchData()
      })
      .catch((error) => {
        setupIntentReturnHandledRef.current = null
        setPaymentMethodUpdateMessage(error instanceof Error ? error.message : "The payment method could not be saved.")
      })
  }, [client, searchParams, subdomain])

  useEffect(() => {
    const checkoutId = searchParams.get("provider_checkout_id")
    const purpose = searchParams.get("provider_checkout_purpose")
    if (
      !client ||
      !checkoutId ||
      purpose !== "VAULT_PLAN_ACCESS" ||
      vaultCheckoutReturnHandledRef.current === checkoutId
    ) {
      return
    }
    vaultCheckoutReturnHandledRef.current = checkoutId
    let cancelled = false
    void (async () => {
      try {
        let latest: Record<string, unknown> | null = null
        for (let attempt = 0; attempt < 5; attempt += 1) {
          const response = await fetch(
            `/api/booking/${subdomain}/vault/checkout/confirm`,
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                ...getStoredClientAuthHeaders(subdomain),
              },
              body: JSON.stringify({ checkoutId }),
            }
          )
          const payload = (await response.json().catch(() => ({}))) as Record<
            string,
            unknown
          >
          latest = payload
          if (!response.ok) {
            throw new Error(
              typeof payload.error === "string"
                ? payload.error
                : "Vault payment could not be confirmed safely."
            )
          }
          if (payload.status === "SUCCEEDED") {
            const pendingKey = `vault_plan_pending_checkout:${subdomain}`
            const pending = window.localStorage.getItem(pendingKey)
            if (pending) {
              try {
                const parsed = JSON.parse(pending) as {
                  checkoutId?: string
                  attemptStorageKey?: string
                }
                if (
                  parsed.checkoutId === checkoutId &&
                  parsed.attemptStorageKey
                ) {
                  window.localStorage.removeItem(parsed.attemptStorageKey)
                }
              } catch {
                // Malformed browser state cannot affect server settlement.
              }
              window.localStorage.removeItem(pendingKey)
            }
            if (!cancelled) {
              setActiveTab("subscriptions")
              setPaymentMethodUpdateMessage(
                "Your Vault subscription payment was confirmed."
              )
              await fetchData()
            }
            return
          }
          if (payload.status === "FAILED") {
            throw new Error(
              typeof payload.message === "string"
                ? payload.message
                : "Vault payment was not completed."
            )
          }
          if (payload.status === "MANUAL_REVIEW") {
            throw new Error(
              typeof payload.message === "string"
                ? payload.message
                : "Vault payment needs review. Do not try to pay again."
            )
          }
          if (attempt < 4) {
            await new Promise((resolve) => setTimeout(resolve, 1_200))
          }
        }
        throw new Error(
          typeof latest?.message === "string"
            ? latest.message
            : "Vault payment is still being confirmed. Do not pay again; refresh shortly."
        )
      } catch (error) {
        if (!cancelled) {
          setActiveTab("subscriptions")
          setPaymentMethodUpdateMessage(
            error instanceof Error
              ? error.message
              : "Vault payment could not be confirmed"
          )
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [client, searchParams, subdomain])

  useEffect(() => {
    if (!bookingFontHref || typeof document === "undefined") return
    const existing = document.querySelector(`link[data-booking-font-href="${bookingFontHref}"]`)
    if (existing) return

    const link = document.createElement("link")
    link.rel = "stylesheet"
    link.href = bookingFontHref
    link.setAttribute("data-booking-font-href", bookingFontHref)
    document.head.appendChild(link)
  }, [bookingFontHref])

  useEffect(() => {
    fetchData()
  }, [subdomain])

  useEffect(() => {
    if (showDeletionRequestPanel && client) {
      setActiveTab("profile")
    }
  }, [client, showDeletionRequestPanel])

  function getClientAuthHeaders(): Record<string, string> {
    return getStoredClientAuthHeaders(subdomain)
  }

  async function fetchBookings(requestVersion?: number) {
    setBookingsLoading(true)
    setBookingsError(null)

    try {
      const res = await fetch(`/api/booking/${subdomain}/my-bookings`, {
        headers: getClientAuthHeaders(),
        cache: "no-store",
      })
      const data = await res.json().catch(() => null)

      if (!res.ok) {
        throw new Error(data?.error || "We couldn't load your bookings.")
      }

      if (!Array.isArray(data)) {
        throw new Error("We couldn't read your bookings.")
      }

      if (requestVersion === undefined || requestVersion === authRequestVersionRef.current) {
        setBookings(data)
      }
    } catch (error) {
      console.error("Failed to fetch bookings:", error)
      setBookingsError(error instanceof Error ? error.message : "We couldn't load your bookings.")
    } finally {
      setBookingsLoading(false)
    }
  }

  async function fetchData(token?: string | null) {
    const requestVersion = ++authRequestVersionRef.current
    try {
      // Get studio info
      const studioRes = await fetch(`/api/booking/${subdomain}/data`)
      if (!studioRes.ok) {
        router.push("/")
        return
      }
      const studioData = await studioRes.json()
      setStudio(studioData)

      // Check if logged in
      const hadStoredToken = Boolean(token || readStoredClientToken(subdomain))
      const meRes = await fetchFreshClientProfile(subdomain, token)
      if (meRes.status === 401) {
        await clearExpiredClientSession(subdomain)
        if (requestVersion !== authRequestVersionRef.current) return
        setClient(null)
        if (hadStoredToken) setAuthError("Your session expired. Please sign in again.")
        setLoading(false)
        return
      }
      if (meRes.ok) {
        const clientData = await meRes.json()
        if (requestVersion !== authRequestVersionRef.current) return
        setClient(clientData)
        setProfileForm({
          firstName: clientData.firstName,
          lastName: clientData.lastName,
          phone: clientData.phone || "",
          marketingEmailOptIn: clientData.marketingEmailOptIn === true,
          marketingSmsOptIn: clientData.marketingSmsOptIn === true,
        })

        // Fetch all client data in parallel
        const bookingsPromise = fetchBookings(requestVersion)
        const clientAuthHeaders = getClientAuthHeaders()
        const [subscriptionsRes, coursesRes, plansRes, ordersRes, waitlistRes] = await Promise.allSettled([
          fetch(`/api/booking/${subdomain}/my-subscriptions`, {
            headers: clientAuthHeaders,
            cache: "no-store",
          }),
          fetch(`/api/booking/${subdomain}/my-courses`, {
            headers: clientAuthHeaders,
            cache: "no-store",
          }),
          fetch(`/api/booking/${subdomain}/subscription-plans`),
          fetch(`/api/booking/${subdomain}/my-orders`, {
            headers: clientAuthHeaders,
            cache: "no-store",
          }),
          fetch(`/api/booking/${subdomain}/waitlist`, {
            headers: clientAuthHeaders,
            cache: "no-store",
          })
        ])
        await bookingsPromise
        if (requestVersion !== authRequestVersionRef.current) return

        if (subscriptionsRes.status === "fulfilled" && subscriptionsRes.value.ok) {
          const data = await subscriptionsRes.value.json()
          setSubscriptions(data.subscriptions || [])
          setBundleSubscriptions(data.bundleSubscriptions || [])
          setBookingPlans(data.bookingPlans || [])
          setMemberCanEndPauseEarly(data.memberCanEndPauseEarly === true)
        }

        if (coursesRes.status === "fulfilled" && coursesRes.value.ok) {
          const data = await coursesRes.value.json()
          setEnrolledCourses(data.courses || [])
        }

        if (plansRes.status === "fulfilled" && plansRes.value.ok) {
          const data = await plansRes.value.json()
          setAvailablePlans(data.plans || [])
        }

        if (ordersRes.status === "fulfilled" && ordersRes.value.ok) {
          const data = await ordersRes.value.json()
          setOrders(data.orders || [])
        }

        if (waitlistRes.status === "fulfilled" && waitlistRes.value.ok) {
          const data = await waitlistRes.value.json()
          setWaitlistEntries(Array.isArray(data) ? data : [])
        }
      } else if (requestVersion === authRequestVersionRef.current) {
        setAuthError("Your current account and credits could not be loaded. Please try again.")
      }
    } catch (err) {
      console.error("Error loading account:", err)
    }
    setLoading(false)
  }

  async function handleAuth(e: React.FormEvent) {
    e.preventDefault()
    setAuthLoading(true)
    setAuthError(null)

    const endpoint = authMode === "login" 
      ? `/api/booking/${subdomain}/login`
      : `/api/booking/${subdomain}/register`

    try {
      const signupWaiver = studio?.bookingFeatures?.waiver === "signup" ? studio.waiver || null : null
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          authMode === "register" && signupWaiver
            ? { ...authForm, waiverAcceptance: bookingWaiverAcceptancePayload(signupWaiver, signupWaiverAgreement) }
            : authForm
        )
      })
      const data = await res.json().catch(() => null)

      if (!res.ok) {
        if ((data?.code === "WAIVER_CHANGED" || data?.code === "WAIVER_REQUIRED") && data.waiver) {
          // Show the waiver the server asked for, even if this page loaded before it was switched on.
          setStudio((current) =>
            current ? { ...current, waiver: data.waiver, bookingFeatures: { ...(current.bookingFeatures || {}), waiver: "signup" } } : current
          )
          setSignupWaiverAgreement((current) => ({ ...current, accepted: false }))
        }
        throw new Error(data?.error || "Authentication failed")
      }

      if (authMode === "login" && data?.requiresPasswordReset && data?.redirectTo) {
        router.push(data.redirectTo)
        return
      }

      if (typeof data?.token !== "string") throw new Error("Failed to create session")
      storeClientToken(subdomain, data.token)

      // Reload the authoritative account with the exact returned token. The
      // login payload itself is never used as a credit balance cache.
      await fetchData(data.token)
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : "Authentication failed")
    } finally {
      setAuthLoading(false)
    }
  }

  async function handleLogout() {
    authRequestVersionRef.current += 1
    await fetch(`/api/booking/${subdomain}/logout`, { method: "POST" })
    clearStoredClientToken(subdomain)
    setClient(null)
    setBookings([])
    setBookingsError(null)
    setSubscriptions([])
    setBundleSubscriptions([])
    setEnrolledCourses([])
    setOrders([])
    setWaitlistEntries([])
  }

  async function handleDeleteAccount() {
    if (!client || deletingAccount) return
    setDeletingAccount(true)
    setDeleteAccountError(null)

    try {
      const res = await fetch(`/api/booking/${subdomain}/account`, {
        method: "DELETE",
        headers: getClientAuthHeaders(),
      })
      const payload = await res.json().catch(() => null)
      if (!res.ok || !payload?.success) {
        throw new Error(payload?.error || "Account deletion could not be completed. Please try again.")
      }

      clearStoredClientToken(subdomain)
      authRequestVersionRef.current += 1
      setShowDeleteAccountDialog(false)
      setClient(null)
      setBookings([])
      setSubscriptions([])
      setBundleSubscriptions([])
      setBookingPlans([])
      setEnrolledCourses([])
      setOrders([])
      setWaitlistEntries([])
      router.replace(`/${subdomain}/account?deleted=1`)
    } catch (error) {
      setDeleteAccountError(
        error instanceof Error ? error.message : "Account deletion could not be completed. Please try again."
      )
    } finally {
      setDeletingAccount(false)
    }
  }

  async function handleSaveProfile() {
    setSavingProfile(true)
    try {
      const res = await fetch(`/api/booking/${subdomain}/profile`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify(profileForm)
      })

      if (res.ok) {
        const updated = await res.json()
        setClient(prev => prev ? { ...prev, ...updated } : null)
        setEditingProfile(false)
      }
    } catch (err) {
      console.error("Failed to save profile:", err)
    }
    setSavingProfile(false)
  }

  async function handleCancelBooking(bookingId: string) {
    setCancelling(true)
    setCancelBookingError(null)

    try {
      const shownCancellationType = bookings.find((b) => b.id === bookingId)?.cancellationPolicy?.type
      const res = await fetch(
        `/api/booking/${subdomain}/my-bookings/${bookingId}${
          shownCancellationType ? `?expected=${shownCancellationType}` : ""
        }`,
        {
          method: "DELETE",
          headers: getClientAuthHeaders(),
        }
      )
      const data = await res.json().catch(() => ({}))

      if (!res.ok) {
        if (data?.finalizationPending) {
          await fetchBookings()
        }
        if (data?.code === "CANCELLATION_OUTCOME_CHANGED") {
          // Nothing was cancelled. Show the up-to-date outcome so they can decide again.
          const refreshOutcome = (b: Booking): Booking =>
            b.id === bookingId
              ? { ...b, cancellationInfo: data.cancellationInfo, cancellationPolicy: data.cancellationPolicy }
              : b
          setBookings((current) => current.map(refreshOutcome))
          setBookingToCancel((current) => (current ? refreshOutcome(current) : current))
        }
        throw new Error(data?.error || "Failed to cancel booking")
      }

      if (data?.finalizationPending) {
        await fetchBookings()
        if (data?.bookingCancelled) {
          setBookingToCancel(null)
        } else {
          setCancelBookingError(
            data?.message ||
              "Your refund was processed, but the booking cancellation is still being finalized."
          )
        }
        return
      }

      setBookings(bookings.map(b =>
        b.id === bookingId
          ? {
              ...b,
              status: "CANCELLED",
              canCancel: false,
              cancellationInfo: data?.message || "Booking cancelled",
            }
          : b
      ))
      if (data?.creditRestored) {
        try {
          const profileRes = await fetchFreshClientProfile(subdomain)
          if (profileRes.ok) {
            setClient(await profileRes.json())
          }
        } catch (profileError) {
          // The cancellation and credit are already committed. A profile
          // refresh failure must not turn the successful action into an error.
          console.error("Failed to refresh credits after cancellation:", profileError)
        }
      }
      setBookingToCancel(null)
    } catch (error) {
      setCancelBookingError(error instanceof Error ? error.message : "Failed to cancel booking")
    } finally {
      setCancelling(false)
    }
  }

  async function handleLeaveWaitlist(waitlistId: string) {
    if (!confirm("Leave this waitlist?")) return

    try {
      const res = await fetch(`/api/booking/${subdomain}/waitlist?id=${encodeURIComponent(waitlistId)}`, {
        method: "DELETE",
        headers: getClientAuthHeaders(),
      })

      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        throw new Error(data?.error || "Failed to leave waitlist")
      }

      await fetchData()
    } catch (error) {
      alert(error instanceof Error ? error.message : "Failed to leave waitlist")
    }
  }

  async function handleSelectPlan(plan: SubscriptionPlan, interval: "monthly" | "yearly") {
    const selectedPrice = interval === "yearly" ? plan.yearlyPrice : plan.monthlyPrice

    setSelectedPlan(plan)
    setSelectedInterval(interval)
    setClientSecret(null)
    setProviderCheckout(null)
    setStripePublishableKey(null)
    setPaymentId(null)
    setConnectedAccountId(null)
    setSavedCard(null)
    setPaymentError(null)

    if (selectedPrice === null) {
      setPaymentError("This billing interval is not available for this plan.")
      setShowSubscriptionModal(true)
      return
    }

    if (selectedPrice <= 0) {
      setPaymentAmount(0)
      setShowSubscriptionModal(true)
      return
    }
    setPaymentAmount(selectedPrice)
    setShowSubscriptionModal(true)
  }

  async function handlePaidVaultSubscribe() {
    if (!selectedPlan) return
    const requestVersion = ++vaultCheckoutRequestVersionRef.current
    const requestedPlan = selectedPlan
    const requestedInterval = selectedInterval
    const requestIsCurrent = () =>
      requestVersion === vaultCheckoutRequestVersionRef.current
    setCreatingPaymentIntent(true)
    setPaymentError(null)
    try {
      const attemptStorageKey = `vault_plan_purchase_attempt:${subdomain}:${requestedPlan.id}:${requestedInterval}`
      let purchaseAttemptId = window.localStorage.getItem(attemptStorageKey)
      if (!purchaseAttemptId) {
        purchaseAttemptId = `vault_plan_${window.crypto.randomUUID().replace(/-/g, "")}`
        window.localStorage.setItem(attemptStorageKey, purchaseAttemptId)
      }
      const routeResponse = await fetch(
        `/api/booking/${subdomain}/vault/checkout`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...getClientAuthHeaders(),
          },
          body: JSON.stringify({
            kind: "SUBSCRIPTION",
            planId: requestedPlan.id,
            interval: requestedInterval,
            purchaseAttemptId,
            checkoutPresentation: "EMBEDDED_WEB",
            recurringConsent: {
              accepted: true,
              version: PROVIDER_RECURRING_CONSENT_VERSION,
            },
          }),
        }
      )
      const routeData = await routeResponse.json().catch(() => ({}))
      if (!routeResponse.ok) {
        throw new Error(routeData.error || "Failed to initialize payment")
      }
      if (routeData.checkoutMode === "PROVIDER_CHECKOUT") {
        if (
          routeData.checkout?.purpose !== "VAULT_PLAN_ACCESS"
        ) {
          throw new Error(
            "The studio did not return a supported Vault subscription checkout."
          )
        }
        if (!requestIsCurrent()) {
          await abandonProviderCheckout(
            routeData.checkout as ProviderCheckoutEnvelope
          ).catch(() => undefined)
          return
        }
        window.localStorage.setItem(
          `vault_plan_pending_checkout:${subdomain}`,
          JSON.stringify({
            checkoutId: routeData.checkout.checkoutId,
            attemptStorageKey,
          })
        )
        if (routeData.checkout.presentation?.kind === "EMBEDDED_WEB") {
          setProviderCheckout(routeData.checkout as ProviderCheckoutEnvelope)
          return
        }
        if (routeData.checkout.presentation?.kind !== "HOSTED_REDIRECT") {
          throw new Error(
            "The studio did not return a supported Vault subscription checkout."
          )
        }
        const checkoutUrl = new URL(routeData.checkout.presentation.url)
        if (checkoutUrl.protocol !== "https:") {
          throw new Error("The provider checkout link is not secure.")
        }
        window.location.assign(checkoutUrl.toString())
        return
      }
      if (routeData.checkoutMode !== "LEGACY_STRIPE") {
        throw new Error("Vault payment routing could not be resolved safely.")
      }
      if (!requestIsCurrent()) return

      // Historical Stripe PaymentElement remains available only when the
      // server confirms there is no exact provider-neutral Vault route.
      const legacyResponse = await fetch(
        `/api/booking/${subdomain}/create-subscription-intent`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...getClientAuthHeaders(),
          },
          body: JSON.stringify({
            planId: requestedPlan.id,
            interval: requestedInterval,
          }),
        }
      )
      const legacyData = await legacyResponse.json().catch(() => ({}))
      if (!legacyResponse.ok) {
        throw new Error(legacyData.error || "Failed to initialize payment")
      }
      if (!requestIsCurrent()) return
      setClientSecret(legacyData.clientSecret)
      setStripePublishableKey(legacyData.publishableKey)
      setPaymentId(legacyData.paymentId)
      setConnectedAccountId(legacyData.connectedAccountId)
      setSavedCard(legacyData.savedCard?.last4 ? legacyData.savedCard : null)
      setPaymentAmount(legacyData.amount)
    } catch (error) {
      if (!requestIsCurrent()) return
      setPaymentError(
        error instanceof Error ? error.message : "Failed to initialize payment"
      )
    } finally {
      if (requestIsCurrent()) setCreatingPaymentIntent(false)
    }
  }

  async function handleFreeSubscribe() {
    if (!selectedPlan) return
    
    setCreatingPaymentIntent(true)
    try {
      const res = await fetch(`/api/booking/${subdomain}/subscribe`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({ planId: selectedPlan.id, interval: selectedInterval })
      })

      if (res.ok) {
        handleSubscriptionSuccess()
      } else {
        const error = await res.json()
        alert(error.error || "Failed to subscribe")
      }
    } catch (err) {
      console.error("Subscribe error:", err)
      alert("Failed to subscribe")
    }
    setCreatingPaymentIntent(false)
  }

  function handleSubscriptionSuccess() {
    vaultCheckoutRequestVersionRef.current += 1
    if (selectedPlan && typeof window !== "undefined") {
      window.localStorage.removeItem(
        `vault_plan_purchase_attempt:${subdomain}:${selectedPlan.id}:${selectedInterval}`
      )
    }
    setShowSubscriptionModal(false)
    setSelectedPlan(null)
    setClientSecret(null)
    setProviderCheckout(null)
    setStripePublishableKey(null)
    setPaymentId(null)
    setConnectedAccountId(null)
    setSavedCard(null)
    // Refresh data
    fetchData()
  }

  function handleCancelPayment() {
    vaultCheckoutRequestVersionRef.current += 1
    if (selectedPlan && typeof window !== "undefined") {
      window.localStorage.removeItem(
        `vault_plan_purchase_attempt:${subdomain}:${selectedPlan.id}:${selectedInterval}`
      )
      window.localStorage.removeItem(`vault_plan_pending_checkout:${subdomain}`)
    }
    setShowSubscriptionModal(false)
    setSelectedPlan(null)
    setClientSecret(null)
    setProviderCheckout(null)
    setStripePublishableKey(null)
    setPaymentId(null)
    setConnectedAccountId(null)
    setSavedCard(null)
    setPaymentError(null)
  }

  async function handleCancelSubscription() {
    if (!subscriptionToCancel && !bookingPlanToCancel) return
    
    setCancelling(true)
    try {
      const res = await fetch(`/api/booking/${subdomain}/cancel-subscription`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify(
          subscriptionToCancel
            ? { subscriptionId: subscriptionToCancel.id }
            : { bookingPlanId: bookingPlanToCancel?.id }
        )
      })

      if (res.ok) {
        const data = await res.json()
        alert(data.message)
        setShowCancelModal(false)
        setSubscriptionToCancel(null)
        setBookingPlanToCancel(null)
        await fetchData()
      } else {
        const error = await res.json()
        alert(error.error || "Failed to cancel subscription")
      }
    } catch (err) {
      console.error("Cancel error:", err)
      alert("Failed to cancel subscription")
    }
    setCancelling(false)
  }

  async function handlePauseMembership() {
    if (!bookingPlanToPause) return

    setPausingMembership(true)
    try {
      const res = await fetch(`/api/booking/${subdomain}/pause-membership`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({
          bookingPlanId: bookingPlanToPause.id,
          periodOffset: pausePeriodOffset,
        }),
      })
      const data = await res.json().catch(() => null)

      if (res.ok) {
        alert(data?.message || "Membership pause scheduled")
        setShowPauseModal(false)
        setBookingPlanToPause(null)
        await fetchData()
      } else {
        alert(data?.error || "Failed to pause membership")
      }
    } catch (err) {
      console.error("Pause membership error:", err)
      alert("Failed to pause membership")
    } finally {
      setPausingMembership(false)
    }
  }

  async function beginMembershipPaymentMethodUpdate(
    plan: BookingPlan,
    recurringConsentAcceptedForRecovery = false
  ) {
    const providerNeutral = plan.stripeProcessor === "PROVIDER_NEUTRAL"
    if (providerNeutral && !recurringConsentAcceptedForRecovery) {
      setPaymentMethodRecoveryConsentAccepted(false)
      setPaymentMethodConsentVaultSubscription(null)
      setPaymentMethodConsentPlan(plan)
      return
    }
    setPaymentMethodUpdateLoadingId(plan.id)
    setPaymentMethodUpdateMessage(null)
    try {
      const endpoint = providerNeutral
        ? `/api/booking/${subdomain}/provider-payment-method`
        : `/api/booking/${subdomain}/membership-payment-method`
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({
          action: "create",
          planId: plan.id,
          recurringConsent: providerNeutral
            ? {
                accepted: true,
                version: PROVIDER_RECURRING_CONSENT_VERSION,
              }
            : undefined,
        }),
      })
      const data = await response.json().catch(() => null)
      if (response.ok && data?.completed) {
        setPaymentMethodConsentPlan(null)
        setPaymentMethodRecoveryConsentAccepted(false)
        setPaymentMethodUpdateMessage(data.message)
        await fetchData()
        return
      }
      if (
        response.ok &&
        data?.presentation?.kind === "HOSTED_REDIRECT" &&
        data?.operationId &&
        data?.providerSetupId
      ) {
        const hosted = new URL(data.presentation.url)
        if (hosted.protocol !== "https:") {
          throw new Error("The processor returned an unsafe payment page.")
        }
        window.location.assign(hosted.toString())
        return
      }
      if (!response.ok || !data?.clientSecret || !data?.publishableKey) {
        throw new Error(data?.error || "The secure card form could not be opened.")
      }
      if (providerNeutral && (!data?.operationId || !data?.providerSetupId)) {
        throw new Error("The secure payment-method setup is missing its verification reference.")
      }
      setPaymentMethodConsentPlan(null)
      setPaymentMethodRecoveryConsentAccepted(false)
      setPaymentMethodUpdate({
        plan,
        provider: typeof data.provider === "string" ? data.provider : null,
        clientSecret: data.clientSecret,
        publishableKey: data.publishableKey,
        connectedAccountId: data.connectedAccountId || null,
        operationId: data.operationId || null,
        providerSetupId: data.providerSetupId || null,
        providerConfig:
          data.presentation?.providerConfig && typeof data.presentation.providerConfig === "object"
            ? data.presentation.providerConfig
            : {},
        providerNeutral,
      })
    } catch (error) {
      setPaymentMethodUpdateMessage(error instanceof Error ? error.message : "The secure card form could not be opened.")
    } finally {
      setPaymentMethodUpdateLoadingId(null)
    }
  }

  async function beginVaultPaymentMethodUpdate(
    subscription: Subscription,
    recurringConsentAcceptedForRecovery = false
  ) {
    if (!subscription.providerPaymentRecovery?.eligible) {
      setPaymentMethodUpdateMessage(
        subscription.providerPaymentRecovery?.message ||
          "This Vault subscription requires a studio billing review."
      )
      return
    }
    if (!recurringConsentAcceptedForRecovery) {
      setPaymentMethodRecoveryConsentAccepted(false)
      setPaymentMethodConsentPlan(null)
      setPaymentMethodConsentVaultSubscription(subscription)
      return
    }
    setPaymentMethodUpdateLoadingId(subscription.id)
    setPaymentMethodUpdateMessage(null)
    try {
      const response = await fetch(
        `/api/booking/${subdomain}/vault/provider-payment-method`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...getClientAuthHeaders(),
          },
          body: JSON.stringify({
            action: "create",
            vaultSubscriberId: subscription.id,
            recurringConsent: {
              accepted: true,
              version: PROVIDER_RECURRING_CONSENT_VERSION,
            },
          }),
        }
      )
      const data = await response.json().catch(() => null)
      if (response.ok && data?.completed) {
        setPaymentMethodConsentVaultSubscription(null)
        setPaymentMethodRecoveryConsentAccepted(false)
        setPaymentMethodUpdateMessage(data.message)
        await fetchData()
        return
      }
      if (
        response.ok &&
        data?.presentation?.kind === "HOSTED_REDIRECT" &&
        data?.operationId &&
        data?.providerSetupId
      ) {
        const hosted = new URL(data.presentation.url)
        if (hosted.protocol !== "https:") {
          throw new Error("The processor returned an unsafe payment page.")
        }
        window.location.assign(hosted.toString())
        return
      }
      if (!response.ok || !data?.clientSecret || !data?.publishableKey) {
        throw new Error(data?.error || "The secure payment form could not be opened.")
      }
      if (!data?.operationId || !data?.providerSetupId) {
        throw new Error(
          "The Vault payment-method setup is missing its verification reference."
        )
      }
      setPaymentMethodConsentVaultSubscription(null)
      setPaymentMethodRecoveryConsentAccepted(false)
      setVaultPaymentMethodUpdate({
        subscription,
        provider: data.provider,
        clientSecret: data.clientSecret,
        publishableKey: data.publishableKey,
        connectedAccountId: data.connectedAccountId || null,
        operationId: data.operationId,
        providerSetupId: data.providerSetupId,
        providerConfig:
          data.presentation?.providerConfig && typeof data.presentation.providerConfig === "object"
            ? data.presentation.providerConfig
            : {},
      })
    } catch (error) {
      setPaymentMethodUpdateMessage(
        error instanceof Error
          ? error.message
          : "The secure payment form could not be opened."
      )
    } finally {
      setPaymentMethodUpdateLoadingId(null)
    }
  }

  async function handleRenewSubscription(subscriptionId: string) {
    setRenewingSubscriptionId(subscriptionId)
    try {
      const res = await fetch(`/api/booking/${subdomain}/renew-subscription`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({ subscriptionId }),
      })

      if (res.ok) {
        const data = await res.json()
        alert(data.message || "Subscription resumed")
        await fetchData()
      } else {
        const error = await res.json()
        alert(error.error || "Failed to resume subscription")
      }
    } catch (err) {
      console.error("Renew error:", err)
      alert("Failed to resume subscription")
    }
    setRenewingSubscriptionId(null)
  }

  if (loading) {
    return (
      <div
        className="booking-font-scope min-h-screen flex items-center justify-center bg-gray-50"
        style={{ "--booking-font-family": bookingFontFamily } as React.CSSProperties}
      >
        <Loader2 className="h-8 w-8 animate-spin text-violet-600" />
      </div>
    )
  }

  if (!studio) {
    return (
      <div
        className="booking-font-scope min-h-screen flex items-center justify-center bg-gray-50"
        style={{ "--booking-font-family": bookingFontFamily } as React.CSSProperties}
      >
        <p className="text-gray-500">Studio not found</p>
      </div>
    )
  }

  const primaryColor = resolveStudioPrimaryColor(studio.primaryColor)

  // Not logged in - show login/register
  if (!client) {
    return (
      <div
        className="booking-font-scope min-h-screen bg-gradient-to-br from-gray-50 to-gray-100"
        style={{ "--booking-font-family": bookingFontFamily } as React.CSSProperties}
      >
        {/* Header */}
        <div className="bg-white border-b shadow-sm">
          <div className="container mx-auto px-4 py-4">
            <Link href={`/${subdomain}`}>
              <h1 className="text-xl font-bold" style={{ color: primaryColor }}>
                {studio.name}
              </h1>
            </Link>
          </div>
        </div>

        <div className="container mx-auto px-4 py-12 max-w-md">
          <Card className="border-0 shadow-xl">
            <CardHeader className="text-center pb-2">
              <div className="w-16 h-16 rounded-full mx-auto mb-4 flex items-center justify-center" style={{ backgroundColor: `${primaryColor}15` }}>
                <User className="h-8 w-8" style={{ color: primaryColor }} />
              </div>
              <CardTitle className="text-2xl">
                {authMode === "login" ? "Welcome Back" : "Join Us"}
              </CardTitle>
              <p className="text-sm text-gray-500 mt-2">
                {authMode === "login" 
                  ? "Sign in to manage your bookings and subscriptions" 
                  : "Create an account to start your journey"}
              </p>
            </CardHeader>
            <CardContent className="pt-6">
              {showDeletionRequestPanel && (
                <div className="mb-5 rounded-lg border border-amber-200 bg-amber-50 p-4 text-left">
                  <div className="flex items-start gap-3">
                    <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
                    <div className="space-y-1">
                      <p className="font-medium text-amber-950">Delete your account</p>
                      <p className="text-sm text-amber-900">
                        Sign in first, then you can permanently delete your account immediately from your Profile tab.
                      </p>
                    </div>
                  </div>
                </div>
              )}
              <form onSubmit={handleAuth} className="space-y-4">
                {authError && (
                  <div className="p-3 text-sm text-red-600 bg-red-50 rounded-lg border border-red-100">
                    {authError}
                  </div>
                )}
                {authMode === "register" && (
                  <div className="space-y-4">
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div className="space-y-2">
                        <Label htmlFor="firstName">First Name</Label>
                        <Input
                          id="firstName"
                          value={authForm.firstName}
                          onChange={(e) => setAuthForm({ ...authForm, firstName: e.target.value })}
                          required
                          className="h-11"
                        />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="lastName">Last Name</Label>
                        <Input
                          id="lastName"
                          value={authForm.lastName}
                          onChange={(e) => setAuthForm({ ...authForm, lastName: e.target.value })}
                          required
                          className="h-11"
                        />
                      </div>
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="healthIssues">Health Issues (Optional)</Label>
                      <Textarea
                        id="healthIssues"
                        value={authForm.healthIssues}
                        onChange={(e) => setAuthForm({ ...authForm, healthIssues: e.target.value })}
                        placeholder="Injuries, pregnancy, conditions, or movement limitations"
                        rows={3}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="classNotes">Notes for Teachers (Optional)</Label>
                      <Textarea
                        id="classNotes"
                        value={authForm.classNotes}
                        onChange={(e) => setAuthForm({ ...authForm, classNotes: e.target.value })}
                        placeholder="Anything your teachers should know before class"
                        rows={3}
                      />
                    </div>
                    <p className="text-xs text-gray-500">
                      These notes are visible to teachers before class.
                    </p>
                    <div className="space-y-2">
                      <Label htmlFor="signupPhone">Phone (Optional)</Label>
                      <Input
                        id="signupPhone"
                        type="tel"
                        value={authForm.phone}
                        onChange={(e) => setAuthForm({ ...authForm, phone: e.target.value })}
                        placeholder="For SMS updates"
                        className="h-11"
                      />
                    </div>
                    <div className="space-y-3 rounded-lg border border-gray-200 p-3">
                      <p className="text-sm font-medium text-gray-900">Studio updates</p>
                      <label className="flex items-center justify-between gap-4">
                        <span className="text-sm text-gray-700">Email marketing</span>
                        <Switch
                          checked={authForm.marketingEmailOptIn}
                          onCheckedChange={(checked) => setAuthForm({ ...authForm, marketingEmailOptIn: checked })}
                        />
                      </label>
                      <label className="flex items-center justify-between gap-4">
                        <span className="text-sm text-gray-700">SMS marketing</span>
                        <Switch
                          checked={authForm.marketingSmsOptIn}
                          onCheckedChange={(checked) => setAuthForm({ ...authForm, marketingSmsOptIn: checked })}
                        />
                      </label>
                      <p className="text-xs text-gray-500">You can switch these off now, or unsubscribe any time.</p>
                    </div>
                  </div>
                )}
                <div className="space-y-2">
                  <Label htmlFor="email">Email</Label>
                  <Input
                    id="email"
                    type="email"
                    value={authForm.email}
                    onChange={(e) => setAuthForm({ ...authForm, email: e.target.value })}
                    required
                    className="h-11"
                    placeholder="you@example.com"
                  />
                </div>
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <Label htmlFor="password">Password</Label>
                    {authMode === "login" && (
                      <a href={`/${subdomain}/forgot-password`} className="hidden text-xs hover:underline sm:inline" style={{ color: primaryColor }}>
                        Forgot password?
                      </a>
                    )}
                  </div>
                  <Input
                    id="password"
                    type="password"
                    value={authForm.password}
                    onChange={(e) => setAuthForm({ ...authForm, password: e.target.value })}
                    required
                    className="h-11"
                    placeholder="••••••••"
                  />
                  {authMode === "login" && (
                    <a
                      href={`/${subdomain}/forgot-password`}
                      className="block py-1 text-sm font-medium hover:underline sm:hidden"
                      style={{ color: primaryColor }}
                    >
                      Forgot password?
                    </a>
                  )}
                </div>
                {authMode === "register" && studio?.bookingFeatures?.waiver === "signup" && studio.waiver ? (
                  <BookingWaiverPanel
                    waiver={studio.waiver}
                    agreement={signupWaiverAgreement}
                    onChange={setSignupWaiverAgreement}
                    idPrefix="account-signup"
                  />
                ) : null}
                <Button
                  type="submit"
                  className="w-full h-11 text-base font-medium"
                  style={{ backgroundColor: primaryColor }}
                  disabled={
                    authLoading ||
                    (authMode === "register" &&
                      studio?.bookingFeatures?.waiver === "signup" &&
                      Boolean(studio.waiver) &&
                      !isBookingWaiverAgreementComplete(signupWaiverAgreement))
                  }
                >
                  {authLoading ? (
                    <Loader2 className="h-5 w-5 animate-spin" />
                  ) : authMode === "login" ? "Sign In" : "Create Account"}
                </Button>
                <div className="relative my-6">
                  <div className="absolute inset-0 flex items-center">
                    <div className="w-full border-t border-gray-200" />
                  </div>
                  <div className="relative flex justify-center text-sm">
                    <span className="px-2 bg-white text-gray-500">or</span>
                  </div>
                </div>
                <p className="text-center text-sm text-gray-600">
                  {authMode === "login" ? (
                    <>
                      Don&apos;t have an account?{" "}
                      <button 
                        type="button" 
                        className="font-medium hover:underline" 
                        style={{ color: primaryColor }}
                        onClick={() => setAuthMode("register")}
                      >
                        Sign up
                      </button>
                    </>
                  ) : (
                    <>
                      Already have an account?{" "}
                      <button 
                        type="button" 
                        className="font-medium hover:underline" 
                        style={{ color: primaryColor }}
                        onClick={() => setAuthMode("login")}
                      >
                        Sign in
                      </button>
                    </>
                  )}
                </p>
              </form>
            </CardContent>
          </Card>
        </div>
      </div>
    )
  }

  const upcomingBookings = bookings.filter(b => 
    b.status === "CONFIRMED" && new Date(b.classSession.startTime) > new Date()
  )
  const pastBookings = bookings.filter(b => 
    b.status === "COMPLETED" || b.status === "CANCELLED" || new Date(b.classSession.startTime) <= new Date()
  )
  const hasBookingHistory = bookings.some((booking) => booking.status !== "CANCELLED")

  const hasSubscriptionAccess = (subscription: Subscription) => {
    const periodEnd = new Date(subscription.currentPeriodEnd)
    const periodStillActive = !Number.isNaN(periodEnd.getTime()) && periodEnd > new Date()
    return periodStillActive && [
      "active",
      "cancelled",
      "past_due",
      "paused",
      "authentication_required",
      "payment_method_required",
      "manual_review",
      "broken",
    ].includes(subscription.status)
  }

  const activeSubscriptions = subscriptions.filter(hasSubscriptionAccess)
  const managedVaultSubscriptions = subscriptions.filter(
    (subscription) =>
      hasSubscriptionAccess(subscription) ||
      Boolean(subscription.providerPaymentRecovery)
  )
  const managedBundleSubscriptions = bundleSubscriptions.filter(
    (subscription) => Boolean(subscription.providerPaymentRecovery)
  )
  const hasActiveSubscription = activeSubscriptions.length > 0
  const visibleBookingPlans = bookingPlans.filter((plan) =>
    plan.status === "active" ||
    plan.status === "ending" ||
    plan.status === "pending_payment" ||
    plan.status === "payment_method_required" ||
    plan.status === "authentication_required" ||
    plan.status === "paused" ||
    plan.status === "manual_review" ||
    (plan.status === "cancelled" && plan.kind === "MEMBERSHIP")
  )
  const pauseWindowOptions = bookingPlanToPause
    ? [0, 1]
        .map((offset) => ({ offset, window: getBookingPlanPauseWindow(bookingPlanToPause, offset) }))
        .filter((option): option is { offset: number; window: { intervalStart: Date; intervalEnd: Date } } => Boolean(option.window))
    : []
  const selectedPauseWindow = pauseWindowOptions.find((option) => option.offset === pausePeriodOffset)?.window || null
  const reservedNextMembershipBookings = upcomingBookings.filter(
    (booking) => booking.membershipCreditStatus === "RESERVED_NEXT_INTERVAL"
  )
  const clientPlans = availablePlans.filter(p => p.audience === "CLIENTS")
  const teacherPlans = availablePlans.filter(p => p.audience === "TEACHERS")
  const selectedPlanPrice = selectedPlan
    ? selectedInterval === "yearly"
      ? selectedPlan.yearlyPrice
      : selectedPlan.monthlyPrice
    : null
  const canUseFreeSubscribe = (selectedPlanPrice ?? 0) <= 0

  return (
    <div
      className="booking-font-scope min-h-screen bg-gray-50"
      style={{ "--booking-font-family": bookingFontFamily } as React.CSSProperties}
    >
      {/* Header */}
      <div className="bg-white border-b shadow-sm">
        <div className="container mx-auto px-4 py-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <Link href={`/${subdomain}`}>
              <h1 className="text-xl font-bold" style={{ color: primaryColor }}>
                {studio.name}
              </h1>
            </Link>
            <div className="flex items-center justify-between gap-3 w-full sm:w-auto">
              <div className="flex items-center gap-3">
                <Avatar className="h-9 w-9">
                  <AvatarFallback style={{ backgroundColor: `${primaryColor}15`, color: primaryColor }}>
                    {client.firstName[0]}{client.lastName[0]}
                  </AvatarFallback>
                </Avatar>
                <div className="hidden sm:block">
                  <p className="text-sm font-medium text-gray-900">
                    {client.firstName} {client.lastName}
                  </p>
                  <p className="text-xs text-gray-500">{client.email}</p>
                </div>
              </div>
              <Button variant="ghost" size="sm" onClick={handleLogout}>
                <LogOut className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </div>
      </div>

      <div className="container mx-auto px-4 py-8 max-w-6xl">
        {checkoutReturnNotice ? (
          <div
            role={checkoutReturnNotice.tone === "error" ? "alert" : "status"}
            className={`mb-6 flex items-start gap-3 rounded-lg border p-4 text-sm ${
              checkoutReturnNotice.tone === "success"
                ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                : checkoutReturnNotice.tone === "error"
                  ? "border-red-200 bg-red-50 text-red-900"
                  : "border-amber-200 bg-amber-50 text-amber-900"
            }`}
          >
            {checkoutReturnNotice.tone === "success" ? (
              <CheckCircle className="mt-0.5 h-5 w-5 shrink-0" />
            ) : (
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" />
            )}
            <div className="flex-1">
              <p className="font-semibold">{checkoutReturnNotice.title}</p>
              <p className="mt-1">{checkoutReturnNotice.message}</p>
            </div>
            <button
              type="button"
              aria-label="Dismiss"
              className="shrink-0 opacity-70 hover:opacity-100"
              onClick={() => setCheckoutReturnNoticeDismissed(true)}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        ) : null}
        {/* Welcome Banner */}
        <Card className="border-0 shadow-sm mb-8 overflow-hidden">
          <div className="p-6 md:p-8" style={{ background: `linear-gradient(135deg, ${primaryColor} 0%, ${primaryColor}dd 100%)` }}>
            <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
              <div className="text-white">
                <h2 className="text-2xl font-bold mb-1">Welcome back, {client.firstName}! 👋</h2>
                  <p className="text-white/80">
                    {bookingsError
                    ? "We're having trouble loading your bookings."
                    : upcomingBookings.length > 0
                    ? `You have ${upcomingBookings.length} upcoming class${upcomingBookings.length > 1 ? 'es' : ''}${
                        reservedNextMembershipBookings.length > 0
                          ? `, including ${reservedNextMembershipBookings.length} reserved from your next membership period`
                          : ""
                      }`
                    : "Ready to book your next class?"}
                  </p>
              </div>
              <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row">
                <Link href={`/${subdomain}/book`}>
                  <Button className="w-full bg-white hover:bg-gray-100 sm:w-auto" style={{ color: primaryColor }}>
                    <Calendar className="h-4 w-4 mr-2" />
                    Book a Class
                  </Button>
                </Link>
                {activeSubscriptions.some((sub) => sub.plan.communityChat?.isEnabled) && (
                  <Button
                    className="w-full bg-transparent text-white border border-white/50 hover:bg-white hover:border-transparent sm:w-auto"
                    onClick={() => setActiveTab("community")}
                  >
                    <Users className="h-4 w-4 mr-2" />
                    Community
                  </Button>
                )}
              </div>
            </div>
          </div>
        </Card>

        {/* Quick Stats */}
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-5 gap-4 mb-8">
          <Card className="border-0 shadow-sm">
            <CardContent className="p-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-lg flex items-center justify-center" style={{ backgroundColor: `${primaryColor}15` }}>
                  <Calendar className="h-5 w-5" style={{ color: primaryColor }} />
                </div>
                <div>
                  <p className="text-2xl font-bold text-gray-900">
                    {bookingsLoading ? <Loader2 className="h-5 w-5 animate-spin" /> : bookingsError ? "!" : upcomingBookings.length}
                  </p>
                  <p className="text-xs text-gray-500">Upcoming</p>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card className="border-0 shadow-sm">
            <CardContent className="p-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-lg flex items-center justify-center bg-green-100">
                  <CheckCircle className="h-5 w-5 text-green-600" />
                </div>
                <div>
                  <p className="text-2xl font-bold text-gray-900">{pastBookings.filter(b => b.status === "COMPLETED").length}</p>
                  <p className="text-xs text-gray-500">Completed</p>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card className="border-0 shadow-sm">
            <CardContent className="p-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-lg flex items-center justify-center bg-indigo-100">
                  <Wallet className="h-5 w-5 text-indigo-600" />
                </div>
                <div>
                  <p className="text-2xl font-bold text-gray-900">{client.creditSnapshot.totalUsableCredits}</p>
                  <p className="text-xs text-gray-500">Usable Class Credits</p>
                  {client.creditSnapshot.locationScoped ? (
                    <div className="mt-2 space-y-1 border-t border-gray-100 pt-2">
                      {client.creditSnapshot.locations.map((location) => (
                        <p key={location.locationId} className="flex justify-between gap-3 text-xs text-gray-600">
                          <span>{location.locationName}</span>
                          <span className="font-medium text-gray-900">{location.usableCredits}</span>
                        </p>
                      ))}
                      <p className="pt-1 text-[11px] leading-4 text-gray-500">
                        Credits can only be used at the location shown.
                      </p>
                    </div>
                  ) : null}
                </div>
              </div>
            </CardContent>
          </Card>

          <Card className="border-0 shadow-sm">
            <CardContent className="p-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-lg flex items-center justify-center" style={{ backgroundColor: `${primaryColor}15` }}>
                  <BookOpen className="h-5 w-5" style={{ color: primaryColor }} />
                </div>
                <div>
                  <p className="text-2xl font-bold text-gray-900">{enrolledCourses.length}</p>
                  <p className="text-xs text-gray-500">Courses</p>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card className="border-0 shadow-sm">
            <CardContent className="p-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-lg flex items-center justify-center bg-amber-100">
                  <Crown className="h-5 w-5 text-amber-600" />
                </div>
                <div>
                  <p className="text-2xl font-bold text-gray-900">{activeSubscriptions.length}</p>
                  <p className="text-xs text-gray-500">Subscriptions</p>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>

        <ReferFriendCard subdomain={subdomain} studioName={studio.name} primaryColor={primaryColor} />

        {/* Main Content Tabs */}
        <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-6">
          <TabsList className="app-scrollbar sticky top-2 z-20 flex w-full flex-nowrap justify-start gap-1 overflow-x-auto rounded-2xl border bg-white/95 p-1 shadow-sm backdrop-blur supports-[backdrop-filter]:bg-white/85">
            <TabsTrigger value="bookings" className="min-h-10 shrink-0 gap-2 px-3 text-xs sm:text-sm">
              <Calendar className="h-4 w-4" />
              <span>Bookings</span>
            </TabsTrigger>
            <TabsTrigger value="inbox" className="min-h-10 shrink-0 gap-2 px-3 text-xs sm:text-sm">
              <MessageSquare className="h-4 w-4" />
              <span>Inbox</span>
            </TabsTrigger>
            {(studio.hasVault || vaultVideoFolders.length > 0) && (
              <TabsTrigger value="vault" className="min-h-10 shrink-0 gap-2 px-3 text-xs sm:text-sm">
                <Video className="h-4 w-4" />
                <span>Vault</span>
              </TabsTrigger>
            )}
            {activeSubscriptions.some(s => s.plan.communityChat?.isEnabled) && (
              <TabsTrigger value="community" className="min-h-10 shrink-0 gap-2 px-3 text-xs sm:text-sm">
                <Users className="h-4 w-4" />
                <span>Community</span>
              </TabsTrigger>
            )}
            <TabsTrigger value="subscriptions" className="min-h-10 shrink-0 gap-2 px-3 text-xs sm:text-sm">
              <Crown className="h-4 w-4" />
              <span>Plans</span>
            </TabsTrigger>
            <TabsTrigger value="receipts" className="min-h-10 shrink-0 gap-2 px-3 text-xs sm:text-sm">
              <Receipt className="h-4 w-4" />
              <span>Receipts</span>
            </TabsTrigger>
            {studio.hasStore && (
              <TabsTrigger value="orders" className="min-h-10 shrink-0 gap-2 px-3 text-xs sm:text-sm">
                <ShoppingBag className="h-4 w-4" />
                <span>Orders</span>
              </TabsTrigger>
            )}
            <TabsTrigger value="profile" className="min-h-10 shrink-0 gap-2 px-3 text-xs sm:text-sm">
              <User className="h-4 w-4" />
              <span>Profile</span>
            </TabsTrigger>
          </TabsList>

          {/* Bookings Tab */}
          <TabsContent value="bookings" className="space-y-6">
            {/* Upcoming Classes */}
            <Card className="border-0 shadow-sm">
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-lg">
                  <Calendar className="h-5 w-5" style={{ color: primaryColor }} />
                  Upcoming Classes
                </CardTitle>
              </CardHeader>
              <CardContent>
                {bookingsLoading ? (
                  <div className="flex flex-col items-center justify-center py-8 text-center">
                    <Loader2 className="mb-3 h-8 w-8 animate-spin text-gray-400" />
                    <p className="text-sm text-gray-500">Loading your bookings...</p>
                  </div>
                ) : bookingsError ? (
                  <div className="rounded-lg border border-red-100 bg-red-50 p-4">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="flex gap-3">
                        <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-600" />
                        <div>
                          <p className="font-medium text-red-900">We could not load your bookings</p>
                          <p className="mt-1 text-sm text-red-700">{bookingsError}</p>
                        </div>
                      </div>
                      <Button
                        variant="outline"
                        size="sm"
                        className="border-red-200 text-red-700 hover:bg-red-100"
                        onClick={() => void fetchBookings()}
                      >
                        <RefreshCw className="mr-2 h-4 w-4" />
                        Retry
                      </Button>
                    </div>
                  </div>
                ) : upcomingBookings.length > 0 ? (
                  <div className="space-y-3">
                    {upcomingBookings.map((booking) => (
                      <div key={booking.id} className="flex flex-col gap-3 p-4 bg-gray-50 rounded-xl hover:bg-gray-100 transition-colors sm:flex-row sm:items-center sm:justify-between">
                        <div className="flex items-start gap-3 sm:items-center sm:gap-4">
                          <div className="w-12 h-12 rounded-lg flex items-center justify-center" style={{ backgroundColor: `${primaryColor}15` }}>
                            <Calendar className="h-6 w-6" style={{ color: primaryColor }} />
                          </div>
                          <div>
                            <button
                              type="button"
                              onClick={() => setSelectedBooking(booking)}
                              className="font-semibold text-gray-900 hover:underline"
                            >
                              {booking.classSession.classType.name}
                            </button>
                            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-gray-500 mt-1">
                              <span className="flex items-center gap-1">
                                <Clock className="h-3.5 w-3.5" />
                                {new Date(booking.classSession.startTime).toLocaleDateString()} at {new Date(booking.classSession.startTime).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                              </span>
                              <span className="flex items-center gap-1">
                                <MapPin className="h-3.5 w-3.5" />
                                {booking.classSession.location.name}
                              </span>
                              <span className="flex items-center gap-1">
                                <User className="h-3.5 w-3.5" />
                                {booking.classSession.teacher.user.firstName}
                              </span>
                            </div>
                            {booking.attendeeName || booking.paidWith ? (
                              <p className="mt-1 text-xs text-gray-500">
                                {booking.attendeeName ? <span className="font-medium text-gray-700">Place for {booking.attendeeName}</span> : null}
                                {booking.attendeeName && booking.paidWith ? " · " : null}
                                {booking.paidWith ? `Paid with ${booking.paidWith.title}` : null}
                              </p>
                            ) : null}
                            {booking.canAddPerson ? (
                              <Link
                                href={`/${subdomain}/book?classSessionId=${encodeURIComponent(booking.classSession.id)}`}
                                className="mt-2 inline-flex items-center rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-xs font-semibold text-gray-800 hover:border-gray-300"
                              >
                                + Add a person
                              </Link>
                            ) : null}
                          </div>
                        </div>
                        <div className="flex items-center justify-between gap-3 w-full sm:w-auto sm:justify-start">
                          {booking.membershipCreditStatus === "RESERVED_NEXT_INTERVAL" ? (
                            <Badge className="bg-indigo-100 text-indigo-700 border-0">
                              Next renewal reserved
                            </Badge>
                          ) : (
                            <Badge className="bg-green-100 text-green-700 border-0">Confirmed</Badge>
                          )}
                          <Button 
                            variant="ghost" 
                            size="sm"
                            className="text-gray-400 hover:text-red-600"
                            disabled={booking.canCancel === false}
                            title={booking.canCancel === false ? booking.cancellationInfo : "Cancel booking"}
                            onClick={() => {
                              setCancelBookingError(null)
                              setBookingToCancel(booking)
                            }}
                          >
                            <X className="h-4 w-4" />
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="text-center py-8">
                    <Calendar className="h-12 w-12 mx-auto text-gray-300 mb-3" />
                    <p className="text-gray-500 mb-4">No upcoming classes</p>
                    <Link href={`/${subdomain}/book`}>
                      <Button style={{ backgroundColor: primaryColor }}>
                        {hasBookingHistory ? "Book Your Next Class" : "Book Your First Class"}
                      </Button>
                    </Link>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Past Classes */}
            {pastBookings.length > 0 && (
              <Card className="border-0 shadow-sm">
                <CardHeader className="pb-3">
                  <CardTitle className="flex items-center gap-2 text-lg">
                    <CheckCircle className="h-5 w-5 text-gray-400" />
                    Past Classes
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="space-y-2">
                    {pastBookings.slice(0, 5).map((booking) => (
                      <div key={booking.id} className="flex flex-col gap-2 p-3 rounded-lg opacity-70 sm:flex-row sm:items-center sm:justify-between">
                        <div>
                          <button
                            type="button"
                            onClick={() => setSelectedBooking(booking)}
                            className="font-medium text-gray-700 hover:underline"
                          >
                            {booking.classSession.classType.name}
                          </button>
                          <p className="text-sm text-gray-500">
                            {new Date(booking.classSession.startTime).toLocaleDateString()} • {booking.classSession.location.name}
                          </p>
                        </div>
                        <Badge variant="secondary">
                          {booking.status === "CANCELLED" ? "Cancelled" : "Completed"}
                        </Badge>
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>
            )}
            <Card className="border-0 shadow-sm">
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-lg">
                  <Clock className="h-5 w-5 text-amber-600" />
                  Waitlist
                </CardTitle>
              </CardHeader>
              <CardContent>
                {waitlistEntries.length > 0 ? (
                  <div className="space-y-3">
                    {waitlistEntries.map((entry) => (
                      <div key={entry.id} className="rounded-xl border bg-gray-50 p-4">
                        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                          <div>
                            <p className="font-medium text-gray-900">{entry.classSession.classType}</p>
                            <p className="text-sm text-gray-500">
                              {new Date(entry.classSession.startTime).toLocaleDateString()} at{" "}
                              {new Date(entry.classSession.startTime).toLocaleTimeString([], {
                                hour: "2-digit",
                                minute: "2-digit",
                              })}
                            </p>
                            <p className="text-sm text-gray-500">
                              {entry.classSession.location} • {entry.classSession.teacher}
                            </p>
                          </div>
                          <div className="flex flex-col items-start gap-2 sm:items-end">
                            <Badge variant="outline">
                              {entry.canClaim ? "Spot Available" : `Position #${entry.position}`}
                            </Badge>
                            {entry.canClaim && entry.expiresAt ? (
                              <p className="text-xs text-amber-700">
                                Claim by{" "}
                                {new Date(entry.expiresAt).toLocaleTimeString([], {
                                  hour: "numeric",
                                  minute: "2-digit",
                                })}
                              </p>
                            ) : null}
                            <div className="flex gap-2">
                              {entry.canClaim ? (
                                <Link href={`/${subdomain}/book?claim=${entry.id}`}>
                                  <Button size="sm" style={{ backgroundColor: primaryColor }}>
                                    Claim Spot
                                  </Button>
                                </Link>
                              ) : null}
                              <Button variant="outline" size="sm" onClick={() => handleLeaveWaitlist(entry.id)}>
                                Leave Waitlist
                              </Button>
                            </div>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="text-center py-6 text-sm text-gray-500">
                    You&apos;re not currently on any waitlists.
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="inbox" className="space-y-6">
            <ClientInbox subdomain={subdomain} primaryColor={primaryColor} />
          </TabsContent>

          {/* Vault Tab */}
          {(studio.hasVault || vaultVideoFolders.length > 0) && (
            <TabsContent value="vault" className="space-y-6">
              <VaultWatchAtHomeCard subdomain={subdomain} folders={vaultVideoFolders} primaryColor={primaryColor} />
              {studio.hasVault && (
              <Card className="border-0 shadow-sm">
                <CardHeader className="pb-3">
                  <CardTitle className="flex items-center gap-2 text-lg">
                    <Video className="h-5 w-5" style={{ color: primaryColor }} />
                    The Vault
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  {enrolledCourses.length > 0 ? (
                    <div className="space-y-4">
                      <p className="text-gray-600 mb-4">
                        Access your courses and exclusive content
                      </p>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {enrolledCourses.map(course => (
                          <Link key={course.id} href={`/${subdomain}/vault/${course.slug}`}>
                            <div className="flex items-center gap-4 p-4 bg-gray-50 rounded-xl hover:bg-gray-100 transition-colors cursor-pointer">
                              <div className="w-16 h-16 rounded-lg bg-gradient-to-br from-violet-500 to-purple-600 flex items-center justify-center flex-shrink-0">
                                {course.thumbnailUrl ? (
                                  <Image
                                    src={course.thumbnailUrl}
                                    alt={course.title}
                                    width={64}
                                    height={64}
                                    className="w-full h-full object-cover rounded-lg"
                                  />
                                ) : (
                                  <Play className="h-6 w-6 text-white" />
                                )}
                              </div>
                              <div className="flex-1 min-w-0">
                                <p className="font-medium text-gray-900 truncate">{course.title}</p>
                                <p className="text-sm text-gray-500">{course._count.modules} modules</p>
                                {course.progressPercent !== undefined && course.progressPercent > 0 && (
                                  <div className="mt-2 h-1.5 bg-gray-200 rounded-full">
                                    <div 
                                      className="h-full bg-violet-600 rounded-full" 
                                      style={{ width: `${course.progressPercent}%` }}
                                    />
                                  </div>
                                )}
                              </div>
                            </div>
                          </Link>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div className="text-center py-8">
                      <Video className="h-12 w-12 mx-auto text-gray-300 mb-3" />
                      <h3 className="font-medium text-gray-900 mb-2">Unlock The Vault</h3>
                      <p className="text-gray-500">
                        Subscribe to access exclusive courses, tutorials, and content
                      </p>
                    </div>
                  )}
                </CardContent>
              </Card>
              )}
            </TabsContent>
          )}

          {/* Community Tab */}
          {activeSubscriptions.some(s => s.plan.communityChat?.isEnabled) && (
            <TabsContent value="community" className="space-y-6">
              <Card className="border-0 shadow-sm">
                <CardHeader className="pb-3">
                  <CardTitle className="flex items-center gap-2 text-lg">
                    <Users className="h-5 w-5" style={{ color: primaryColor }} />
                    Community
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="space-y-4">
                    <p className="text-gray-600">
                      Connect with other members in your subscription communities
                    </p>
                    
                    {activeSubscriptions.filter(s => s.plan.communityChat?.isEnabled).map(sub => (
                      <div key={sub.id} className="border rounded-xl overflow-hidden">
                        <div className="p-4 bg-gray-50 border-b flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                          <div className="flex items-center gap-3">
                            <div 
                              className="w-10 h-10 rounded-lg flex items-center justify-center"
                              style={{ backgroundColor: primaryColor }}
                            >
                              {sub.plan.audience === "TEACHERS" ? (
                                <GraduationCap className="h-5 w-5 text-white" />
                              ) : (
                                <Home className="h-5 w-5 text-white" />
                              )}
                            </div>
                            <div>
                              <p className="font-medium text-gray-900">{sub.plan.name}</p>
                              <p className="text-sm text-gray-500">Community Chat</p>
                            </div>
                          </div>
                          <Badge className="bg-green-100 text-green-700 border-0">Active</Badge>
                        </div>
                        <ClientCommunityChat 
                          planId={sub.plan.id} 
                          subdomain={subdomain}
                        />
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>
            </TabsContent>
          )}

          {/* Subscriptions Tab */}
          <TabsContent value="subscriptions" className="space-y-6">
            {paymentMethodUpdateMessage ? (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                {paymentMethodUpdateMessage}
              </div>
            ) : null}
            {visibleBookingPlans.length > 0 && (
              <div className="space-y-4">
                <h3 className="font-semibold text-gray-900">Class Booking Plans</h3>
                {visibleBookingPlans.map((plan) => (
                  <Card key={plan.id} className="border-0 shadow-sm overflow-hidden">
                    <div className="p-6" style={{ background: `linear-gradient(135deg, ${primaryColor}12 0%, ${primaryColor}05 100%)` }}>
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                        <div className="space-y-1">
                          <h4 className="text-lg font-semibold text-gray-900">{plan.title}</h4>
                          {plan.description ? <p className="text-sm text-gray-500">{plan.description}</p> : null}
                        </div>
                        {[
                          "pending_payment",
                          "payment_method_required",
                          "authentication_required",
                          "paused",
                          "manual_review",
                        ].includes(plan.status) ? (
                          <Badge className="bg-amber-100 text-amber-800 border-0">Payment Action Required</Badge>
                        ) : memberCanEndPauseEarly && plan.membershipPauseStatus?.state === "in_progress" ? (
                          <Badge className="bg-teal-100 text-teal-800 border-0">Paused</Badge>
                        ) : plan.status === "cancelled" || plan.status === "ending" ? (
                          <Badge className="bg-amber-100 text-amber-800 border-0">Cancels Soon</Badge>
                        ) : (
                          <Badge className="bg-green-100 text-green-700 border-0">Active</Badge>
                        )}
                      </div>

                      <div className="mt-4 grid gap-2 text-sm text-gray-600 sm:grid-cols-2">
                        {plan.classTypeName ? (
                          <span><span className="font-medium">Class:</span> {plan.classTypeName}</span>
                        ) : null}
                        {plan.teacherName ? (
                          <span><span className="font-medium">Teacher:</span> {plan.teacherName}</span>
                        ) : null}
                        {plan.locationName ? (
                          <span><span className="font-medium">Location:</span> {plan.locationName}</span>
                        ) : null}
                        {typeof plan.pricePerCycle === "number" ? (
                          <span>
                            <span className="font-medium">Price:</span>{" "}
                            {new Intl.NumberFormat(undefined, {
                              style: "currency",
                              currency: (plan.currency || "usd").toUpperCase(),
                            }).format(plan.pricePerCycle)}
                          </span>
                        ) : null}
                        {plan.kind === "PACK" ? (
                          <span>
                            <span className="font-medium">{plan.autoRenew ? "Credits per renew:" : "Credits remaining:"}</span>{" "}
                            {plan.autoRenew ? plan.creditsPerRenewal ?? 0 : plan.remainingCredits ?? plan.creditsPerRenewal ?? 0}
                          </span>
                        ) : null}
                        {plan.kind === "MEMBERSHIP" && typeof plan.creditsPerInterval === "number" ? (
                          <span className="flex flex-col gap-0.5">
                            <span>
                              <span className="font-medium">Credits this period:</span>{" "}
                              {plan.remainingCredits ?? Math.max(0, plan.creditsPerInterval - (plan.creditsUsedInInterval || 0))} of{" "}
                              {plan.currentIntervalCreditAllowance ?? plan.creditsPerInterval} left
                            </span>
                            {(plan.currentIntervalBonusCredits || 0) > 0 ? (
                              <span className="text-xs text-emerald-700">
                                Includes {plan.currentIntervalBonusCredits} studio-added membership credit{plan.currentIntervalBonusCredits === 1 ? "" : "s"}.
                              </span>
                            ) : null}
                          </span>
                        ) : null}
                        {plan.kind !== "PACK" && (plan.status === "cancelled" || plan.status === "ending") && (plan.nextChargeAt || plan.currentIntervalEnd) ? (
                          <span><span className="font-medium">Ends:</span> {new Date((plan.nextChargeAt || plan.currentIntervalEnd) as string).toLocaleDateString()}</span>
                        ) : plan.kind !== "PACK" && plan.nextChargeAt ? (
                          <span><span className="font-medium">Renews:</span> {new Date(plan.nextChargeAt).toLocaleDateString()}</span>
                        ) : null}
                        {plan.membershipPause ? (
                          <span className="sm:col-span-2">
                            <span className="font-medium">Pause scheduled:</span>{" "}
                            {new Date(plan.membershipPause.intervalStart).toLocaleDateString()} to{" "}
                            {new Date(plan.membershipPause.intervalEnd).toLocaleDateString()}
                          </span>
                        ) : null}
                        {plan.kind === "MEMBERSHIP" && (plan.nextIntervalReservedCredits || 0) > 0 ? (
                          <span className="sm:col-span-2">
                            <span className="font-medium">Next period reserved:</span>{" "}
                            {plan.nextIntervalReservedCredits} of {plan.creditsPerInterval || 0} credit{plan.nextIntervalReservedCredits === 1 ? "" : "s"}
                            {plan.nextIntervalStart ? ` for classes after ${new Date(plan.nextIntervalStart).toLocaleDateString()}` : ""}.
                            {" "}If the renewal payment fails, those reserved classes are automatically removed.
                          </span>
                        ) : null}
                      </div>

                      {plan.kind === "MEMBERSHIP" ? (
                        <MembershipPauseRestart
                          subdomain={subdomain}
                          planId={plan.id}
                          planTitle={plan.title}
                          pauseStatus={plan.membershipPauseStatus}
                          restartPreview={plan.restartPreview}
                          canEndPauseEarly={memberCanEndPauseEarly}
                          pricePerCycle={plan.pricePerCycle ?? null}
                          currency={plan.currency}
                          primaryColor={primaryColor}
                          onChanged={() => fetchData()}
                        />
                      ) : null}

                      {[
                        "payment_method_required",
                        "authentication_required",
                        "paused",
                        "manual_review",
                      ].includes(plan.status) ? (
                        <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
                          <p className="font-medium">Automatic billing is stopped.</p>
                          <p className="mt-1">
                            {plan.status === "manual_review"
                              ? plan.stripeProcessor === "PROVIDER_NEUTRAL"
                                ? "Add a payment method to switch automatic renewal back on."
                                : "The studio will be in touch about renewing this plan."
                              : "Enter a replacement payment method to restore automatic billing."}
                          </p>
                          {plan.status !== "manual_review" || plan.stripeProcessor === "PROVIDER_NEUTRAL" ? (
                            <Button
                              type="button"
                              size="sm"
                              className="mt-3"
                              onClick={() => beginMembershipPaymentMethodUpdate(plan)}
                              disabled={paymentMethodUpdateLoadingId === plan.id}
                            >
                              {paymentMethodUpdateLoadingId === plan.id ? (
                                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                              ) : (
                                <CreditCard className="mr-2 h-4 w-4" />
                              )}
                              {plan.status === "manual_review" ? "Retry secure setup" : "Update payment method"}
                            </Button>
                          ) : null}
                        </div>
                      ) : null}

                      {plan.autoRenew && plan.status === "active" ? (
                        <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center">
                          <Button
                            variant="outline"
                            size="sm"
                            className="text-red-600 border-red-200 hover:bg-red-50 hover:border-red-300"
                            onClick={() => {
                              setBookingPlanToCancel(plan)
                              setSubscriptionToCancel(null)
                              setShowCancelModal(true)
                            }}
                          >
                            {plan.kind === "PACK" ? "Cancel Auto-Renew" : "Cancel Subscription"}
                          </Button>
                          {plan.kind === "MEMBERSHIP" ? (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => {
                                setBookingPlanToPause(plan)
                                setPausePeriodOffset(0)
                                setShowPauseModal(true)
                              }}
                            >
                              Pause Billing
                            </Button>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  </Card>
                ))}
              </div>
            )}

            {/* Vault subscriptions, including paid-through billing recovery rows */}
            {managedVaultSubscriptions.length > 0 && (
              <div className="space-y-4">
                <h3 className="font-semibold text-gray-900">Your Vault Subscriptions</h3>
                {managedVaultSubscriptions.map(sub => (
                  <Card key={sub.id} className="border-0 shadow-sm overflow-hidden">
                    <div className="p-6" style={{ background: `linear-gradient(135deg, ${primaryColor}15 0%, ${primaryColor}05 100%)` }}>
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                        <div className="flex items-center gap-4">
                          <div className="w-14 h-14 rounded-xl flex items-center justify-center" style={{ backgroundColor: primaryColor }}>
                            {sub.plan.audience === "TEACHERS" ? (
                              <GraduationCap className="h-7 w-7 text-white" />
                            ) : (
                              <Home className="h-7 w-7 text-white" />
                            )}
                          </div>
                          <div>
                            <h4 className="text-lg font-semibold text-gray-900">{sub.plan.name}</h4>
                            <p className="text-sm text-gray-500">
                              {sub.interval === "yearly" ? "Annual" : "Monthly"} subscription
                            </p>
                          </div>
                        </div>
                        {sub.providerPaymentRecovery ? (
                          <Badge className="bg-amber-100 text-amber-800 border-0">Payment Action Required</Badge>
                        ) : sub.status === "cancelled" ? (
                          <Badge className="bg-amber-100 text-amber-800 border-0">Cancels Soon</Badge>
                        ) : (
                          <Badge className="bg-green-100 text-green-700 border-0">Active</Badge>
                        )}
                      </div>
                      <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                        <div className="flex flex-col items-start gap-2 text-sm sm:flex-row sm:items-center sm:gap-6">
                          <span className="text-gray-600">
                            <span className="font-medium">
                              {sub.providerPaymentRecovery
                                ? "Paid access through:"
                                : sub.status === "cancelled"
                                  ? "Ends:"
                                  : "Renews:"}
                            </span>{" "}
                            {new Date(sub.currentPeriodEnd).toLocaleDateString()}
                          </span>
                          <span className="text-gray-600">
                            <span className="font-medium">Price:</span> ${sub.plan.monthlyPrice}/{sub.interval === "yearly" ? "year" : "month"}
                          </span>
                        </div>
                        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                          {hasSubscriptionAccess(sub) && sub.plan.communityChat?.isEnabled && (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => setActiveTab("community")}
                            >
                              Open Community
                            </Button>
                          )}
                          {sub.providerPaymentRecovery?.eligible ? (
                            <Button
                              type="button"
                              size="sm"
                              onClick={() => void beginVaultPaymentMethodUpdate(sub)}
                              disabled={paymentMethodUpdateLoadingId === sub.id}
                            >
                              {paymentMethodUpdateLoadingId === sub.id ? (
                                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                              ) : (
                                <CreditCard className="mr-2 h-4 w-4" />
                              )}
                              Update payment method
                            </Button>
                          ) : !sub.providerPaymentRecovery && sub.status === "cancelled" ? (
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={renewingSubscriptionId === sub.id}
                              onClick={() => handleRenewSubscription(sub.id)}
                            >
                              {renewingSubscriptionId === sub.id ? (
                                <>
                                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                                  Resuming
                                </>
                              ) : (
                                "Resume Auto-Renew"
                              )}
                            </Button>
                          ) : !sub.providerPaymentRecovery ? (
                            <Button
                              variant="outline"
                              size="sm"
                              className="text-red-600 border-red-200 hover:bg-red-50 hover:border-red-300"
                              onClick={() => {
                                setSubscriptionToCancel(sub)
                                setBookingPlanToCancel(null)
                                setShowCancelModal(true)
                              }}
                            >
                              Cancel
                            </Button>
                          ) : null}
                        </div>
                      </div>
                      {sub.providerPaymentRecovery ? (
                        <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
                          <p className="font-medium">Automatic billing is stopped.</p>
                          <p className="mt-1">{sub.providerPaymentRecovery.message}</p>
                          <p className="mt-1 text-xs text-amber-800">
                            Paid access remains available through {new Date(sub.providerPaymentRecovery.paidAccessUntil).toLocaleDateString()}.
                          </p>
                        </div>
                      ) : null}
                      {sub.plan.features && sub.plan.features.length > 0 && (
                        <div className="mt-4 flex flex-wrap gap-2">
                          {sub.plan.features.slice(0, 4).map((feature, i) => (
                            <Badge key={i} variant="secondary" className="bg-white/80">
                              <CheckCircle className="h-3 w-3 mr-1 text-green-600" />
                              {feature}
                            </Badge>
                          ))}
                        </div>
                      )}
                    </div>
                  </Card>
                ))}
              </div>
            )}

            {managedBundleSubscriptions.length > 0 ? (
              <div className="space-y-4">
                <h3 className="font-semibold text-gray-900">Vault Bundles Requiring Review</h3>
                {managedBundleSubscriptions.map((subscription) => (
                  <Card key={subscription.id} className="border-0 shadow-sm overflow-hidden">
                    <div className="p-6">
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                        <div>
                          <h4 className="text-lg font-semibold text-gray-900">{subscription.bundle.title}</h4>
                          <p className="text-sm text-gray-500">
                            {subscription.bundle.subscriptionInterval || "Recurring"} bundle
                          </p>
                        </div>
                        <Badge className="bg-amber-100 text-amber-800 border-0">Studio Review Required</Badge>
                      </div>
                      {subscription.providerPaymentRecovery ? (
                        <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
                          <p className="font-medium">Automatic billing is stopped.</p>
                          <p className="mt-1">{subscription.providerPaymentRecovery.message}</p>
                          <p className="mt-1 text-xs text-amber-800">
                            No replacement payment action is available here. Contact the studio before the paid period ends on {new Date(subscription.providerPaymentRecovery.paidAccessUntil).toLocaleDateString()}.
                          </p>
                        </div>
                      ) : null}
                    </div>
                  </Card>
                ))}
              </div>
            ) : null}

            {/* Available Plans */}
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-semibold text-gray-900">
                  {hasActiveSubscription ? "Upgrade Your Experience" : "Choose a Subscription"}
                </h3>
              </div>

              {/* At-Home Plans */}
              {clientPlans.length > 0 && (
                <div className="space-y-3">
                  <p className="text-sm text-gray-500 flex items-center gap-2">
                    <Home className="h-4 w-4" />
                    At-Home Membership
                  </p>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {clientPlans.map(plan => {
                      const isSubscribed = subscriptions.some(s => s.plan.id === plan.id && hasSubscriptionAccess(s))
                      return (
                        <Card key={plan.id} className={`border-2 shadow-sm hover:shadow-md transition-all ${isSubscribed ? 'border-green-500 bg-green-50/30' : 'border-gray-200 hover:border-violet-300'}`}>
                          <CardContent className="p-6">
                            <div className="flex items-start justify-between mb-4">
                              <div>
                                <h4 className="font-semibold text-gray-900">{plan.name}</h4>
                                <p className="text-sm text-gray-500 mt-1">{plan.description}</p>
                              </div>
                              {isSubscribed && (
                                <Badge className="bg-green-100 text-green-700 border-0">Active</Badge>
                              )}
                            </div>
                            <div className="mb-4">
                              <span className="text-3xl font-bold" style={{ color: primaryColor }}>{getCurrencySymbol(plan.currency)}{plan.monthlyPrice}</span>
                              <span className="text-gray-500">/month</span>
                              {plan.yearlyPrice && (
                                <p className="text-sm text-gray-500 mt-1">
                                  or {getCurrencySymbol(plan.currency)}{plan.yearlyPrice}/year (save {getCurrencySymbol(plan.currency)}{(plan.monthlyPrice * 12 - plan.yearlyPrice).toFixed(0)})
                                </p>
                              )}
                            </div>
                            <ul className="space-y-2 mb-6">
                              {plan.features?.slice(0, 4).map((feature, i) => (
                                <li key={i} className="flex items-center gap-2 text-sm text-gray-600">
                                  <CheckCircle className="h-4 w-4 text-green-500 flex-shrink-0" />
                                  {feature}
                                </li>
                              ))}
                              {plan.communityChat?.isEnabled && (
                                <li className="flex items-center gap-2 text-sm text-gray-600">
                                  <MessageSquare className="h-4 w-4 text-violet-500 flex-shrink-0" />
                                  Community Chat Access
                                </li>
                              )}
                            </ul>
                            {!isSubscribed && (
                              <div className="flex flex-col gap-2 sm:flex-row">
                                <Button 
                                  className="flex-1"
                                  style={{ backgroundColor: primaryColor }}
                                  onClick={() => handleSelectPlan(plan, "monthly")}
                                >
                                  <Zap className="h-4 w-4 mr-2" />
                                  Monthly
                                </Button>
                                {plan.yearlyPrice && (
                                  <Button 
                                    variant="outline"
                                    className="flex-1"
                                    onClick={() => handleSelectPlan(plan, "yearly")}
                                  >
                                    Yearly
                                  </Button>
                                )}
                              </div>
                            )}
                          </CardContent>
                        </Card>
                      )
                    })}
                  </div>
                </div>
              )}

              {/* Teacher Plans */}
              {teacherPlans.length > 0 && (
                <div className="space-y-3 pt-4">
                  <p className="text-sm text-gray-500 flex items-center gap-2">
                    <GraduationCap className="h-4 w-4" />
                    Teacher Training & Resources
                  </p>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {teacherPlans.map(plan => {
                      const isSubscribed = subscriptions.some(s => s.plan.id === plan.id && hasSubscriptionAccess(s))
                      return (
                        <Card key={plan.id} className={`border-2 shadow-sm hover:shadow-md transition-all ${isSubscribed ? 'border-green-500 bg-green-50/30' : 'border-gray-200 hover:border-blue-300'}`}>
                          <CardContent className="p-6">
                            <div className="flex items-start justify-between mb-4">
                              <div>
                                <h4 className="font-semibold text-gray-900">{plan.name}</h4>
                                <p className="text-sm text-gray-500 mt-1">{plan.description}</p>
                              </div>
                              {isSubscribed && (
                                <Badge className="bg-green-100 text-green-700 border-0">Active</Badge>
                              )}
                            </div>
                            <div className="mb-4">
                              <span className="text-3xl font-bold text-blue-600">{getCurrencySymbol(plan.currency)}{plan.monthlyPrice}</span>
                              <span className="text-gray-500">/month</span>
                            </div>
                            <ul className="space-y-2 mb-6">
                              {plan.features?.slice(0, 4).map((feature, i) => (
                                <li key={i} className="flex items-center gap-2 text-sm text-gray-600">
                                  <CheckCircle className="h-4 w-4 text-green-500 flex-shrink-0" />
                                  {feature}
                                </li>
                              ))}
                            </ul>
                            {!isSubscribed && (
                              <div className="flex flex-col gap-2 sm:flex-row">
                                <Button 
                                  className="flex-1 bg-blue-600 hover:bg-blue-700"
                                  onClick={() => handleSelectPlan(plan, "monthly")}
                                >
                                  <GraduationCap className="h-4 w-4 mr-2" />
                                  Monthly
                                </Button>
                                {plan.yearlyPrice && (
                                  <Button 
                                    variant="outline"
                                    className="flex-1"
                                    onClick={() => handleSelectPlan(plan, "yearly")}
                                  >
                                    Yearly
                                  </Button>
                                )}
                              </div>
                            )}
                          </CardContent>
                        </Card>
                      )
                    })}
                  </div>
                </div>
              )}

              {clientPlans.length === 0 && teacherPlans.length === 0 && (
                <Card className="border-0 shadow-sm">
                  <CardContent className="p-8 text-center">
                    <Crown className="h-12 w-12 mx-auto text-gray-300 mb-3" />
                    <p className="text-gray-500">No subscription plans available at this time</p>
                  </CardContent>
                </Card>
              )}
            </div>
          </TabsContent>

          {/* Receipts Tab */}
          <TabsContent value="receipts">
            {activeTab === "receipts" ? <ClientReceiptsPanel subdomain={subdomain} primaryColor={primaryColor} /> : null}
          </TabsContent>

          {/* Orders Tab */}
          {studio.hasStore && (
            <TabsContent value="orders">
              {orders.length > 0 ? (
                <div className="space-y-4">
                  {orders.map(order => (
                    <Card key={order.id} className="border-0 shadow-sm">
                      <CardContent className="p-4">
                        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                          <div className="flex items-start gap-3 sm:items-center sm:gap-4">
                            <div className="w-12 h-12 bg-gray-100 rounded-lg flex items-center justify-center">
                              <Package className="h-6 w-6 text-gray-400" />
                            </div>
                            <div>
                              <p className="font-medium text-gray-900">Order #{order.orderNumber}</p>
                              <p className="text-sm text-gray-500">
                                {new Date(order.createdAt).toLocaleDateString()} • {order.items.length} item{order.items.length > 1 ? 's' : ''}
                              </p>
                            </div>
                          </div>
                          <div className="text-right">
                            <p className="font-semibold text-gray-900">
                              {formatCurrency(order.totalAmount, order.currency || studio.stripeCurrency || "usd")}
                            </p>
                            <Badge variant="secondary">{order.status}</Badge>
                          </div>
                        </div>
                        {order.items.length > 0 && (
                          <div className="mt-4 border-t pt-4">
                            <p className="mb-2 text-xs font-medium uppercase text-gray-500">Order items</p>
                            <div className="space-y-2">
                              {order.items.map((item, index) => (
                                <div
                                  key={`${order.id}-${item.product.name}-${index}`}
                                  className="flex items-center justify-between gap-3 rounded-lg bg-gray-50 px-3 py-2 text-sm"
                                >
                                  <span className="min-w-0 truncate text-gray-700">{item.product.name}</span>
                                  <span className="shrink-0 font-medium text-gray-900">x{item.quantity}</span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </CardContent>
                    </Card>
                  ))}
                </div>
              ) : (
                <Card className="border-0 shadow-sm">
                  <CardContent className="p-12 text-center">
                    <ShoppingBag className="h-12 w-12 mx-auto text-gray-300 mb-4" />
                    <h3 className="text-lg font-medium text-gray-900 mb-2">No orders yet</h3>
                    <p className="text-gray-500 mb-6">Shop our exclusive merchandise</p>
                    <Link href={`/${subdomain}/store`}>
                      <Button style={{ backgroundColor: primaryColor }}>
                        <ShoppingBag className="h-4 w-4 mr-2" />
                        Visit Store
                      </Button>
                    </Link>
                  </CardContent>
                </Card>
              )}
            </TabsContent>
          )}

          {/* Profile Tab */}
          <TabsContent value="profile" className="space-y-4">
            <ClientPersonalNotes
              key={client.id}
              subdomain={subdomain}
              notes={client}
              authHeaders={getClientAuthHeaders}
              primaryColor={primaryColor}
              onSaved={notes => setClient(prev => prev ? { ...prev, ...notes } : null)}
            />
            <Card className="border-0 shadow-sm">
              <CardHeader className="pb-3">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <CardTitle className="flex items-center gap-2 text-lg">
                    <User className="h-5 w-5" style={{ color: primaryColor }} />
                    Profile Information
                  </CardTitle>
                  {!editingProfile && (
                    <Button variant="ghost" size="sm" onClick={() => setEditingProfile(true)}>
                      <Edit className="h-4 w-4 mr-2" />
                      Edit
                    </Button>
                  )}
                </div>
              </CardHeader>
              <CardContent>
                {editingProfile ? (
                  <div className="space-y-4">
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div className="space-y-2">
                        <Label>First Name</Label>
                        <Input
                          value={profileForm.firstName}
                          onChange={(e) => setProfileForm({ ...profileForm, firstName: e.target.value })}
                        />
                      </div>
                      <div className="space-y-2">
                        <Label>Last Name</Label>
                        <Input
                          value={profileForm.lastName}
                          onChange={(e) => setProfileForm({ ...profileForm, lastName: e.target.value })}
                        />
                      </div>
                    </div>
                    <div className="space-y-2">
                      <Label>Phone</Label>
                      <Input
                        value={profileForm.phone}
                        onChange={(e) => setProfileForm({ ...profileForm, phone: e.target.value })}
                        placeholder="(555) 123-4567"
                      />
                    </div>
                    <div className="space-y-3 rounded-lg border border-gray-200 p-3">
                      <p className="text-sm font-medium text-gray-900">Studio updates</p>
                      <label className="flex items-center justify-between gap-4">
                        <span className="text-sm text-gray-700">Email marketing</span>
                        <Switch
                          checked={profileForm.marketingEmailOptIn}
                          onCheckedChange={(checked) => setProfileForm({ ...profileForm, marketingEmailOptIn: checked })}
                        />
                      </label>
                      <label className="flex items-center justify-between gap-4">
                        <span className="text-sm text-gray-700">SMS marketing</span>
                        <Switch
                          checked={profileForm.marketingSmsOptIn}
                          onCheckedChange={(checked) => setProfileForm({ ...profileForm, marketingSmsOptIn: checked })}
                        />
                      </label>
                    </div>
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <Button 
                        onClick={handleSaveProfile}
                        disabled={savingProfile}
                        style={{ backgroundColor: primaryColor }}
                      >
                        {savingProfile ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Save className="h-4 w-4 mr-2" />}
                        Save Changes
                      </Button>
                      <Button variant="outline" onClick={() => setEditingProfile(false)}>
                        Cancel
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div className="flex items-center gap-4 p-4 bg-gray-50 rounded-lg">
                      <Avatar className="h-16 w-16">
                        <AvatarFallback className="text-xl" style={{ backgroundColor: `${primaryColor}15`, color: primaryColor }}>
                          {client.firstName[0]}{client.lastName[0]}
                        </AvatarFallback>
                      </Avatar>
                      <div>
                        <p className="text-xl font-semibold text-gray-900">{client.firstName} {client.lastName}</p>
                        <p className="text-gray-500">Member since {new Date().getFullYear()}</p>
                      </div>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="flex items-center gap-3 p-3 bg-gray-50 rounded-lg">
                        <Mail className="h-5 w-5 text-gray-400" />
                        <div>
                          <p className="text-xs text-gray-500">Email</p>
                          <p className="text-sm font-medium">{client.email}</p>
                        </div>
                      </div>
                      <div className="flex items-center gap-3 p-3 bg-gray-50 rounded-lg">
                        <Phone className="h-5 w-5 text-gray-400" />
                        <div>
                          <p className="text-xs text-gray-500">Phone</p>
                          <p className="text-sm font-medium">{client.phone || "Not provided"}</p>
                        </div>
                      </div>
                      <div className="flex items-center gap-3 p-3 bg-gray-50 rounded-lg md:col-span-2">
                        <Mail className="h-5 w-5 text-gray-400" />
                        <div>
                          <p className="text-xs text-gray-500">Marketing consent</p>
                          <p className="text-sm font-medium">
                            {[
                              client.marketingEmailOptIn ? "Email" : null,
                              client.marketingSmsOptIn ? "SMS" : null,
                            ].filter(Boolean).join(" and ") || "Not opted in"}
                          </p>
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
            <ClientPasswordSettings subdomain={subdomain} primaryColor={primaryColor} />
            <Card className="mt-6 border-red-200 bg-red-50 shadow-sm">
              <CardContent className="flex flex-col gap-4 p-5 sm:flex-row sm:items-start sm:justify-between">
                <div className="space-y-1">
                  <h3 className="font-semibold text-red-950">Delete account</h3>
                  <p className="text-sm text-red-900">
                    Permanently remove your sign-in and personal profile. Active renewals will be stopped. Booking, payment, refund, tax, fraud-prevention, and signed waiver records may be retained where legally required.
                  </p>
                </div>
                <Button
                  variant="destructive"
                  className="w-full shrink-0 sm:w-auto"
                  onClick={() => {
                    setDeleteAccountError(null)
                    setShowDeleteAccountDialog(true)
                  }}
                >
                  Delete account
                </Button>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </div>

      <Dialog
        open={showDeleteAccountDialog}
        onOpenChange={(open) => {
          if (!deletingAccount) {
            setShowDeleteAccountDialog(open)
            if (!open) setDeleteAccountError(null)
          }
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-red-700">
              <AlertCircle className="h-5 w-5" />
              Delete account permanently?
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <p className="text-sm text-gray-700">
              This cannot be undone. Your sign-in and personal profile will be removed immediately, and active renewals will be stopped.
            </p>
            {deleteAccountError ? (
              <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
                {deleteAccountError}
              </div>
            ) : null}
            <div className="flex flex-col gap-3 sm:flex-row">
              <Button
                variant="outline"
                className="flex-1"
                onClick={() => setShowDeleteAccountDialog(false)}
                disabled={deletingAccount}
              >
                Keep account
              </Button>
              <Button
                variant="destructive"
                className="flex-1"
                onClick={() => void handleDeleteAccount()}
                disabled={deletingAccount}
              >
                {deletingAccount ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                {deletingAccount ? "Deleting…" : "Delete account"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Booking Details Modal */}
      <Dialog open={Boolean(selectedBooking)} onOpenChange={(open) => { if (!open) setSelectedBooking(null) }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Class Details</DialogTitle>
          </DialogHeader>
          {selectedBooking && (
            <div className="space-y-4">
              <div className="rounded-lg border border-gray-200 bg-gray-50 p-4">
                <p className="font-semibold text-gray-900">{selectedBooking.classSession.classType.name}</p>
                <p className="text-sm text-gray-600 mt-1">
                  {new Date(selectedBooking.classSession.startTime).toLocaleDateString()} at{" "}
                  {new Date(selectedBooking.classSession.startTime).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </p>
                <p className="text-sm text-gray-600">
                  {selectedBooking.classSession.location.name} • {selectedBooking.classSession.teacher.user.firstName} {selectedBooking.classSession.teacher.user.lastName}
                </p>
                <div className="mt-3">
                  <Badge variant="secondary">{selectedBooking.status}</Badge>
                </div>
              </div>
              <div className="flex flex-col gap-3 sm:flex-row">
                {selectedBooking.status !== "CANCELLED" &&
                  selectedBooking.canCancel !== false &&
                  new Date(selectedBooking.classSession.startTime) > new Date() && (
                  <Button
                    variant="outline"
                    className="flex-1 text-red-600 border-red-200 hover:bg-red-50"
                    onClick={async () => {
                      setCancelBookingError(null)
                      setBookingToCancel(selectedBooking)
                      setSelectedBooking(null)
                    }}
                  >
                    Cancel Booking
                  </Button>
                )}
                <Link href={`/${subdomain}/book?classSessionId=${selectedBooking.classSession.id}`} className="flex-1">
                  <Button className="w-full" style={{ backgroundColor: primaryColor }}>
                    Book Similar Class
                  </Button>
                </Link>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(bookingToCancel)}
        onOpenChange={(open) => {
          if (!open) {
            setBookingToCancel(null)
            setCancelBookingError(null)
          }
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-red-600">
              <AlertCircle className="h-5 w-5" />
              Cancel Booking
            </DialogTitle>
          </DialogHeader>

          {bookingToCancel && (
            <div className="space-y-4 py-2">
              <div>
                <p className="font-semibold text-gray-900">{bookingToCancel.classSession.classType.name}</p>
                <p className="text-sm text-gray-500">
                  {new Date(bookingToCancel.classSession.startTime).toLocaleDateString()} at{" "}
                  {new Date(bookingToCancel.classSession.startTime).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </p>
              </div>
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-4">
                <p className="text-sm text-amber-900">
                  {bookingToCancel.cancellationInfo || "This booking will be cancelled according to the studio cancellation policy."}
                </p>
              </div>
              {bookingToCancel.cancellationPolicy ? (
                <div className="rounded-lg border border-gray-200 p-3 text-sm text-gray-600">
                  {bookingToCancel.cancellationPolicy.creditRestored ? "One class credit will be available on your account after cancellation." : null}
                  {bookingToCancel.cancellationPolicy.refundStatus === "CREDIT_FORFEITED" ? "Your class credit/session will not be returned." : null}
                  {bookingToCancel.cancellationPolicy.refundAmount > 0 ? (
                    <>
                      Refund due:{" "}
                      {formatCurrency(
                        bookingToCancel.cancellationPolicy.refundAmount,
                        bookingToCancel.cancellationPolicy.refundCurrency
                      )}.
                    </>
                  ) : null}
                </div>
              ) : null}
              {cancelBookingError ? (
                <div className="rounded-lg border border-red-100 bg-red-50 p-3 text-sm text-red-700">
                  {cancelBookingError}
                </div>
              ) : null}
              <div className="flex flex-col gap-3 sm:flex-row">
                <Button
                  variant="outline"
                  className="flex-1"
                  onClick={() => {
                    setBookingToCancel(null)
                    setCancelBookingError(null)
                  }}
                  disabled={cancelling}
                >
                  Keep Booking
                </Button>
                <Button
                  variant="destructive"
                  className="flex-1"
                  onClick={() => handleCancelBooking(bookingToCancel.id)}
                  disabled={cancelling}
                >
                  {cancelling ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                  Cancel Booking
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Subscription Payment Modal */}
      <Dialog open={showSubscriptionModal} onOpenChange={(open) => {
        if (!open) handleCancelPayment()
      }}>
        <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <CreditCard className="h-5 w-5" style={{ color: primaryColor }} />
              Subscribe to {selectedPlan?.name}
            </DialogTitle>
          </DialogHeader>
          
          {selectedPlan && (
            <div className="py-2">
              {creatingPaymentIntent ? (
                <div className="text-center py-8">
                  <Loader2 className="w-8 h-8 text-violet-600 animate-spin mx-auto mb-3" />
                  <p className="text-gray-500">Initializing secure payment...</p>
                </div>
              ) : providerCheckout?.presentation?.kind === "EMBEDDED_WEB" ? (
                <ProviderEmbeddedCheckout
                  checkout={providerCheckout}
                  onRestart={() => {
                    window.localStorage.removeItem(
                      `vault_plan_purchase_attempt:${subdomain}:${selectedPlan.id}:${selectedInterval}`
                    )
                    setProviderCheckout(null)
                    setPaymentError(null)
                  }}
                  onCancel={handleCancelPayment}
                />
              ) : paymentError ? (
                <div className="text-center py-4">
                  <AlertCircle className="h-12 w-12 text-red-500 mx-auto mb-3" />
                  <p className="text-red-600 mb-4">{paymentError}</p>
                  <Button 
                    variant="outline" 
                    onClick={() => {
                      setPaymentError(null)
                      void handlePaidVaultSubscribe()
                    }}
                  >
                    Try Again
                  </Button>
                </div>
              ) : clientSecret && stripePublishableKey ? (
                <SubscriptionPaymentWrapper
                  clientSecret={clientSecret}
                  publishableKey={stripePublishableKey}
                  connectedAccountId={connectedAccountId}
                  subdomain={subdomain}
                  paymentId={paymentId!}
                  savedCard={savedCard}
                  amount={paymentAmount}
                  currency={studio.stripeCurrency || "usd"}
                  planName={selectedPlan.name}
                  interval={selectedInterval}
                  primaryColor={primaryColor}
                  onSuccess={handleSubscriptionSuccess}
                  onCancel={handleCancelPayment}
                />
              ) : canUseFreeSubscribe ? (
                // Free subscription path (only for zero-price plans)
                <div className="space-y-4">
                  <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 text-sm text-amber-800">
                    <p className="font-medium">Free Plan</p>
                    <p>This plan is free for the selected billing interval.</p>
                  </div>
                  <div className="bg-gray-50 rounded-lg p-4">
                    <div className="flex flex-col gap-1 text-sm sm:flex-row sm:items-center sm:justify-between">
                      <span className="text-gray-600">{selectedPlan.name} ({selectedInterval})</span>
                      <span className="font-semibold text-gray-900">
                        {new Intl.NumberFormat(undefined, {
                          style: "currency",
                          currency: (
                            selectedPlan.currency ||
                            studio.stripeCurrency ||
                            "usd"
                          ).toUpperCase(),
                        }).format(selectedInterval === "yearly" ? (selectedPlan.yearlyPrice || 0) : selectedPlan.monthlyPrice)}
                      </span>
                    </div>
                  </div>
                  <div className="flex flex-col gap-3 sm:flex-row">
                    <Button variant="outline" onClick={handleCancelPayment} className="flex-1">
                      Cancel
                    </Button>
                    <Button 
                      onClick={handleFreeSubscribe}
                      disabled={creatingPaymentIntent}
                      className="flex-1"
                      style={{ backgroundColor: primaryColor }}
                    >
                      {creatingPaymentIntent ? (
                        <Loader2 className="h-4 w-4 animate-spin mr-2" />
                      ) : (
                        <Zap className="h-4 w-4 mr-2" />
                      )}
                      Start Free Access
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="rounded-lg bg-gray-50 p-4">
                    <div className="flex flex-col gap-1 text-sm sm:flex-row sm:items-center sm:justify-between">
                      <span className="text-gray-600">
                        {selectedPlan.name} ({selectedInterval})
                      </span>
                      <span className="font-semibold text-gray-900">
                        {new Intl.NumberFormat(undefined, {
                          style: "currency",
                          currency: (studio.stripeCurrency || "usd").toUpperCase(),
                        }).format(
                          selectedInterval === "yearly"
                            ? selectedPlan.yearlyPrice || 0
                            : selectedPlan.monthlyPrice
                        )}
                      </span>
                    </div>
                  </div>
                  <div className="rounded-lg border border-gray-200 p-4 text-sm text-gray-700">
                    <p className="font-medium text-gray-900">Future payments are included</p>
                    <p className="mt-1">
                      By continuing, you confirm: {PROVIDER_RECURRING_CONSENT_TEXT}
                    </p>
                  </div>
                  <div className="flex flex-col gap-3 sm:flex-row">
                    <Button
                      variant="outline"
                      onClick={handleCancelPayment}
                      className="flex-1"
                    >
                      Cancel
                    </Button>
                    <Button
                      onClick={() => void handlePaidVaultSubscribe()}
                      disabled={creatingPaymentIntent}
                      className="flex-1"
                      style={{ backgroundColor: primaryColor }}
                    >
                      <Lock className="mr-2 h-4 w-4" />
                      Authorise and Continue Securely
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(paymentMethodConsentPlan || paymentMethodConsentVaultSubscription)}
        onOpenChange={(open) => {
          if (!open) {
            setPaymentMethodConsentPlan(null)
            setPaymentMethodConsentVaultSubscription(null)
            setPaymentMethodRecoveryConsentAccepted(false)
          }
        }}
      >
        <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <CreditCard className="h-5 w-5" style={{ color: primaryColor }} />
              Authorise replacement payment method
            </DialogTitle>
          </DialogHeader>
          {paymentMethodConsentPlan || paymentMethodConsentVaultSubscription ? (
            <div className="space-y-4">
              <p className="text-sm text-gray-600">
                Your existing credits and paid access stay unchanged. This creates a new payment authorisation for this studio&apos;s current processor and location; it does not copy the old card and it does not charge you today.
              </p>
              <label className="flex items-start gap-3 rounded-lg border border-gray-200 p-4 text-sm text-gray-700">
                <input
                  type="checkbox"
                  checked={paymentMethodRecoveryConsentAccepted}
                  onChange={(event) =>
                    setPaymentMethodRecoveryConsentAccepted(event.target.checked)
                  }
                  className="mt-1 h-4 w-4"
                />
                <span>{PROVIDER_RECURRING_CONSENT_TEXT}</span>
              </label>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Button
                  type="button"
                  variant="outline"
                  className="flex-1"
                  onClick={() => {
                    setPaymentMethodConsentPlan(null)
                    setPaymentMethodRecoveryConsentAccepted(false)
                  }}
                  disabled={
                    paymentMethodUpdateLoadingId ===
                    (paymentMethodConsentPlan?.id || paymentMethodConsentVaultSubscription?.id)
                  }
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  className="flex-1"
                  disabled={
                    !paymentMethodRecoveryConsentAccepted ||
                    paymentMethodUpdateLoadingId ===
                      (paymentMethodConsentPlan?.id || paymentMethodConsentVaultSubscription?.id)
                  }
                  onClick={() => {
                    if (paymentMethodConsentPlan) {
                      void beginMembershipPaymentMethodUpdate(
                        paymentMethodConsentPlan,
                        true
                      )
                    } else if (paymentMethodConsentVaultSubscription) {
                      void beginVaultPaymentMethodUpdate(
                        paymentMethodConsentVaultSubscription,
                        true
                      )
                    }
                  }}
                >
                  {paymentMethodUpdateLoadingId ===
                  (paymentMethodConsentPlan?.id || paymentMethodConsentVaultSubscription?.id) ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <Lock className="mr-2 h-4 w-4" />
                  )}
                  Continue securely
                </Button>
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(paymentMethodUpdate || vaultPaymentMethodUpdate)}
        onOpenChange={(open) => {
          if (!open) {
            setPaymentMethodUpdate(null)
            setVaultPaymentMethodUpdate(null)
          }
        }}
      >
        <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <CreditCard className="h-5 w-5" style={{ color: primaryColor }} />
              Update payment method
            </DialogTitle>
          </DialogHeader>
          {paymentMethodUpdate ? (
            <MembershipPaymentMethodUpdate
              clientSecret={paymentMethodUpdate.clientSecret}
              publishableKey={paymentMethodUpdate.publishableKey}
              connectedAccountId={paymentMethodUpdate.connectedAccountId}
              subdomain={subdomain}
              planId={paymentMethodUpdate.plan.id}
              vaultSubscriberId={null}
              operationId={paymentMethodUpdate.operationId}
              providerSetupId={paymentMethodUpdate.providerSetupId}
              providerNeutral={paymentMethodUpdate.providerNeutral}
              provider={paymentMethodUpdate.provider}
              providerConfig={paymentMethodUpdate.providerConfig}
              primaryColor={primaryColor}
              onCancel={() => setPaymentMethodUpdate(null)}
              onSuccess={(message) => {
                setPaymentMethodUpdate(null)
                setPaymentMethodUpdateMessage(message)
                void fetchData()
              }}
            />
          ) : vaultPaymentMethodUpdate ? (
            <MembershipPaymentMethodUpdate
              clientSecret={vaultPaymentMethodUpdate.clientSecret}
              publishableKey={vaultPaymentMethodUpdate.publishableKey}
              connectedAccountId={vaultPaymentMethodUpdate.connectedAccountId}
              subdomain={subdomain}
              planId={null}
              vaultSubscriberId={vaultPaymentMethodUpdate.subscription.id}
              operationId={vaultPaymentMethodUpdate.operationId}
              providerSetupId={vaultPaymentMethodUpdate.providerSetupId}
              providerNeutral={true}
              provider={vaultPaymentMethodUpdate.provider}
              providerConfig={vaultPaymentMethodUpdate.providerConfig}
              primaryColor={primaryColor}
              onCancel={() => setVaultPaymentMethodUpdate(null)}
              onSuccess={(message) => {
                setVaultPaymentMethodUpdate(null)
                setPaymentMethodUpdateMessage(message)
                void fetchData()
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>

      {/* Pause Membership Modal */}
      <Dialog open={showPauseModal} onOpenChange={setShowPauseModal}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Calendar className="h-5 w-5" />
              Pause Membership
            </DialogTitle>
          </DialogHeader>

          {bookingPlanToPause ? (
            <div className="py-4">
              <p className="mb-4 text-gray-600">
                Choose one billing period to skip for <strong>{bookingPlanToPause.title}</strong>.
              </p>

              <div className="space-y-2">
                {pauseWindowOptions.map((option) => (
                  <button
                    key={option.offset}
                    type="button"
                    className={`w-full rounded-lg border p-3 text-left text-sm transition ${
                      pausePeriodOffset === option.offset
                        ? "border-violet-300 bg-violet-50 text-violet-900"
                        : "border-gray-200 bg-white text-gray-700 hover:bg-gray-50"
                    }`}
                    onClick={() => setPausePeriodOffset(option.offset)}
                  >
                    <span className="block font-medium">
                      {option.offset === 0 ? "Pause upcoming billing period" : "Pause following billing period"}
                    </span>
                    <span className="mt-1 block text-xs opacity-80">
                      {option.window.intervalStart.toLocaleDateString()} to {option.window.intervalEnd.toLocaleDateString()}
                    </span>
                  </button>
                ))}
              </div>

              <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
                The selected renewal will not be charged and no membership credits will be issued for that period.
                Any classes already reserved with future membership credits in that period will be cancelled.
                {selectedPauseWindow ? (
                  <> Billing resumes on <strong>{selectedPauseWindow.intervalEnd.toLocaleDateString()}</strong>.</>
                ) : null}
              </div>

              <div className="mt-6 flex flex-col gap-3 sm:flex-row">
                <Button
                  variant="outline"
                  onClick={() => {
                    setShowPauseModal(false)
                    setBookingPlanToPause(null)
                  }}
                  disabled={pausingMembership}
                  className="flex-1"
                >
                  Keep Active
                </Button>
                <Button
                  onClick={handlePauseMembership}
                  disabled={pausingMembership || !selectedPauseWindow}
                  className="flex-1"
                  style={{ backgroundColor: primaryColor }}
                >
                  {pausingMembership ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                  Pause Membership
                </Button>
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      {/* Cancel Subscription Modal */}
      <Dialog open={showCancelModal} onOpenChange={setShowCancelModal}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-red-600">
              <AlertCircle className="h-5 w-5" />
              {bookingPlanToCancel ? "Cancel Class Plan" : "Cancel Subscription"}
            </DialogTitle>
          </DialogHeader>
          
          {(subscriptionToCancel || bookingPlanToCancel) && (
            <div className="py-4">
              <p className="text-gray-600 mb-4">
                Are you sure you want to cancel{" "}
                <strong>
                  {subscriptionToCancel ? subscriptionToCancel.plan.name : bookingPlanToCancel?.title}
                </strong>
                ?
              </p>
              <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 mb-6">
                <p className="text-sm text-amber-800">
                  {subscriptionToCancel ? (
                    <>
                      <strong>Note:</strong> You will retain access until{" "}
                      <strong>{new Date(subscriptionToCancel.currentPeriodEnd).toLocaleDateString()}</strong>. After that, you will lose access to subscriber-only content and community features.
                    </>
                  ) : bookingPlanToCancel?.kind !== "PACK" ? (
                    <>
                      <strong>Note:</strong> Billing will stop at the end of the current billing period.
                    </>
                  ) : (
                    <>
                      <strong>Note:</strong> Auto-renew will stop, but your remaining class credits will stay on your account.
                    </>
                  )}
                </p>
              </div>
              <div className="flex flex-col gap-3 sm:flex-row">
                <Button 
                  variant="outline" 
                  onClick={() => {
                    setShowCancelModal(false)
                    setSubscriptionToCancel(null)
                    setBookingPlanToCancel(null)
                  }}
                  className="flex-1"
                >
                  Keep Subscription
                </Button>
                <Button 
                  variant="destructive"
                  onClick={handleCancelSubscription}
                  disabled={cancelling}
                  className="flex-1"
                >
                  {cancelling ? (
                    <Loader2 className="h-4 w-4 animate-spin mr-2" />
                  ) : null}
                  Cancel Subscription
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
