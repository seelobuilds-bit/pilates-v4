"use client"

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import { loadStripe } from "@stripe/stripe-js"
import {
  Elements,
  ExpressCheckoutElement,
  PaymentElement,
  useElements,
  useStripe,
} from "@stripe/react-stripe-js"
import RevolutCheckout, {
  type RevolutCheckoutCardField,
} from "@revolut/checkout"
import { AlertCircle, Loader2, Lock } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { checkoutCallUrl, sumupApplePayPlacement } from "@/lib/payments/sumup-payment-host"

type RevolutCardSubmit = NonNullable<
  Parameters<RevolutCheckoutCardField["submit"]>[0]
>
type RevolutCountryCode = NonNullable<
  RevolutCardSubmit["billingAddress"]
>["countryCode"]
type RevolutPaymentsModule = Awaited<ReturnType<typeof RevolutCheckout.payments>>
type RevolutPaymentRequest = ReturnType<RevolutPaymentsModule["paymentRequest"]>

export type ProviderCheckoutPurpose =
  | "BOOKING"
  | "CREDIT_PURCHASE"
  | "GIFT_CREDIT_PURCHASE"
  | "VAULT_PLAN_ACCESS"
  | "VAULT_COURSE"
  | "STORE_ORDER"
  | "MEMBERSHIP_PAYMENT_METHOD_UPDATE"
  | "MEMBERSHIP_ARRANGEMENT"
  | "MANUAL_CUSTOMER_ACTION"

type HostedPresentation = {
  kind: "HOSTED_REDIRECT"
  url: string
  expiresAt?: string | null
}

export type EmbeddedPresentation = {
  kind: "EMBEDDED_WEB"
  sdk: "STRIPE" | "SUMUP" | "SQUARE" | "REVOLUT" | "MOLLIE" | "PAYPAL"
  clientSecret: string
  publicKey: string
  sessionId: string
  providerConfig?: Record<string, unknown>
  fallback: HostedPresentation | null
}

export type ProviderCheckoutEnvelope = {
  version?: 1
  checkoutId?: string
  provider?: string
  purpose: ProviderCheckoutPurpose
  status:
    | "REQUIRES_ACTION"
    | "PROCESSING"
    | "SUCCEEDED"
    | "FAILED"
    | "CANCELED"
    | "MANUAL_REVIEW"
  amount?: { minor: number; currency: string } | null
  presentation: HostedPresentation | EmbeddedPresentation | null
  presentUrl?: string
  // SumUp only, when its own payment address is set up: the same payment page
  // there, where Apple Pay works. See src/lib/payments/sumup-payment-host.ts.
  walletHandoffUrl?: string
  statusUrl: string
  completeUrl: string
  abandonUrl: string
  cancelUrl?: string | null
  savedPaymentMethods?: ReadonlyArray<{
    id: string
    type: string
    brand: string | null
    last4: string | null
    expiryMonth: number | null
    expiryYear: number | null
    isDefault: boolean
  }>
}

function errorMessage(value: unknown, fallback: string) {
  return value instanceof Error && value.message ? value.message : fallback
}

class CheckoutTerminalFailure extends Error {
  constructor(message: string) {
    super(message)
    this.name = "CheckoutTerminalFailure"
  }
}

function currencyDecimals(currency: string) {
  const normalized = currency.toUpperCase()
  if (["BIF", "CLP", "DJF", "GNF", "JPY", "KMF", "KRW", "PYG", "RWF", "UGX", "VND", "VUV", "XAF", "XOF", "XPF"].includes(normalized)) return 0
  if (["BHD", "IQD", "JOD", "KWD", "LYD", "OMR", "TND"].includes(normalized)) return 3
  return 2
}

function decimalAmount(amountMinor: number, currency: string) {
  const decimals = currencyDecimals(currency)
  if (!decimals) return String(amountMinor)
  const divisor = 10 ** decimals
  return `${Math.floor(amountMinor / divisor)}.${String(amountMinor % divisor).padStart(decimals, "0")}`
}

function formattedAmount(checkout: ProviderCheckoutEnvelope) {
  const amount = checkout.amount
  if (!amount) return ""
  const decimals = currencyDecimals(amount.currency)
  return new Intl.NumberFormat("en", {
    style: "currency",
    currency: amount.currency.toUpperCase(),
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(amount.minor / 10 ** decimals)
}

function providerDisplayName(provider: EmbeddedPresentation["sdk"]) {
  if (provider === "PAYPAL") return "PayPal"
  if (provider === "SUMUP") return "SumUp"
  return provider.charAt(0) + provider.slice(1).toLowerCase()
}

// Set once from the first checkout this page shows. Only SumUp checkouts with
// the payment address switched on carry it; otherwise calls are unchanged.
let pageWalletHandoffUrl: string | null = null

function callUrl(url: string) {
  if (typeof window === "undefined") return url
  return checkoutCallUrl({
    url,
    walletHandoffUrl: pageWalletHandoffUrl,
    pageOrigin: window.location.origin,
  })
}

async function readJson(response: Response) {
  return response.json().catch(() => ({})) as Promise<Record<string, unknown>>
}

export async function abandonProviderCheckout(
  checkout: ProviderCheckoutEnvelope
) {
  if (!checkout.abandonUrl) {
    throw new Error("This checkout cannot be closed safely. Refresh before starting another payment.")
  }
  const response = await fetch(callUrl(checkout.abandonUrl), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    cache: "no-store",
  })
  const body = await readJson(response)
  const current = body.checkout as ProviderCheckoutEnvelope | undefined
  if (!response.ok || !current) {
    throw new Error(String(body.error || "The checkout could not be closed safely."))
  }
  if (current.status !== "CANCELED") {
    throw new Error(
      current.status === "SUCCEEDED"
        ? "This payment has already completed. Please wait while it is confirmed."
        : current.status === "MANUAL_REVIEW" || current.status === "PROCESSING"
          ? "This payment may still be processing. Do not start another payment yet."
          : "This checkout is already closed. Refresh before trying again."
    )
  }
  return current
}

async function switchProviderCheckoutToHosted(
  checkout: ProviderCheckoutEnvelope
) {
  if (!checkout.abandonUrl) {
    throw new Error("This checkout cannot safely open the processor payment page.")
  }
  const response = await fetch(callUrl(checkout.abandonUrl), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ presentation: "HOSTED_REDIRECT" }),
    cache: "no-store",
  })
  const body = await readJson(response)
  const current = body.checkout as ProviderCheckoutEnvelope | undefined
  if (
    !response.ok ||
    !current ||
    current.status !== "REQUIRES_ACTION" ||
    current.presentation?.kind !== "HOSTED_REDIRECT"
  ) {
    throw new Error(String(body.error || "The processor payment page could not be opened safely."))
  }
  window.location.assign(current.presentation.url)
}

async function followCheckout(checkout: ProviderCheckoutEnvelope) {
  let current = checkout
  for (let attempt = 0; attempt < 15; attempt += 1) {
    if (current.presentation?.kind === "HOSTED_REDIRECT") {
      window.location.assign(current.presentation.url)
      return
    }
    if (current.status === "SUCCEEDED") {
      window.location.assign(current.completeUrl)
      return
    }
    if (["FAILED", "CANCELED"].includes(current.status)) {
      throw new CheckoutTerminalFailure(
        "The card payment was not completed. Start a new payment to try another card."
      )
    }
    if (current.status === "MANUAL_REVIEW") {
      throw new Error("The payment needs to be checked by the studio. Do not pay again.")
    }
    await new Promise((resolve) => window.setTimeout(resolve, 1200))
    const response = await fetch(callUrl(current.statusUrl), { cache: "no-store" })
    const body = await readJson(response)
    if (!response.ok || !body.checkout) {
      throw new Error(String(body.error || "Payment status could not be confirmed."))
    }
    current = body.checkout as ProviderCheckoutEnvelope
  }
  window.location.assign(current.completeUrl)
}

async function confirmCheckout(
  checkout: ProviderCheckoutEnvelope,
  providerConfirmationToken?: string
) {
  const response = await fetch(callUrl(checkout.completeUrl), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...(providerConfirmationToken ? { providerConfirmationToken } : {}),
    }),
  })
  const body = await readJson(response)
  if (!response.ok || !body.checkout) {
    throw new Error(String(body.error || "The processor could not confirm this payment."))
  }
  await followCheckout(body.checkout as ProviderCheckoutEnvelope)
}

