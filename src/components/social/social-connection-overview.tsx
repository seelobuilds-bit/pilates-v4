"use client"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Instagram, Loader2, PlugZap, RefreshCw, Unplug } from "lucide-react"

export type SocialAccountHealth = {
  connectedAt: string
  loginExpiresAt: string | null
  loginState: "ok" | "renewing_soon" | "expired" | "test_mode" | "disconnected"
  /** Studio accounts only: when replies (the Instagram message subscription) were last switched on. */
  repliesOnSince: string | null
}

type SocialAccount = {
  id: string
  platform: "INSTAGRAM" | "TIKTOK"
  username: string
  isActive: boolean
  ownerType?: "STUDIO" | "TEACHER"
  _count?: { flows: number; messages: number }
  health?: SocialAccountHealth | null
}

type SocialProviderStatusPayload = {
  mode: "SIMULATED_BETA" | "LIVE"
  liveEnabled: boolean
  providers: {
    instagram: { ready: boolean; missingEnv: string[]; connectSite?: { allowed: boolean; message: string | null } }
    tiktok: { ready: boolean; missingEnv: string[] }
  }
}

type Props = {
  title: string
  description: string
  ownerFocus: "STUDIO" | "TEACHER"
  accounts: SocialAccount[]
  isSimulatedSocialMode: boolean
  providerStatus: SocialProviderStatusPayload | null
  disconnectingAccountId: string | null
  onConnectAccount: () => void
  onDisconnectAccount: (accountId: string) => void
  /** Starts the Instagram login again for an account that is already connected. */
  onReconnectAccount?: (platform: "INSTAGRAM" | "TIKTOK") => void
}

function providerLabel(platform: "INSTAGRAM" | "TIKTOK") {
  return platform === "INSTAGRAM" ? "Instagram" : "TikTok"
}

function providerReady(
  providerStatus: SocialProviderStatusPayload | null,
  platform: "INSTAGRAM" | "TIKTOK"
) {
  if (!providerStatus) return null
  return platform === "INSTAGRAM" ? providerStatus.providers.instagram : providerStatus.providers.tiktok
}

function formatDay(value: string | null) {
  if (!value) return null
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return null
  return new Intl.DateTimeFormat("en-IE", { day: "numeric", month: "short", year: "numeric" }).format(date)
}

const LOGIN_STATE_TEXT: Record<SocialAccountHealth["loginState"], { label: string; tone: string }> = {
  ok: { label: "Login OK", tone: "bg-emerald-100 text-emerald-700" },
  renewing_soon: { label: "Login ends soon", tone: "bg-amber-100 text-amber-800" },
  expired: { label: "Logged out: reconnect", tone: "bg-red-100 text-red-700" },
  test_mode: { label: "Test connection", tone: "bg-slate-100 text-slate-700" },
  disconnected: { label: "Removed in Instagram: reconnect", tone: "bg-red-100 text-red-700" },
}

/** Connected date, login end date and replies, in plain words. */
export function InstagramHealthLines({ account }: { account: SocialAccount }) {
  const health = account.health
  if (!health) return null
  const expires = formatDay(health.loginExpiresAt)
  const state = LOGIN_STATE_TEXT[health.loginState]
  return (
    <div className="mt-2 space-y-1 text-xs text-gray-600">
      <div className="flex flex-wrap items-center gap-2">
        <Badge className={state.tone}>{state.label}</Badge>
        {account.ownerType !== "TEACHER" && (
          <Badge className={health.repliesOnSince ? "bg-emerald-100 text-emerald-700" : "bg-slate-100 text-slate-700"}>
            {health.repliesOnSince ? "Replies on" : "Replies off"}
          </Badge>
        )}
      </div>
      <p>Connected {formatDay(health.connectedAt) ?? ""}</p>
      {expires && (health.loginState === "ok" || health.loginState === "renewing_soon") && (
        <p>Login runs to {expires} and renews automatically.</p>
      )}
    </div>
  )
}

/** A one-line Instagram status with a button to the connection, for other tabs (e.g. Auto stories). */
export function InstagramConnectionStrip({
  accounts,
  onConnect,
  onManage,
}: {
  accounts: SocialAccount[]
  /** Opens the Instagram login (nothing connected, or the login needs renewing). */
  onConnect: () => void
  /** Shows the connection on Tools & Automation. */
  onManage: () => void
}) {
  const account = accounts.find((item) => item.platform === "INSTAGRAM" && item.ownerType !== "TEACHER" && item.isActive)
    ?? accounts.find((item) => item.platform === "INSTAGRAM" && item.ownerType !== "TEACHER")
  const health = account?.health
  const expires = formatDay(health?.loginExpiresAt ?? null)
  const needsAction = !account || health?.loginState === "expired" || health?.loginState === "disconnected"
  return (
    <Card className="border-0 shadow-sm">
      <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-br from-purple-500 to-pink-500">
            <Instagram className="h-4 w-4 text-white" />
          </div>
          <div className="text-sm">
            {account ? (
              <>
                <p className="font-medium text-gray-900">
                  Instagram: @{account.username}
                  {health && <span className="ml-2 font-normal text-gray-600">{LOGIN_STATE_TEXT[health.loginState].label}</span>}
                </p>
                <p className="text-gray-600">
                  {health?.repliesOnSince ? "Replies on" : "Replies off"}
                  {expires && !needsAction ? ` · login runs to ${expires} and renews automatically` : ""}
                </p>
              </>
            ) : (
              <>
                <p className="font-medium text-gray-900">Instagram isn&apos;t connected yet</p>
                <p className="text-gray-600">Connect your studio&apos;s Instagram (Business or Creator account) to post stories.</p>
              </>
            )}
          </div>
        </div>
        <Button
          size="sm"
          onClick={needsAction ? onConnect : onManage}
          className={needsAction ? "bg-violet-600 hover:bg-violet-700" : undefined}
          variant={needsAction ? "default" : "outline"}
        >
          {!account ? "Connect Instagram" : needsAction ? "Reconnect Instagram" : "Manage connection"}
        </Button>
      </CardContent>
    </Card>
  )
}

