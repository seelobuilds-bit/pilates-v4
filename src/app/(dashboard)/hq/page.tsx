import { db } from "@/lib/db"
import Link from "next/link"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Building2, Users, Calendar, Plus, ArrowRight, Target, ShieldCheck } from "lucide-react"

export default async function HQDashboardPage() {
  const [studioCount, clientCount, leadCount, classCount, recentStudios] = await Promise.all([
    db.studio.count({
      where: { subdomain: { not: "current-demo-admin" } }
    }),
    db.client.count({
      where: { studio: { subdomain: { not: "current-demo-admin" } } }
    }),
    db.lead.count({
      where: { status: { notIn: ["WON", "LOST"] } }
    }),
    db.classSession.count({
      where: { studio: { subdomain: { not: "current-demo-admin" } } }
    }),
    db.studio.findMany({
      where: { subdomain: { not: "current-demo-admin" } },
      take: 5,
      orderBy: { createdAt: "desc" },
      include: {
        owner: true,
        _count: {
          select: { clients: true, teachers: true, locations: true }
        }
      }
    }),
  ])

  return (
    <div className="min-h-screen bg-gray-50/50 p-4 sm:p-6 lg:p-8">
      {/* Header */}
      <div className="mb-6 flex flex-col gap-4 sm:mb-8 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 sm:text-3xl">HQ Dashboard</h1>
          <p className="text-gray-500 mt-1">Platform overview and management</p>
        </div>
        <Link href="/hq/studios/new" className="w-full sm:w-auto">
          <Button className="w-full bg-violet-600 hover:bg-violet-700 sm:w-auto">
            <Plus className="h-4 w-4 mr-2" />
            Add Studio
          </Button>
        </Link>
      </div>

      <Card className="mb-8 border-0 shadow-sm">
        <CardContent className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-6">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-emerald-50">
              <ShieldCheck className="h-5 w-5 text-emerald-600" />
            </div>
            <div>
              <h2 className="font-semibold text-gray-900">Reformed launch readiness</h2>
              <p className="text-sm text-gray-500">Guarded customer and teacher password setup blasts.</p>
            </div>
          </div>
          <Link href="/hq/reformed-launch" className="w-full sm:w-auto">
            <Button variant="outline" className="w-full sm:w-auto">
              Open launch tool
              <ArrowRight className="ml-2 h-4 w-4" />
            </Button>
          </Link>
        </CardContent>
      </Card>

      {/* Stats Grid */}
      <div className="mb-8 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="border-0 shadow-sm">
          <CardContent className="p-4 sm:p-6">
            <div className="flex items-start justify-between">
              <div>
                <p className="text-sm text-gray-500 mb-1">Total Studios</p>
                <p className="text-3xl font-bold text-gray-900">{studioCount}</p>
              </div>
              <div className="w-12 h-12 rounded-xl bg-violet-50 flex items-center justify-center">
                <Building2 className="h-6 w-6 text-violet-500" />
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="border-0 shadow-sm">
          <CardContent className="p-4 sm:p-6">
            <div className="flex items-start justify-between">
              <div>
                <p className="text-sm text-gray-500 mb-1">Total Clients</p>
                <p className="text-3xl font-bold text-gray-900">{clientCount}</p>
              </div>
              <div className="w-12 h-12 rounded-xl bg-blue-50 flex items-center justify-center">
                <Users className="h-6 w-6 text-blue-500" />
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="border-0 shadow-sm">
          <CardContent className="p-4 sm:p-6">
            <div className="flex items-start justify-between">
              <div>
                <p className="text-sm text-gray-500 mb-1">Active Leads</p>
                <p className="text-3xl font-bold text-gray-900">{leadCount}</p>
              </div>
              <div className="w-12 h-12 rounded-xl bg-orange-50 flex items-center justify-center">
                <Target className="h-6 w-6 text-orange-500" />
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="border-0 shadow-sm">
          <CardContent className="p-4 sm:p-6">
            <div className="flex items-start justify-between">
              <div>
                <p className="text-sm text-gray-500 mb-1">Total Classes</p>
                <p className="text-3xl font-bold text-gray-900">{classCount}</p>
              </div>
              <div className="w-12 h-12 rounded-xl bg-teal-50 flex items-center justify-center">
                <Calendar className="h-6 w-6 text-teal-500" />
              </div>
            </div>
          </CardContent>
        </Card>

      </div>

      {/* Recent Studios */}
      <Card className="border-0 shadow-sm">
        <CardContent className="p-4 sm:p-6">
          <div className="mb-6 flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold text-gray-900">Recent Studios</h3>
            <Link href="/hq/studios" className="text-sm text-violet-600 hover:text-violet-700 font-medium flex items-center gap-1">
              View all <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
          
          {recentStudios.length > 0 ? (
            <div className="space-y-4">
              {recentStudios.map((studio) => (
                <div key={studio.id} className="flex flex-col gap-3 rounded-xl bg-gray-50 p-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-center gap-3 sm:gap-4">
                    <div className="w-12 h-12 bg-violet-100 rounded-xl flex items-center justify-center">
                      <Building2 className="h-6 w-6 text-violet-600" />
                    </div>
                    <div>
                      <p className="font-medium text-gray-900">{studio.name}</p>
                      <p className="text-sm text-gray-500">
                        {studio.owner.firstName} {studio.owner.lastName} • {studio.subdomain}
                      </p>
                    </div>
                  </div>
                  <div className="text-sm text-gray-500 sm:text-right">
                    <p>{studio._count.locations} locations</p>
                    <p>{studio._count.teachers} teachers • {studio._count.clients} clients</p>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="text-center py-12">
              <Building2 className="h-12 w-12 text-gray-200 mx-auto mb-4" />
              <p className="text-gray-500">No studios yet</p>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