async function confirmSavedPaymentMethod(
  checkout: ProviderCheckoutEnvelope,
  savedPaymentMethodId: string
) {
  const response = await fetch(callUrl(checkout.completeUrl), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ savedPaymentMethodId }),
    cache: "no-store",
  })
  const body = await readJson(response)
  const current = body.checkout as ProviderCheckoutEnvelope | undefined
  if (response.ok && current) {
    await followCheckout(current)
    return
  }
  if (String(body.code || "") === "CHECKOUT_PROVIDER_OUTCOME_UNKNOWN") {
    const recoveryDelaysMs = [2_000, 4_000, 8_000] as const
    let recoveryMessage = String(
      body.error || "The saved-card payment status is still being checked."
    )
    for (const delayMs of recoveryDelaysMs) {
      await new Promise((resolve) => window.setTimeout(resolve, delayMs))
      const recoveryResponse = await fetch(callUrl(checkout.completeUrl), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ recoverSavedPayment: true }),
        cache: "no-store",
      })
      const recoveryBody = await readJson(recoveryResponse)
      const recovered = recoveryBody.checkout as ProviderCheckoutEnvelope | undefined
      if (recoveryResponse.ok && recovered) {
        await followCheckout(recovered)
        return
      }
      recoveryMessage = String(
        recoveryBody.error || "The saved-card payment status is still being checked."
      )
      if (
        String(recoveryBody.code || "") !==
        "CHECKOUT_PROVIDER_OUTCOME_UNKNOWN"
      ) {
        throw new Error(recoveryMessage)
      }
    }
    throw new Error(
      `${recoveryMessage} Please wait before trying anything else.`
    )
  }
  if (!response.ok || !current) {
    throw new Error(String(body.error || "The saved card could not be used."))
  }
}

type CheckoutFormProps = {
  checkout: ProviderCheckoutEnvelope
  presentation: EmbeddedPresentation
  onError(message: string): void
  setProcessing(value: boolean): void
  processing: boolean
  onTerminalFailure(): void
}

function reportFormError(
  props: CheckoutFormProps,
  error: unknown,
  fallback: string
) {
  props.setProcessing(false)
  if (error instanceof CheckoutTerminalFailure) {
    props.onTerminalFailure()
  }
  props.onError(errorMessage(error, fallback))
}

