"use client"

import { useState, use, Suspense } from "react"
import { useSearchParams, useRouter } from "next/navigation"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { ArrowLeft, Lock, Loader2, CheckCircle, AlertCircle } from "lucide-react"
import { storeClientToken } from "@/lib/client-browser-session"
import { clientAuthReturnLabel, normalizeClientAuthReturnTo } from "@/lib/gift-claim-return"

function ResetPasswordForm({ subdomain }: { subdomain: string }) {
  const searchParams = useSearchParams()
  const router = useRouter()
  const token = searchParams.get("token")
  const mode = searchParams.get("mode")
  // Only a gift claim or special offer on this studio, the same rule the server uses.
  const returnTo = normalizeClientAuthReturnTo(searchParams.get("returnTo"), subdomain) || ""
  const isSetup = mode === "setup"
  
  const [password, setPassword] = useState("")
  const [confirmPassword, setConfirmPassword] = useState("")
  const [loading, setLoading] = useState(false)
  const [success, setSuccess] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setError(null)

    if (password !== confirmPassword) {
      setError("Passwords do not match")
      return
    }

    if (password.length < 8) {
      setError("Password must be at least 8 characters")
      return
    }

    setLoading(true)

    try {
      const res = await fetch(`/api/booking/${subdomain}/reset-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, password, mode, returnTo })
      })

      const data = await res.json().catch(() => null)

      if (res.ok) {
        if (typeof data?.token === "string") storeClientToken(subdomain, data.token)
        setSuccess(true)
        setTimeout(() => {
          const target = data?.redirectTo || `/${subdomain}/account`
          // Back to an offer with a full page load, so it starts without Clarity (see layout.tsx).
          if (target.includes("/offer/")) window.location.assign(target)
          else router.push(target)
        }, 3000)
      } else {
        setError(data?.error || "We couldn't reset your password. Please request a new link and try again.")
      }
    } catch {
      setError("Something went wrong. Please try again.")
    } finally {
      setLoading(false)
    }
  }

  if (!token) {
    return (
      <Card className="w-full max-w-md border-0 shadow-xl">
        <CardHeader className="space-y-1 text-center">
          <div className="w-16 h-16 bg-red-100 rounded-full flex items-center justify-center mx-auto mb-4">
            <AlertCircle className="h-8 w-8 text-red-600" />
          </div>
          <CardTitle className="text-2xl font-bold">Invalid Link</CardTitle>
          <CardDescription>
            This password reset link is invalid or has expired.
          </CardDescription>
        </CardHeader>
        <CardFooter className="justify-center">
          <Link href={`/${subdomain}/forgot-password`}>
            <Button>Request New Link</Button>
          </Link>
        </CardFooter>
      </Card>
    )
  }

  if (success) {
    return (
      <Card className="w-full max-w-md border-0 shadow-xl">
        <CardHeader className="space-y-1 text-center">
          <div className="w-16 h-16 bg-green-100 rounded-full flex items-center justify-center mx-auto mb-4">
            <CheckCircle className="h-8 w-8 text-green-600" />
          </div>
          <CardTitle className="text-2xl font-bold">{isSetup ? "Password Set!" : "Password Reset!"}</CardTitle>
          <CardDescription>
            {isSetup
              ? returnTo.includes("/vault/")
                ? "Your password has been set successfully. Taking you back to your video..."
                : clientAuthReturnLabel(returnTo) === "booking"
                  ? "Your password has been set successfully. Taking you back to your booking..."
                  : "Your password has been set successfully. Taking you to your account..."
              : returnTo
                ? `Your password has been reset successfully. Taking you back to your ${clientAuthReturnLabel(returnTo)}...`
                : "Your password has been reset successfully. Taking you to your account..."}
          </CardDescription>
        </CardHeader>
        <CardFooter className="justify-center">
          <a href={returnTo || `/${subdomain}/account`} className="text-sm text-violet-600 hover:underline">
            Click here if not redirected
          </a>
        </CardFooter>
      </Card>
    )
  }

  return (
    <Card className="w-full max-w-md border-0 shadow-xl">
      <CardHeader className="space-y-1">
        <CardTitle className="text-2xl font-bold text-center">
          {isSetup ? "Set Your Password" : "Reset Your Password"}
        </CardTitle>
        <CardDescription className="text-center">
          {isSetup ? "Create a password for your Reformed account" : "Enter your new password below"}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit} className="space-y-4">
          {error && (
            <div className="p-3 text-sm text-red-600 bg-red-50 rounded-md">
              {error}
            </div>
          )}
          <div className="space-y-2">
            <Label htmlFor="password">New Password</Label>
            <Input
              id="password"
              type="password"
              placeholder="••••••••"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="confirmPassword">Confirm Password</Label>
            <Input
              id="confirmPassword"
              type="password"
              placeholder="••••••••"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              required
            />
          </div>
          <Button type="submit" className="w-full bg-violet-600 hover:bg-violet-700" disabled={loading}>
            {loading ? (
              <>
                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                Resetting...
              </>
            ) : (
              <>
                <Lock className="h-4 w-4 mr-2" />
                {isSetup ? "Set Password" : "Reset Password"}
              </>
            )}
          </Button>
        </form>
      </CardContent>
      <CardFooter className="justify-center">
        <a
          href={returnTo || `/${subdomain}/account`}
          className="text-sm text-violet-600 hover:underline flex items-center gap-2"
        >
          <ArrowLeft className="h-4 w-4" />
          {returnTo
            ? { offer: "Back to the offer", video: "Back to the video", booking: "Back to your booking", gift: "Back to Gift" }[clientAuthReturnLabel(returnTo) || "gift"]
            : "Back to Login"}
        </a>
      </CardFooter>
    </Card>
  )
}

export default function ClientResetPasswordPage({
  params
}: {
  params: Promise<{ subdomain: string }>
}) {
  const { subdomain } = use(params)

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-violet-50 to-pink-50 p-4">
      <Suspense fallback={<div>Loading...</div>}>
        <ResetPasswordForm subdomain={subdomain} />
      </Suspense>
    </div>
  )
}
