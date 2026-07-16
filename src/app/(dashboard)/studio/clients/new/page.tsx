"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { ArrowLeft, Mail, User, Phone, CreditCard } from "lucide-react"

export default function NewClientPage() {
  const router = useRouter()
  const [loading, setLoading] = useState(false)
  const [formData, setFormData] = useState({
    email: "",
    firstName: "",
    lastName: "",
    phone: "",
    credits: "0",
    marketingEmailOptIn: false,
    marketingSmsOptIn: false,
  })
  const [locationScopedCreditsEnabled, setLocationScopedCreditsEnabled] = useState(false)
  const [creditLocationId, setCreditLocationId] = useState("")
  const [locations, setLocations] = useState<Array<{ id: string; name: string }>>([])

  useEffect(() => {
    let cancelled = false

    Promise.all([
      fetch("/api/studio/settings", { cache: "no-store" }),
      fetch("/api/studio/locations", { cache: "no-store" }),
    ])
      .then(async ([settingsResponse, locationsResponse]) => {
        if (!settingsResponse.ok || !locationsResponse.ok) return
        const [settings, locationRows] = await Promise.all([
          settingsResponse.json(),
          locationsResponse.json(),
        ])
        if (cancelled) return
        const nextLocations = Array.isArray(locationRows)
          ? locationRows
              .filter((location) => location?.isActive !== false)
              .map((location) => ({ id: String(location.id), name: String(location.name) }))
          : []
        setLocationScopedCreditsEnabled(settings?.locationScopedCreditsEnabled === true)
        setLocations(nextLocations)
        setCreditLocationId((current) =>
          nextLocations.some((location) => location.id === current)
            ? current
            : nextLocations[0]?.id || ""
        )
      })
      .catch((error) => console.error("Failed to load credit locations:", error))

    return () => {
      cancelled = true
    }
  }, [])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const startingCredits = parseInt(formData.credits, 10) || 0
    if (locationScopedCreditsEnabled && startingCredits > 0 && !creditLocationId) {
      window.alert("Select a location for the starting credits")
      return
    }
    setLoading(true)

    try {
      const res = await fetch("/api/studio/clients", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...formData,
          credits: startingCredits,
          operationId: crypto.randomUUID(),
          ...(locationScopedCreditsEnabled && startingCredits > 0
            ? { locationId: creditLocationId }
            : {}),
        })
      })

      if (res.ok) {
        router.push("/studio/clients")
      } else {
        const data = await res.json()
        alert(data.error || "Failed to create client")
      }
    } catch (error) {
      console.error("Error:", error)
      alert("Failed to create client")
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="min-h-screen bg-gray-50/50 px-3 py-4 sm:px-4 sm:py-5 lg:px-8 lg:py-8">
      {/* Header */}
      <div className="mb-6 sm:mb-8">
        <Link href="/studio/clients" className="mb-4 inline-flex items-center gap-2 text-sm text-gray-500 hover:text-gray-900">
          <ArrowLeft className="h-4 w-4" />
          Back to Clients
        </Link>
        <h1 className="text-2xl font-bold text-gray-900 sm:text-3xl">Add Client</h1>
        <p className="text-gray-500 mt-1">Add a new client to your studio</p>
      </div>

      <Card className="border-0 shadow-sm max-w-xl">
        <CardContent className="p-4 sm:p-6">
          <form onSubmit={handleSubmit} className="space-y-6">
            {/* Name */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="firstName">First Name</Label>
                <div className="relative">
                  <User className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
                  <Input
                    id="firstName"
                    value={formData.firstName}
                    onChange={(e) => setFormData({ ...formData, firstName: e.target.value })}
                    className="pl-10"
                    placeholder="First name"
                    required
                  />
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="lastName">Last Name</Label>
                <Input
                  id="lastName"
                  value={formData.lastName}
                  onChange={(e) => setFormData({ ...formData, lastName: e.target.value })}
                  placeholder="Last name"
                  required
                />
              </div>
            </div>

            {/* Email */}
            <div className="space-y-2">
              <Label htmlFor="email">Email Address</Label>
              <div className="relative">
                <Mail className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
                <Input
                  id="email"
                  type="email"
                  value={formData.email}
                  onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                  className="pl-10"
                  placeholder="client@example.com"
                  required
                />
              </div>
            </div>

            {/* Phone */}
            <div className="space-y-2">
              <Label htmlFor="phone">Phone Number</Label>
              <div className="relative">
                <Phone className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
                <Input
                  id="phone"
                  type="tel"
                  value={formData.phone}
                  onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                  className="pl-10"
                  placeholder="(555) 123-4567"
                />
              </div>
            </div>

            <div className="space-y-3 rounded-lg border border-gray-200 p-4">
              <div>
                <p className="text-sm font-medium text-gray-900">Marketing consent</p>
                <p className="text-xs text-gray-500">Only opt clients in when you have permission to send promotional messages.</p>
              </div>
              <label className="flex items-center justify-between gap-4">
                <span className="text-sm text-gray-700">Email marketing</span>
                <Switch
                  checked={formData.marketingEmailOptIn}
                  onCheckedChange={(checked) => setFormData({ ...formData, marketingEmailOptIn: checked })}
                />
              </label>
              <label className="flex items-center justify-between gap-4">
                <span className="text-sm text-gray-700">SMS marketing</span>
                <Switch
                  checked={formData.marketingSmsOptIn}
                  onCheckedChange={(checked) => setFormData({ ...formData, marketingSmsOptIn: checked })}
                />
              </label>
            </div>

            {/* Credits */}
            <div className="space-y-2">
              <Label htmlFor="credits">Starting Credits</Label>
              <div className="relative">
                <CreditCard className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
                <Input
                  id="credits"
                  type="number"
                  value={formData.credits}
                  onChange={(e) => setFormData({ ...formData, credits: e.target.value })}
                  className="pl-10"
                  min="0"
                />
              </div>
              <p className="text-xs text-gray-500">Number of class credits for this client</p>
            </div>

            {locationScopedCreditsEnabled && (parseInt(formData.credits, 10) || 0) > 0 ? (
              <div className="space-y-2">
                <Label htmlFor="startingCreditLocation">Credit Location</Label>
                <Select value={creditLocationId} onValueChange={setCreditLocationId}>
                  <SelectTrigger id="startingCreditLocation">
                    <SelectValue placeholder="Select location" />
                  </SelectTrigger>
                  <SelectContent>
                    {locations.map((location) => (
                      <SelectItem key={location.id} value={location.id}>
                        {location.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-gray-500">
                  These credits can only be used for classes at this location.
                </p>
              </div>
            ) : null}

            {/* Actions */}
            <div className="flex flex-col-reverse gap-3 pt-2 sm:flex-row sm:justify-end sm:pt-4">
              <Link href="/studio/clients" className="w-full sm:w-auto">
                <Button type="button" variant="outline" className="w-full sm:w-auto">Cancel</Button>
              </Link>
              <Button 
                type="submit" 
                className="w-full bg-violet-600 hover:bg-violet-700 sm:w-auto"
                disabled={loading}
              >
                {loading ? "Creating..." : "Add Client"}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  )
}
