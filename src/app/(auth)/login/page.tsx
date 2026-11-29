"use client"

import { useEffect, useState } from "react"
import { signIn } from "next-auth/react"
import { LOGIN_RATE_LIMITED_ERROR, LOGIN_RATE_LIMITED_MESSAGE } from "@/lib/login-attempt-messages"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { SIGN_IN_ENDED_PARAM, SIGN_IN_RETURN_PARAM, safeReturnPath } from "@/lib/sign-in-return"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"

export default function LoginPage() {
  const router = useRouter()
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  // Sent here because a sign-in ended: say so, and go back to that page afterwards.
  const [returnTo, setReturnTo] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const wanted = safeReturnPath(params.get(SIGN_IN_RETURN_PARAM))
    setReturnTo(wanted)
    if (params.get(SIGN_IN_ENDED_PARAM)) {
      setNotice("Your sign-in has ended. Please sign in again.")
    } else if (wanted) {
      setNotice("Please sign in to carry on where you left off.")
    }
  }, [])

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setLoading(true)
    setError(null)

    const formData = new FormData(e.currentTarget)
    const email = formData.get("email") as string
    const password = formData.get("password") as string

    const result = await signIn("credentials", {
      email,
      password,
      redirect: false,
    })

    if (result?.error) {
      setError(
        result.error === LOGIN_RATE_LIMITED_ERROR
          ? LOGIN_RATE_LIMITED_MESSAGE
          : "Invalid email or password"
      )
      setLoading(false)
    } else {
      // Resolve role on the server after cookie is persisted.
      router.replace(returnTo ? `/post-login?next=${encodeURIComponent(returnTo)}` : "/post-login")
      router.refresh()
    }
  }

  return (
    <Card className="w-full max-w-md">
      <CardHeader className="space-y-1">
        <CardTitle className="text-2xl text-center font-medium tracking-[0.01em]">
          <span
            className="inline-block tracking-[-0.012em]"
            style={{ fontFamily: "var(--font-display), serif" }}
          >
            Welcome to
          </span>{" "}
          <span
            className="inline-block uppercase italic tracking-[-0.035em]"
            style={{ fontFamily: "var(--font-display), serif" }}
          >
            CURRENT
          </span>
        </CardTitle>
        <CardDescription className="text-center">
          Platform login for HQ Admins, Studio Owners & Teachers
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit} className="space-y-4">
          {notice && !error && (
            <div className="rounded-md bg-gray-100 p-3 text-sm text-gray-700" role="status">
              {notice}
            </div>
          )}
          {error && (
            <div className="p-3 text-sm text-red-600 bg-red-50 rounded-md">
              {error}
            </div>
          )}
          <div className="space-y-2">
            <Label htmlFor="email">Email</Label>
            <Input
              id="email"
              name="email"
              type="email"
              placeholder="you@example.com"
              required
            />
          </div>
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="password">Password</Label>
              <Link href="/forgot-password" className="text-xs text-violet-600 hover:underline">
                Forgot password?
              </Link>
            </div>
            <Input
              id="password"
              name="password"
              type="password"
              required
            />
          </div>
          <Button type="submit" className="w-full" disabled={loading}>
            {loading ? "Signing in..." : "Sign In"}
          </Button>
        </form>
      </CardContent>
      <CardFooter className="flex flex-col space-y-2">
        <p className="text-sm text-muted-foreground text-center">
          New studio?{" "}
          <Link href="/register" className="text-violet-600 hover:underline">
            Contact us
          </Link>
        </p>
        <p className="text-xs text-muted-foreground text-center">
          Customers: Please book through your studio&apos;s booking page
        </p>
      </CardFooter>
    </Card>
  )
}
