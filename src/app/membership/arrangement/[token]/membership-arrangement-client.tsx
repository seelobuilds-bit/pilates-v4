"use client"

import { type ReactNode, useCallback, useEffect, useMemo, useState } from "react"
import { CheckCircle2, Clock3, CreditCard, Link2, Loader2, MapPin, ReceiptText, ShieldCheck } from "lucide-react"
import { ProviderEmbeddedCheckout, type ProviderCheckoutEnvelope } from "@/components/payments/provider-embedded-checkout"
import {
  ProviderPaymentMethodSetup,
  type ProviderPaymentMethodSetupState,
} from "@/components/payments/provider-payment-method-setup"
import { Button } from "@/components/ui/button"
import { buildStudioBrandCssVariables } from "@/lib/brand-color"
import { toMajorCurrencyAmount } from "@/lib/currency-minor-units"
import {
  PROVIDER_CUSTOMER_SAVED_METHOD_CONSENT_TEXT,
  PROVIDER_CUSTOMER_SAVED_METHOD_CONSENT_VERSION,
} from "@/lib/payments/provider-customer-saved-method-consent"
import { PROVIDER_RECURRING_CONSENT_TEXT, PROVIDER_RECURRING_CONSENT_VERSION } from "@/lib/payments/provider-recurring-consent"
import { membershipArrangementCheckoutAccess } from "@/lib/payments/membership-arrangement-checkout-access"
import type { MembershipArrangementPageState } from "@/lib/payments/membership-arrangement-page-state"

type PublicArrangement = {
  id: string
  status: "READY" | "OPENED" | "PROCESSING" | "COMPLETED" | "EXPIRED" | "CANCELLED" | "MANUAL_REVIEW"
  action: "RESTART_MEMBERSHIP" | "COLLECT_HISTORIC_AND_RESTART" | "COLLECT_HISTORIC_ONLY"
  creditMode: "GRANT_ON_PAYMENT" | "ALREADY_APPLIED_NO_GRANT"
  studio: { id: string; name: string; primaryColor: string | null; logoUrl: string | null }
  clientFirstName: string
  locationName: string
  offerLabel: string
  offerDescription: string | null
  currency: string
  membershipAmountMinor: number
  historicAmountMinor: number
  totalAmountMinor: number
  historicReason: string | null
  creditsPerInterval: number
  billingInterval: string
  billingIntervalCount: number
  startsAt: string
  intervalEndsAt: string
  nextChargeAt: string
  expiresAt: string
  paymentStatus: string | null
  paymentOperationStatus: string | null
  resultPlanStatus: string | null
  paymentMethodSetupRequired: boolean
  pageState: MembershipArrangementPageState
  paidAt: string | null
  paidAmountMinor: number | null
  receiptPath: string | null
  newerLinkPaid: boolean
}

function money(minor: number, currency: string) {
  return new Intl.NumberFormat("en", {
    style: "currency",
    currency: currency.toUpperCase(),
  }).format(toMajorCurrencyAmount(minor, currency))
}

function date(value: string) {
  return new Intl.DateTimeFormat("en-IE", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(value))
}

function intervalLabel(arrangement: PublicArrangement) {
  const count = arrangement.billingIntervalCount
  const unit = arrangement.billingInterval === "week" ? "week" : "month"
  return count === 1 ? `every ${unit}` : `every ${count} ${unit}s`
}

