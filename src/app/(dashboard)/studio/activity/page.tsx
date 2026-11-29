import Link from "next/link"
import { redirect } from "next/navigation"
import type { BookingStatus, Prisma } from "@prisma/client"
import { Activity, Calendar, CheckCircle, Clock, MapPin, Search, User, XCircle } from "lucide-react"
import { db } from "@/lib/db"
import { getSession } from "@/lib/session"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { describeStatus } from "@/lib/plain-words"

const PAGE_SIZE = 100
const BOOKING_STATUS_OPTIONS = ["ALL", "CONFIRMED", "PENDING", "COMPLETED", "CANCELLED", "NO_SHOW"] as const
type ActivityStatus = "ALL" | BookingStatus

function firstParam(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value
}

function formatDateTime(value: Date, timeZone = "Europe/London") {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    weekday: "short",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(value)
}

function statusBadgeClass(status: string) {
  if (status === "CONFIRMED") return "border-emerald-200 bg-emerald-50 text-emerald-700"
  if (status === "COMPLETED") return "border-blue-200 bg-blue-50 text-blue-700"
  if (status === "CANCELLED") return "border-red-200 bg-red-50 text-red-700"
  if (status === "NO_SHOW") return "border-amber-200 bg-amber-50 text-amber-700"
  return "border-gray-200 bg-gray-50 text-gray-700"
}

function statusIcon(status: string) {
  if (status === "CONFIRMED" || status === "COMPLETED") return <CheckCircle className="h-4 w-4 text-emerald-500" />
  if (status === "CANCELLED" || status === "NO_SHOW") return <XCircle className="h-4 w-4 text-red-500" />
  return <Clock className="h-4 w-4 text-gray-400" />
}

