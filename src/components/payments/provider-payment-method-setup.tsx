"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Elements, PaymentElement, useElements, useStripe } from "@stripe/react-stripe-js"
import { loadStripe } from "@stripe/stripe-js"
import RevolutCheckout, { type RevolutCheckoutCardField } from "@revolut/checkout"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"

type EmbeddedSetupPresentation = {
  kind: "EMBEDDED_WEB"
  sdk: "STRIPE" | "SUMUP" | "SQUARE" | "REVOLUT" | "MOLLIE" | "PAYPAL"
  clientSecret: string
  publicKey: string
  sessionId: string
  providerConfig?: Record<string, unknown>
}

export type ProviderPaymentMethodSetupState = {
  operationId: string
  providerSetupId: string
  provider: string
  presentation:
    | EmbeddedSetupPresentation
    | { kind: "HOSTED_REDIRECT"; url: string }
}

type SetupProps = {
  state: ProviderPaymentMethodSetupState
  endpoint: string
  onSuccess(message: string): void
  onCancel(): void
}

async function confirmSetup(input: {
  endpoint: string
  operationId: string
  providerSetupId: string
  providerConfirmationToken?: string
}) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const response = await fetch(input.endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "confirm",
        operationId: input.operationId,
        providerSetupId: input.providerSetupId,
        ...(input.providerConfirmationToken
          ? { providerConfirmationToken: input.providerConfirmationToken }
          : {}),
      }),
    })
    const body = await response.json().catch(() => null)
    if (response.ok) {
      return String(body?.message || "Your card is verified and the membership is active.")
    }
    if (body?.code !== "SETUP_NOT_CONFIRMED" || attempt === 4) {
      throw new Error(body?.error || "The processor did not confirm the saved card.")
    }
    await new Promise((resolve) => window.setTimeout(resolve, 1_200))
  }
  throw new Error("The processor did not confirm the saved card.")
}

function ErrorBox({ message }: { message: string | null }) {
  return message ? <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">{message}</div> : null
}

function SumUpSetup(props: SetupProps & { presentation: EmbeddedSetupPresentation }) {
  const endpoint = props.endpoint
  const onSuccess = props.onSuccess
  const operationId = props.state.operationId
  const providerSetupId = props.state.providerSetupId
  const mountId = useMemo(
    () => `sumup-setup-${operationId.replace(/[^A-Za-z0-9_-]/g, "")}`,
    [operationId]
  )
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const confirm = useCallback(async () => {
    setSubmitting(true)
    try {
      onSuccess(await confirmSetup({
        endpoint,
        operationId,
        providerSetupId,
      }))
    } catch (caught) {
      setSubmitting(false)
      setError(caught instanceof Error ? caught.message : "SumUp did not confirm the saved card.")
    }
  }, [
    endpoint,
    onSuccess,
    operationId,
    providerSetupId,
  ])
  useEffect(() => {
    let active = true
    let widget: { unmount?(): void } | undefined
    const mount = () => {
      if (!active) return
      const sumup = (window as unknown as { SumUpCard?: { mount(options: Record<string, unknown>): { unmount?(): void } } }).SumUpCard
      if (!sumup) return setError("SumUp's secure card form could not be loaded.")
      widget = sumup.mount({
        id: mountId,
        checkoutId: props.presentation.clientSecret,
        onPaymentMethodsLoad: () => ["card"],
        onResponse: (type: unknown) => {
          if (type === "success") void confirm()
          else if (type === "error" || type === "fail" || type === "invalid") setError("SumUp could not verify this card. Complete your bank's verification and try again.")
        },
      })
    }
    const existing = document.querySelector<HTMLScriptElement>('script[data-current-sumup-card="true"]')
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
    return () => { active = false; widget?.unmount?.() }
  }, [confirm, mountId, props.presentation.clientSecret])
  return <div className="space-y-4">
    <p className="text-sm text-stone-600">SumUp makes a small temporary authorisation and immediately reverses it while verifying this card.</p>
    <div id={mountId} />
    {submitting ? <p className="flex items-center text-sm"><Loader2 className="mr-2 h-4 w-4 animate-spin" />Confirming your card…</p> : null}
    <ErrorBox message={error} />
    <Button type="button" variant="outline" className="w-full" disabled={submitting} onClick={props.onCancel}>Cancel</Button>
  </div>
}

