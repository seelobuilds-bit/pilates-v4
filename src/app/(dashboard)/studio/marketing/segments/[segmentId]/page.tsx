"use client"

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useParams, useRouter } from "next/navigation"
import { ArrowLeft, Filter, Loader2, Mail, MessageSquare, Pencil, Search, Send, Trash2, Users } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { formatLocalDate } from "@/lib/date-locale"

const MEMBER_PAGE_SIZE = 100

type SegmentClient = {
  id: string
  firstName: string
  lastName: string
  email: string
  credits: number
  totalBookings: number
  lastBookingAt: string | null
}

type SegmentDetail = {
  id: string
  name: string
  description: string | null
  type: "dynamic"
  clientCount: number
  lastCalculated: string | null
  conditions: string[]
}

type SegmentStats = {
  totalClients: number
  emailReachable: number
  smsReachable: number
  averageBookings: number
}

export default function SegmentDetailPage() {
  // Read the id straight from the address: waiting on the params promise made the server stream the
  // loading placeholder first, and React then holds the real page back ~300 ms so it doesn't flash.
  const { segmentId } = useParams<{ segmentId: string }>()
  const router = useRouter()
  const [segment, setSegment] = useState<SegmentDetail | null>(null)
  const [stats, setStats] = useState<SegmentStats | null>(null)
  const [clients, setClients] = useState<SegmentClient[]>([])
  const [searchQuery, setSearchQuery] = useState("")
  const [loading, setLoading] = useState(true)
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    async function loadSegment() {
      try {
        // Always the current members, never a copy from the dashboard cache.
        const res = await fetch(`/api/studio/segments/${segmentId}`, { cache: "no-store" })
        const data = await res.json().catch(() => null)
        if (!res.ok) {
          setError(data?.error || "Failed to load segment")
          return
        }

        setSegment(data.segment)
        setStats(data.stats)
        setClients(data.clients || [])
      } catch (err) {
        console.error("Failed to load segment", err)
        setError("Failed to load segment")
      } finally {
        setLoading(false)
      }
    }

    loadSegment()
  }, [segmentId])

  const filteredClients = useMemo(() => {
    const query = searchQuery.trim().toLowerCase()
    if (!query) return clients
    return clients.filter((client) =>
      `${client.firstName} ${client.lastName} ${client.email}`.toLowerCase().includes(query)
    )
  }, [clients, searchQuery])
  // Drawing thousands of rows at once froze the page; show them a page at a time (search covers everyone).
  const [visibleCount, setVisibleCount] = useState(MEMBER_PAGE_SIZE)
  const visibleClients = filteredClients.slice(0, visibleCount)

  const handleDelete = async () => {
    const confirmed = window.confirm("Delete this segment? Any automation or campaign using it will need to be retargeted.")
    if (!confirmed) return

    setDeleting(true)
    setError(null)

    try {
      const res = await fetch(`/api/studio/segments/${segmentId}`, { method: "DELETE" })
      const data = await res.json().catch(() => null)
      if (!res.ok) {
        setError(data?.error || "Failed to delete segment")
        return
      }

      router.push("/studio/marketing?tab=segments")
    } catch (err) {
      console.error("Failed to delete segment", err)
      setError("Failed to delete segment")
    } finally {
      setDeleting(false)
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gray-50/50 px-3 py-4 sm:px-4 sm:py-5 lg:p-8">
        <Loader2 className="h-8 w-8 animate-spin text-violet-600" />
      </div>
    )
  }

  if (!segment) {
    return (
      <div className="min-h-screen bg-gray-50/50 px-3 py-4 sm:px-4 sm:py-5 lg:p-8">
        <div className="py-16 text-center">
          <Filter className="mx-auto mb-4 h-12 w-12 text-gray-200" />
          <p className="mb-2 text-gray-500">Segment not found</p>
          <Link href="/studio/marketing?tab=segments">
            <Button variant="outline">Back to Marketing</Button>
          </Link>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-gray-50/50 px-3 py-4 sm:px-4 sm:py-5 lg:p-8">
      <div className="mb-8">
        <Link href="/studio/marketing?tab=segments" className="mb-4 inline-flex items-center gap-2 text-sm text-gray-500 hover:text-gray-900">
          <ArrowLeft className="h-4 w-4" />
          Back to Segments
        </Link>

        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-start gap-4">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-violet-100">
              <Users className="h-6 w-6 text-violet-600" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-3">
                <h1 className="text-2xl font-bold text-gray-900">{segment.name}</h1>
                <Badge variant="secondary">{segment.type}</Badge>
              </div>
              <p className="text-gray-500">{segment.description || "Dynamic audience segment"}</p>
            </div>
          </div>

          <div className="flex flex-col gap-3 sm:flex-row">
            <Link href={`/studio/marketing/segments/${segment.id}/edit`}>
              <Button variant="outline" className="w-full sm:w-auto">
                <Pencil className="mr-2 h-4 w-4" />
                Edit Segment
              </Button>
            </Link>
            <Link href={`/studio/marketing/campaigns/new?segment=${segment.id}`}>
              <Button className="w-full bg-violet-600 hover:bg-violet-700 sm:w-auto">
                <Send className="mr-2 h-4 w-4" />
                Send Campaign
              </Button>
            </Link>
            <Button variant="outline" onClick={handleDelete} disabled={deleting} className="w-full text-red-600 hover:bg-red-50 hover:text-red-700 sm:w-auto">
              {deleting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Trash2 className="mr-2 h-4 w-4" />}
              Delete Segment
            </Button>
          </div>
        </div>
      </div>

      <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Card className="border-0 shadow-sm">
          <CardContent className="p-4">
            <p className="text-xs text-gray-500">Total Clients</p>
            <p className="text-2xl font-bold text-gray-900">{stats?.totalClients ?? segment.clientCount}</p>
          </CardContent>
        </Card>
        <Card className="border-0 shadow-sm">
          <CardContent className="p-4">
            <div className="flex items-center gap-2">
              <Mail className="h-4 w-4 text-emerald-600" />
              <div>
                <p className="text-xs text-gray-500">Can be emailed</p>
                <p className="text-2xl font-bold text-gray-900">{stats?.emailReachable ?? 0}</p>
                <p className="text-[11px] text-gray-400">said yes to marketing emails</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card className="border-0 shadow-sm">
          <CardContent className="p-4">
            <div className="flex items-center gap-2">
              <MessageSquare className="h-4 w-4 text-blue-600" />
              <div>
                <p className="text-xs text-gray-500">Can be texted</p>
                <p className="text-2xl font-bold text-gray-900">{stats?.smsReachable ?? 0}</p>
                <p className="text-[11px] text-gray-400">said yes to marketing texts</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card className="border-0 shadow-sm">
          <CardContent className="p-4">
            <p className="text-xs text-gray-500">Average Bookings</p>
            <p className="text-2xl font-bold text-gray-900">{stats?.averageBookings ?? 0}</p>
          </CardContent>
        </Card>
      </div>

      {segment.conditions.length > 0 ? (
        <Card className="mb-6 border-0 shadow-sm">
          <CardContent className="p-6">
            <div className="mb-3 flex items-center gap-2">
              <Filter className="h-4 w-4 text-gray-400" />
              <p className="text-sm font-medium text-gray-700">Segment Rules</p>
            </div>
            <div className="flex flex-wrap gap-2">
              {segment.conditions.map((condition) => (
                <span key={condition} className="rounded-full bg-violet-50 px-3 py-1 text-sm text-violet-700">
                  {condition}
                </span>
              ))}
            </div>
          </CardContent>
        </Card>
      ) : null}

      <Card className="border-0 shadow-sm">
        <CardContent className="p-6 space-y-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-lg font-semibold text-gray-900">Matching Clients</h2>
              <p className="text-sm text-gray-500">This list is recalculated from the current segment rules.</p>
            </div>
            <div className="relative w-full sm:max-w-xs">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
              <Input
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value)
                  setVisibleCount(MEMBER_PAGE_SIZE)
                }}
                placeholder="Search clients"
                className="pl-9"
              />
            </div>
          </div>

          {error ? <p className="text-sm text-red-600">{error}</p> : null}

          {filteredClients.length > 0 ? (
            <div className="overflow-hidden rounded-xl border border-gray-200 bg-white">
              <div className="grid grid-cols-[minmax(0,1.4fr)_minmax(0,0.8fr)_120px_120px] gap-4 border-b border-gray-100 px-4 py-3 text-xs font-medium uppercase tracking-wide text-gray-500">
                <span>Client</span>
                <span>Last Booking</span>
                <span>Bookings</span>
                <span>Credits</span>
              </div>
              <div className="divide-y divide-gray-100">
                {visibleClients.map((client) => (
                  <div key={client.id} className="grid grid-cols-[minmax(0,1.4fr)_minmax(0,0.8fr)_120px_120px] gap-4 px-4 py-3 text-sm">
                    <div className="min-w-0">
                      <p className="font-medium text-gray-900">{client.firstName} {client.lastName}</p>
                      <p className="truncate text-gray-500">{client.email}</p>
                    </div>
                    <span className="text-gray-500">{client.lastBookingAt ? formatLocalDate(new Date(client.lastBookingAt)) : "No bookings"}</span>
                    <span className="text-gray-900">{client.totalBookings}</span>
                    <span className="text-gray-900">{client.credits}</span>
                  </div>
                ))}
              </div>
              {filteredClients.length > visibleClients.length ? (
                <div className="flex flex-col items-center gap-2 border-t border-gray-100 px-4 py-3 text-sm text-gray-500 sm:flex-row sm:justify-between">
                  <span>
                    Showing {visibleClients.length} of {filteredClients.length}
                  </span>
                  <Button variant="outline" size="sm" onClick={() => setVisibleCount((count) => count + MEMBER_PAGE_SIZE)}>
                    Show {Math.min(MEMBER_PAGE_SIZE, filteredClients.length - visibleClients.length)} more
                  </Button>
                </div>
              ) : null}
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-gray-200 bg-gray-50 px-4 py-10 text-center">
              <p className="text-gray-500">No clients match this segment right now.</p>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
