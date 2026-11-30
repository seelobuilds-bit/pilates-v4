"use client"

import { FormEvent, useEffect, useState } from "react"
import { useParams, useRouter, useSearchParams } from "next/navigation"
import { CheckCircle, Gift, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import {
  clearExpiredClientSession,
  readStoredClientToken,
  storeClientToken,
} from "@/lib/client-browser-session"
import { buildGiftClaimReturnTo } from "@/lib/gift-claim-return"
import { friendlyErrorMessage } from "@/lib/plain-words"

type GiftPreview = {
  status: string
  recipientFirstName: string
  recipientLastName: string
  recipientEmailHint: string
  recipientHasAccount: boolean
  offerLabel: string
  credits: number
  claimExpiresAt: string | null
  purchaserName: string
  studio: { name: string; primaryColor: string | null; logoUrl: string | null }
}

export default function GiftClaimPage() {
  const { subdomain } = useParams<{ subdomain: string }>()
  const router = useRouter()
  const search = useSearchParams()
  const token = search.get("token") || ""
  const giftReturnTo = buildGiftClaimReturnTo(subdomain, token)
  const [gift, setGift] = useState<GiftPreview | null>(null)
  const [mode, setMode] = useState<"login" | "register">("login")
  const [loading, setLoading] = useState(true)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [claimed, setClaimed] = useState(false)
  const [hasStoredSession, setHasStoredSession] = useState(false)
  // Marketing opt-ins start on at every sign-up; the member can switch either off.
  const [form, setForm] = useState({
    email: "",
    password: "",
    firstName: "",
    lastName: "",
    phone: "",
    marketingEmailOptIn: true,
    marketingSmsOptIn: true,
  })

  useEffect(() => {
    setHasStoredSession(Boolean(readStoredClientToken(subdomain)))
    fetch(`/api/booking/${subdomain}/gifts/claim?token=${encodeURIComponent(token)}`, { cache: "no-store" })
      .then(async (response) => {
        const data = await response.json()
        if (!response.ok) throw new Error(data.error || "Gift link is invalid")
        setGift(data)
        setMode(data.recipientHasAccount ? "login" : "register")
        setForm((current) => ({
          ...current,
          firstName: data.recipientFirstName || current.firstName,
          lastName: data.recipientLastName || current.lastName,
        }))
      })
      .catch((reason) => setError(friendlyErrorMessage(reason, "Gift link is invalid")))
      .finally(() => setLoading(false))
  }, [subdomain, token])

  async function claim(activeToken = readStoredClientToken(subdomain)) {
    if (!activeToken) return false
    const response = await fetch(`/api/booking/${subdomain}/gifts/claim`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${activeToken}` },
      body: JSON.stringify({ token }),
    })
    const data = await response.json()
    if (!response.ok) throw new Error(data.error || "Gift could not be claimed")
    setClaimed(true)
    router.replace(`/${subdomain}/account`)
    return true
  }

  async function showRecipientAuthentication(message?: string) {
    await clearExpiredClientSession(subdomain)
    setHasStoredSession(false)
    setMode(gift?.recipientHasAccount ? "login" : "register")
    setError(message || null)
  }

  async function handleAuth(event: FormEvent) {
    event.preventDefault()
    setWorking(true)
    setError(null)
    try {
      const response = await fetch(
        mode === "register" ? `/api/booking/${subdomain}/gifts/register` : `/api/booking/${subdomain}/login`,
        {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(mode === "register" ? { ...form, token } : form),
      })
      const data = await response.json()
      if (!response.ok) {
        if (mode === "register" && /already exists/i.test(data.error || "")) setMode("login")
        throw new Error(data.error || "Could not sign in")
      }
      if (data.requiresPasswordReset && typeof data.redirectTo === "string") {
        router.push(`${data.redirectTo}&returnTo=${encodeURIComponent(giftReturnTo)}`)
        return
      }
      if (typeof data.token !== "string") throw new Error("Could not create a client session")
      storeClientToken(subdomain, data.token)
      setHasStoredSession(true)
      await claim(data.token)
    } catch (reason) {
      const message = friendlyErrorMessage(reason, "Gift could not be claimed")
      if (/sign in with .+ to claim this gift/i.test(message)) {
        await showRecipientAuthentication(
          `This gift belongs to ${gift?.recipientEmailHint || "the email recipient"}. Sign in below to claim it.`
        )
      } else {
        setError(message)
      }
    } finally {
      setWorking(false)
    }
  }

  async function handleExistingSessionClaim() {
    setWorking(true)
    setError(null)
    try {
      const didClaim = await claim()
      if (!didClaim) setError("Sign in or create an account to claim this gift")
    } catch (reason) {
      const message = friendlyErrorMessage(reason, "Gift could not be claimed")
      if (/sign in with .+ to claim this gift/i.test(message)) {
        await showRecipientAuthentication(
          `This gift belongs to ${gift?.recipientEmailHint || "the email recipient"}. Sign in below to claim it.`
        )
      } else {
        setError(message)
      }
    } finally {
      setWorking(false)
    }
  }

  if (loading) return <div className="flex min-h-[60vh] items-center justify-center"><Loader2 className="h-8 w-8 animate-spin" /></div>

  const primary = gift?.studio.primaryColor || "#7c3aed"
  return (
    <main className="mx-auto flex min-h-[70vh] max-w-lg items-center px-4 py-10">
      <Card className="w-full overflow-hidden border-gray-200 shadow-lg">
        <div className="h-2" style={{ backgroundColor: primary }} />
        <CardContent className="space-y-6 p-6 sm:p-8">
          {claimed ? (
            <div className="space-y-5 text-center">
              <CheckCircle className="mx-auto h-16 w-16 text-emerald-500" />
              <div><h1 className="text-2xl font-bold">Gift claimed</h1><p className="mt-2 text-gray-600">{gift?.credits} credit{gift?.credits === 1 ? "" : "s"} are now ready in your account.</p></div>
              <Button className="w-full" style={{ backgroundColor: primary }} onClick={() => router.push(`/${subdomain}/book`)}>Book a class</Button>
              <Button className="w-full" variant="outline" onClick={() => router.push(`/${subdomain}/account`)}>View my account</Button>
            </div>
          ) : gift ? (
            <>
              <div className="text-center">
                <Gift className="mx-auto h-14 w-14" style={{ color: primary }} />
                <p className="mt-4 text-sm font-medium" style={{ color: primary }}>{gift.studio.name}</p>
                <h1 className="mt-1 text-2xl font-bold">{gift.purchaserName} sent you a gift</h1>
                <p className="mt-2 text-gray-600">{gift.offerLabel} · {gift.credits} class credit{gift.credits === 1 ? "" : "s"}</p>
                <p className="mt-2 text-xs text-gray-500">This gift is for {gift.recipientEmailHint}</p>
              </div>

              {hasStoredSession ? (
                <div className="space-y-3">
                  <Button className="w-full" style={{ backgroundColor: primary }} disabled={working} onClick={handleExistingSessionClaim}>
                    {working ? "Claiming…" : "Claim gift with my account"}
                  </Button>
                  <button
                    type="button"
                    className="w-full text-sm underline"
                    disabled={working}
                    onClick={() => void showRecipientAuthentication()}
                  >
                    Sign in with a different account
                  </button>
                </div>
              ) : (
                <form className="space-y-4" onSubmit={handleAuth}>
                  <div className="rounded-lg bg-gray-50 p-3 text-sm text-gray-700">
                    {mode === "login"
                      ? `Sign in to the account for ${gift.recipientEmailHint}.`
                      : `Create an account for ${gift.recipientEmailHint}; the credits will be added automatically.`}
                  </div>
                  {mode === "register" && <div className="grid grid-cols-2 gap-3"><div><Label>First name</Label><Input required value={form.firstName} onChange={(e) => setForm({ ...form, firstName: e.target.value })} /></div><div><Label>Last name</Label><Input required value={form.lastName} onChange={(e) => setForm({ ...form, lastName: e.target.value })} /></div></div>}
                  <div><Label>Email</Label><Input type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></div>
                  <div>
                    <div className="flex items-center justify-between gap-3">
                      <Label>Password</Label>
                      {mode === "login" ? (
                        <button
                          type="button"
                          className="text-xs font-medium underline"
                          onClick={() => {
                            const params = new URLSearchParams({ returnTo: giftReturnTo })
                            if (form.email.trim()) params.set("email", form.email.trim())
                            router.push(`/${subdomain}/forgot-password?${params.toString()}`)
                          }}
                        >
                          Forgot password?
                        </button>
                      ) : null}
                    </div>
                    <Input type="password" required minLength={8} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
                  </div>
                  {mode === "register" && (
                    <>
                      <div>
                        <Label>Phone (Optional)</Label>
                        <Input type="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="For SMS updates" />
                      </div>
                      <div className="space-y-3 rounded-lg border border-gray-200 p-3">
                        <p className="text-sm font-medium text-gray-900">Studio updates</p>
                        <label className="flex items-center justify-between gap-4">
                          <span className="text-sm text-gray-700">Email marketing</span>
                          <Switch checked={form.marketingEmailOptIn} onCheckedChange={(checked) => setForm({ ...form, marketingEmailOptIn: checked })} />
                        </label>
                        <label className="flex items-center justify-between gap-4">
                          <span className="text-sm text-gray-700">SMS marketing</span>
                          <Switch checked={form.marketingSmsOptIn} onCheckedChange={(checked) => setForm({ ...form, marketingSmsOptIn: checked })} />
                        </label>
                        <p className="text-xs text-gray-500">You can switch these off now, or unsubscribe any time.</p>
                      </div>
                    </>
                  )}
                  <Button className="w-full" style={{ backgroundColor: primary }} disabled={working}>{working ? "Please wait…" : mode === "login" ? "Sign in and claim" : "Create account and claim"}</Button>
                  <button type="button" className="w-full text-sm underline" onClick={() => { setMode(mode === "login" ? "register" : "login"); setError(null) }}>{mode === "login" ? "New here? Create an account" : "Already have an account? Sign in"}</button>
                </form>
              )}
              {error && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
            </>
          ) : (
            <div className="text-center"><Gift className="mx-auto h-12 w-12 text-gray-300" /><h1 className="mt-4 text-xl font-bold">Gift unavailable</h1><p className="mt-2 text-sm text-red-600">{error}</p></div>
          )}
        </CardContent>
      </Card>
    </main>
  )
}
