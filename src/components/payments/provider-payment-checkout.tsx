"use client"

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react"
import { Elements, ExpressCheckoutElement, PaymentElement, useElements, useStripe } from "@stripe/react-stripe-js"
import { loadStripe } from "@stripe/stripe-js"
import {
  ApplePay,
  CardForm,
  GooglePay,
  RyftProvider,
  type RyftCardFormInstance,
  type RyftErrorEvent,
  type RyftPaymentAttemptResponse,
  type RyftPaymentSessionResultEvent,
} from "@ryftpay/react"
import { AlertCircle, CreditCard, Loader2, Lock } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  classifyRyftPaymentStatus,
  type ProviderPaymentReference,
  type ProviderPaymentSession,
  type RyftPaymentSession,
  type StripePaymentSession,
} from "@/components/payments/provider-checkout-contract"

export type SavedPaymentMethodSummary = {
  brand?: string | null
  last4?: string | null
  expMonth?: number | null
  expYear?: number | null
}

export type ProviderPaymentCheckoutProps = {
  session: ProviderPaymentSession
  amountLabel: string
  primaryColor?: string
  merchantName?: string
  merchantCountryCode?: string
  savedPaymentMethod?: SavedPaymentMethodSummary | null
  summary?: ReactNode
  cancelLabel?: string
  onCancel?: () => void
  onConfirm: (reference: ProviderPaymentReference) => Promise<void>
  chargeSavedPaymentMethod?: () => Promise<ProviderPaymentReference>
}

type RyftCheckoutProps = Omit<
  ProviderPaymentCheckoutProps,
  "session" | "savedPaymentMethod" | "chargeSavedPaymentMethod"
> & {
  session: RyftPaymentSession
}

const REQUIRED_STORAGE_CONSENT_ERROR =
  "You must authorise card storage and future recurring or auto-renew charges before paying."

function savedCardLabel(savedPaymentMethod?: SavedPaymentMethodSummary | null) {
  if (!savedPaymentMethod?.last4) return null
  const brand = savedPaymentMethod.brand
    ? `${savedPaymentMethod.brand[0]?.toUpperCase() || ""}${savedPaymentMethod.brand.slice(1)} `
    : "Card "
  return `${brand}ending in ${savedPaymentMethod.last4}`
}

function ErrorNotice({ message }: { message: string | null }) {
  if (!message) return null
  return (
    <div role="alert" className="mb-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <span>{message}</span>
    </div>
  )
}

function SavedCardButton({
  savedPaymentMethod,
  disabled,
  loading = disabled,
  onClick,
}: {
  savedPaymentMethod?: SavedPaymentMethodSummary | null
  disabled: boolean
  loading?: boolean
  onClick?: () => void
}) {
  const label = savedCardLabel(savedPaymentMethod)
  if (!label || !onClick) return null
  return (
    <div className="mb-4 rounded-lg border border-gray-200 bg-gray-50 p-3">
      <Button type="button" className="h-11 w-full" disabled={disabled} onClick={onClick}>
        {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <CreditCard className="mr-2 h-4 w-4" />}
        Pay with {label}
      </Button>
    </div>
  )
}

function PaymentActions({
  amountLabel,
  processing,
  disabled,
  onCancel,
  cancelLabel = "Cancel",
}: {
  amountLabel: string
  processing: boolean
  disabled: boolean
  onCancel?: () => void
  cancelLabel?: string
}) {
  return (
    <div className={onCancel ? "flex flex-col gap-3 sm:flex-row" : undefined}>
      {onCancel ? (
        <Button type="button" variant="outline" onClick={onCancel} disabled={processing} className="flex-1">
          {cancelLabel}
        </Button>
      ) : null}
      <Button type="submit" disabled={disabled} className="h-12 flex-1 text-base">
        {processing ? (
          <>
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            Processing…
          </>
        ) : (
          <>
            <Lock className="mr-2 h-4 w-4" />
            Pay {amountLabel}
          </>
        )}
      </Button>
    </div>
  )
}

