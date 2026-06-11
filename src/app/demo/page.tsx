import Link from "next/link"
import { Activity, Calendar, DollarSign, TrendingUp, Users } from "lucide-react"
import { demoAtRiskClients, demoRecentBookings, demoStats, demoTodayClasses } from "./_data/demo-data"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"

export const dynamic = "force-dynamic"

export default function DemoDashboardPage() {
  const statCards = [
    {
      label: "Revenue",
      value: `$${demoStats.revenue.toLocaleString()}`,
      detail: `${demoStats.revenueChange}% this month`,
      icon: DollarSign,
    },
    {
      label: "Active clients",
      value: demoStats.activeClients.toLocaleString(),
      detail: `${demoStats.totalClients} total clients`,
      icon: Users,
    },
    {
      label: "Bookings",
      value: demoStats.bookings.toLocaleString(),
      detail: `${demoStats.weekBookings} this week`,
      icon: Calendar,
    },
    {
      label: "Fill rate today",
      value: `${demoStats.todayFillRate}%`,
      detail: `${demoStats.todayTotalBookings} bookings today`,
      icon: TrendingUp,
    },
  ]

  return (
    <div className="space-y-6 p-4 sm:p-6 lg:p-8">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-gray-900">Demo Dashboard</h1>
          <p className="mt-1 text-sm text-gray-500">A safe sample workspace with demo-only studio data.</p>
        </div>
        <Link
          href="/demo/reports"
          className="inline-flex items-center justify-center rounded-lg bg-violet-600 px-4 py-2 text-sm font-medium text-white hover:bg-violet-700"
        >
          View Reports
        </Link>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {statCards.map((stat) => {
          const Icon = stat.icon
          return (
            <Card key={stat.label}>
              <CardContent className="flex items-center justify-between p-5">
                <div>
                  <p className="text-sm font-medium text-gray-500">{stat.label}</p>
                  <p className="mt-2 text-2xl font-semibold text-gray-900">{stat.value}</p>
                  <p className="mt-1 text-xs text-gray-500">{stat.detail}</p>
                </div>
                <div className="rounded-lg bg-violet-50 p-3 text-violet-600">
                  <Icon className="h-5 w-5" />
                </div>
              </CardContent>
            </Card>
          )
        })}
      </div>

      <div className="grid gap-6 xl:grid-cols-[1.2fr_0.8fr]">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Today&apos;s Classes</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {demoTodayClasses.slice(0, 5).map((classSession) => {
              const booked = classSession._count.bookings
              const fill = Math.round((booked / classSession.capacity) * 100)
              return (
                <div
                  key={classSession.id}
                  className="flex flex-col gap-2 rounded-lg border border-gray-100 p-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-gray-900">{classSession.classType.name}</p>
                    <p className="text-xs text-gray-500">
                      {classSession.startTime.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} with{" "}
                      {classSession.teacher.user.firstName} {classSession.teacher.user.lastName}
                    </p>
                  </div>
                  <Badge variant="secondary" className="w-fit">
                    {booked}/{classSession.capacity} booked - {fill}%
                  </Badge>
                </div>
              )
            })}
          </CardContent>
        </Card>

        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Activity className="h-4 w-4 text-violet-600" />
                Recent Bookings
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {demoRecentBookings.slice(0, 4).map((booking) => (
                <div key={booking.id} className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-gray-900">
                      {booking.client.firstName} {booking.client.lastName}
                    </p>
                    <p className="truncate text-xs text-gray-500">{booking.classSession.classType.name}</p>
                  </div>
                  <Badge variant={booking.status === "CANCELLED" ? "outline" : "secondary"}>{booking.status}</Badge>
                </div>
              ))}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">At-Risk Clients</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {demoAtRiskClients.map((client) => (
                <div key={client.id} className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-gray-900">
                      {client.firstName} {client.lastName}
                    </p>
                    <p className="truncate text-xs text-gray-500">{client.email}</p>
                  </div>
                  <span className="shrink-0 text-xs text-gray-500">{client.lastActive}</span>
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  )
}