function StripeForm(props: CheckoutFormProps) {
  const stripe = useStripe()
  const elements = useElements()
  const savingCustomerCard =
    props.presentation.providerConfig?.savePaymentMethodFor === "customer"

  const submit = async () => {
    if (!stripe || !elements) return
    props.setProcessing(true)
    props.onError("")
    try {
      const result = await stripe.confirmPayment({
        elements,
        confirmParams: { return_url: props.checkout.completeUrl },
        redirect: "if_required",
      })
      if (result.error) {
        throw new Error(result.error.message || "Stripe could not process this card.")
      }
      await confirmCheckout(props.checkout)
    } catch (error) {
      reportFormError(props, error, "Stripe could not process this card.")
    }
  }

  return <div className="space-y-4">
    {!savingCustomerCard ? (
      <ExpressCheckoutElement
        onConfirm={() => void submit()}
        options={{ layout: { maxColumns: 2, maxRows: 1 } }}
      />
    ) : null}
    <PaymentElement options={{ layout: "tabs" }} />
    <Button
      type="button"
      className="w-full"
      disabled={!stripe || !elements || props.processing}
      onClick={() => void submit()}
    >
      {props.processing && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
      Pay {formattedAmount(props.checkout)}
    </Button>
  </div>
}

function StripeCheckout(props: CheckoutFormProps) {
  const stripe = useMemo(
    () => loadStripe(props.presentation.publicKey),
    [props.presentation.publicKey]
  )
  return <Elements
    stripe={stripe}
    options={{
      clientSecret: props.presentation.clientSecret,
      ...(typeof props.presentation.providerConfig?.customerSessionClientSecret === "string"
        ? {
            customerSessionClientSecret:
              props.presentation.providerConfig.customerSessionClientSecret,
          }
        : {}),
      appearance: {
        theme: "stripe",
        variables: { borderRadius: "8px" },
      },
    }}
  >
    <StripeForm {...props} />
  </Elements>
}

type BillingDetails = {
  name: string
  email: string
  country: string
  postcode: string
  city: string
  street: string
}

function useBillingDetails(presentation: EmbeddedPresentation) {
  return useState<BillingDetails>({
    name: typeof presentation.providerConfig?.customerName === "string"
      ? presentation.providerConfig.customerName
      : "",
    email: typeof presentation.providerConfig?.customerEmail === "string"
      ? presentation.providerConfig.customerEmail
      : "",
    country: "",
    postcode: "",
    city: "",
    street: "",
  })
}

function BillingFields({
  value,
  onChange,
  addressRequired,
}: {
  value: BillingDetails
  onChange(value: BillingDetails): void
  addressRequired: boolean
}) {
  const id = useId()
  const field = (key: keyof BillingDetails, next: string) =>
    onChange({ ...value, [key]: next })
  return <div className="grid gap-3 sm:grid-cols-2">
    <div className="space-y-1 sm:col-span-2">
      <Label htmlFor={`${id}-name`}>Name on card</Label>
      <Input id={`${id}-name`} required value={value.name} onChange={(event) => field("name", event.target.value)} autoComplete="cc-name" />
    </div>
    <div className="space-y-1 sm:col-span-2">
      <Label htmlFor={`${id}-email`}>Email</Label>
      <Input id={`${id}-email`} required type="email" value={value.email} onChange={(event) => field("email", event.target.value)} autoComplete="email" />
    </div>
    {addressRequired ? <>
      <div className="space-y-1">
        <Label htmlFor={`${id}-country`}>Country code</Label>
        <Input id={`${id}-country`} required value={value.country} onChange={(event) => field("country", event.target.value.toUpperCase().slice(0, 2))} placeholder="IE" autoComplete="country" maxLength={2} />
      </div>
      <div className="space-y-1">
        <Label htmlFor={`${id}-postcode`}>Postcode</Label>
        <Input id={`${id}-postcode`} required value={value.postcode} onChange={(event) => field("postcode", event.target.value)} autoComplete="postal-code" />
      </div>
      <div className="space-y-1">
        <Label htmlFor={`${id}-city`}>City</Label>
        <Input id={`${id}-city`} required value={value.city} onChange={(event) => field("city", event.target.value)} autoComplete="address-level2" />
      </div>
      <div className="space-y-1">
        <Label htmlFor={`${id}-street`}>Billing street</Label>
        <Input id={`${id}-street`} required value={value.street} onChange={(event) => field("street", event.target.value)} autoComplete="address-line1" />
      </div>
    </> : null}
  </div>
}

function billingIsValid(value: BillingDetails, addressRequired: boolean) {
  return Boolean(
    value.name.trim() &&
    /^\S+@\S+\.\S+$/.test(value.email.trim()) &&
    (!addressRequired || (
      /^[A-Z]{2}$/.test(value.country.trim().toUpperCase()) &&
      value.postcode.trim() &&
      value.city.trim() &&
      value.street.trim()
    ))
  )
}

function RevolutCardCheckout(props: CheckoutFormProps) {
  const mountRef = useRef<HTMLDivElement>(null)
  const walletMountRef = useRef<HTMLDivElement>(null)
  const revolutPayMountRef = useRef<HTMLDivElement>(null)
  const cardRef = useRef<RevolutCheckoutCardField | null>(null)
  const walletRef = useRef<RevolutPaymentRequest | null>(null)
  const paymentsModuleRef = useRef<RevolutPaymentsModule | null>(null)
  const [ready, setReady] = useState(false)
  const [billing, setBilling] = useBillingDetails(props.presentation)
  const mode = props.presentation.providerConfig?.environment === "SANDBOX"
    ? "sandbox"
    : "prod"
  const savingCustomerCard =
    props.presentation.providerConfig?.savePaymentMethodFor === "customer"

  useEffect(() => {
    let active = true
    let destroy: (() => void) | null = null
    void RevolutCheckout(props.presentation.clientSecret, mode).then((instance) => {
      destroy = () => instance.destroy()
      if (!active || !mountRef.current) return
      const card = instance.createCardField({
        target: mountRef.current,
        onSuccess: () => {
          void confirmCheckout(props.checkout).catch((error) => {
            reportFormError(props, error, "Revolut could not confirm this payment.")
          })
        },
        onError: (error) => {
          props.setProcessing(false)
          props.onError(errorMessage(error, "Revolut declined this card."))
        },
        onCancel: () => {
          props.setProcessing(false)
          props.onError("The Revolut card authorisation was cancelled.")
        },
      })
      cardRef.current = card
      setReady(true)
    }).catch((error) => {
      if (active) {
        props.onError(errorMessage(error, "Revolut's secure card form could not be loaded."))
      }
    })
    return () => {
      active = false
      cardRef.current?.destroy()
      cardRef.current = null
      destroy?.()
    }
  }, [mode, props.checkout, props.onError, props.presentation.clientSecret, props.setProcessing])

  useEffect(() => {
    const publicToken = props.presentation.publicKey.trim()
    const amount = props.checkout.amount
    const walletAllowed =
      props.checkout.purpose !== "MEMBERSHIP_PAYMENT_METHOD_UPDATE" &&
      !savingCustomerCard &&
      /^pk_[A-Za-z0-9_-]+$/.test(publicToken) &&
      Boolean(amount) &&
      walletMountRef.current &&
      revolutPayMountRef.current
    if (!walletAllowed || !amount) return

    let active = true
    const paymentSucceeded = () => {
      if (!active) return
      props.setProcessing(true)
      props.onError("")
      void confirmCheckout(props.checkout).catch((error) => {
        reportFormError(props, error, "Revolut could not confirm this payment.")
      })
    }
    const paymentFailed = (error: unknown) => {
      if (!active) return
      props.setProcessing(false)
      props.onError(errorMessage(error, "Revolut could not process this wallet payment."))
    }
    const paymentCanceled = () => {
      if (!active) return
      props.setProcessing(false)
      props.onError("The Revolut wallet payment was cancelled.")
    }

    void RevolutCheckout.payments({
      publicToken,
      locale: "en",
      mode,
    }).then(async (payments) => {
      if (!active || !walletMountRef.current || !revolutPayMountRef.current) {
        payments.destroy()
        return
      }
      paymentsModuleRef.current = payments

      const wallet = payments.paymentRequest(walletMountRef.current, {
        amount: amount.minor,
        currency: amount.currency.toUpperCase(),
        preferredPaymentMethod: ["applePay", "googlePay"],
        createOrder: async () => {
          props.setProcessing(true)
          props.onError("")
          return { publicId: props.presentation.clientSecret }
        },
        onSuccess: paymentSucceeded,
        onError: paymentFailed,
        onCancel: paymentCanceled,
      })
      walletRef.current = wallet
      const availableMethod = await wallet.canMakePayment()
      if (!active) return
      if (availableMethod) await wallet.render()
      else {
        wallet.destroy()
        walletRef.current = null
      }

      payments.revolutPay.on("click", () => {
        if (!active) return
        props.setProcessing(true)
        props.onError("")
      })
      payments.revolutPay.on("payment", (event) => {
        if (event.type === "success") paymentSucceeded()
        else if (event.type === "cancel") paymentCanceled()
        else paymentFailed(event.error)
      })
      payments.revolutPay.mount(revolutPayMountRef.current, {
        sessionToken: props.presentation.clientSecret,
        createOrder: async () => {
          props.setProcessing(true)
          props.onError("")
          return { publicId: props.presentation.clientSecret }
        },
        buttonStyle: { action: "pay", radius: "small", size: "large" },
      })
    }).catch(() => {
      // Wallet eligibility and loading must never remove the secure card
      // fallback. Unsupported browsers and sandbox wallets are expected here.
    })

    return () => {
      active = false
      walletRef.current?.destroy()
      walletRef.current = null
      paymentsModuleRef.current?.destroy()
      paymentsModuleRef.current = null
    }
  }, [mode, props.checkout, props.onError, props.presentation.clientSecret, props.presentation.publicKey, props.setProcessing, savingCustomerCard])

  const submit = () => {
    if (!billingIsValid(billing, true)) {
      props.onError("Enter the cardholder name, email and complete billing address.")
      return
    }
    props.setProcessing(true)
    props.onError("")
    cardRef.current?.submit({
      name: billing.name.trim(),
      email: billing.email.trim(),
      ...(props.presentation.providerConfig?.savePaymentMethodFor === "customer"
        ? { savePaymentMethodFor: "customer" as const }
        : props.presentation.providerConfig?.savePaymentMethodFor === "merchant"
          ? { savePaymentMethodFor: "merchant" as const }
          : {}),
      billingAddress: {
        countryCode: billing.country.trim().toUpperCase() as RevolutCountryCode,
        postcode: billing.postcode.trim(),
        city: billing.city.trim(),
        streetLine1: billing.street.trim(),
      },
    })
  }

  return <div className="space-y-4">
    <div ref={revolutPayMountRef} />
    <div ref={walletMountRef} />
    <BillingFields value={billing} onChange={setBilling} addressRequired />
    <div ref={mountRef} className="min-h-12" />
    <Button type="button" className="w-full" disabled={!ready || props.processing} onClick={submit}>
      {props.processing && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
      Pay {formattedAmount(props.checkout)}
    </Button>
  </div>
}

function loadExternalScript(input: {
  source: string
  marker: string
  data?: Record<string, string>
}) {
  return new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[data-current-payment-sdk="${input.marker}"]`
    )
    if (existing) {
      if (existing.dataset.loaded === "true") resolve()
      else {
        existing.addEventListener("load", () => resolve(), { once: true })
        existing.addEventListener("error", () => reject(new Error("Payment form failed to load.")), { once: true })
      }
      return
    }
    const script = document.createElement("script")
    script.src = input.source
    script.async = true
    script.dataset.currentPaymentSdk = input.marker
    for (const [key, value] of Object.entries(input.data || {})) {
      script.dataset[key] = value
    }
    script.addEventListener("load", () => {
      script.dataset.loaded = "true"
      resolve()
    }, { once: true })
    script.addEventListener("error", () => reject(new Error("Payment form failed to load.")), { once: true })
    document.head.appendChild(script)
  })
}

type SquareTokenResult = {
  status?: string
  token?: string
  errors?: unknown
}

type SquareWalletMethod = {
  tokenize(): Promise<SquareTokenResult>
  attach?(target: string): Promise<void>
  destroy?(): Promise<void> | void
}

type SquarePayments = {
  card(): Promise<{
    attach(target: string): Promise<void>
    tokenize(details: Record<string, unknown>): Promise<SquareTokenResult>
    destroy?(): Promise<void> | void
  }>
  paymentRequest(details: Record<string, unknown>): unknown
  applePay(request: unknown): Promise<SquareWalletMethod>
  googlePay(request: unknown): Promise<SquareWalletMethod>
  verifyBuyer(
    token: string,
    details: Record<string, unknown>
  ): Promise<{ token?: string }>
  destroy?(): Promise<void> | void
}

function SquareCardCheckout(props: CheckoutFormProps) {
  const id = useMemo(() => `square-checkout-${props.presentation.sessionId.replace(/[^A-Za-z0-9_-]/g, "")}`, [props.presentation.sessionId])
  const applePayId = `${id}-apple-pay`
  const googlePayId = `${id}-google-pay`
  const cardRef = useRef<{
    attach(target: string): Promise<void>
    tokenize(details: Record<string, unknown>): Promise<SquareTokenResult>
    destroy?(): Promise<void> | void
  } | null>(null)
  const paymentsRef = useRef<SquarePayments | null>(null)
  const applePayRef = useRef<SquareWalletMethod | null>(null)
  const googlePayRef = useRef<SquareWalletMethod | null>(null)
  const [ready, setReady] = useState(false)
  const [applePayReady, setApplePayReady] = useState(false)
  const [googlePayReady, setGooglePayReady] = useState(false)
  const [billing, setBilling] = useBillingDetails(props.presentation)
  const sandbox = props.presentation.providerConfig?.environment === "SANDBOX"
  const locationId = String(props.presentation.providerConfig?.locationId || "")
  const merchantCountry = String(props.presentation.providerConfig?.merchantCountry || "").toUpperCase()
  const configuredAmountMinor = props.presentation.providerConfig?.amountMinor
  const configuredCurrency = String(props.presentation.providerConfig?.currency || "").toUpperCase()
  const checkoutAmount = props.checkout.amount
  const savingCustomerCard =
    props.presentation.providerConfig?.savePaymentMethodFor === "customer"
  const checkoutIdentityMatches = Boolean(
    checkoutAmount &&
    Number.isInteger(configuredAmountMinor) &&
    configuredAmountMinor === checkoutAmount.minor &&
    configuredCurrency === checkoutAmount.currency.toUpperCase()
  )

  useEffect(() => {
    let active = true
    setReady(false)
    setApplePayReady(false)
    setGooglePayReady(false)
    const source = sandbox
      ? "https://sandbox.web.squarecdn.com/v1/square.js"
      : "https://web.squarecdn.com/v1/square.js"
    void loadExternalScript({ source, marker: `square-${sandbox ? "sandbox" : "live"}` }).then(async () => {
      const square = (window as unknown as { Square?: {
        payments(applicationId: string, location: string): Promise<SquarePayments>
      } }).Square
      if (!active) return
      if (!square || !locationId || !checkoutIdentityMatches || !checkoutAmount) {
        throw new Error(
          checkoutIdentityMatches
            ? "Square is not configured for this location."
            : "The payment details changed while Square was loading. Restart this payment."
        )
      }
      const payments = await square.payments(props.presentation.publicKey, locationId)
      paymentsRef.current = payments
      const card = await payments.card()
      await card.attach(`#${id}`)
      if (!active) return void card.destroy?.()
      cardRef.current = card
      setReady(true)

      if (
        !savingCustomerCard &&
        /^[A-Z]{2}$/.test(merchantCountry) &&
        typeof payments.verifyBuyer === "function"
      ) {
        const paymentRequest = payments.paymentRequest({
          countryCode: merchantCountry,
          currencyCode: checkoutAmount.currency.toUpperCase(),
          total: {
            amount: decimalAmount(checkoutAmount.minor, checkoutAmount.currency),
            label: "Total",
          },
        })
        void payments.applePay(paymentRequest).then((applePay) => {
          if (!active) return void applePay.destroy?.()
          applePayRef.current = applePay
          setApplePayReady(true)
        }).catch(() => {
          // Apple Pay is intentionally absent on unsupported browsers/devices.
        })
        void payments.googlePay(paymentRequest).then(async (googlePay) => {
          try {
            await googlePay.attach?.(`#${googlePayId}`)
          } catch {
            await googlePay.destroy?.()
            return
          }
          if (!active) return void googlePay.destroy?.()
          googlePayRef.current = googlePay
          setGooglePayReady(true)
        }).catch(() => {
          // Google Pay eligibility is device, browser, account and region specific.
        })
      }
    }).catch((error) => {
      if (active) {
        props.onError(errorMessage(error, "Square's secure card form could not be loaded."))
      }
    })
    return () => {
      active = false
      const card = cardRef.current
      cardRef.current = null
      const applePay = applePayRef.current
      applePayRef.current = null
      const googlePay = googlePayRef.current
      googlePayRef.current = null
      const payments = paymentsRef.current
      paymentsRef.current = null
      void card?.destroy?.()
      void applePay?.destroy?.()
      void googlePay?.destroy?.()
      void payments?.destroy?.()
    }
  }, [
    checkoutAmount,
    checkoutIdentityMatches,
    googlePayId,
    id,
    locationId,
    merchantCountry,
    props.onError,
    props.presentation.publicKey,
    sandbox,
    savingCustomerCard,
  ])

  const verificationDetails = () => {
    if (!checkoutAmount) throw new Error("The Square payment amount is unavailable.")
    const [givenName = "", ...familyName] = billing.name.trim().split(/\s+/)
    return {
      amount: decimalAmount(checkoutAmount.minor, checkoutAmount.currency),
      currencyCode: checkoutAmount.currency.toUpperCase(),
      intent:
        props.presentation.providerConfig?.savePaymentMethodFor === "customer"
          ? "CHARGE_AND_STORE"
          : "CHARGE",
      customerInitiated: true,
      sellerKeyedIn: false,
      billingContact: {
        givenName,
        familyName: familyName.join(" "),
        email: billing.email.trim(),
        countryCode: billing.country.trim().toUpperCase(),
        postalCode: billing.postcode.trim(),
        city: billing.city.trim(),
        addressLines: [billing.street.trim()],
      },
    }
  }

  const submitWallet = async (
    wallet: SquareWalletMethod | null,
    displayName: "Apple Pay" | "Google Pay"
  ) => {
    if (!wallet || !paymentsRef.current || props.processing) return
    if (!billingIsValid(billing, true) || !checkoutIdentityMatches) {
      props.onError("Enter the cardholder name, email and complete billing address.")
      return
    }
    // Square/Apple require tokenize() to start directly in the user's click
    // handler. Do not put a network call or await before this promise is made.
    const tokenPromise = wallet.tokenize()
    props.setProcessing(true)
    props.onError("")
    try {
      const token = await tokenPromise
      if (token.status !== "OK" || !token.token) {
        throw new Error(`${displayName} could not verify this payment.`)
      }
      const verification = await paymentsRef.current.verifyBuyer(
        token.token,
        verificationDetails()
      )
      if (!verification.token) {
        throw new Error(`${displayName} could not complete buyer verification.`)
      }
      await confirmCheckout(props.checkout, JSON.stringify({
        version: 1,
        sourceId: token.token,
        verificationToken: verification.token,
      }))
    } catch (error) {
      reportFormError(props, error, `Square could not process ${displayName}.`)
    }
  }

  const submit = async () => {
    if (!billingIsValid(billing, true) || !cardRef.current || !checkoutIdentityMatches) {
      props.onError("Enter the cardholder name, email and complete billing address.")
      return
    }
    props.setProcessing(true)
    props.onError("")
    try {
      const token = await cardRef.current.tokenize(verificationDetails())
      if (token.status !== "OK" || !token.token) {
        throw new Error("Square could not verify this card. Check the details and try again.")
      }
      await confirmCheckout(props.checkout, token.token)
    } catch (error) {
      reportFormError(props, error, "Square could not process this card.")
    }
  }

  return <div className="space-y-4">
    <BillingFields value={billing} onChange={setBilling} addressRequired />
    <button
      id={applePayId}
      type="button"
      aria-label="Pay with Apple Pay"
      className={`square-apple-pay-button ${applePayReady ? "" : "hidden"}`}
      disabled={props.processing}
      onClick={() => void submitWallet(applePayRef.current, "Apple Pay")}
    />
    <div
      id={googlePayId}
      className={googlePayReady ? "min-h-12" : "hidden"}
      onClick={() => void submitWallet(googlePayRef.current, "Google Pay")}
    />
    <div id={id} className="min-h-12" />
    <Button type="button" className="w-full" disabled={!ready || props.processing} onClick={() => void submit()}>
      {props.processing && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
      Pay {formattedAmount(props.checkout)}
    </Button>
  </div>
}