function StripePaymentForm({
  session,
  amountLabel,
  savedPaymentMethod,
  summary,
  onCancel,
  cancelLabel,
  onConfirm,
  chargeSavedPaymentMethod,
}: Omit<ProviderPaymentCheckoutProps, "session"> & { session: StripePaymentSession }) {
  const stripe = useStripe()
  const elements = useElements()
  const [processing, setProcessing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const completedRef = useRef(false)

  const complete = useCallback(
    async (providerPaymentId: string) => {
      if (completedRef.current) return
      completedRef.current = true
      try {
        await onConfirm({ provider: "STRIPE", providerPaymentId, paymentId: session.paymentId })
      } catch (caught) {
        completedRef.current = false
        setError(caught instanceof Error ? caught.message : "Failed to complete payment")
        setProcessing(false)
      }
    },
    [onConfirm, session.paymentId]
  )

  const confirmStripe = useCallback(async () => {
    if (!stripe || !elements || processing || completedRef.current) return
    setProcessing(true)
    setError(null)
    const { error: submitError } = await elements.submit()
    if (submitError) {
      setError(submitError.message || "Payment details are incomplete")
      setProcessing(false)
      return
    }
    const { error: confirmError, paymentIntent } = await stripe.confirmPayment({ elements, redirect: "if_required" })
    if (confirmError) {
      setError(confirmError.message || "Payment failed")
      setProcessing(false)
      return
    }
    if (paymentIntent?.status === "succeeded") {
      await complete(paymentIntent.id)
      return
    }
    setError("Your payment is still processing. Please wait before trying again.")
    setProcessing(false)
  }, [complete, elements, processing, stripe])

  async function handleSavedCard() {
    if (!chargeSavedPaymentMethod || processing || completedRef.current) return
    setProcessing(true)
    setError(null)
    try {
      const reference = await chargeSavedPaymentMethod()
      await complete(reference.providerPaymentId)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Saved card payment failed")
      setProcessing(false)
    }
  }

  return (
    <div>
      {summary}
      <SavedCardButton savedPaymentMethod={savedPaymentMethod} disabled={processing} loading={processing} onClick={chargeSavedPaymentMethod ? handleSavedCard : undefined} />
      <div className="mb-4">
        <ExpressCheckoutElement onConfirm={confirmStripe} />
      </div>
      <div className="relative mb-4">
        <div className="absolute inset-0 flex items-center"><div className="w-full border-t border-gray-200" /></div>
        <div className="relative flex justify-center text-sm"><span className="bg-white px-3 text-gray-500">Or pay with card</span></div>
      </div>
      <form onSubmit={(event) => { event.preventDefault(); void confirmStripe() }}>
        <div className="mb-4"><PaymentElement options={{ layout: "tabs" }} /></div>
        <ErrorNotice message={error} />
        <PaymentActions amountLabel={amountLabel} processing={processing} disabled={!stripe || !elements || processing} onCancel={onCancel} cancelLabel={cancelLabel} />
        <div className="mt-3 flex items-center justify-center gap-2 text-xs text-gray-400"><Lock className="h-3 w-3" /><span>Secure payment</span></div>
      </form>
    </div>
  )
}

function StripeCheckout(props: Omit<ProviderPaymentCheckoutProps, "session"> & { session: StripePaymentSession }) {
  const { session, primaryColor = "#7c3aed" } = props
  const stripePromise = useMemo(
    () => loadStripe(session.publishableKey, session.connectedAccountId ? { stripeAccount: session.connectedAccountId } : undefined),
    [session.connectedAccountId, session.publishableKey]
  )
  return (
    <Elements
      key={`${session.publishableKey}:${session.connectedAccountId || "direct"}:${session.clientSecret}`}
      stripe={stripePromise}
      options={{ clientSecret: session.clientSecret, appearance: { theme: "stripe", variables: { colorPrimary: primaryColor, borderRadius: "8px" } } }}
    >
      <StripePaymentForm {...props} />
    </Elements>
  )
}

function RyftCheckoutForm({
  session,
  amountLabel,
  summary,
  onCancel,
  cancelLabel,
  onConfirm,
  merchantName,
  merchantCountryCode,
  requirePaymentMethodStorage,
  storageConsentAccepted,
  onStorageConsentChange,
}: RyftCheckoutProps & {
  requirePaymentMethodStorage: boolean
  storageConsentAccepted: boolean
  onStorageConsentChange: (accepted: boolean) => void
}) {
  const cardFormRef = useRef<RyftCardFormInstance>(null)
  const completedRef = useRef(false)
  const mountedRef = useRef(true)
  const reconciliationRunningRef = useRef(false)
  const resultKeysRef = useRef(new Set<string>())
  const [ready, setReady] = useState(false)
  const [valid, setValid] = useState(false)
  const [processing, setProcessing] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => () => {
    mountedRef.current = false
  }, [])

  const reconcileProcessing = useCallback(async () => {
    if (reconciliationRunningRef.current) return
    reconciliationRunningRef.current = true
    completedRef.current = true
    let lastMessage = "Your payment is still being reconciled."

    // Approved/Processing can be followed by Captured asynchronously. Poll the
    // server-side confirmation path for a bounded 90 seconds; every attempt is
    // idempotent and re-verifies the exact provider session, amount and owner.
    for (let attempt = 0; attempt < 45; attempt += 1) {
      await new Promise((resolve) => window.setTimeout(resolve, 2_000))
      if (!mountedRef.current) return
      try {
        await onConfirm({
          provider: "RYFT",
          providerPaymentId: session.paymentSessionId,
          paymentId: session.paymentId,
        })
        return
      } catch (caught) {
        lastMessage = caught instanceof Error ? caught.message : lastMessage
        if (!/not captured|processing|pending|reconcil/i.test(lastMessage)) {
          if (mountedRef.current) {
            setError(lastMessage)
            setProcessing(true)
          }
          return
        }
      }
    }

    if (mountedRef.current) {
      setError(
        `${lastMessage} It is safe to close this page; your account will update from the provider webhook. Do not pay again.`,
      )
      setProcessing(true)
    }
  }, [onConfirm, session.paymentId, session.paymentSessionId])

  const handleComponentError = useCallback((event: RyftErrorEvent) => {
    const disposition = classifyRyftPaymentStatus(event.status)
    if (disposition === "SUCCEEDED") {
      setError("Payment received. Confirming your purchase…")
      setProcessing(true)
      return
    }
    if (disposition === "PROCESSING" || disposition === "ACTION_REQUIRED") {
      setError(
        disposition === "PROCESSING"
          ? "Your payment is processing. Do not retry or close this page."
          : "Additional card verification is required. Complete the verification window to continue."
      )
      setProcessing(true)
      if (disposition === "PROCESSING") void reconcileProcessing()
      return
    }
    setError(event.message)
    setProcessing(false)
  }, [reconcileProcessing])

  const complete = useCallback(async () => {
    if (completedRef.current) return
    completedRef.current = true
    try {
      await onConfirm({ provider: "RYFT", providerPaymentId: session.paymentSessionId, paymentId: session.paymentId })
    } catch (caught) {
      completedRef.current = false
      setError(caught instanceof Error ? caught.message : "Failed to complete payment")
      setProcessing(false)
    }
  }, [onConfirm, session.paymentId, session.paymentSessionId])

  const handleAttemptResult = useCallback(
    async (result: RyftPaymentAttemptResponse) => {
      if (result.type === "action-required") {
        setError("Additional card verification is required. Complete the verification window to continue.")
        setProcessing(true)
        return
      }

      const paymentSessionId = result.paymentSession.id || session.paymentSessionId
      const status = result.paymentSession.status
      const resultKey = `${paymentSessionId}:${status || "unknown"}`
      if (resultKeysRef.current.has(resultKey)) return
      resultKeysRef.current.add(resultKey)

      switch (classifyRyftPaymentStatus(status)) {
        case "SUCCEEDED":
          await complete()
          return
        case "PROCESSING":
          setError("Your payment is processing. Do not retry or close this page; confirmation will update shortly.")
          setProcessing(true)
          void reconcileProcessing()
          return
        case "ACTION_REQUIRED":
          setError("Card verification is still required. Complete the verification prompt to continue.")
          setProcessing(true)
          return
        case "RETRYABLE":
          setError(result.userFacingErrorMessage || "The payment was not completed. Check your details and try again.")
          setProcessing(false)
          return
        case "FAILED":
          setError(result.userFacingErrorMessage || "Payment failed. Use another card or contact your bank.")
          setProcessing(false)
      }
    },
    [complete, reconcileProcessing, session.paymentSessionId]
  )

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (requirePaymentMethodStorage && !storageConsentAccepted) {
      setError(REQUIRED_STORAGE_CONSENT_ERROR)
      return
    }
    if (!cardFormRef.current || !valid || processing || completedRef.current) return
    setProcessing(true)
    setError(null)
    try {
      const result = await cardFormRef.current.attemptPayment()
      await handleAttemptResult(result)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Payment could not be submitted")
      setProcessing(false)
    }
  }

  const resolvedMerchantName = session.merchantName || merchantName || "the studio"
  const storageBlocked = requirePaymentMethodStorage && !storageConsentAccepted

  return (
    <div>
      {summary}
      {requirePaymentMethodStorage ? (
        <div className="mb-4 rounded-lg border border-violet-200 bg-violet-50 p-4 text-sm text-gray-800">
          <label className="flex cursor-pointer items-start gap-3">
            <input
              type="checkbox"
              required
              checked={storageConsentAccepted}
              onChange={(event) => {
                const accepted = event.target.checked
                onStorageConsentChange(accepted)
                if (accepted) {
                  setError((current) => current === REQUIRED_STORAGE_CONSENT_ERROR ? null : current)
                }
              }}
              aria-describedby="ryft-required-storage-consent-copy"
              className="mt-1 h-4 w-4 shrink-0 rounded border-gray-300 text-violet-600 focus:ring-violet-500"
            />
            <span>
              <span className="block font-semibold text-gray-900">Required card-on-file consent</span>
              <span id="ryft-required-storage-consent-copy" className="mt-1 block leading-5">
                I authorise {resolvedMerchantName} to securely store and use this card for future recurring or
                auto-renew payments under this plan. Future charges continue until I
                cancel under the plan terms. Ryft securely processes the card details.
              </span>
            </span>
          </label>
          <p className="mt-3 border-t border-violet-200 pt-3 text-xs text-gray-600">
            A reusable card is required for this plan, so digital wallets are unavailable for this payment.
          </p>
        </div>
      ) : null}
      {!requirePaymentMethodStorage ? (
        <>
          <div className={`mb-4 grid gap-3 sm:grid-cols-2 ${processing ? "pointer-events-none opacity-60" : ""}`} aria-disabled={processing}>
            <ApplePay
              merchantName={session.merchantName || merchantName || "Current"}
              merchantCountryCode={session.merchantCountryCode || merchantCountryCode || "GB"}
              onPaymentSessionResult={(event) => { void handleAttemptResult(event.result) }}
              onError={handleComponentError}
            />
            <GooglePay
              merchantName={session.merchantName || merchantName || "Current"}
              merchantCountryCode={session.merchantCountryCode || merchantCountryCode || "GB"}
              displayConfig={{ googlePayButtonType: "pay", googlePayButtonSizeMode: "fill" }}
              onPaymentSessionResult={(event) => { void handleAttemptResult(event.result) }}
              onError={handleComponentError}
            />
          </div>
          <div className="relative mb-4">
            <div className="absolute inset-0 flex items-center"><div className="w-full border-t border-gray-200" /></div>
            <div className="relative flex justify-center text-sm"><span className="bg-white px-3 text-gray-500">Or pay with card</span></div>
          </div>
        </>
      ) : null}
      <form onSubmit={submit}>
        <div className="mb-4">
          <CardForm
            ref={cardFormRef}
            paymentFieldConfig={{ collectNameOnCard: true }}
            displayConfig={{ fieldLayout: "separated", showInputIcons: true, validationMessageDisplayMode: "onSubmit" }}
            validationMode="onChange"
            text={requirePaymentMethodStorage ? {
              setupCardConfirmation: "Your card will be stored securely for future auto-renew payments.",
              setupCardRecurringConfirmation: "Your card will be stored securely for future plan payments.",
            } : undefined}
            onReady={() => setReady(true)}
            onValidationChange={(event) => setValid(event.isValid)}
            onError={handleComponentError}
          />
        </div>
        <ErrorNotice message={error} />
        <PaymentActions amountLabel={amountLabel} processing={processing} disabled={!ready || !valid || processing || storageBlocked} onCancel={onCancel} cancelLabel={cancelLabel} />
        <div className="mt-3 flex items-center justify-center gap-2 text-xs text-gray-400"><Lock className="h-3 w-3" /><span>Secure payment powered by Ryft</span></div>
      </form>
    </div>
  )
}

