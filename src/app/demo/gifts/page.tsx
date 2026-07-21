import { Gift } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"

export default function DemoGiftsPage() {
  return (
    <div className="space-y-6 p-4 sm:p-6">
      <div><h1 className="flex items-center gap-2 text-2xl font-bold"><Gift className="h-6 w-6" />Gift credits</h1><p className="mt-1 text-sm text-gray-500">Preview of one-time credit and class-pack gifting.</p></div>
      <Card><CardHeader><CardTitle>Gift settings preview</CardTitle></CardHeader><CardContent className="space-y-3 text-sm text-gray-600"><p>Gift credits can be enabled per studio for single credits and one-time class packs.</p><p>Recurring memberships, auto-renew packs, intro offers and specific class bookings remain excluded.</p><p className="rounded-lg bg-violet-50 p-3 text-violet-700">Demo settings are read-only.</p></CardContent></Card>
    </div>
  )
}
