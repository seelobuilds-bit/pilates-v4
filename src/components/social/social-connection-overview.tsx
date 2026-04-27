"use client"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Instagram, Loader2, PlugZap, Unplug } from "lucide-react"

type SocialAccount = {
  id: string
  platform: "INSTAGRAM" | "TIKTOK"
  username: string
  isActive: boolean
  ownerType?: "STUDIO" | "TEACHER"
  _count?: { flows: number; messages: number }
}

type SocialProviderStatusPayload = {
  mode: "SIMULATED_BETA" | "LIVE"
  liveEnabled: boolean
  providers: {
    instagram: { ready: boolean; missingEnv: string[] }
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

        <div className="mt-5 space-y-4">
          {primaryAccounts.length === 0 ? (
            <div className="rounded-lg border border-dashed border-gray-200 bg-gray-50 p-4 text-sm text-gray-600">
              No {ownerFocus === "STUDIO" ? "studio-owned" : "teacher-owned"} Instagram or TikTok account is connected yet.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
              {primaryAccounts.map((account) => (
                <div key={account.id} className="flex items-center gap-4 rounded-lg border bg-gray-50 p-4">
                  <div
                    className={`flex h-11 w-11 items-center justify-center rounded-full ${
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
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => onDisconnectAccount(account.id)}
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