function RyftCheckout(props: RyftCheckoutProps) {
  const { session, primaryColor = "#7c3aed", onConfirm } = props
  const paymentType = session.paymentType
  const storageConsentRequired = paymentType !== "Standard"
  const [providerError, setProviderError] = useState<string | null>(null)
  const [storageConsentAccepted, setStorageConsentAccepted] = useState(!storageConsentRequired)
  const confirmationLockRef = useRef<{ sessionId: string; promise: Promise<void> } | null>(null)

  useEffect(() => {
    setStorageConsentAccepted(!storageConsentRequired)
  }, [paymentType, session.paymentSessionId, storageConsentRequired])

  const updateStorageConsent = useCallback((accepted: boolean) => {
    setStorageConsentAccepted(accepted)
    if (accepted) setProviderError(null)
  }, [])

  const handleBeforePaymentAttempt = useCallback(() => {
    if (storageConsentRequired && !storageConsentAccepted) {
      setProviderError(REQUIRED_STORAGE_CONSENT_ERROR)
      return { type: "error" as const }
    }
    return { type: "success" as const }
  }, [storageConsentAccepted, storageConsentRequired])

  const confirmOnce = useCallback(
    (reference: ProviderPaymentReference) => {
      const existing = confirmationLockRef.current
      if (existing?.sessionId === session.paymentSessionId) return existing.promise

      const promise = onConfirm(reference).catch((error) => {
        if (confirmationLockRef.current?.promise === promise) {
          confirmationLockRef.current = null
        }
        throw error
      })
      confirmationLockRef.current = { sessionId: session.paymentSessionId, promise }
      return promise
    },
    [onConfirm, session.paymentSessionId]
  )

  const confirmProviderSession = useCallback(() => {
    void confirmOnce({
      provider: "RYFT",
      providerPaymentId: session.paymentSessionId,
      paymentId: session.paymentId,
    }).catch((error) => {
      setProviderError(error instanceof Error ? error.message : "Failed to complete payment")
    })
  }, [confirmOnce, session.paymentId, session.paymentSessionId])

  const handleProviderResult = useCallback(
    (event: RyftPaymentSessionResultEvent) => {
      if (event.result.type === "action-required") {
        setProviderError("Additional card verification is required. Complete the verification window to continue.")
        return
      }
      const disposition = classifyRyftPaymentStatus(event.result.paymentSession.status)
      if (disposition === "SUCCEEDED") {
        setProviderError(null)
        confirmProviderSession()
      } else if (disposition === "PROCESSING") {
        setProviderError("Your payment is processing. Do not retry or close this page.")
      }
    },
    [confirmProviderSession]
  )
  const handleProviderError = useCallback(
    (event: RyftErrorEvent) => {
      const disposition = classifyRyftPaymentStatus(event.status)
      if (disposition === "SUCCEEDED") {
        confirmProviderSession()
        return
      }
      setProviderError(
        disposition === "PROCESSING"
          ? "Your payment is processing. Do not retry or close this page."
          : event.message
      )
    },
    [confirmProviderSession]
  )

  return (
    <RyftProvider
      key={`${session.publicKey}:${session.accountId || "main"}:${session.clientSecret}:${paymentType}`}
      publicKey={session.publicKey}
      clientSecret={session.clientSecret}
      accountId={session.accountId || undefined}
      manuallyHandleActions={false}
      paymentType={paymentType}
      beforePaymentAttempt={handleBeforePaymentAttempt}
      theme={{ indicatorColor: primaryColor, baseBorderRadius: 8 }}
      onPaymentSessionResult={handleProviderResult}
      onError={handleProviderError}
    >
      <ErrorNotice message={providerError} />
      <RyftCheckoutForm
        {...props}
        onConfirm={confirmOnce}
        requirePaymentMethodStorage={storageConsentRequired}
        storageConsentAccepted={storageConsentAccepted}
        onStorageConsentChange={updateStorageConsent}
      />
    </RyftProvider>
  )
}

export function ProviderPaymentCheckout(props: ProviderPaymentCheckoutProps) {
  if (props.session.provider === "RYFT") {
    // A normal Ryft checkout already owns a live Standard Payment Session.
    // Saved-card MIT charging requires a separate Unscheduled session, so do
    // not expose an action that could race the still-chargeable card form.
    return (
      <RyftCheckout
        session={props.session}
        amountLabel={props.amountLabel}
        primaryColor={props.primaryColor}
        merchantName={props.merchantName}
        merchantCountryCode={props.merchantCountryCode}
        summary={props.summary}
        cancelLabel={props.cancelLabel}
        onCancel={props.onCancel}
        onConfirm={props.onConfirm}
      />
    )
  }
  return <StripeCheckout {...props} session={props.session} />
}
