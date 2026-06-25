"use client"

import { useSession } from "next-auth/react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import Link from "next/link"
import { 
  Calendar, 
  Clock, 
  Users, 
  Star, 
  TrendingUp, 
  DollarSign,
  ChevronRight,
  MapPin,
  AlertTriangle,
  UserCheck
} from "lucide-react"
import { useEffect, useState } from "react"
import { formatCurrency } from "@/lib/utils"

interface ClassSession {
  id: string
  startTime: string
  endTime: string
  capacity: number
  classType: { name: string }
  location: { name: string }
  _count: { bookings: number }
  bookings?: {
    id: string
    status: string
    client: {
      id: string
      firstName: string
      lastName: string
    }
  }[]
  clientAlertCount?: number
}

interface TeacherStats {
  currency?: string
  totalClasses: number
  totalStudents: number
  avgRating: number | null
  revenue: number
  retentionRate?: number
  avgFillRate?: number
  completionRate?: number
  upcomingClasses: ClassSession[]
  recentClasses: ClassSession[]
}

export default function TeacherDashboardPage() {
  const { data: session } = useSession()
  const [stats, setStats] = useState<TeacherStats | null>(null)
  const [loading, setLoading] = useState(true)
  const [teacherReportsEnabled, setTeacherReportsEnabled] = useState(true)

  useEffect(() => {
    async function fetchStats() {
      try {
        const [statsRes, moduleRes] = await Promise.all([
          fetch("/api/teacher/stats"),
          fetch("/api/studio/module-access"),
        ])

        if (statsRes.ok) {
          const data = await statsRes.json()
          setStats(data)
        }

        if (moduleRes.ok) {
          const moduleData = await moduleRes.json()
          setTeacherReportsEnabled(moduleData?.teacherReportsEnabled !== false)
        }
      } catch (error) {
        console.error("Failed to fetch stats:", error)
      } finally {
        setLoading(false)
      }
    }
    fetchStats()
  }, [])

  // Default empty stats if API is unavailable
  const displayStats = stats || {
    currency: "usd",
    totalClasses: 0,
    totalStudents: 0,
    avgRating: null,
    revenue: 0,
    retentionRate: 0,
    avgFillRate: 0,
    completionRate: 0,
    upcomingClasses: [],
    recentClasses: []
  }
  const hasRatingData = typeof displayStats.avgRating === "number" && displayStats.avgRating > 0
  const todayClasses = displayStats.upcomingClasses

  function formatClassTime(value: string) {
    return new Date(value).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
  }

  function formatRosterSummary(cls: ClassSession) {
    const roster = cls.bookings || []
    if (roster.length === 0) return "No clients booked yet"

    const visibleNames = roster.slice(0, 4).map((booking) =>
      `${booking.client.firstName} ${booking.client.lastName}`.trim()
    )
    const remainingCount = Math.max(roster.length - visibleNames.length, 0)
    return remainingCount > 0 ? `${visibleNames.join(", ")} +${remainingCount} more` : visibleNames.join(", ")
  }

  return (
    <div className="min-h-screen bg-gray-50/50 px-3 py-4 sm:px-6 sm:py-6 lg:px-8 lg:py-8">
      {/* Welcome Header */}
      <div className="mb-6 sm:mb-8">
        <h1 className="text-2xl font-bold text-gray-900 sm:text-3xl">
          Welcome back, {session?.user?.firstName || "Teacher"}!
        </h1>
        <p className="text-gray-500 mt-1">
          {session?.user?.studioName || "Your Studio"} • Teacher Portal
        </p>
        <p className="mt-2 text-xs text-gray-400 sm:text-sm">Today&apos;s classes are ready below.</p>
      </div>

      {/* Today's Schedule */}
      <Card className="mb-6 border-0 shadow-sm sm:mb-8">
        <CardHeader className="pb-3">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle className="flex items-center gap-2 text-lg sm:text-xl">
                <Clock className="h-5 w-5 text-gray-400" />
                Today&apos;s Classes
              </CardTitle>
              <p className="mt-1 text-sm text-gray-500">
                {todayClasses.length} class{todayClasses.length === 1 ? "" : "es"} on your schedule
              </p>
            </div>
            <Link href="/teacher/schedule">
              <Button variant="outline" size="sm" className="w-full sm:w-auto">
                Full schedule <ChevronRight className="h-4 w-4 ml-1" />
              </Button>
            </Link>
          </div>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="flex items-center justify-center py-10">
              <div
                className="h-6 w-6 animate-spin rounded-full border-b-2"
                style={{ borderBottomColor: "var(--studio-600, #e3120b)" }}
              />
            </div>
          ) : todayClasses.length > 0 ? (
            <div className="grid gap-3 lg:grid-cols-2">
              {todayClasses.map((cls) => {
                const roster = cls.bookings || []
                const fillPercent = cls.capacity > 0 ? Math.round((cls._count.bookings / cls.capacity) * 100) : 0

                return (
                  <Link key={cls.id} href={`/teacher/schedule/${cls.id}`} className="group block">
                    <div className="rounded-2xl border border-gray-100 bg-white p-4 shadow-sm transition-colors group-hover:border-gray-200 group-hover:bg-gray-50">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-gray-900 sm:text-base">{cls.classType.name}</p>
                          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-gray-500">
                            <span className="inline-flex items-center gap-1">
                              <Clock className="h-3.5 w-3.5" />
                              {formatClassTime(cls.startTime)} - {formatClassTime(cls.endTime)}
                            </span>
                            <span className="text-gray-300">•</span>
                            <span className="inline-flex items-center gap-1">
                              <MapPin className="h-3.5 w-3.5" />
                              {cls.location.name}
                            </span>
                          </p>
                        </div>
                        <div className="flex shrink-0 flex-col items-end gap-1">
                          <Badge className={`w-fit ${cls._count.bookings >= cls.capacity ? "bg-emerald-100 text-emerald-700" : "bg-blue-100 text-blue-700"}`}>
                            {cls._count.bookings}/{cls.capacity}
                          </Badge>
                          <span className="text-xs text-gray-400">{fillPercent}% full</span>
                        </div>
                      </div>

                      <div className="mt-4 rounded-xl bg-gray-50 p-3">
                        <div className="mb-2 flex items-center justify-between gap-2">
                          <p className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-gray-500">
                            <UserCheck className="h-3.5 w-3.5" />
                            Clients booked
                          </p>
                          {(cls.clientAlertCount ?? 0) > 0 && (
                            <Badge variant="destructive" className="w-fit gap-1 text-xs">
                              <AlertTriangle className="h-3 w-3" />
                              {cls.clientAlertCount}
                            </Badge>
                          )}
                        </div>
                        {roster.length > 0 ? (
                          <div className="flex flex-wrap gap-1.5">
                            {roster.slice(0, 6).map((booking) => (
                              <span key={booking.id} className="rounded-full bg-white px-2.5 py-1 text-xs font-medium text-gray-700 shadow-sm">
                                {booking.client.firstName} {booking.client.lastName}
                              </span>
                            ))}
                            {roster.length > 6 && (
                              <span className="rounded-full bg-white px-2.5 py-1 text-xs font-medium text-gray-500 shadow-sm">
                                +{roster.length - 6} more
                              </span>
                            )}
                          </div>
                        ) : (
                          <p className="text-sm text-gray-500">{formatRosterSummary(cls)}</p>
                        )}
                      </div>
                    </div>
                  </Link>
                )
              })}
            </div>
          ) : (
            <div className="rounded-2xl bg-gray-50 py-10 text-center">
              <Calendar className="h-12 w-12 text-gray-300 mx-auto mb-3" />
              <p className="font-medium text-gray-700">No classes scheduled for today</p>
              <Link href="/teacher/schedule">
                <Button variant="outline" size="sm" className="mt-3">
                  View full schedule
                </Button>
              </Link>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Stats Grid */}
      <div className={`mb-6 grid grid-cols-2 gap-3 sm:mb-8 sm:gap-4 ${teacherReportsEnabled ? "xl:grid-cols-4" : "xl:grid-cols-2"}`}>
        <Card className="border-0 shadow-sm">
          <CardContent className="p-4 sm:p-6">
            <div className="flex items-center gap-3 sm:gap-4">
              <div
                className="flex h-10 w-10 items-center justify-center rounded-xl sm:h-12 sm:w-12"
                style={{ backgroundColor: "var(--studio-100, #fde7e5)" }}
              >
                <Calendar className="h-5 w-5 sm:h-6 sm:w-6" style={{ color: "var(--studio-600, #e3120b)" }} />
              </div>
              <div>
                <p className="text-xl font-bold text-gray-900 sm:text-2xl">{displayStats.totalClasses}</p>
                <p className="text-xs text-gray-500 sm:text-sm">Classes</p>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="border-0 shadow-sm">
          <CardContent className="p-4 sm:p-6">
            <div className="flex items-center gap-3 sm:gap-4">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-100 sm:h-12 sm:w-12">
                <Users className="h-5 w-5 text-blue-600 sm:h-6 sm:w-6" />
              </div>
              <div>
                <p className="text-xl font-bold text-gray-900 sm:text-2xl">{displayStats.totalStudents}</p>
                <p className="text-xs text-gray-500 sm:text-sm">Students</p>
              </div>
            </div>
          </CardContent>
        </Card>

        {teacherReportsEnabled && (
          <>
            <Card className="border-0 shadow-sm">
              <CardContent className="p-4 sm:p-6">
                <div className="flex items-center gap-3 sm:gap-4">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-100 sm:h-12 sm:w-12">
                    <Star className="h-5 w-5 text-amber-600 sm:h-6 sm:w-6" />
                  </div>
                  <div>
                    <p className="text-xl font-bold text-gray-900 sm:text-2xl">
                      {hasRatingData ? displayStats.avgRating!.toFixed(1) : "N/A"}
                    </p>
                    <p className="text-xs text-gray-500 sm:text-sm">Rating</p>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card className="border-0 shadow-sm">
              <CardContent className="p-4 sm:p-6">
                <div className="flex items-center gap-3 sm:gap-4">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-100 sm:h-12 sm:w-12">
                    <DollarSign className="h-5 w-5 text-emerald-600 sm:h-6 sm:w-6" />
                  </div>
                  <div>
                    <p className="text-base font-bold text-gray-900 sm:text-xl lg:text-2xl">
                      {formatCurrency(displayStats.revenue, displayStats.currency || "usd")}
                    </p>
                    <p className="text-xs text-gray-500 sm:text-sm">Revenue</p>
                  </div>
                </div>
              </CardContent>
            </Card>
          </>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Performance Summary */}
        {teacherReportsEnabled && (
          <Card className="border-0 shadow-sm">
            <CardHeader className="pb-3">
              <CardTitle className="text-lg flex items-center gap-2">
                <TrendingUp className="h-5 w-5 text-gray-400" />
                Performance Summary
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-4">
                <div className="p-4 bg-emerald-50 rounded-xl">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-sm font-medium text-emerald-700">Client Retention</span>
                    <span className="text-lg font-bold text-emerald-600">{displayStats.retentionRate || 0}%</span>
                  </div>
                  <div className="w-full bg-emerald-200 rounded-full h-2">
                    <div
                      className="bg-emerald-500 h-2 rounded-full"
                      style={{ width: `${displayStats.retentionRate || 0}%` }}
                    />
                  </div>
                </div>

                <div className="p-4 bg-blue-50 rounded-xl">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-sm font-medium text-blue-700">Average Class Fill Rate</span>
                    <span className="text-lg font-bold text-blue-600">{displayStats.avgFillRate || 0}%</span>
                  </div>
                  <div className="w-full bg-blue-200 rounded-full h-2">
                    <div
                      className="bg-blue-500 h-2 rounded-full"
                      style={{ width: `${displayStats.avgFillRate || 0}%` }}
                    />
                  </div>
                </div>

                <div
                  className="rounded-xl p-4"
                  style={{ backgroundColor: "var(--studio-50, #fdf1ef)" }}
                >
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-sm font-medium" style={{ color: "var(--studio-700, #b10e08)" }}>Completion Rate</span>
                    <span className="text-lg font-bold" style={{ color: "var(--studio-600, #e3120b)" }}>{displayStats.completionRate || 0}%</span>
                  </div>
                  <div
                    className="h-2 w-full rounded-full"
                    style={{ backgroundColor: "var(--studio-200, #f9cbc8)" }}
                  >
                    <div
                      className="h-2 rounded-full"
                      style={{
                        width: `${displayStats.completionRate || 0}%`,
                        backgroundColor: "var(--studio-600, #e3120b)",
                      }}
                    />
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>
        )}

        {/* Quick Actions */}
        <Card className={`border-0 shadow-sm ${teacherReportsEnabled ? "lg:col-span-2" : ""}`}>
          <CardHeader className="pb-3">
              <CardTitle className="text-lg">Jump To</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-4">
              <Link href="/teacher/schedule">
                <Button variant="outline" className="h-16 w-full flex-col gap-1 text-xs sm:h-20 sm:gap-2 sm:text-sm">
                  <Calendar className="h-5 w-5 sm:h-6 sm:w-6" />
                  <span>My Schedule</span>
                </Button>
              </Link>
              <Link href="/teacher/clients">
                <Button variant="outline" className="h-16 w-full flex-col gap-1 text-xs sm:h-20 sm:gap-2 sm:text-sm">
                  <Users className="h-5 w-5 sm:h-6 sm:w-6" />
                  <span>Clients</span>
                </Button>
              </Link>
              {teacherReportsEnabled && (
                <Link href="/teacher/reports">
                  <Button variant="outline" className="h-16 w-full flex-col gap-1 text-xs sm:h-20 sm:gap-2 sm:text-sm">
                    <TrendingUp className="h-5 w-5 sm:h-6 sm:w-6" />
                    <span>Reports</span>
                  </Button>
                </Link>
              )}
              <Link href="/teacher/settings">
                <Button variant="outline" className="h-16 w-full flex-col gap-1 text-xs sm:h-20 sm:gap-2 sm:text-sm">
                  <Star className="h-5 w-5 sm:h-6 sm:w-6" />
                  <span>Settings</span>
                </Button>
              </Link>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}















