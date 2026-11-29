"use client"

import { useEffect, useState, use } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { ArrowLeft, Mail, Loader2, CheckCircle } from "lucide-react"
import { clientAuthReturnLabel, normalizeClientAuthReturnTo } from "@/lib/gift-claim-return"

export default function ClientForgotPasswordPage({
  params
}: {
  params: Promise<{ subdomain: string }>
}) {
  const { subdomain } = use(params)
  const [email, setEmail] = useState("")
  const [returnTo, setReturnTo] = useState("")
  const [loading, setLoading] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const search = new URLSearchParams(window.location.search)
    setEmail(search.get("email") || "")
    // Only a gift claim, special offer, video or class booking link on this studio, the same rule the server uses.
    setReturnTo(normalizeClientAuthReturnTo(search.get("returnTo"), subdomain) || "")
  }, [subdomain])

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setLoading(true)
    setError(null)

    try {
      const res = await fetch(`/api/booking/${subdomain}/forgot-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, returnTo })
      })

      if (res.ok) {
        setSubmitted(true)
      } else {
        const data = await res.json()
        setError(data.error || "Failed to send reset link")
      }
    } catch {
      setError("Something went wrong. Please try again.")
    } finally {
      setLoading(false)
    }
  }

  if (submitted) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-violet-50 to-pink-50 p-4">
        <Card className="w-full max-w-md border-0 shadow-xl">
          <CardHeader className="space-y-1 text-center">
            <div className="w-16 h-16 bg-green-100 rounded-full flex items-center justify-center mx-auto mb-4">
              <CheckCircle className="h-8 w-8 text-green-600" />
            </div>
            <CardTitle className="text-2xl font-bold">Check Your Email</CardTitle>
            <CardDescription>
              If an account exists for <strong>{email}</strong>, you&apos;ll receive a password reset link shortly.
            </CardDescription>
          </CardHeader>
          <CardContent className="text-center">
            <p className="text-sm text-gray-500 mb-4">
              Didn&apos;t receive the email? Check your spam folder or try again.
            </p>
            <Button
              variant="outline"
              onClick={() => {
                setSubmitted(false)
                setEmail("")
              }}
            >
              Try Again
            </Button>
          </CardContent>
          <CardFooter className="justify-center">
            {/* A full page load: an offer page must start without Clarity (see layout.tsx). */}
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
      </div>
    )
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-violet-50 to-pink-50 p-4">
      <Card className="w-full max-w-md border-0 shadow-xl">
        <CardHeader className="space-y-1">
          <CardTitle className="text-2xl font-bold text-center">
            Forgot Password?
          </CardTitle>
          <CardDescription className="text-center">
            Enter your email and we&apos;ll send you a reset link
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
              <Label htmlFor="email">Email</Label>
              <Input
                id="email"
                type="email"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>
            <Button type="submit" className="w-full bg-violet-600 hover:bg-violet-700" disabled={loading}>
              {loading ? (
                <>
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  Sending...
                </>
              ) : (
                <>
                  <Mail className="h-4 w-4 mr-2" />
                  Send Reset Link
                </>
              )}
            </Button>
          </form>
        </CardContent>
        <CardFooter className="justify-center">
          {/* A full page load: an offer page must start without Clarity (see layout.tsx). */}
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
    </div>
  )
}
