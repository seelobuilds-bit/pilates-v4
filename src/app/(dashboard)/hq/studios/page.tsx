import Link from "next/link"
import { db } from "@/lib/db"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Plus } from "lucide-react"
import { SocialPlatform } from "@prisma/client"

function describeStudioInstagram(account: { username: string; isActive: boolean; tokenExpiresAt: Date | null } | undefined) {
  if (!account) return "Instagram: not connected"
  if (!account.isActive) return `Instagram: @${account.username} removed, needs reconnecting`
  if (account.tokenExpiresAt && account.tokenExpiresAt.getTime() <= Date.now()) {
    return `Instagram: @${account.username} logged out, needs reconnecting`
  }
  const until = account.tokenExpiresAt
    ? `, login to ${new Intl.DateTimeFormat("en-IE", { day: "numeric", month: "short", year: "numeric" }).format(account.tokenExpiresAt)}`
    : ""
  return `Instagram: @${account.username}${until}`
}

export default async function StudiosPage() {
  const studios = await db.studio.findMany({
    include: {
      owner: true,
      _count: {
        select: {
          locations: true,
          teachers: true,
          clients: true,
          classSessions: true,
        }
      }
    },
    orderBy: { createdAt: "desc" }
  })

  // Which studios have their own Instagram connected, and when that login runs out (it renews
  // automatically; a date in the past means the studio must reconnect).
  const instagramAccounts = await db.socialMediaAccount.findMany({
    where: { platform: SocialPlatform.INSTAGRAM, teacherId: null, studioId: { in: studios.map((studio) => studio.id) } },
    select: { studioId: true, username: true, isActive: true, tokenExpiresAt: true },
    orderBy: { updatedAt: "desc" },
  })
  const instagramByStudio = new Map<string, (typeof instagramAccounts)[number]>()
  for (const account of instagramAccounts) {
    if (!account.studioId) continue
    const current = instagramByStudio.get(account.studioId)
    if (!current || (!current.isActive && account.isActive)) instagramByStudio.set(account.studioId, account)
  }
  const instagramLine = (studioId: string) => describeStudioInstagram(instagramByStudio.get(studioId))

  return (
    <div className="p-8">
      <div className="flex items-center justify-between mb-8">
        <h1 className="text-3xl font-bold">Studios</h1>
        <Link href="/hq/studios/new">
          <Button>
            <Plus className="h-4 w-4 mr-2" />
            Add Studio
          </Button>
        </Link>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {studios.map((studio) => (
          <Link key={studio.id} href={`/hq/studios/${studio.id}`}>
            <Card className="hover:shadow-lg transition-shadow cursor-pointer">
              <CardHeader>
                <CardTitle className="flex items-center justify-between">
                  {studio.name}
                  <Badge variant="secondary">{studio.subdomain}</Badge>
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-2 text-sm text-muted-foreground">
                  <p>Owner: {studio.owner.firstName} {studio.owner.lastName}</p>
                  <p>Locations: {studio._count.locations}</p>
                  <p>Teachers: {studio._count.teachers}</p>
                  <p>Clients: {studio._count.clients}</p>
                  <p>Classes: {studio._count.classSessions}</p>
                  <p>{instagramLine(studio.id)}</p>
                </div>
              </CardContent>
            </Card>
          </Link>
        ))}

        {studios.length === 0 && (
          <div className="col-span-full text-center py-12 text-muted-foreground">
            No studios yet. Create your first studio to get started.
          </div>
        )}
      </div>
    </div>
  )
}


