"use client"

import { useState } from "react"
import { AlertCircle, CheckCircle, Loader2, Lock } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { storedClientAuthHeaders } from "@/lib/client-browser-session"
import { friendlyErrorMessage } from "@/lib/plain-words"

export function ClientPasswordSettings({
  subdomain,
  primaryColor,
}: {
  subdomain: string
  primaryColor: string
}) {
  const [currentPassword, setCurrentPassword] = useState("")
  const [newPassword, setNewPassword] = useState("")
  const [confirmPassword, setConfirmPassword] = useState("")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    setSuccess(null)

    if (newPassword !== confirmPassword) {
      setError("New passwords do not match")
      return
    }
    if (newPassword.length < 8) {
      setError("New password must be at least 8 characters")
      return
    }

    setSaving(true)
    try {
      const response = await fetch(`/api/booking/${subdomain}/change-password`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          ...storedClientAuthHeaders(subdomain),
        },
        body: JSON.stringify({ currentPassword, newPassword }),
      })
      const data = await response.json().catch(() => null)
      if (!response.ok) {
        throw new Error(data?.error || "We couldn't change your password. Please try again.")
      }

      setCurrentPassword("")
      setNewPassword("")
      setConfirmPassword("")
      setSuccess(data?.message || "Password changed successfully")
    } catch (reason) {
      setError(friendlyErrorMessage(reason, "We couldn't change your password. Please try again."))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card className="mt-6 border-0 shadow-sm">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-lg">
          <Lock className="h-5 w-5" style={{ color: primaryColor }} />
          Password &amp; Security
        </CardTitle>
        <CardDescription>Change your password while signed in.</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit} className="max-w-xl space-y-4">
          {error && (
            <div className="flex items-start gap-2 rounded-lg bg-red-50 p-3 text-sm text-red-700" role="alert">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}
          {success && (
            <div className="flex items-start gap-2 rounded-lg bg-green-50 p-3 text-sm text-green-700" role="status">
              <CheckCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{success}</span>
            </div>
          )}
          <div className="space-y-2">
            <Label htmlFor="currentPassword">Current Password</Label>
            <Input
              id="currentPassword"
              type="password"
              autoComplete="current-password"
              value={currentPassword}
              onChange={(event) => setCurrentPassword(event.target.value)}
              maxLength={128}
              required
            />
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="newPassword">New Password</Label>
              <Input
                id="newPassword"
                type="password"
                autoComplete="new-password"
                value={newPassword}
                onChange={(event) => setNewPassword(event.target.value)}
                minLength={8}
                maxLength={128}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="confirmNewPassword">Confirm New Password</Label>
              <Input
                id="confirmNewPassword"
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                minLength={8}
                maxLength={128}
                required
              />
            </div>
          </div>
          <Button type="submit" disabled={saving} style={{ backgroundColor: primaryColor }}>
            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Lock className="mr-2 h-4 w-4" />}
            {saving ? "Changing…" : "Change Password"}
          </Button>
        </form>
      </CardContent>
    </Card>
  )
}
