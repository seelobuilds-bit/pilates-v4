import { Eye, Link2, MailCheck, MousePointer, Send } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { describeTrackedLink, type EmailLinkClickSummaryRow } from "@/lib/marketing/email-link-clicks-logic"

function rate(part: number, whole: number) {
  return whole > 0 ? Math.round((part / whole) * 100) : 0
}

/** Sent, delivered, opened and clicked for an email automation, in the same card style as the campaign page. */
export function AutomationPerformanceCards(props: {
  totalSent: number
  totalDelivered: number
  totalOpened: number
  totalClicked: number
}) {
  const { totalSent, totalDelivered, totalOpened, totalClicked } = props
  const tiles = [
    { icon: <Send className="h-5 w-5 text-gray-400" />, value: String(totalSent), label: "Sent" },
    { icon: <MailCheck className="h-5 w-5 text-blue-500" />, value: String(totalDelivered), label: "Delivered" },
    {
      icon: <Eye className="h-5 w-5 text-violet-500" />,
      value: `${rate(totalOpened, totalDelivered)}%`,
      label: `Open rate · ${totalOpened} opened`,
    },
    {
      icon: <MousePointer className="h-5 w-5 text-teal-500" />,
      value: `${rate(totalClicked, totalDelivered)}%`,
      label: `Click rate · ${totalClicked} clicked`,
    },
  ]

  return (
    <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
      {tiles.map((tile) => (
        <Card key={tile.label} className="border-0 shadow-sm">
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              {tile.icon}
              <div>
                <p className="text-2xl font-bold text-gray-900">{tile.value}</p>
                <p className="text-xs text-gray-500">{tile.label}</p>
              </div>
            </div>
          </CardContent>
        </Card>
      ))}
    </div>
  )
}

/** Which links people clicked. Renders nothing until there is at least one tracked click. */
export function EmailLinkClicksCard({ rows }: { rows: EmailLinkClickSummaryRow[] }) {
  if (rows.length === 0) return null

  return (
    <Card className="border-0 shadow-sm">
      <CardContent className="p-6">
        <div className="mb-1 flex items-center gap-2">
          <Link2 className="h-4 w-4 text-teal-500" />
          <h2 className="text-base font-semibold text-gray-900">Links clicked</h2>
        </div>
        <p className="mb-4 text-xs text-gray-500">
          People is how many different recipients clicked a link. Some email security scanners open links
          automatically, so treat small numbers with care.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-gray-100 text-left text-xs uppercase tracking-wide text-gray-500">
                <th className="py-2 pr-4 font-medium">Link</th>
                <th className="py-2 pr-4 text-right font-medium">People</th>
                <th className="py-2 text-right font-medium">Clicks</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.link} className="border-b border-gray-50 last:border-0">
                  <td className="max-w-[420px] truncate py-2 pr-4 text-gray-900" title={row.link}>
                    {describeTrackedLink(row.link)}
                  </td>
                  <td className="py-2 pr-4 text-right tabular-nums text-gray-900">{row.people}</td>
                  <td className="py-2 text-right tabular-nums text-gray-500">{row.clicks}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  )
}
