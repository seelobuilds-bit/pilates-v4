"use client"

import { use, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { ArrowLeft, Calendar, Clock, Eye, Loader2, Mail, MessageSquare, MousePointer, Send, Users } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"

type CampaignDetail = {
  id: string
  name: string
  channel: "EMAIL" | "SMS"
  status: "DRAFT" | "SCHEDULED" | "SENDING" | "SENT" | "PAUSED" | "CANCELLED"
  totalRecipients: number
  sentCount: number
  openedCount: number
  clickedCount: number
  failedCount: number
  subject: string | null
  body: string
  scheduledAt: string | null
  sentAt: string | null
  location?: { id: string; name: string } | null
  segments?: Array<{ id: string; name: string }>
}

export default function CampaignDetailPage({
  params,
}: {
  params: Promise<{ campaignId: string }>
}) {
  const { campaignId } = use(params)
  const [campaign, setCampaign] = useState<CampaignDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    async function loadCampaign() {
      try {
        const res = await fetch(`/api/studio/campaigns/${campaignId}`)
        const data = await res.json().catch(() => null)
        if (!res.ok) {
          setError(data?.error || "Campaign not found")
          return
        }
        setCampaign(data.campaign)
      } catch (err) {
        console.error("Failed to load campaign", err)
        setError("Campaign not found")
      } finally {
        setLoading(false)
      }
    }

    loadCampaign()
  }, [campaignId])

  const stats = useMemo(() => {
    if (!campaign) return { openRate: 0, clickRate: 0 }
    const divisor = Math.max(campaign.sentCount, 1)
    return {
      openRate: Math.round((campaign.openedCount / divisor) * 100),
      clickRate: Math.round((campaign.clickedCount / divisor) * 100),
    }
  }, [campaign])

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50/50 px-3 py-4 sm:px-4 sm:py-5 lg:p-8 flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-violet-600" />
      </div>
    )
  }

  if (!campaign) {
    return (
      <div className="min-h-screen bg-gray-50/50 px-3 py-4 sm:px-4 sm:py-5 lg:p-8">
        <div className="py-16 text-center">
          <p className="text-gray-500">{error || "Campaign not found"}</p>
          <Link href="/studio/marketing?tab=campaigns" className="mt-4 inline-block text-violet-600 hover:text-violet-700">
            Back to Campaigns
          </Link>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-gray-50/50 px-3 py-4 sm:px-4 sm:py-5 lg:p-8">
      <div className="mb-8">
        <Link href="/studio/marketing?tab=campaigns" className="mb-4 inline-flex items-center gap-2 text-sm text-gray-500 hover:text-gray-900">
          <ArrowLeft className="h-4 w-4" />
          Back to Campaigns
        </Link>
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-start gap-4">
            <div className={`flex h-12 w-12 items-center justify-center rounded-xl ${campaign.channel === "EMAIL" ? "bg-violet-100" : "bg-blue-100"}`}>
              {campaign.channel === "EMAIL" ? (
                <Mail className="h-6 w-6 text-violet-600" />
              ) : (
                <MessageSquare className="h-6 w-6 text-blue-600" />
              )}
            </div>
            <div>
              <h1 className="text-2xl font-bold text-gray-900">{campaign.name}</h1>
              <div className="mt-1 flex flex-wrap items-center gap-3">
                <Badge variant="secondary">{campaign.status.toLowerCase()}</Badge>
                {campaign.location ? <Badge variant="secondary">{campaign.location.name}</Badge> : null}
                {campaign.segments?.length ? (
                  <Badge variant="secondary">
                    {campaign.segments.length === 1 ? campaign.segments[0].name : `${campaign.segments.length} segments`}
                  </Badge>
                ) : (
                  <Badge variant="secondary">All subscribers</Badge>
                )}
                <span className="text-sm text-gray-500 flex items-center gap-1">
                  {campaign.status === "SCHEDULED" && campaign.scheduledAt ? (
                    <>
                      <Clock className="h-4 w-4" />
                      Scheduled for {new Date(campaign.scheduledAt).toLocaleString()}
                    </>
                  ) : campaign.sentAt ? (
                    <>
                      <Calendar className="h-4 w-4" />
                      Sent {new Date(campaign.sentAt).toLocaleString()}
                    </>
                  ) : null}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="mb-8 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
        <Card className="border-0 shadow-sm"><CardContent className="p-4"><div className="flex items-center gap-3"><Users className="h-5 w-5 text-gray-400" /><div><p className="text-2xl font-bold text-gray-900">{campaign.sentCount || campaign.totalRecipients}</p><p className="text-xs text-gray-500">Recipients</p></div></div></CardContent></Card>
        <Card className="border-0 shadow-sm"><CardContent className="p-4"><div className="flex items-center gap-3"><Eye className="h-5 w-5 text-violet-500" /><div><p className="text-2xl font-bold text-gray-900">{stats.openRate}%</p><p className="text-xs text-gray-500">Open Rate</p></div></div></CardContent></Card>
        <Card className="border-0 shadow-sm"><CardContent className="p-4"><div className="flex items-center gap-3"><MousePointer className="h-5 w-5 text-teal-500" /><div><p className="text-2xl font-bold text-gray-900">{stats.clickRate}%</p><p className="text-xs text-gray-500">Click Rate</p></div></div></CardContent></Card>
        <Card className="border-0 shadow-sm"><CardContent className="p-4"><div className="flex items-center gap-3"><Send className="h-5 w-5 text-amber-500" /><div><p className="text-2xl font-bold text-gray-900">{campaign.failedCount}</p><p className="text-xs text-gray-500">Failed</p></div></div></CardContent></Card>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <Card className="border-0 shadow-sm">
            <CardContent className="p-6">
              <h2 className="mb-4 text-lg font-semibold text-gray-900">Message Content</h2>
              {campaign.subject ? (
                <div className="mb-4">
                  <p className="mb-2 text-sm text-gray-500">Subject</p>
                  <div className="rounded-lg bg-gray-50 p-3 font-medium text-gray-900">{campaign.subject}</div>
                </div>
              ) : null}
              <p className="mb-2 text-sm text-gray-500">Body</p>
              <div className="whitespace-pre-wrap rounded-lg bg-gray-50 p-4 text-sm text-gray-700">{campaign.body}</div>
            </CardContent>
          </Card>
        </div>

        <div>
          <Card className="border-0 shadow-sm">
            <CardContent className="space-y-4 p-6">
              <h2 className="text-lg font-semibold text-gray-900">Campaign Details</h2>
              <div>
                <p className="text-sm text-gray-500">Channel</p>
                <p className="font-medium text-gray-900">{campaign.channel === "EMAIL" ? "Email" : "SMS"}</p>
              </div>
              <div>
                <p className="text-sm text-gray-500">Status</p>
                <p className="font-medium text-gray-900">{campaign.status}</p>
              </div>
              <div>
                <p className="text-sm text-gray-500">Audience</p>
                <p className="font-medium text-gray-900">
                  {campaign.segments?.length
                    ? campaign.segments.map((segment) => segment.name).join(", ")
                    : "All subscribers"}
                </p>
              </div>
              <div>
                <p className="text-sm text-gray-500">Recipients</p>
                <p className="font-medium text-gray-900">{campaign.totalRecipients}</p>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  )
}
