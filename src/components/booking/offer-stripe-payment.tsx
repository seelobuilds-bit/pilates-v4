"use client"

import { useMemo, useState } from "react"
import { loadStripe } from "@stripe/stripe-js"
import { Elements, ExpressCheckoutElement, PaymentElement, useElements, useStripe } from "@stripe/react-stripe-js"
import { Loader2, Lock } from "lucide-react"
import { Button } from "@/components/ui/button"
import { storedClientAuthHeaders } from "@/lib/client-browser-session"
import { buildStripePaymentReturnUrl } from "@/lib/stripe-payment-return"
import { formatCurrency } from "@/lib/utils"

// Card form for special offer links on studios that still take card payments through their own
// Stripe account. It confirms through the same confirm-payment route as the booking page, so the
// offer's credits and the chosen class are settled exactly like any other pack purchase.

export function OfferStripePayment({
  subdomain,
  clientSecret,
  publishableKey,
  connectedAccountId,
  paymentId,
  amountMajor,
  currency,
  primaryColor,
  onPaid,
}: {
  subdomain: string
  clientSecret: string
  publishableKey: string
  connectedAccountId: string | null
  paymentId: string
  amountMajor: number
  currency: string
  primaryColor: string
  onPaid: () => void
}) {
  const stripePromise = useMemo(
    () => loadStripe(publishableKey, connectedAccountId ? { stripeAccount: connectedAccountId } : undefined),
    [publishableKey, connectedAccountId]
  )
  return (
    <Elements
      key={`${publishableKey}:${connectedAccountId || "direct"}:${clientSecret}`}
      stripe={stripePromise}
      options={{ clientSecret, appearance: { theme: "stripe", variables: { colorPrimary: primaryColor, borderRadius: "8px" } } }}
    >
      <OfferStripeForm
        subdomain={subdomain}
        paymentId={paymentId}
        amountMajor={amountMajor}
        currency={currency}
        primaryColor={primaryColor}
        onPaid={onPaid}
      />
    </Elements>
  )
}

function OfferStripeForm({
  subdomain,
  paymentId,
  amountMajor,
  currency,
  primaryColor,
  onPaid,
}: {
  subdomain: string
  paymentId: string
  amountMajor: number
  currency: string
  primaryColor: string
  onPaid: () => void
}) {
  const stripe = useStripe()
  const elements = useElements()
  const [processing, setProcessing] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function confirmOnServer(paymentIntentId: string) {
    const response = await fetch(`/api/booking/${subdomain}/confirm-payment`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...storedClientAuthHeaders(subdomain) },
      body: JSON.stringify({ paymentIntentId, paymentId }),
    })
    const data = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(data.error || "Your payment went through but the booking needs a moment. Check your account shortly.")
    onPaid()
  }

  async function pay(submitFirst: boolean) {
    if (!stripe || !elements) return
    setProcessing(true)
    setError(null)
    try {
      if (submitFirst) {
        const { error: submitError } = await elements.submit()
        if (submitError) throw new Error(submitError.message || "Payment failed")
      }
      const { error: confirmError, paymentIntent } = await stripe.confirmPayment({
        elements,
        confirmParams: {
          return_url: buildStripePaymentReturnUrl({
            origin: window.location.origin,
            subdomain,
            paymentId,
            kind: "booking",
            source: "account",
          }),
        },
        redirect: "if_required",
      })
      if (confirmError) throw new Error(confirmError.message || "Payment failed")
      if (paymentIntent?.status === "succeeded") {
        await confirmOnServer(paymentIntent.id)
        return
      }
      setProcessing(false)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Payment failed")
      setProcessing(false)
    }
  }

  return (
    <div className="space-y-4">
      <ExpressCheckoutElement
        onConfirm={() => void pay(true)}
        options={{ buttonType: { applePay: "book", googlePay: "book" }, layout: { maxColumns: 2, maxRows: 1 } }}
      />
      <form
        onSubmit={(event) => {
          event.preventDefault()
          void pay(false)
        }}
        className="space-y-4"
      >
        <PaymentElement options={{ layout: "tabs" }} />
        {error ? <p className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p> : null}
        <Button
          type="submit"
          disabled={!stripe || processing}
          className="h-12 w-full text-base text-white"
          style={{ backgroundColor: primaryColor, borderColor: primaryColor }}
        >
          {processing ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Lock className="mr-2 h-4 w-4" />}
          {processing ? "Processing..." : `Pay ${formatCurrency(amountMajor, currency, "en-IE")}`}
        </Button>
      </form>
    </div>
  )
}
