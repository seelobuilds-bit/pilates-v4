import Link from "next/link"
import { ArrowLeft, FileSignature, ShieldCheck } from "lucide-react"
import { ClientFormsPanel } from "@/components/clients/client-forms-panel"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"

export default function StudioFormsSettingsPage() {
  return (
    <div className="space-y-6 p-4 sm:p-6 lg:p-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-sm text-gray-500">
            <Link href="/studio/settings" className="inline-flex items-center gap-1 transition-colors hover:text-gray-900">
              <ArrowLeft className="h-4 w-4" />
              Back to settings
            </Link>
          </div>
          <h1 className="text-3xl font-semibold text-gray-900">Forms & Waivers</h1>
          <p className="max-w-2xl text-sm text-gray-600">
            Build reusable waiver, onboarding, health and safety, and compliance templates. Send them from a client
            profile, capture the signed response, and keep it attached to the correct client record.
          </p>
        </div>
      </div>

      <Card className="border-0 shadow-sm">
        <CardHeader className="pb-4">
          <CardTitle className="flex items-center gap-2 text-lg">
            <ShieldCheck className="h-5 w-5 text-gray-400" />
            Studio-level setup
          </CardTitle>
          <CardDescription>
            Manage reusable templates here, then send them per client when needed. Completed forms are stored on the
            profile and can be surfaced to teachers when visible.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-3">
          <div className="rounded-xl bg-slate-50 px-4 py-3">
            <p className="text-sm font-medium text-slate-900">1. Create templates</p>
            <p className="mt-1 text-sm text-slate-600">Add reusable waivers and forms for the whole studio.</p>
          </div>
          <div className="rounded-xl bg-slate-50 px-4 py-3">
            <p className="text-sm font-medium text-slate-900">2. Send to clients</p>
            <p className="mt-1 text-sm text-slate-600">Trigger a request from the client profile when needed.</p>
          </div>
          <div className="rounded-xl bg-slate-50 px-4 py-3">
            <p className="text-sm font-medium text-slate-900">3. Attach signatures</p>
            <p className="mt-1 text-sm text-slate-600">Clients sign a public link and the response is saved to their record.</p>
          </div>
        </CardContent>
      </Card>

      <ClientFormsPanel endpointBase="/api/studio/forms" mode="owner" scope="studio" />

      <div className="rounded-2xl border border-dashed border-slate-200 bg-white px-4 py-4 text-sm text-slate-600 shadow-sm">
        <div className="flex items-start gap-3">
          <FileSignature className="mt-0.5 h-4 w-4 text-slate-400" />
          <p>
            Forms created here can later be sent from client profiles or automation flows. This page is the studio
            control room for reusable templates and signed records.
          </p>
        </div>
      </div>
    </div>
  )
}