export function SocialConnectionOverview({
  title,
  description,
  ownerFocus,
  accounts,
  isSimulatedSocialMode,
  providerStatus,
  disconnectingAccountId,
  onConnectAccount,
  onDisconnectAccount,
  onReconnectAccount,
}: Props) {
  const primaryAccounts = accounts.filter((account) => account.ownerType === ownerFocus)
  const sharedAccounts = accounts.filter((account) => account.ownerType && account.ownerType !== ownerFocus)

  return (
    <Card className="border-0 shadow-sm">
      <CardContent className="p-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <PlugZap className="h-5 w-5 text-violet-500" />
              <h3 className="font-semibold text-gray-900">{title}</h3>
              <Badge variant="secondary">
                {isSimulatedSocialMode ? "Simulated beta" : "OAuth connection"}
              </Badge>
            </div>
            <p className="max-w-2xl text-sm text-gray-600">{description}</p>

            <div className="flex flex-wrap gap-2">
              {(["INSTAGRAM", "TIKTOK"] as const).map((platform) => {
                const readiness = providerReady(providerStatus, platform)
                const isReady = isSimulatedSocialMode || readiness?.ready
                return (
                  <Badge
                    key={platform}
                    variant="outline"
                    className={isReady ? "border-emerald-200 text-emerald-700" : "border-amber-200 text-amber-700"}
                  >
                    {providerLabel(platform)}: {isReady ? "ready" : "config needed"}
                  </Badge>
                )
              })}
              <Badge variant="outline">
                {primaryAccounts.length} {ownerFocus === "STUDIO" ? "studio" : "teacher"} account{primaryAccounts.length === 1 ? "" : "s"}
              </Badge>
              {sharedAccounts.length > 0 && (
                <Badge variant="outline">
                  {sharedAccounts.length} shared {sharedAccounts.length === 1 ? "account" : "accounts"}
                </Badge>
              )}
            </div>
          </div>

          <Button onClick={onConnectAccount} className="bg-violet-600 hover:bg-violet-700">
            Connect account
          </Button>
        </div>

        {!isSimulatedSocialMode && providerStatus?.providers.instagram.connectSite?.allowed === false && (
          <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            {providerStatus.providers.instagram.connectSite.message}
          </div>
        )}

        <div className="mt-5 space-y-4">
          {primaryAccounts.length === 0 ? (
            <div className="rounded-lg border border-dashed border-gray-200 bg-gray-50 p-4 text-sm text-gray-600">
              No {ownerFocus === "STUDIO" ? "studio-owned" : "teacher-owned"} Instagram or TikTok account is connected yet.
              {ownerFocus === "STUDIO" && " Each studio connects its own Instagram (a Business or Creator account) from the owner's login."}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
              {primaryAccounts.map((account) => (
                <div key={account.id} className="flex items-start gap-4 rounded-lg border bg-gray-50 p-4">
                  <div
                    className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full ${
                      account.platform === "INSTAGRAM" ? "bg-gradient-to-br from-purple-500 to-pink-500" : "bg-black"
                    }`}
                  >
                    {account.platform === "INSTAGRAM" ? (
                      <Instagram className="h-5 w-5 text-white" />
                    ) : (
                      <span className="text-sm font-bold text-white">TT</span>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="truncate font-medium text-gray-900">@{account.username}</p>
                      <Badge variant="secondary">{account.ownerType === "TEACHER" ? "Teacher" : "Studio"}</Badge>
                      {account.isActive && <Badge className="bg-emerald-100 text-emerald-700">Active</Badge>}
                    </div>
                    <p className="text-sm text-gray-500">
                      {(account._count?.flows || 0)} flows • {(account._count?.messages || 0)} messages
                    </p>
                    {account.platform === "INSTAGRAM" && <InstagramHealthLines account={account} />}
                  </div>
                  <div className="flex flex-col items-end gap-1">
                    {account.platform === "INSTAGRAM" && onReconnectAccount && !isSimulatedSocialMode && (
                      <Button variant="ghost" size="sm" onClick={() => onReconnectAccount("INSTAGRAM")}>
                        <RefreshCw className="mr-2 h-4 w-4" />
                        Reconnect
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        const warning = `Disconnect @${account.username}? CURRENT stops posting and replying for it, and its automation flows and saved messages are removed. You can connect it again any time.`
                        if (typeof window !== "undefined" && !window.confirm(warning)) return
                        onDisconnectAccount(account.id)
                      }}
                      disabled={disconnectingAccountId === account.id}
                    >
                      {disconnectingAccountId === account.id ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <>
                          <Unplug className="mr-2 h-4 w-4" />
                          Disconnect
                        </>
                      )}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {sharedAccounts.length > 0 && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
              <p className="text-sm font-medium text-slate-900">
                Also available in this workspace
              </p>
              <div className="mt-2 flex flex-wrap gap-2 text-sm text-slate-600">
                {sharedAccounts.map((account) => (
                  <span key={account.id} className="rounded-full bg-white px-3 py-1">
                    @{account.username} ({account.ownerType === "TEACHER" ? "Teacher" : "Studio"})
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  )
}