export default async function StudioActivityPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const session = await getSession()

  if (!session?.user?.studioId) {
    redirect("/login")
  }

  const resolvedSearchParams = await searchParams
  const query = (firstParam(resolvedSearchParams.q) || "").trim()
  const rawStatus = (firstParam(resolvedSearchParams.status) || "ALL").toUpperCase()
  const status: ActivityStatus = BOOKING_STATUS_OPTIONS.includes(rawStatus as typeof BOOKING_STATUS_OPTIONS[number])
    ? (rawStatus as ActivityStatus)
    : "ALL"
  const locationId = firstParam(resolvedSearchParams.location) || "all"

  const [studio, locations] = await Promise.all([
    db.studio.findUnique({
      where: { id: session.user.studioId },
      select: { name: true, timezone: true },
    }),
    db.location.findMany({
      where: { studioId: session.user.studioId, isActive: true },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
  ])

  const bookingWhere: Prisma.BookingWhereInput = {
    studioId: session.user.studioId,
  }

  if (status !== "ALL") {
    bookingWhere.status = status
  }

  if (locationId !== "all") {
    bookingWhere.classSession = { locationId }
  }

  if (query) {
    bookingWhere.OR = [
      { client: { firstName: { contains: query, mode: "insensitive" } } },
      { client: { lastName: { contains: query, mode: "insensitive" } } },
      { client: { email: { contains: query, mode: "insensitive" } } },
      { classSession: { classType: { name: { contains: query, mode: "insensitive" } } } },
    ]
  }

  const bookings = await db.booking.findMany({
    where: bookingWhere,
    include: {
      client: { select: { id: true, firstName: true, lastName: true, email: true } },
      classSession: {
        include: {
          classType: { select: { name: true } },
          location: { select: { id: true, name: true, timezone: true } },
          teacher: { select: { user: { select: { firstName: true, lastName: true } } } },
        },
      },
      payment: { select: { amount: true, currency: true, status: true } },
    },
    orderBy: { createdAt: "desc" },
    take: PAGE_SIZE,
  })

  const timeZone = studio?.timezone || "Europe/London"

  return (
    <div className="min-h-screen bg-gray-50/50 px-3 py-4 sm:px-4 sm:py-5 lg:p-8">
      <div className="mb-6 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <p className="text-sm font-medium text-blue-600">Studio dashboard</p>
          <h1 className="text-3xl font-bold text-gray-900">Recent Activity</h1>
          <p className="mt-1 text-sm text-gray-500">Latest client bookings, cancellations, and check-ins.</p>
        </div>
        <Link href="/studio">
          <Button variant="outline" className="w-full sm:w-auto">Back to dashboard</Button>
        </Link>
      </div>

      <Card className="mb-5 border border-[#d7d2ca] shadow-sm">
        <CardContent className="p-4">
          <form className="grid gap-3 md:grid-cols-[minmax(0,1fr)_180px_220px_auto] md:items-end">
            <label className="space-y-1">
              <span className="text-sm font-medium text-gray-700">Search</span>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                <Input name="q" defaultValue={query} placeholder="Client, email, or class" className="pl-9" />
              </div>
            </label>

            <label className="space-y-1">
              <span className="text-sm font-medium text-gray-700">Status</span>
              <select name="status" defaultValue={status} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm">
                {BOOKING_STATUS_OPTIONS.map((option) => (
                  <option key={option} value={option}>{option === "ALL" ? "All statuses" : describeStatus("booking", option)}</option>
                ))}
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-sm font-medium text-gray-700">Location</span>
              <select name="location" defaultValue={locationId} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm">
                <option value="all">All locations</option>
                {locations.map((location) => (
                  <option key={location.id} value={location.id}>{location.name}</option>
                ))}
              </select>
            </label>

            <Button type="submit">Apply</Button>
          </form>
        </CardContent>
      </Card>

      <Card className="border border-[#d7d2ca] shadow-sm">
        <CardContent className="p-0">
          <div className="flex items-center justify-between border-b border-gray-100 px-4 py-3">
            <div className="flex items-center gap-2">
              <Activity className="h-4 w-4 text-blue-600" />
              <p className="text-sm font-semibold text-gray-900">{bookings.length} latest booking records</p>
            </div>
            <p className="text-xs text-gray-500">Showing latest {PAGE_SIZE}</p>
          </div>

          {bookings.length > 0 ? (
            <div className="divide-y divide-gray-100">
              {bookings.map((booking) => {
                const sessionTimeZone = booking.classSession.timezone || booking.classSession.location.timezone || timeZone
                return (
                  <div key={booking.id} className="grid gap-3 px-4 py-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_140px] lg:items-center">
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-blue-100 text-blue-700">
                        <User className="h-4 w-4" />
                      </div>
                      <div className="min-w-0">
                        <Link href={`/studio/clients/${booking.client.id}`} className="font-medium text-gray-900 hover:text-blue-700">
                          {booking.client.firstName} {booking.client.lastName}
                        </Link>
                        <p className="truncate text-sm text-gray-500">{booking.client.email}</p>
                      </div>
                    </div>

                    <div className="min-w-0 space-y-1 text-sm">
                      <Link href={`/studio/schedule/${booking.classSession.id}`} className="font-medium text-gray-900 hover:text-blue-700">
                        {booking.classSession.classType.name}
                      </Link>
                      <div className="flex flex-wrap gap-x-3 gap-y-1 text-gray-500">
                        <span className="inline-flex items-center gap-1">
                          <Calendar className="h-3.5 w-3.5" />
                          {formatDateTime(booking.classSession.startTime, sessionTimeZone)}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="h-3.5 w-3.5" />
                          {booking.classSession.location.name}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-3 lg:justify-end">
                      <Badge variant="outline" className={statusBadgeClass(booking.status)}>
                        <span className="mr-1">{statusIcon(booking.status)}</span>
                        {describeStatus("booking", booking.status)}
                      </Badge>
                      <span className="text-xs text-gray-400">{formatDateTime(booking.createdAt, timeZone)}</span>
                    </div>
                  </div>
                )
              })}
            </div>
          ) : (
            <div className="py-14 text-center">
              <Activity className="mx-auto mb-3 h-10 w-10 text-gray-300" />
              <p className="font-medium text-gray-900">No activity found</p>
              <p className="mt-1 text-sm text-gray-500">Try changing the filters or search term.</p>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