function MollieCardCheckout(props: CheckoutFormProps) {
  const id = useMemo(() => `mollie-checkout-${props.presentation.sessionId.replace(/[^A-Za-z0-9_-]/g, "")}`, [props.presentation.sessionId])
  const mollieRef = useRef<{
    createToken(): Promise<{ token?: string; error?: { message?: string } }>
  } | null>(null)
  const componentRef = useRef<{ unmount?(): void } | null>(null)
  const [ready, setReady] = useState(false)

  // Mollie requires its component to be unmounted while its mount target is
  // still in the DOM. A passive effect cleanup runs after React removes that
  // target, which makes Mollie throw when a customer cancels checkout.
  useLayoutEffect(() => {
    let active = true
    void loadExternalScript({ source: "https://js.mollie.com/v1/mollie.js", marker: "mollie-v1" }).then(() => {
      const factory = (window as unknown as { Mollie?: (
        profileId: string,
        options: Record<string, unknown>
      ) => {
        createComponent(type: string): { mount(target: string): void; unmount?(): void }
        createToken(): Promise<{ token?: string; error?: { message?: string } }>
      } }).Mollie
      if (!active) return
      if (!factory) throw new Error("Mollie Components are unavailable.")
      const mollie = factory(props.presentation.publicKey, {
        locale: String(props.presentation.providerConfig?.locale || "en_GB"),
        testmode: props.presentation.providerConfig?.environment === "SANDBOX",
      })
      const card = mollie.createComponent("card")
      card.mount(`#${id}`)
      mollieRef.current = mollie
      componentRef.current = card
      setReady(true)
    }).catch((error) => {
      if (active) {
        props.onError(errorMessage(error, "Mollie's secure card form could not be loaded."))
      }
    })
    return () => {
      active = false
      componentRef.current?.unmount?.()
      componentRef.current = null
      mollieRef.current = null
    }
  }, [id, props.onError, props.presentation.providerConfig, props.presentation.publicKey])

  const submit = async () => {
    if (!mollieRef.current) return
    props.setProcessing(true)
    props.onError("")
    try {
      const result = await mollieRef.current.createToken()
      if (!result.token) {
        throw new Error(result.error?.message || "Mollie could not verify this card.")
      }
      await confirmCheckout(props.checkout, result.token)
    } catch (error) {
      reportFormError(props, error, "Mollie could not process this card.")
    }
  }

  const openHostedPaymentMethods = async () => {
    props.setProcessing(true)
    props.onError("")
    try {
      await switchProviderCheckoutToHosted(props.checkout)
    } catch (error) {
      reportFormError(
        props,
        error,
        "Mollie's Apple Pay and Google Pay checkout could not be opened."
      )
    }
  }

  return <div className="space-y-4">
    <div id={id} className="min-h-40" />
    <Button type="button" className="w-full" disabled={!ready || props.processing} onClick={() => void submit()}>
      {props.processing && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
      Pay {formattedAmount(props.checkout)}
    </Button>
    <Button type="button" variant="outline" className="w-full" disabled={props.processing} onClick={() => void openHostedPaymentMethods()}>
      Apple Pay, Google Pay or another payment method
    </Button>
  </div>
}

type PayPalApplePayConfig = {
  isEligible?: boolean
  countryCode?: string
  merchantCapabilities?: string[]
  supportedNetworks?: string[]
}

type PayPalApplePay = {
  config(): Promise<PayPalApplePayConfig>
  validateMerchant(input: {
    validationUrl: string
    displayName: string
  }): Promise<{ merchantSession: unknown }>
  confirmOrder(input: {
    orderId: string
    token: unknown
    billingContact?: unknown
  }): Promise<{ status?: string }>
}

type PayPalGooglePayConfig = {
  allowedPaymentMethods?: unknown[]
  merchantInfo?: Record<string, unknown>
}

type PayPalGooglePay = {
  config(): Promise<PayPalGooglePayConfig>
  confirmOrder(input: {
    orderId: string
    paymentMethodData: unknown
  }): Promise<{ status?: string }>
  initiatePayerAction(input: { orderId: string }): Promise<unknown>
}

type PayPalBrowserSdk = {
  CardFields(options: Record<string, unknown>): {
    isEligible(): boolean
    NameField(): { render(target: string): Promise<void> }
    NumberField(): { render(target: string): Promise<void> }
    ExpiryField(): { render(target: string): Promise<void> }
    CVVField(): { render(target: string): Promise<void> }
    submit(details?: Record<string, unknown>): Promise<void>
  }
  Buttons?(options: Record<string, unknown>): {
    isEligible(): boolean
    render(target: string): Promise<void>
    close?(): Promise<void>
  }
  Applepay?(): PayPalApplePay
  Googlepay?(): PayPalGooglePay
}

type GooglePaymentsClient = {
  isReadyToPay(input: Record<string, unknown>): Promise<{ result?: boolean }>
  createButton(input: {
    onClick(): void
    allowedPaymentMethods?: unknown[]
  }): HTMLElement
  loadPaymentData(input: Record<string, unknown>): Promise<unknown>
}

type ApplePaySessionInstance = {
  onvalidatemerchant: ((event: { validationURL: string }) => void) | null
  onpaymentauthorized: ((event: {
    payment: { token: unknown; billingContact?: unknown }
  }) => void) | null
  oncancel: (() => void) | null
  completeMerchantValidation(value: unknown): void
  completePayment(status: number): void
  abort(): void
  begin(): void
}

type ApplePaySessionConstructor = {
  new(version: number, request: Record<string, unknown>): ApplePaySessionInstance
  canMakePayments(): boolean
  STATUS_SUCCESS: number
  STATUS_FAILURE: number
}

function PayPalCardCheckout(props: CheckoutFormProps) {
  const suffix = useMemo(() => props.presentation.sessionId.replace(/[^A-Za-z0-9_-]/g, ""), [props.presentation.sessionId])
  const fieldsRef = useRef<{ submit(details?: Record<string, unknown>): Promise<void> } | null>(null)
  const buttonsRef = useRef<{ close?(): Promise<void> } | null>(null)
  const applePayRef = useRef<PayPalApplePay | null>(null)
  const applePayConfigRef = useRef<PayPalApplePayConfig | null>(null)
  const googlePayRef = useRef<PayPalGooglePay | null>(null)
  const googlePayConfigRef = useRef<PayPalGooglePayConfig | null>(null)
  const googlePaymentsRef = useRef<GooglePaymentsClient | null>(null)
  const googleMountRef = useRef<HTMLDivElement | null>(null)
  const processingRef = useRef(props.processing)
  processingRef.current = props.processing
  const [ready, setReady] = useState(false)
  const [applePayReady, setApplePayReady] = useState(false)
  const [billing, setBilling] = useBillingDetails(props.presentation)
  const currency = String(props.presentation.providerConfig?.currency || props.checkout.amount?.currency || "EUR").toUpperCase()
  const configuredAmountMinor = props.presentation.providerConfig?.amountMinor
  const checkoutAmount = props.checkout.amount
  const savingCustomerCard =
    props.presentation.providerConfig?.savePaymentMethodFor === "customer"
  const checkoutIdentityMatches = Boolean(
    checkoutAmount &&
    Number.isInteger(configuredAmountMinor) &&
    configuredAmountMinor === checkoutAmount.minor &&
    currency === checkoutAmount.currency.toUpperCase()
  )

  useEffect(() => {
    let active = true
    setReady(false)
    setApplePayReady(false)
    if (!checkoutIdentityMatches || !checkoutAmount) {
      props.onError("The payment details changed while PayPal was loading. Restart this payment.")
      return () => { active = false }
    }
    const namespace = `currentPayPal${suffix.replace(/[^A-Za-z0-9_]/g, "")}`
    const source = `https://www.paypal.com/sdk/js?components=buttons,card-fields,applepay,googlepay&client-id=${encodeURIComponent(props.presentation.publicKey)}&currency=${encodeURIComponent(currency)}&intent=capture`
    void loadExternalScript({
      source,
      marker: `paypal-${props.presentation.sessionId}-${currency}`,
      data: {
        clientToken: props.presentation.clientSecret,
        namespace,
        ...(typeof props.presentation.providerConfig?.userIdToken === "string"
          ? { userIdToken: props.presentation.providerConfig.userIdToken }
          : {}),
      },
    }).then(async () => {
      const paypal = (window as unknown as Record<string, unknown>)[namespace] as PayPalBrowserSdk | undefined
      if (!active) return
      if (!paypal) throw new Error("PayPal Card Fields are unavailable.")
      const fields = paypal.CardFields({
        createOrder: async () => props.presentation.sessionId,
        onApprove: () => {
          void confirmCheckout(props.checkout).catch((error) => {
            reportFormError(props, error, "PayPal could not confirm this payment.")
          })
        },
        onError: (error: unknown) => {
          props.setProcessing(false)
          props.onError(errorMessage(error, "PayPal declined this card."))
        },
        onCancel: () => {
          props.setProcessing(false)
          props.onError("The PayPal card payment was cancelled.")
        },
      })
      if (!fields.isEligible()) throw new Error("This PayPal account is not enabled for card fields.")
      fieldsRef.current = fields
      void Promise.all([
        fields.NameField().render(`#paypal-name-${suffix}`),
        fields.NumberField().render(`#paypal-number-${suffix}`),
        fields.ExpiryField().render(`#paypal-expiry-${suffix}`),
        fields.CVVField().render(`#paypal-cvv-${suffix}`),
      ]).then(() => active && setReady(true)).catch((error) => {
        if (active) {
          props.onError(errorMessage(error, "PayPal's secure card fields could not be opened."))
        }
      })

      if (paypal.Buttons && !savingCustomerCard) {
        const buttons = paypal.Buttons({
          fundingSource: "paypal",
          style: { layout: "vertical", height: 45, label: "pay" },
          createOrder: async () => props.presentation.sessionId,
          onApprove: () => {
            props.setProcessing(true)
            props.onError("")
            return confirmCheckout(props.checkout).catch((error) => {
              reportFormError(props, error, "PayPal could not confirm this payment.")
            })
          },
          onCancel: () => {
            props.setProcessing(false)
            props.onError("The PayPal payment was cancelled.")
          },
          onError: (error: unknown) => {
            reportFormError(props, error, "PayPal could not process this payment.")
          },
        })
        if (buttons.isEligible()) {
          buttonsRef.current = buttons
          await buttons.render(`#paypal-buttons-${suffix}`)
        }
      }

      if (
        props.checkout.purpose !== "MEMBERSHIP_PAYMENT_METHOD_UPDATE" &&
        !savingCustomerCard
      ) {
        void Promise.all([
          loadExternalScript({
            source: "https://applepay.cdn-apple.com/jsapi/1.latest/apple-pay-sdk.js",
            marker: "apple-pay-latest",
          }),
          loadExternalScript({
            source: "https://pay.google.com/gp/p/js/pay.js",
            marker: "google-pay-v2",
          }),
        ]).then(async () => {
          if (!active) return
          const appleSession = (window as unknown as {
            ApplePaySession?: ApplePaySessionConstructor
          }).ApplePaySession
          if (
            paypal.Applepay &&
            appleSession?.canMakePayments()
          ) {
            const applePay = paypal.Applepay()
            const config = await applePay.config()
            if (active && config.isEligible) {
              applePayRef.current = applePay
              applePayConfigRef.current = config
              setApplePayReady(true)
            }
          }

          const GoogleClient = (window as unknown as {
            google?: { payments?: { api?: {
              PaymentsClient?: new(input: Record<string, unknown>) => GooglePaymentsClient
            } } }
          }).google?.payments?.api?.PaymentsClient
          if (!paypal.Googlepay || !GoogleClient || !googleMountRef.current) return
          const googlePay = paypal.Googlepay()
          const config = await googlePay.config()
          if (!active || !Array.isArray(config.allowedPaymentMethods)) return
          const client = new GoogleClient({
            environment: props.presentation.providerConfig?.environment === "SANDBOX"
              ? "TEST"
              : "PRODUCTION",
            paymentDataCallbacks: {
              onPaymentAuthorized: async (paymentData: unknown) => {
                props.setProcessing(true)
                props.onError("")
                try {
                  const paymentMethodData = paymentData && typeof paymentData === "object"
                    ? (paymentData as Record<string, unknown>).paymentMethodData
                    : null
                  if (!paymentMethodData) throw new Error("Google Pay did not return payment details.")
                  const confirmed = await googlePay.confirmOrder({
                    orderId: props.presentation.sessionId,
                    paymentMethodData,
                  })
                  if (confirmed.status === "PAYER_ACTION_REQUIRED") {
                    await googlePay.initiatePayerAction({
                      orderId: props.presentation.sessionId,
                    })
                  } else if (confirmed.status !== "APPROVED") {
                    throw new Error("PayPal did not approve the Google Pay payment.")
                  }
                  await confirmCheckout(props.checkout)
                  return { transactionState: "SUCCESS" }
                } catch (error) {
                  reportFormError(props, error, "PayPal could not process Google Pay.")
                  return {
                    transactionState: "ERROR",
                    error: {
                      intent: "PAYMENT_AUTHORIZATION",
                      message: errorMessage(error, "Google Pay failed."),
                    },
                  }
                }
              },
            },
          })
          const readiness = await client.isReadyToPay({
            apiVersion: 2,
            apiVersionMinor: 0,
            allowedPaymentMethods: config.allowedPaymentMethods,
          })
          if (!active || !readiness.result || !googleMountRef.current) return
          googlePayRef.current = googlePay
          googlePayConfigRef.current = config
          googlePaymentsRef.current = client
          const button = client.createButton({
            allowedPaymentMethods: config.allowedPaymentMethods,
            onClick: () => {
              if (processingRef.current || !checkoutAmount) return
              props.setProcessing(true)
              props.onError("")
              void client.loadPaymentData({
                apiVersion: 2,
                apiVersionMinor: 0,
                allowedPaymentMethods: config.allowedPaymentMethods,
                merchantInfo: config.merchantInfo,
                transactionInfo: {
                  currencyCode: currency,
                  totalPriceStatus: "FINAL",
                  totalPrice: decimalAmount(checkoutAmount.minor, currency),
                },
                callbackIntents: ["PAYMENT_AUTHORIZATION"],
              }).catch((error) => {
                reportFormError(props, error, "Google Pay was cancelled or could not be opened.")
              })
            },
          })
          googleMountRef.current.replaceChildren(button)
        }).catch(() => {
          // Wallet setup is account, device, browser, region and verified-domain
          // specific. Secure PayPal and card fallbacks remain available.
        })
      }
    }).catch((error) => {
      if (active) {
        props.onError(errorMessage(error, "PayPal's secure card fields could not be loaded."))
      }
    })
    return () => {
      active = false
      fieldsRef.current = null
      void buttonsRef.current?.close?.()
      buttonsRef.current = null
      applePayRef.current = null
      applePayConfigRef.current = null
      googlePayRef.current = null
      googlePayConfigRef.current = null
      googlePaymentsRef.current = null
      googleMountRef.current?.replaceChildren()
    }
  }, [checkoutAmount, checkoutIdentityMatches, currency, props.checkout, props.onError, props.presentation.clientSecret, props.presentation.providerConfig, props.presentation.publicKey, props.presentation.sessionId, props.setProcessing, savingCustomerCard, suffix])

  const submitApplePay = () => {
    const AppleSession = (window as unknown as {
      ApplePaySession?: ApplePaySessionConstructor
    }).ApplePaySession
    const applePay = applePayRef.current
    const config = applePayConfigRef.current
    if (
      props.processing ||
      !AppleSession ||
      !applePay ||
      !config ||
      !checkoutAmount ||
      !config.countryCode ||
      !config.merchantCapabilities ||
      !config.supportedNetworks
    ) return
    let session: ApplePaySessionInstance
    try {
      // Apple requires the session to be constructed synchronously from the
      // buyer's click. No network call may run before this constructor.
      session = new AppleSession(4, {
        countryCode: config.countryCode,
        merchantCapabilities: config.merchantCapabilities,
        supportedNetworks: config.supportedNetworks,
        currencyCode: currency,
        requiredBillingContactFields: ["postalAddress"],
        total: {
          label: "CURRENT studio payment",
          type: "final",
          amount: decimalAmount(checkoutAmount.minor, currency),
        },
      })
    } catch (error) {
      reportFormError(props, error, "Apple Pay could not be opened.")
      return
    }
    props.setProcessing(true)
    props.onError("")
    session.onvalidatemerchant = (event) => {
      void applePay.validateMerchant({
        validationUrl: event.validationURL,
        displayName: "CURRENT studio payment",
      }).then((value) => session.completeMerchantValidation(value.merchantSession))
        .catch((error) => {
          session.abort()
          reportFormError(props, error, "PayPal could not validate Apple Pay for this domain.")
        })
    }
    session.onpaymentauthorized = (event) => {
      void applePay.confirmOrder({
        orderId: props.presentation.sessionId,
        token: event.payment.token,
        billingContact: event.payment.billingContact,
      }).then(async (result) => {
        if (result.status !== "APPROVED") {
          throw new Error("PayPal did not approve the Apple Pay payment.")
        }
        session.completePayment(AppleSession.STATUS_SUCCESS)
        await confirmCheckout(props.checkout)
      }).catch((error) => {
        session.completePayment(AppleSession.STATUS_FAILURE)
        reportFormError(props, error, "PayPal could not process Apple Pay.")
      })
    }
    session.oncancel = () => {
      props.setProcessing(false)
      props.onError("Apple Pay was cancelled.")
    }
    session.begin()
  }

  const submit = async () => {
    if (!fieldsRef.current || !billingIsValid(billing, true) || !checkoutIdentityMatches) {
      props.onError("Enter the cardholder name, email and complete billing address.")
      return
    }
    props.setProcessing(true)
    props.onError("")
    try {
      await fieldsRef.current.submit({
        billingAddress: {
          addressLine1: billing.street.trim(),
          adminArea2: billing.city.trim(),
          countryCode: billing.country.trim().toUpperCase(),
          postalCode: billing.postcode.trim(),
        },
      })
    } catch (error) {
      props.setProcessing(false)
      props.onError(errorMessage(error, "PayPal could not submit this card."))
    }
  }

  const fieldClass = "min-h-12 rounded-md border border-gray-300 bg-white px-3 py-2"
  return <div className="space-y-4">
    <div id={`paypal-buttons-${suffix}`} />
    <button
      type="button"
      aria-label="Pay with Apple Pay"
      className={`payment-apple-pay-button ${applePayReady ? "" : "hidden"}`}
      disabled={props.processing}
      onClick={submitApplePay}
    />
    <div ref={googleMountRef} />
    <BillingFields value={billing} onChange={setBilling} addressRequired />
    <div id={`paypal-name-${suffix}`} className={fieldClass} />
    <div id={`paypal-number-${suffix}`} className={fieldClass} />
    <div className="grid grid-cols-2 gap-2">
      <div id={`paypal-expiry-${suffix}`} className={fieldClass} />
      <div id={`paypal-cvv-${suffix}`} className={fieldClass} />
    </div>
    <Button type="button" className="w-full" disabled={!ready || props.processing} onClick={() => void submit()}>
      {props.processing && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
      Pay {formattedAmount(props.checkout)}
    </Button>
  </div>
}

// Safari with Apple Pay. Inside a studio website's frame Safari may refuse to
// answer (it throws), so the button is still offered there.
function browserMayOfferApplePay() {
  const session = (window as unknown as {
    ApplePaySession?: { canMakePayments?(): boolean }
  }).ApplePaySession
  if (!session) {
    // Inside a studio website's frame Safari can hide ApplePaySession (for
    // example when the website wraps our booking box in its own frame). The
    // button only opens SumUp's payment page, which checks Apple Pay itself, so
    // offering it on an Apple device is safe: at worst that page shows the card form.
    let framed = false
    try { framed = window.self !== window.top } catch { framed = true }
    return framed && /iPhone|iPad|Macintosh/.test(navigator.userAgent) && /AppleWebKit/.test(navigator.userAgent) && !/CriOS|FxiOS|EdgiOS|Chrome|Chromium|Edg\/|Firefox|Android/.test(navigator.userAgent)
  }
  try {
    return session.canMakePayments?.() === true
  } catch {
    return true
  }
}

// A purchase that keeps the customer's card runs SumUp's card form on a separate
// card-saving checkout, which can only take a typed card. Apple Pay and Google Pay
// are offered beside it on the purchase itself: paying with a wallet completes the
// purchase straight away and simply keeps no card (SumUp can't keep wallets).
function SumUpWalletsBesideSavedCard(props: CheckoutFormProps & {
  merchantCountry: string
  googlePayMerchantId: string
  googlePayMerchantName: string
}) {
  const id = useMemo(() => `sumup-wallets-${props.presentation.sessionId.replace(/[^A-Za-z0-9_-]/g, "")}`, [props.presentation.sessionId])
  const walletRef = useRef<{ unmount?(): void } | null>(null)
  const [walletsShown, setWalletsShown] = useState(false)
  const [applePayHandoffUrl, setApplePayHandoffUrl] = useState<string | null>(null)
  const { merchantCountry, googlePayMerchantId, googlePayMerchantName } = props
  const walletHandoffUrl = props.checkout.walletHandoffUrl

  useEffect(() => {
    let active = true
    const applePayHandoff =
      sumupApplePayPlacement({ walletHandoffUrl, pageHost: window.location.hostname }) === "HANDOFF"
    const wanted = applePayHandoff ? ["google_pay"] : ["apple_pay", "google_pay"]
    setApplePayHandoffUrl(
      applePayHandoff && walletHandoffUrl && browserMayOfferApplePay() ? walletHandoffUrl : null
    )
    void loadExternalScript({
      source: "https://gateway.sumup.com/gateway/ecom/card/v2/sdk.js",
      marker: "sumup-card-v2",
    }).then(() => {
      const sumup = (window as unknown as { SumUpCard?: {
        mount(options: Record<string, unknown>): { unmount?(): void }
      } }).SumUpCard
      if (!active || !sumup) return
      walletRef.current = sumup.mount({
        id,
        checkoutId: props.presentation.sessionId,
        showSubmitButton: false,
        showFooter: false,
        amount: props.checkout.amount
          ? decimalAmount(props.checkout.amount.minor, props.checkout.amount.currency)
          : undefined,
        currency: props.checkout.amount?.currency.toUpperCase(),
        locale: merchantCountry === "IE" ? "en-IE" : "en-GB",
        ...(merchantCountry ? { country: merchantCountry } : {}),
        ...(googlePayMerchantId && googlePayMerchantName
          ? { googlePay: { merchantId: googlePayMerchantId, merchantName: googlePayMerchantName } }
          : {}),
        // Wallets only: the typed card goes through the card-saving form below.
        onPaymentMethodsLoad: (offered: unknown) => {
          const methods = Array.isArray(offered)
            ? wanted.filter((method) => offered.includes(method))
            : wanted
          if (active) setWalletsShown(methods.length > 0)
          return methods
        },
        onResponse: (type: unknown) => {
          if (type === "success") {
            props.setProcessing(true)
            void confirmCheckout(props.checkout).catch((error) => {
              reportFormError(props, error, "SumUp could not confirm this payment.")
            })
          } else if (type === "error" || type === "fail") {
            props.setProcessing(false)
            props.onError("The wallet payment didn't go through. Try again or pay by card.")
          }
        },
      })
    }).catch(() => {
      // The card form below stays available; wallets are an extra.
    })
    return () => {
      active = false
      walletRef.current?.unmount?.()
      walletRef.current = null
    }
  }, [googlePayMerchantId, googlePayMerchantName, id, merchantCountry, props.checkout, props.onError, props.presentation.sessionId, props.setProcessing, walletHandoffUrl])

  return <div className="space-y-3">
    {applePayHandoffUrl ? <a
      href={applePayHandoffUrl}
      target="_top"
      aria-disabled={props.processing}
      className={`flex min-h-11 w-full items-center justify-center rounded-md bg-black px-4 text-sm font-semibold text-white ${props.processing ? "pointer-events-none opacity-50" : ""}`}
    >
      Pay with Apple Pay
    </a> : null}
    <div id={id} className={walletsShown ? "" : "hidden"} />
    {walletsShown || applePayHandoffUrl ? <p className="text-center text-xs text-gray-500">or pay by card</p> : null}
  </div>
}

function SumUpCardCheckout(props: CheckoutFormProps) {
  const id = useMemo(() => `sumup-checkout-${props.presentation.sessionId.replace(/[^A-Za-z0-9_-]/g, "")}`, [props.presentation.sessionId])
  const cardRef = useRef<{ submit?(): void; unmount?(): void } | null>(null)
  const [ready, setReady] = useState(false)
  const customerCardSetupId = typeof props.presentation.providerConfig?.customerCardSetupId === "string"
    ? props.presentation.providerConfig.customerCardSetupId : undefined
  const temporaryAuthorisation = new Intl.NumberFormat(undefined, {
    style: "currency", currency: props.checkout.amount?.currency || "EUR",
  }).format(1)
  const merchantCountry = String(
    props.presentation.providerConfig?.merchantCountry || ""
  ).toUpperCase()
  const googlePayMerchantId = String(
    props.presentation.providerConfig?.googlePayMerchantId || ""
  )
  const googlePayMerchantName = String(
    props.presentation.providerConfig?.googlePayMerchantName || ""
  )
  const allowedPaymentMethods = useMemo(
    () => props.checkout.purpose === "MEMBERSHIP_PAYMENT_METHOD_UPDATE" || customerCardSetupId
      ? ["card"]
      : ["card", "apple_pay", "google_pay"],
    [customerCardSetupId, props.checkout.purpose]
  )
  const walletHandoffUrl = props.checkout.walletHandoffUrl
  const [applePayHandoffUrl, setApplePayHandoffUrl] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    // Apple Pay only works where SumUp's Apple Pay file is served. On the main
    // site (Stripe's file) SumUp's box leaves Apple Pay out and a button opens
    // the same payment on SumUp's payment address instead.
    const applePayHandoff =
      allowedPaymentMethods.includes("apple_pay") &&
      sumupApplePayPlacement({
        walletHandoffUrl,
        pageHost: window.location.hostname,
      }) === "HANDOFF"
    const methodsHere = applePayHandoff
      ? allowedPaymentMethods.filter((method) => method !== "apple_pay")
      : allowedPaymentMethods
    setApplePayHandoffUrl(
      applePayHandoff && walletHandoffUrl && browserMayOfferApplePay()
        ? walletHandoffUrl
        : null
    )
    void loadExternalScript({
      source: "https://gateway.sumup.com/gateway/ecom/card/v2/sdk.js",
      marker: "sumup-card-v2",
    }).then(() => {
      const sumup = (window as unknown as { SumUpCard?: {
        mount(options: Record<string, unknown>): { submit?(): void; unmount?(): void }
      } }).SumUpCard
      if (!active) return
      if (!sumup) throw new Error("SumUp's Payment Widget is unavailable.")
      cardRef.current = sumup.mount({
        id,
        checkoutId: props.presentation.clientSecret,
        showSubmitButton: false,
        showFooter: false,
        amount: props.checkout.amount
          ? customerCardSetupId ? "1.00" : decimalAmount(props.checkout.amount.minor, props.checkout.amount.currency)
          : undefined,
        currency: props.checkout.amount?.currency.toUpperCase(),
        locale: merchantCountry === "IE" ? "en-IE" : "en-GB",
        ...(merchantCountry ? { country: merchantCountry } : {}),
        ...(googlePayMerchantId && googlePayMerchantName
          ? {
              googlePay: {
                merchantId: googlePayMerchantId,
                merchantName: googlePayMerchantName,
              },
            }
          : {}),
        onPaymentMethodsLoad: () => methodsHere,
        onLoad: () => active && setReady(true),
        onResponse: (type: unknown) => {
          if (type === "success") {
            void confirmCheckout(props.checkout, customerCardSetupId).catch((error) => {
              reportFormError(props, error, "SumUp could not confirm this payment.")
            })
          } else if (type === "error" || type === "fail" || type === "invalid") {
            props.setProcessing(false)
            props.onError("SumUp could not process this card. Check the details and try again.")
          }
        },
      })
    }).catch((error) => {
      if (active) {
        props.onError(errorMessage(error, "SumUp's secure card form could not be loaded."))
      }
    })
    return () => {
      active = false
      cardRef.current?.unmount?.()
      cardRef.current = null
    }
  }, [allowedPaymentMethods, customerCardSetupId, googlePayMerchantId, googlePayMerchantName, id, merchantCountry, props.checkout, props.onError, props.presentation.clientSecret, props.setProcessing, walletHandoffUrl])

  const walletsBesideSavedCard =
    Boolean(customerCardSetupId) &&
    props.presentation.providerConfig?.cardSetupUsage !== "RECURRING" &&
    props.checkout.purpose !== "MEMBERSHIP_PAYMENT_METHOD_UPDATE"

  return <div className="space-y-4">
    {walletsBesideSavedCard ? <SumUpWalletsBesideSavedCard
      {...props}
      merchantCountry={merchantCountry}
      googlePayMerchantId={googlePayMerchantId}
      googlePayMerchantName={googlePayMerchantName}
    /> : null}
    {customerCardSetupId ? <p className="text-sm text-gray-600">
      {props.presentation.providerConfig?.cardSetupUsage === "RECURRING"
        ? <>Your bank checks your card first. SumUp makes a temporary {temporaryAuthorisation} authorisation and reverses it straight away. Then we take your {formattedAmount(props.checkout)} payment and keep this card for your renewals.</>
        : <>First verify your card with your bank. SumUp makes a temporary {temporaryAuthorisation} authorisation and immediately reverses it, then we take your {formattedAmount(props.checkout)} purchase payment. Saving this card does not enable automatic renewals.</>}
    </p> : null}
    {applePayHandoffUrl ? <a
      href={applePayHandoffUrl}
      // Leaves a studio website's frame too: Apple Pay needs the whole window.
      target="_top"
      aria-disabled={props.processing}
      className={`flex min-h-11 w-full items-center justify-center rounded-md bg-black px-4 text-sm font-semibold text-white ${props.processing ? "pointer-events-none opacity-50" : ""}`}
    >
      Pay with Apple Pay
    </a> : null}
    <div id={id} className="min-h-40" />
    <Button type="button" className="w-full" disabled={!ready || props.processing} onClick={() => {
      props.setProcessing(true)
      props.onError("")
      cardRef.current?.submit?.()
    }}>
      {props.processing && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
      {customerCardSetupId ? "Verify card and pay" : "Pay"} {formattedAmount(props.checkout)}
    </Button>
  </div>
}

export function ProviderEmbeddedCheckout({
  checkout,
  onCancel,
  onRestart,
  onBusyChange,
}: {
  checkout: ProviderCheckoutEnvelope
  onCancel?(): void
  onRestart?(): void
  // Tells the page while a payment is being submitted or closed, so it does
  // not offer to leave the checkout in the middle of it.
  onBusyChange?(busy: boolean): void
}) {
  if (checkout.walletHandoffUrl) pageWalletHandoffUrl = checkout.walletHandoffUrl
  const presentation = checkout.presentation
  const [processing, setProcessing] = useState(false)
  const [abandoning, setAbandoning] = useState(false)
  useEffect(() => {
    onBusyChange?.(processing || abandoning)
  }, [abandoning, onBusyChange, processing])
  const [error, setError] = useState("")
  const [restartRequired, setRestartRequired] = useState(false)
  // A member with a saved card pays with it in one tap; the card form only
  // opens when they choose a different card.
  const [useDifferentCard, setUseDifferentCard] = useState(false)
  const onError = useCallback((message: string) => setError(message), [])
  const abandon = useCallback(async () => {
    setAbandoning(true)
    setError("")
    try {
      await abandonProviderCheckout(checkout)
      onCancel?.()
    } catch (abandonError) {
      setError(errorMessage(abandonError, "The checkout could not be closed safely."))
    } finally {
      setAbandoning(false)
    }
  }, [checkout, onCancel])

  useEffect(() => {
    if (presentation?.kind === "HOSTED_REDIRECT") {
      window.location.assign(presentation.url)
    }
  }, [presentation])

  if (!presentation || presentation.kind !== "EMBEDDED_WEB") {
    return <div className="py-6 text-center text-sm text-gray-600">
      <Loader2 className="mx-auto mb-3 h-6 w-6 animate-spin" />
      Confirming secure payment…
    </div>
  }

  const formProps: CheckoutFormProps = {
    checkout,
    presentation,
    onError,
    setProcessing,
    processing,
    onTerminalFailure: () => setRestartRequired(true),
  }
  const form = presentation.sdk === "STRIPE"
    ? <StripeCheckout {...formProps} />
    : presentation.sdk === "REVOLUT"
      ? <RevolutCardCheckout {...formProps} />
      : presentation.sdk === "SQUARE"
        ? <SquareCardCheckout {...formProps} />
        : presentation.sdk === "MOLLIE"
          ? <MollieCardCheckout {...formProps} />
          : presentation.sdk === "PAYPAL"
            ? <PayPalCardCheckout {...formProps} />
            : <SumUpCardCheckout {...formProps} />
  const savedPaymentMethods = checkout.savedPaymentMethods || []
  const payWithSaved = (methodId: string) => {
    setProcessing(true)
    setError("")
    void confirmSavedPaymentMethod(checkout, methodId).catch((savedError) => {
      setProcessing(false)
      setError(errorMessage(savedError, "The saved card could not be used. Choose a different card."))
    })
  }
  const showForm = !savedPaymentMethods.length || useDifferentCard

  return <div className="space-y-4">
    {savedPaymentMethods.length ? (
      <div className="space-y-2">
        {savedPaymentMethods.map((method) => {
          const brand = method.brand
            ? `${method.brand.charAt(0).toUpperCase()}${method.brand.slice(1).toLowerCase()}`
            : "Card"
          return (
            <Button
              key={method.id}
              type="button"
              className="h-12 w-full text-base"
              disabled={processing || abandoning}
              onClick={() => payWithSaved(method.id)}
            >
              {processing ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              Pay {formattedAmount(checkout)} with {brand}{method.last4 ? ` ending ${method.last4}` : ""}
            </Button>
          )
        })}
        {!useDifferentCard ? (
          <button
            type="button"
            className="w-full py-1 text-center text-sm text-gray-600 underline underline-offset-2"
            disabled={processing || abandoning}
            onClick={() => setUseDifferentCard(true)}
          >
            Use a different card
          </button>
        ) : null}
      </div>
    ) : null}
    {showForm ? form : null}
    {error ? <div className="flex gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
      <span>{error}</span>
    </div> : null}
    <div className="flex flex-col gap-2 sm:flex-row">
      {restartRequired && onRestart ? <Button type="button" className="flex-1" disabled={processing} onClick={() => {
        setError("")
        setRestartRequired(false)
        onRestart()
      }}>
        Start a new payment
      </Button> : null}
      {onCancel ? <Button type="button" variant="outline" className="flex-1" disabled={processing || abandoning} onClick={() => void abandon()}>
        {abandoning && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
        Cancel
      </Button> : null}
    </div>
    <p className="flex items-center justify-center gap-1.5 text-center text-xs text-gray-500">
      <Lock className="h-3 w-3" />
      Card details go straight to {providerDisplayName(presentation.sdk)}, never through Current.
      {presentation.fallback && showForm ? <button type="button" className="underline underline-offset-2" disabled={processing} onClick={() => window.location.assign(presentation.fallback!.url)}>
        Form not loading?
      </button> : null}
    </p>
  </div>
}
