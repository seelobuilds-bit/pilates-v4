"use client"

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Clock3,
  Loader2,
  RefreshCw,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { storedClientAuthHeaders } from "@/lib/client-browser-session"
import {
  parseStripePaymentReturnKind,
  parseStripePaymentReturnSource,
  stripePaymentConfirmationPath,
  stripePaymentReturnDestination,
  type StripePaymentReturnKind,
} from "@/lib/stripe-payment-return"
import { friendlyErrorMessage } from "@/lib/plain-words"

type ConfirmationState =
  | { status: "confirming" }
  | { status: "succeeded"; kind: StripePaymentReturnKind }
  | { status: "processing"; message: string }
  | { status: "failed"; message: string }

function successCopy(kind: StripePaymentReturnKind) {
  if (kind === "credits") {
    return {
      title: "Credits added",
      body: "Your payment was confirmed and your credits are ready to use.",
    }
  }
  if (kind === "subscription") {
    return {
      title: "Subscription confirmed",
      body: "Your payment was confirmed and your subscription is now active.",
    }
  }
  return {
    title: "Booking confirmed",
    body: "Your payment was confirmed and your place is secured.",
  }
}

export function PaymentReturnClient({ subdomain }: { subdomain: string }) {
  const searchParams = useSearchParams()
  const paymentIntentId = searchParams.get("payment_intent")?.trim() || ""
  const paymentId = searchParams.get("payment_id")?.trim() || ""
  const kind = parseStripePaymentReturnKind(
    searchParams.get("checkout_intent")
  )
  const source = parseStripePaymentReturnSource(
    searchParams.get("return_source")
  )
  const redirectStatus = searchParams.get("redirect_status")?.trim() || ""
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState<ConfirmationState>({
    status: "confirming",
  })
  const returnDestination = stripePaymentReturnDestination(subdomain, source)

  const requestIdentity = useMemo(
    () => `${subdomain}:${paymentId}:${paymentIntentId}:${kind || "invalid"}`,
    [kind, paymentId, paymentIntentId, subdomain]
  )

  useEffect(() => {
    const controller = new AbortController()

    async function confirmReturnedPayment() {
      if (!paymentIntentId || !paymentId || !kind) {
        setState({
          status: "failed",
          message:
            "This payment return link is incomplete. Your account has not been charged again.",
        })
        return
      }

      if (redirectStatus === "failed") {
        setState({
          status: "failed",
          message:
            "The payment was not approved. You can return to checkout and try again.",
        })
        return
      }

      setState({ status: "confirming" })
      try {
        const response = await fetch(
          stripePaymentConfirmationPath(subdomain, kind),
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              ...storedClientAuthHeaders(subdomain),
            },
            body: JSON.stringify({ paymentIntentId, paymentId }),
            cache: "no-store",
            signal: controller.signal,
          }
        )
        const data = await response.json().catch(() => null)

        if (!response.ok) {
          if (redirectStatus === "processing") {
            setState({
              status: "processing",
              message:
                "Your payment is still processing. We will complete the purchase automatically once Stripe confirms it.",
            })
            return
          }
          throw new Error(
            data?.error || "The payment could not be confirmed after returning."
          )
        }

        setState({ status: "succeeded", kind })
      } catch (error) {
        if (controller.signal.aborted) return
        setState({
          status: "failed",
          message:
            friendlyErrorMessage(error, "The payment could not be confirmed after returning."),
        })
      }
    }

    void confirmReturnedPayment()
    return () => controller.abort()
  }, [attempt, kind, paymentId, paymentIntentId, redirectStatus, requestIdentity, subdomain])

  const icon =
    state.status === "confirming" ? (
      <Loader2 className="h-9 w-9 animate-spin text-[#7c8a68]" />
    ) : state.status === "succeeded" ? (
      <CheckCircle2 className="h-10 w-10 text-emerald-600" />
    ) : state.status === "processing" ? (
      <Clock3 className="h-10 w-10 text-amber-600" />
    ) : (
      <AlertCircle className="h-10 w-10 text-red-600" />
    )

  const copy =
    state.status === "succeeded"
      ? successCopy(state.kind)
      : state.status === "confirming"
        ? {
            title: "Confirming your payment",
            body: "You have returned securely. We are verifying the payment and completing your purchase.",
          }
        : state.status === "processing"
          ? { title: "Payment processing", body: state.message }
          : { title: "Payment not completed", body: state.message }

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#f8f5ef] px-4 py-12">
      <section className="w-full max-w-lg rounded-3xl border border-black/5 bg-white p-7 text-center shadow-[0_24px_70px_rgba(48,45,38,0.12)] sm:p-10">
        <div className="mx-auto mb-6 flex h-20 w-20 items-center justify-center rounded-full bg-[#f1f3ec]">
          {icon}
        </div>
        <p className="mb-2 text-xs font-semibold uppercase tracking-[0.22em] text-[#7c8a68]">
          Secure payment return
        </p>
        <h1 className="text-3xl font-semibold tracking-tight text-gray-950">
          {copy.title}
        </h1>
        <p className="mx-auto mt-4 max-w-md text-base leading-7 text-gray-600">
          {copy.body}
        </p>

        {state.status === "succeeded" ? (
          <div className="mt-8 space-y-3">
            <Button asChild className="h-12 w-full bg-[#7c8a68] text-base hover:bg-[#697658]">
              <Link href={`/${encodeURIComponent(subdomain)}/account`}>
                View my account
                <ArrowRight className="ml-2 h-4 w-4" />
              </Link>
            </Button>
            <Button asChild variant="outline" className="h-11 w-full">
              <Link href={returnDestination}>Return to booking</Link>
            </Button>
          </div>
        ) : state.status === "confirming" ? null : (
          <div className="mt-8 space-y-3">
            {state.status === "processing" ? (
              <Button
                type="button"
                variant="outline"
                className="h-11 w-full"
                onClick={() => setAttempt((current) => current + 1)}
              >
                <RefreshCw className="mr-2 h-4 w-4" />
                Check again
              </Button>
            ) : null}
            <Button asChild className="h-12 w-full bg-[#7c8a68] text-base hover:bg-[#697658]">
              <Link href={returnDestination}>
                Return to checkout
                <ArrowRight className="ml-2 h-4 w-4" />
              </Link>
            </Button>
          </div>
        )}

        <p className="mt-7 text-xs leading-5 text-gray-400">
          Payment status is verified directly with Stripe before any booking,
          credits, or subscription is completed.
        </p>
      </section>
    </main>
  )
}
