"use client"

import { useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { storeClientToken } from "@/lib/client-browser-session"
import { friendlyErrorMessage } from "@/lib/plain-words"

/**
 * Free vault videos need a member login (Charlie, 26 Oct 2026). Many members have never set a
 * password, so "Set or reset your password" brings them back to the same video afterwards.
 */
export function VaultLoginPanel({
  subdomain,
  returnTo,
  primaryColor,
  onLoggedIn,
}: {
  subdomain: string
  returnTo: string
  primaryColor: string
  onLoggedIn: () => void
}) {
  const router = useRouter()
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/booking/${subdomain}/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) throw new Error(data?.error || "That email and password didn't match.")
      if (data?.requiresPasswordReset && typeof data.redirectTo === "string") {
        router.push(`${data.redirectTo}&returnTo=${encodeURIComponent(returnTo)}`)
        return
      }
      if (typeof data?.token !== "string") throw new Error("Logging in didn't work. Please try again.")
      storeClientToken(subdomain, data.token)
      onLoggedIn()
    } catch (err) {
      setError(friendlyErrorMessage(err, "Logging in didn't work. Please try again."))
    } finally {
      setLoading(false)
    }
  }

  const resetHref = `/${subdomain}/forgot-password?${new URLSearchParams({ returnTo, ...(email ? { email } : {}) }).toString()}`

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4 rounded-2xl border border-gray-200 bg-white p-5">
      <div>
        <h3 className="text-base font-semibold text-gray-900">Log in to watch</h3>
        <p className="text-sm text-gray-600">Free videos are open to everyone with an account at the studio.</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="vault-login-email">Email</Label>
          <Input id="vault-login-email" type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="vault-login-password">Password</Label>
          <Input
            id="vault-login-password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </div>
      </div>
      {error ? <p className="text-sm text-red-600">{error}</p> : null}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Button type="submit" disabled={loading} style={{ backgroundColor: primaryColor }}>
          {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
          Log in
        </Button>
        <div className="flex flex-col gap-1 text-sm sm:items-end">
          <Link href={resetHref} className="text-gray-700 underline underline-offset-2">
            Never set a password? Set one here
          </Link>
          <Link href={`/${subdomain}/account`} className="text-gray-500 underline underline-offset-2">
            New to the studio? Create an account
          </Link>
        </div>
      </div>
    </form>
  )
}