function SquareSetup(props: SetupProps & { presentation: EmbeddedSetupPresentation }) {
  const mountId = useMemo(() => `square-setup-${props.state.operationId.replace(/[^A-Za-z0-9_-]/g, "")}`, [props.state.operationId])
  const cardRef = useRef<{ attach(target: string): Promise<void>; tokenize(details: Record<string, unknown>): Promise<{ status?: string; token?: string }>; destroy?(): Promise<void> | void } | null>(null)
  const [ready, setReady] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [billing, setBilling] = useState({ country: "", postcode: "", city: "", street: "" })
  const config = props.presentation.providerConfig || {}
  const environment = config.environment === "SANDBOX" ? "SANDBOX" : "LIVE"
  const locationId = typeof config.locationId === "string" ? config.locationId : ""
  useEffect(() => {
    let active = true
    const source = environment === "SANDBOX" ? "https://sandbox.web.squarecdn.com/v1/square.js" : "https://web.squarecdn.com/v1/square.js"
    const initialise = async () => {
      const square = (window as unknown as { Square?: { payments(applicationId: string, location: string): Promise<{ card(): Promise<NonNullable<typeof cardRef.current>> }> } }).Square
      if (!active || !square || !locationId) return setError("Square's secure card form could not be loaded.")
      try {
        const payments = await square.payments(props.presentation.publicKey, locationId)
        const card = await payments.card()
        await card.attach(`#${mountId}`)
        if (!active) return void card.destroy?.()
        cardRef.current = card
        setReady(true)
      } catch { if (active) setError("Square's secure card form could not be opened.") }
    }
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${source}"]`)
    if (existing) {
      if ((window as unknown as { Square?: unknown }).Square) void initialise()
      else existing.addEventListener("load", () => void initialise(), { once: true })
    } else {
      const script = document.createElement("script")
      script.src = source
      script.async = true
      script.addEventListener("load", () => void initialise(), { once: true })
      script.addEventListener("error", () => setError("Square's secure card form could not be loaded."), { once: true })
      document.head.appendChild(script)
    }
    return () => { active = false; const card = cardRef.current; cardRef.current = null; void card?.destroy?.() }
  }, [environment, locationId, mountId, props.presentation.publicKey])
  const submit = async () => {
    if (!cardRef.current) return
    if (!/^[A-Z]{2}$/.test(billing.country) || !billing.postcode.trim() || !billing.city.trim() || !billing.street.trim()) {
      return setError("Enter the complete billing address.")
    }
    setSubmitting(true); setError(null)
    try {
      const name = typeof config.customerName === "string" ? config.customerName.trim().split(/\s+/) : []
      const token = await cardRef.current.tokenize({
        intent: "STORE",
        customerInitiated: true,
        sellerKeyedIn: false,
        billingContact: {
          givenName: name[0] || "",
          familyName: name.slice(1).join(" "),
          email: typeof config.customerEmail === "string" ? config.customerEmail : "",
          countryCode: billing.country,
          postalCode: billing.postcode.trim(),
          city: billing.city.trim(),
          addressLines: [billing.street.trim()],
        },
      })
      if (token.status !== "OK" || !token.token) throw new Error("Square could not verify this card.")
      props.onSuccess(await confirmSetup({ endpoint: props.endpoint, operationId: props.state.operationId, providerSetupId: props.state.providerSetupId, providerConfirmationToken: token.token }))
    } catch (caught) { setSubmitting(false); setError(caught instanceof Error ? caught.message : "Square could not save this card.") }
  }
  return <div className="space-y-4">
    <p className="text-sm text-stone-600">Square will securely verify and store this card. No additional charge is made.</p>
    <div className="grid gap-3 sm:grid-cols-2">
      <div><Label>Country code</Label><Input value={billing.country} onChange={(event) => setBilling({ ...billing, country: event.target.value.toUpperCase().slice(0, 2) })} placeholder="IE" /></div>
      <div><Label>Postcode</Label><Input value={billing.postcode} onChange={(event) => setBilling({ ...billing, postcode: event.target.value })} /></div>
      <div><Label>City</Label><Input value={billing.city} onChange={(event) => setBilling({ ...billing, city: event.target.value })} /></div>
      <div><Label>Street</Label><Input value={billing.street} onChange={(event) => setBilling({ ...billing, street: event.target.value })} /></div>
    </div>
    <div id={mountId} className="min-h-12" />
    <ErrorBox message={error} />
    <div className="flex gap-2"><Button variant="outline" className="flex-1" disabled={submitting} onClick={props.onCancel}>Cancel</Button><Button className="flex-1" disabled={!ready || submitting} onClick={() => void submit()}>{submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Authorise card</Button></div>
  </div>
}

type RevolutCountryCode = NonNullable<NonNullable<Parameters<RevolutCheckoutCardField["submit"]>[0]>["billingAddress"]>["countryCode"]

function RevolutSetup(props: SetupProps & { presentation: EmbeddedSetupPresentation }) {
  const mountRef = useRef<HTMLDivElement>(null)
  const fieldRef = useRef<RevolutCheckoutCardField | null>(null)
  const [ready, setReady] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const config = props.presentation.providerConfig || {}
  const [details, setDetails] = useState({ name: typeof config.customerName === "string" ? config.customerName : "", email: typeof config.customerEmail === "string" ? config.customerEmail : "", country: "", postcode: "", city: "", street: "" })
  const mode = config.environment === "SANDBOX" ? "sandbox" : "prod"
  useEffect(() => {
    let active = true
    void RevolutCheckout(props.presentation.clientSecret, mode).then((instance) => {
      if (!active || !mountRef.current) return instance.destroy()
      fieldRef.current = instance.createCardField({
        target: mountRef.current,
        onSuccess: () => void confirmSetup({ endpoint: props.endpoint, operationId: props.state.operationId, providerSetupId: props.state.providerSetupId }).then(props.onSuccess).catch((caught) => { setSubmitting(false); setError(caught instanceof Error ? caught.message : "Revolut did not confirm the card.") }),
        onError: () => { setSubmitting(false); setError("Revolut could not verify this card.") },
        onCancel: () => { setSubmitting(false); setError("The Revolut authorisation was cancelled.") },
      })
      setReady(true)
    }).catch(() => active && setError("Revolut's secure card form could not be loaded."))
    return () => { active = false; fieldRef.current?.destroy(); fieldRef.current = null }
  }, [mode, props.endpoint, props.onSuccess, props.presentation.clientSecret, props.state.operationId, props.state.providerSetupId])
  const submit = () => {
    const normalized = { name: details.name.trim(), email: details.email.trim(), country: details.country.trim().toUpperCase(), postcode: details.postcode.trim(), city: details.city.trim(), street: details.street.trim() }
    if (!normalized.name || !/^\S+@\S+\.\S+$/.test(normalized.email) || !/^[A-Z]{2}$/.test(normalized.country) || !normalized.postcode || !normalized.city || !normalized.street) return setError("Enter the cardholder name, email and complete billing address.")
    setSubmitting(true); setError(null)
    fieldRef.current?.submit({ savePaymentMethodFor: "merchant", name: normalized.name, email: normalized.email, billingAddress: { countryCode: normalized.country as RevolutCountryCode, postcode: normalized.postcode, city: normalized.city, streetLine1: normalized.street } })
  }
  return <div className="space-y-4">
    <p className="text-sm text-stone-600">Revolut creates a zero-value authorisation for future renewals. No additional charge is made.</p>
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="sm:col-span-2"><Label>Name on card</Label><Input value={details.name} onChange={(event) => setDetails({ ...details, name: event.target.value })} /></div>
      <div className="sm:col-span-2"><Label>Email</Label><Input type="email" value={details.email} onChange={(event) => setDetails({ ...details, email: event.target.value })} /></div>
      <div><Label>Country code</Label><Input value={details.country} onChange={(event) => setDetails({ ...details, country: event.target.value.toUpperCase().slice(0, 2) })} placeholder="IE" /></div>
      <div><Label>Postcode</Label><Input value={details.postcode} onChange={(event) => setDetails({ ...details, postcode: event.target.value })} /></div>
      <div><Label>City</Label><Input value={details.city} onChange={(event) => setDetails({ ...details, city: event.target.value })} /></div>
      <div><Label>Street</Label><Input value={details.street} onChange={(event) => setDetails({ ...details, street: event.target.value })} /></div>
    </div>
    <div ref={mountRef} className="min-h-12" />
    <ErrorBox message={error} />
    <div className="flex gap-2"><Button variant="outline" className="flex-1" disabled={submitting} onClick={props.onCancel}>Cancel</Button><Button className="flex-1" disabled={!ready || submitting} onClick={submit}>{submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Authorise card</Button></div>
  </div>
}

function PayPalSetup(props: SetupProps & { presentation: EmbeddedSetupPresentation }) {
  const suffix = useMemo(() => props.state.operationId.replace(/[^A-Za-z0-9_-]/g, ""), [props.state.operationId])
  const fieldsRef = useRef<{ submit(): Promise<void> } | null>(null)
  const [ready, setReady] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const currency = String(props.presentation.providerConfig?.currency || "EUR")
  useEffect(() => {
    let active = true
    const source = `https://www.paypal.com/sdk/js?components=card-fields&client-id=${encodeURIComponent(props.presentation.publicKey)}&currency=${encodeURIComponent(currency)}`
    const initialise = () => {
      const paypal = (window as unknown as { paypal?: { CardFields(options: Record<string, unknown>): { isEligible(): boolean; NameField(): { render(target: string): Promise<void> }; NumberField(): { render(target: string): Promise<void> }; ExpiryField(): { render(target: string): Promise<void> }; CVVField(): { render(target: string): Promise<void> }; submit(): Promise<void> } } }).paypal
      if (!active || !paypal || typeof paypal.CardFields !== "function") {
        return setError("PayPal's secure card form could not be loaded.")
      }
      const fields = paypal.CardFields({
        createVaultSetupToken: async () => props.presentation.clientSecret,
        onApprove: (data: unknown) => {
          const token = data && typeof data === "object" && "vaultSetupToken" in data ? String((data as { vaultSetupToken: unknown }).vaultSetupToken) : ""
          if (!token) { setSubmitting(false); return setError("PayPal did not return the approved card reference.") }
          void confirmSetup({ endpoint: props.endpoint, operationId: props.state.operationId, providerSetupId: props.state.providerSetupId, providerConfirmationToken: token }).then(props.onSuccess).catch((caught) => { setSubmitting(false); setError(caught instanceof Error ? caught.message : "PayPal did not confirm the card.") })
        },
        onError: () => { setSubmitting(false); setError("PayPal could not verify this card.") },
        onCancel: () => { setSubmitting(false); setError("The PayPal verification was cancelled.") },
      })
      if (!fields.isEligible()) return setError("This PayPal account is not enabled for vaulted cards.")
      fieldsRef.current = fields
      void Promise.all([fields.NameField().render(`#paypal-name-${suffix}`), fields.NumberField().render(`#paypal-number-${suffix}`), fields.ExpiryField().render(`#paypal-expiry-${suffix}`), fields.CVVField().render(`#paypal-cvv-${suffix}`)]).then(() => active && setReady(true)).catch(() => active && setError("PayPal's secure card fields could not be opened."))
    }
    const paypalWindow = window as unknown as { paypal?: unknown }
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src^="https://www.paypal.com/sdk/js"]'
    )
    if (paypalWindow.paypal) {
      initialise()
    } else if (existing) {
      existing.addEventListener("load", initialise, { once: true })
    } else {
      const script = document.createElement("script")
      script.src = source; script.async = true
      script.addEventListener("load", initialise, { once: true })
      script.addEventListener("error", () => setError("PayPal's secure card form could not be loaded."), { once: true })
      document.head.appendChild(script)
    }
    return () => { active = false; fieldsRef.current = null }
  }, [currency, props.endpoint, props.onSuccess, props.presentation.clientSecret, props.presentation.publicKey, props.state.operationId, props.state.providerSetupId, suffix])
  const fieldClass = "min-h-12 rounded-md border border-stone-300 px-3 py-2"
  return <div className="space-y-4">
    <p className="text-sm text-stone-600">PayPal will vault this card for future renewals. No additional charge is made.</p>
    <div id={`paypal-name-${suffix}`} className={fieldClass} /><div id={`paypal-number-${suffix}`} className={fieldClass} /><div className="grid grid-cols-2 gap-2"><div id={`paypal-expiry-${suffix}`} className={fieldClass} /><div id={`paypal-cvv-${suffix}`} className={fieldClass} /></div>
    <ErrorBox message={error} />
    <div className="flex gap-2"><Button variant="outline" className="flex-1" disabled={submitting} onClick={props.onCancel}>Cancel</Button><Button className="flex-1" disabled={!ready || submitting} onClick={() => { setSubmitting(true); setError(null); void fieldsRef.current?.submit().catch(() => { setSubmitting(false); setError("PayPal could not submit this card.") }) }}>{submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Authorise card</Button></div>
  </div>
}

function StripeSetupForm(props: SetupProps & { presentation: EmbeddedSetupPresentation }) {
  const stripe = useStripe()
  const elements = useElements()
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const submit = async () => {
    if (!stripe || !elements) return
    setSubmitting(true); setError(null)
    const submitted = await elements.submit()
    if (submitted.error) { setSubmitting(false); return setError(submitted.error.message || "Check the card details.") }
    const result = await stripe.confirmSetup({ elements, confirmParams: { return_url: window.location.href }, redirect: "if_required" })
    if (result.error) { setSubmitting(false); return setError(result.error.message || "The card could not be verified.") }
    if (!result.setupIntent || result.setupIntent.id !== props.state.providerSetupId || result.setupIntent.status !== "succeeded") { setSubmitting(false); return setError("Stripe has not confirmed this card yet.") }
    try { props.onSuccess(await confirmSetup({ endpoint: props.endpoint, operationId: props.state.operationId, providerSetupId: props.state.providerSetupId })) }
    catch (caught) { setSubmitting(false); setError(caught instanceof Error ? caught.message : "Stripe did not confirm the card.") }
  }
  return <div className="space-y-4"><p className="text-sm text-stone-600">Stripe will securely save this card for future renewals. No additional charge is made.</p><PaymentElement options={{ layout: "tabs" }} /><ErrorBox message={error} /><div className="flex gap-2"><Button variant="outline" className="flex-1" disabled={submitting} onClick={props.onCancel}>Cancel</Button><Button className="flex-1" disabled={!stripe || !elements || submitting} onClick={() => void submit()}>{submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Authorise card</Button></div></div>
}

export function ProviderPaymentMethodSetup(props: SetupProps) {
  const presentation = props.state.presentation
  useEffect(() => {
    if (presentation.kind === "HOSTED_REDIRECT") {
      const url = new URL(presentation.url)
      if (url.protocol === "https:") window.location.assign(url.toString())
    }
  }, [presentation])
  if (presentation.kind === "HOSTED_REDIRECT") {
    return <p className="flex items-center justify-center py-8 text-sm text-stone-600"><Loader2 className="mr-2 h-4 w-4 animate-spin" />Opening the secure card-authorisation page…</p>
  }
  if (presentation.sdk === "SUMUP") return <SumUpSetup {...props} presentation={presentation} />
  if (presentation.sdk === "SQUARE") return <SquareSetup {...props} presentation={presentation} />
  if (presentation.sdk === "REVOLUT") return <RevolutSetup {...props} presentation={presentation} />
  if (presentation.sdk === "PAYPAL") return <PayPalSetup {...props} presentation={presentation} />
  const stripePromise = loadStripe(presentation.publicKey)
  return <Elements stripe={stripePromise} options={{ clientSecret: presentation.clientSecret, appearance: { theme: "stripe", variables: { borderRadius: "8px" } } }}><StripeSetupForm {...props} presentation={presentation} /></Elements>
}