export default function MembershipArrangementClient({ token }: { token: string }) {
  const [arrangement, setArrangement] = useState<PublicArrangement | null>(null)
  const [checkout, setCheckout] = useState<ProviderCheckoutEnvelope | null>(null)
  const [methodSetup, setMethodSetup] = useState<ProviderPaymentMethodSetupState | null>(null)
  const [loading, setLoading] = useState(true)
  const [starting, setStarting] = useState(false)
  const [methodStarting, setMethodStarting] = useState(false)
  const [error, setError] = useState("")

  const reload = useCallback(async () => {
    const response = await fetch(`/api/membership-arrangements/${encodeURIComponent(token)}`, {
      cache: "no-store",
    })
    const body = (await response.json().catch(() => ({}))) as {
      arrangement?: PublicArrangement
      error?: string
    }
    if (!response.ok || !body.arrangement) {
      throw new Error(body.error || "This membership link could not be opened.")
    }
    setArrangement(body.arrangement)
    return body.arrangement
  }, [token])

  useEffect(() => {
    void reload()
      .catch((loadError) => setError(loadError instanceof Error ? loadError.message : "This membership link could not be opened."))
      .finally(() => setLoading(false))
  }, [reload])

  const recurring = arrangement?.action !== "COLLECT_HISTORIC_ONLY"
  const backdatedPeriod = Boolean(
    recurring &&
      arrangement &&
      arrangement.startsAt.slice(0, 10) < new Date().toISOString().slice(0, 10)
  )
  const checkoutAccess = arrangement
    ? membershipArrangementCheckoutAccess({
        arrangementStatus: arrangement.status,
        paymentStatus: arrangement.paymentStatus,
        paymentOperationStatus: arrangement.paymentOperationStatus,
      })
    : "CLOSED"
  const paymentNeedsCustomer =
    arrangement?.pageState === "resume" &&
    checkoutAccess === "RESUME_CUSTOMER_ACTION" &&
    !arrangement?.paymentMethodSetupRequired
  const paymentReturn = useMemo(() => {
    if (typeof window === "undefined") return false
    return new URLSearchParams(window.location.search).get("payment_return") === "membership"
  }, [])

  const returnedSetupOperation = useMemo(() => {
    if (typeof window === "undefined") return null
    const parameters = new URLSearchParams(window.location.search)
    return parameters.get("billingReturn") === "provider-setup"
      ? parameters.get("billingOperation")
      : null
  }, [])

  useEffect(() => {
    if (!returnedSetupOperation || !arrangement?.paymentMethodSetupRequired) return
    let cancelled = false
    setMethodStarting(true)
    setError("")
    void fetch(`/api/membership-arrangements/${encodeURIComponent(token)}/payment-method`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "confirm", operationId: returnedSetupOperation }),
    })
      .then(async (response) => {
        const body = await response.json().catch(() => null)
        if (!response.ok) throw new Error(body?.error || "The saved card could not be confirmed.")
        if (!cancelled) await reload()
      })
      .catch((caught) => {
        if (!cancelled) setError(caught instanceof Error ? caught.message : "The saved card could not be confirmed.")
      })
      .finally(() => {
        if (!cancelled) setMethodStarting(false)
      })
    return () => { cancelled = true }
  }, [arrangement?.paymentMethodSetupRequired, reload, returnedSetupOperation, token])

  useEffect(() => {
    if (!paymentReturn || !arrangement || arrangement.status === "COMPLETED") return
    let cancelled = false
    let attempts = 0
    const poll = async () => {
      while (!cancelled && attempts < 12) {
        attempts += 1
        await new Promise((resolve) => window.setTimeout(resolve, 1_250))
        await reload().catch(() => undefined)
      }
    }
    void poll()
    return () => { cancelled = true }
  }, [arrangement?.status, paymentReturn, reload])

  useEffect(() => {
    if (!checkout && !methodSetup) return
    let cancelled = false
    const watchSecureStep = async () => {
      for (let attempt = 0; !cancelled && attempt < 30; attempt += 1) {
        await new Promise((resolve) => window.setTimeout(resolve, 2_000))
        const current = await reload().catch(() => null)
        if (!current || cancelled) continue
        if (checkout) {
          const currentAccess = membershipArrangementCheckoutAccess({
            arrangementStatus: current.status,
            paymentStatus: current.paymentStatus,
            paymentOperationStatus: current.paymentOperationStatus,
          })
          if (currentAccess !== "RESUME_CUSTOMER_ACTION") {
            setCheckout(null)
          }
        }
        if (methodSetup && !current.paymentMethodSetupRequired) {
          setMethodSetup(null)
        }
      }
    }
    void watchSecureStep()
    return () => { cancelled = true }
  }, [checkout, methodSetup, reload])

  const start = async () => {
    setStarting(true)
    setError("")
    try {
      const response = await fetch(
        `/api/membership-arrangements/${encodeURIComponent(token)}/checkout`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            recurringConsent: recurring
              ? { accepted: true, version: PROVIDER_RECURRING_CONSENT_VERSION }
              : undefined,
            savePaymentMethod: true,
            savedMethodConsent:
              !recurring
                ? {
                    accepted: true,
                    version: PROVIDER_CUSTOMER_SAVED_METHOD_CONSENT_VERSION,
                  }
                : undefined,
          }),
        }
      )
      const body = (await response.json().catch(() => ({}))) as {
        checkout?: ProviderCheckoutEnvelope
        completed?: boolean
        error?: string
      }
      if (body.completed) {
        await reload()
        return
      }
      if (!response.ok || !body.checkout) {
        throw new Error(body.error || "Secure payment could not be started.")
      }
      setCheckout(body.checkout)
    } catch (startError) {
      setError(startError instanceof Error ? startError.message : "Secure payment could not be started.")
    } finally {
      setStarting(false)
    }
  }

  const startPaymentMethodSetup = async () => {
    setMethodStarting(true)
    setError("")
    try {
      const response = await fetch(
        `/api/membership-arrangements/${encodeURIComponent(token)}/payment-method`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "create",
            recurringConsent: {
              accepted: true,
              version: PROVIDER_RECURRING_CONSENT_VERSION,
            },
          }),
        }
      )
      const body = (await response.json().catch(() => null)) as
        | (ProviderPaymentMethodSetupState & { completed?: false; error?: string })
        | { completed: true; message?: string; error?: string }
        | null
      if (!response.ok || !body) {
        throw new Error(body?.error || "Secure card authorisation could not be started.")
      }
      if (body.completed) {
        await reload()
        return
      }
      setMethodSetup(body)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Secure card authorisation could not be started.")
    } finally {
      setMethodStarting(false)
    }
  }

  if (loading) {
    return <div className="flex min-h-screen items-center justify-center bg-stone-50">
      <Loader2 className="h-7 w-7 animate-spin text-stone-500" />
    </div>
  }

  if (!arrangement) {
    return <div className="flex min-h-screen items-center justify-center bg-stone-50 p-6">
      <div className="max-w-md rounded-2xl border bg-white p-8 text-center shadow-sm">
        <Clock3 className="mx-auto mb-4 h-9 w-9 text-stone-400" />
        <h1 className="text-xl font-semibold">Membership link unavailable</h1>
        <p className="mt-2 text-sm text-stone-600">{error}</p>
      </div>
    </div>
  }

  const studioName = arrangement.studio.name
  const paidLine = arrangement.paidAt && arrangement.paidAmountMinor !== null
    ? `You paid ${money(arrangement.paidAmountMinor, arrangement.currency)} on ${date(arrangement.paidAt)}.`
    : null
  const receiptLink = arrangement.receiptPath ? <a
    href={arrangement.receiptPath}
    target="_blank"
    rel="noopener noreferrer"
    className="mt-5 inline-flex items-center gap-2 rounded-xl border border-stone-300 px-4 py-2 text-sm font-medium text-stone-800 hover:bg-stone-50"
  >
    <ReceiptText className="h-4 w-4" /> View receipt
  </a> : null

  const stateScreen = (icon: ReactNode, title: string, body: ReactNode, extra?: ReactNode) => <div className="flex min-h-screen items-center justify-center bg-stone-50 p-6">
    <div className="w-full max-w-lg rounded-3xl border bg-white p-8 text-center shadow-sm">
      {icon}
      <h1 className="text-2xl font-semibold">{title}</h1>
      <div className="mt-3 space-y-2 text-stone-600">{body}</div>
      {extra}
    </div>
  </div>

  if (arrangement.pageState === "closed") {
    return stateScreen(
      <ShieldCheck className="mx-auto mb-4 h-12 w-12 text-stone-500" />,
      "This membership link is closed",
      <p>
        {arrangement.paymentStatus === "REFUNDED"
          ? "The payment made through this link has been refunded and the membership is no longer active."
          : "This membership is no longer active."} No further payment can be taken through this link. Contact {studioName} if you need a new membership link.
      </p>
    )
  }

  if (arrangement.pageState === "paid") {
    return stateScreen(
      <CheckCircle2 className="mx-auto mb-4 h-12 w-12 text-emerald-600" />,
      `All sorted, ${arrangement.clientFirstName}`,
      <>
        {paidLine ? <p>{paidLine}</p> : null}
        <p>
          {recurring
            ? `Your ${arrangement.offerLabel} is active. Your next payment is ${money(arrangement.membershipAmountMinor, arrangement.currency)} on ${date(arrangement.nextChargeAt)}.`
            : "Your payment has been received and your existing membership details were not changed."}
        </p>
        <p className="text-sm text-stone-500">There is nothing more to pay on this link.</p>
      </>,
      receiptLink
    )
  }

  if (arrangement.pageState === "review") {
    return stateScreen(
      <ShieldCheck className="mx-auto mb-4 h-12 w-12 text-amber-600" />,
      "Your payment is safe",
      <>
        {paidLine ? <p>{paidLine}</p> : null}
        <p>Future membership payments need a quick check by {studioName}. Please do not pay again. {studioName} will finish this for you.</p>
      </>,
      receiptLink
    )
  }

  if (arrangement.pageState === "replaced") {
    return stateScreen(
      <Link2 className="mx-auto mb-4 h-10 w-10 text-stone-400" />,
      arrangement.newerLinkPaid ? "You're all sorted" : "There's a newer link",
      arrangement.newerLinkPaid
        ? <p>You already paid using a newer link from {studioName}. There is nothing to pay here.</p>
        : <p>{studioName} sent you a newer link for this membership. Please use the most recent one. No payment was taken through this link.</p>
    )
  }

  if (arrangement.pageState === "already_member") {
    return stateScreen(
      <CheckCircle2 className="mx-auto mb-4 h-12 w-12 text-emerald-600" />,
      "You already have this membership",
      <p>It&apos;s already on your account, so there is nothing to pay here. No payment was taken through this link. If that doesn&apos;t look right, contact {studioName}.</p>
    )
  }

  if (arrangement.pageState === "membership_changed") {
    return stateScreen(
      <Clock3 className="mx-auto mb-4 h-9 w-9 text-stone-400" />,
      "This link is out of date",
      <p>Your membership changed after this link was made, so it can&apos;t be used. No payment was taken. Ask {studioName} for a new link.</p>
    )
  }

  if (arrangement.pageState === "expired") {
    return stateScreen(
      <Clock3 className="mx-auto mb-4 h-9 w-9 text-stone-400" />,
      "This link has expired",
      <p>No payment was taken through this link. Ask {studioName} for a new one.</p>
    )
  }

  if (arrangement.pageState === "cancelled") {
    return stateScreen(
      <Clock3 className="mx-auto mb-4 h-9 w-9 text-stone-400" />,
      "This link is no longer active",
      <p>No payment was taken through this link. Ask {studioName} if you need a new one.</p>
    )
  }

  const payable = arrangement.pageState === "ready" || arrangement.pageState === "resume"

  // Buttons wear the studio's colour, not Current's default red.
  return <main className="studio-brand-scope min-h-screen bg-stone-50 px-4 py-8 sm:py-14" style={buildStudioBrandCssVariables(arrangement.studio.primaryColor) as React.CSSProperties}>
    <div className="mx-auto max-w-xl space-y-5">
      <section className="rounded-3xl border border-stone-200 bg-white p-6 shadow-sm sm:p-8">
        <div className="mb-7 flex items-center gap-3">
          {arrangement.studio.logoUrl ? <img src={arrangement.studio.logoUrl} alt="" className="h-11 w-11 rounded-xl object-contain" /> : null}
          <div>
            <p className="text-sm text-stone-500">{arrangement.studio.name}</p>
            <h1 className="text-2xl font-semibold tracking-tight">Hi {arrangement.clientFirstName}, let&apos;s get your membership sorted</h1>
          </div>
        </div>

        <div className="space-y-4 rounded-2xl bg-stone-50 p-5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="font-semibold text-stone-950">{arrangement.offerLabel}</h2>
              <p className="mt-1 text-sm text-stone-600">{arrangement.offerDescription}</p>
            </div>
            {arrangement.membershipAmountMinor > 0 ? <strong className="whitespace-nowrap">{money(arrangement.membershipAmountMinor, arrangement.currency)}</strong> : null}
          </div>
          <div className="grid gap-3 border-t border-stone-200 pt-4 text-sm sm:grid-cols-2">
            <div className="flex items-center gap-2"><MapPin className="h-4 w-4 text-stone-500" />{arrangement.locationName}</div>
            {recurring ? <>
              <div>{arrangement.creditsPerInterval} class credit{arrangement.creditsPerInterval === 1 ? "" : "s"} {intervalLabel(arrangement)}</div>
              <div>Current period {date(arrangement.startsAt)} – {date(arrangement.intervalEndsAt)}</div>
              <div>Next payment {date(arrangement.nextChargeAt)}</div>
            </> : <div>One-time previous membership payment — membership dates and credits will not change</div>}
          </div>
        </div>

        {backdatedPeriod && payable ? <div className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
          This payment covers the membership period that began on {date(arrangement.startsAt)}. Paying today does not move the next payment date of {date(arrangement.nextChargeAt)}.
        </div> : null}

        {arrangement.historicAmountMinor > 0 && payable ? <div className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm">
          <div className="flex justify-between gap-3 font-medium">
            <span>Previous membership amount</span>
            <span>{money(arrangement.historicAmountMinor, arrangement.currency)}</span>
          </div>
          <p className="mt-1 text-amber-900/75">{arrangement.historicReason}</p>
        </div> : null}

        {arrangement.creditMode === "ALREADY_APPLIED_NO_GRANT" && recurring ? <div className="mt-4 rounded-2xl border border-sky-200 bg-sky-50 p-4 text-sm text-sky-900">
          Your class credits for this period are already on your account, so this payment will not add them a second time.
        </div> : null}

        {payable ? <div className="mt-6 flex items-end justify-between border-t border-stone-200 pt-5">
          <span className="text-sm text-stone-600">Due today</span>
          <strong className="text-2xl">{money(arrangement.totalAmountMinor, arrangement.currency)}</strong>
        </div> : arrangement.pageState === "paid_setup_needed" ? <div className="mt-6 flex items-center justify-between gap-3 border-t border-stone-200 pt-5">
          <span className="flex items-center gap-2 text-sm font-medium text-emerald-700"><CheckCircle2 className="h-5 w-5" />{paidLine || "Payment received."}</span>
          {arrangement.receiptPath ? <a href={arrangement.receiptPath} target="_blank" rel="noopener noreferrer" className="text-sm text-stone-600 underline">Receipt</a> : null}
        </div> : <div className="mt-6 flex items-center gap-2 border-t border-stone-200 pt-5 text-sm text-stone-600">
          <Loader2 className="h-4 w-4 animate-spin" />We&apos;re confirming your payment. Please don&apos;t pay again. This page updates by itself.
        </div>}
      </section>

      {recurring && payable && !checkout && !methodSetup ? <section className="rounded-3xl border border-stone-200 bg-white p-6 shadow-sm">
        <div className="text-sm leading-6 text-stone-700">
          <p className="font-semibold text-stone-950">Future payments are included</p>
          <p>By continuing, you confirm: {PROVIDER_RECURRING_CONSENT_TEXT}</p>
        </div>
        <p className="mt-3 text-xs text-stone-500">
          Today: {money(arrangement.totalAmountMinor, arrangement.currency)}. Then {money(arrangement.membershipAmountMinor, arrangement.currency)} {intervalLabel(arrangement)}, next on {date(arrangement.nextChargeAt)}.
        </p>
      </section> : null}

      {!recurring && payable && !checkout ? <section className="rounded-3xl border border-stone-200 bg-white p-6 shadow-sm">
        <div className="text-sm leading-6 text-stone-700">
          <p className="font-semibold text-stone-950">Card saved for faster checkout</p>
          <p>By continuing, you confirm: {PROVIDER_CUSTOMER_SAVED_METHOD_CONSENT_TEXT}</p>
        </div>
      </section> : null}

      {arrangement.paymentMethodSetupRequired ? <section className="rounded-3xl border border-emerald-200 bg-white p-6 shadow-sm">
        <CheckCircle2 className="mb-3 h-9 w-9 text-emerald-600" />
        <h2 className="text-lg font-semibold">Payment received: one last step</h2>
        <p className="mt-2 text-sm text-stone-600">
          Authorise your card for future renewals. This does not charge you again.
        </p>
        <p className="mt-2 text-xs text-stone-500">By authorising, you confirm: {PROVIDER_RECURRING_CONSENT_TEXT}</p>
        {methodSetup ? <div className="mt-5">
          <ProviderPaymentMethodSetup
            state={methodSetup}
            endpoint={`/api/membership-arrangements/${encodeURIComponent(token)}/payment-method`}
            onCancel={() => setMethodSetup(null)}
            onSuccess={() => {
              setMethodSetup(null)
              void reload()
            }}
          />
        </div> : <Button className="mt-5 h-12 w-full rounded-xl" disabled={methodStarting} onClick={() => void startPaymentMethodSetup()}>
          {methodStarting ? <Loader2 className="mr-2 h-5 w-5 animate-spin" /> : <CreditCard className="mr-2 h-5 w-5" />}
          Authorise card for renewals
        </Button>}
      </section> : checkout ? <section className="rounded-3xl border border-stone-200 bg-white p-5 shadow-sm">
        <ProviderEmbeddedCheckout
          checkout={checkout}
          onCancel={() => {
            setCheckout(null)
            setLoading(true)
            setError("")
            void reload()
              .catch((loadError) => setError(loadError instanceof Error ? loadError.message : "This membership link could not be refreshed."))
              .finally(() => setLoading(false))
          }}
          onRestart={() => {
            setCheckout(null)
            void start()
          }}
        />
      </section> : paymentNeedsCustomer ? <Button className="h-13 w-full rounded-2xl text-base" disabled={starting} onClick={() => void start()}>
        {starting ? <Loader2 className="mr-2 h-5 w-5 animate-spin" /> : <CreditCard className="mr-2 h-5 w-5" />}
        Continue secure payment
      </Button> : arrangement.pageState !== "ready" ? null : <Button className="h-13 w-full rounded-2xl text-base" disabled={starting} onClick={() => void start()}>
        {starting ? <Loader2 className="mr-2 h-5 w-5 animate-spin" /> : <CreditCard className="mr-2 h-5 w-5" />}
        {recurring ? "Authorise and continue" : `Save card and pay ${money(arrangement.totalAmountMinor, arrangement.currency)}`}
      </Button>}

      {error ? <p className="rounded-xl border border-red-200 bg-red-50 p-3 text-center text-sm text-red-700">{error}</p> : null}
      <div className="flex items-center justify-center gap-2 text-xs text-stone-500">
        <ShieldCheck className="h-4 w-4" /> Card details go straight to the studio&apos;s payment provider.
      </div>
    </div>
  </main>
}
