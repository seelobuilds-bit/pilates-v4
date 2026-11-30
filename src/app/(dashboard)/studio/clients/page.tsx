"use client"

import { useCallback, useDeferredValue, useEffect, useMemo, useState, useTransition } from "react"
import Link from "next/link"
import { SettingsShortcuts } from "@/components/settings/settings-shortcut"
import { useRouter, useSearchParams } from "next/navigation"
import { Card, CardContent } from "@/components/ui/card"
import { DashCard } from "@/components/ui/dash-card"
import { SegmentedControl, type SegmentedOption } from "@/components/ui/segmented-control"
import { formatLocalDate } from "@/lib/date-locale"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import type { ClientCreditSnapshot } from "@/lib/client-credit-snapshot"
import { 
  Plus, 
  Search, 
  CreditCard, 
  Filter, 
  X,
  Users,
  CheckSquare,
  Square,
  Minus,
  UserPlus,
  Loader2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
} from "lucide-react"

interface Client {
  id: string
  firstName: string
  lastName: string
  email: string
  phone?: string | null
  credits: number
  creditSnapshot: ClientCreditSnapshot
  locationScopedCreditsEnabled?: boolean
  creditBalances?: Array<{
    id: string
    locationId: string
    locationName: string
    credits: number
  }>
  locations?: Array<{
    id: string
    name: string
  }>
  bookingPlans?: Array<{
    id: string
    kind: string
    status: string
    title: string
    autoRenew: boolean
    locationId: string | null
    locationName: string | null
  }>
  isActive: boolean
  createdAt: string
  lastBookingAt?: string | null
  _count: {
    bookings: number
  }
}

interface Segment {
  id: string
  name: string
  description: string
}

interface LocationOption {
  id: string
  name: string
  isActive?: boolean
}

// Default segments to add clients to and filter by
const availableSegments: Segment[] = [
  { id: "all", name: "All Subscribers", description: "Everyone who has opted in" },
  { id: "vip", name: "VIP Clients", description: "Premium clients" },
  { id: "active", name: "Active Clients", description: "Recently active" },
  { id: "at-risk", name: "At-Risk Clients", description: "Booked before but not recently" },
  { id: "new", name: "New Clients", description: "Recently joined" },
  { id: "inactive", name: "Inactive Clients", description: "Need re-engagement" },
  { id: "birthday-month", name: "Birthday This Month", description: "Birthday specials" },
]

const AT_RISK_DAYS = 21
const CLIENTS_PAGE_SIZE = 50

function formatCreditCount(credits: number) {
  return `${credits} credit${credits === 1 ? "" : "s"}`
}

function getClientCreditBalances(client: Client) {
  return client.creditSnapshot.locations.map((location) => ({
    id: `credit-snapshot-${client.id}-${location.locationId}`,
    locationId: location.locationId,
    locationName: location.locationName,
    credits: location.usableCredits,
  }))
}

function getClientCreditTotal(client: Client) {
  return client.creditSnapshot.totalUsableCredits
}

// Quick views above the list. "Birthday this month" is left out: there is no birthday to check.
const QUICK_VIEWS = [
  { id: "all", label: "Everyone" },
  { id: "new", label: "New this month" },
  { id: "vip", label: "Regulars" },
  { id: "at-risk", label: `Not been in ${AT_RISK_DAYS / 7} weeks` },
  { id: "inactive", label: "Never booked or inactive" },
] as const

const NEXT_CLASS_BOOKED = "Next class booked"
const LIVE_PLAN_STATUSES = ["active", "ending", "pending_payment"]

/** "Today", "3 days ago", "5 weeks ago"; older than a year shows the date. */
function describeLastClass(value: string | null | undefined, now: number) {
  if (!value) return null
  const date = new Date(value)
  const days = Math.floor((now - date.getTime()) / 86_400_000)
  // The latest booking can be a class still to come.
  if (days < 0) return NEXT_CLASS_BOOKED
  if (days === 0) return "Today"
  if (days === 1) return "Yesterday"
  if (days < 14) return `${days} days ago`
  if (days < 60) return `${Math.floor(days / 7)} weeks ago`
  if (days < 365) return `${Math.floor(days / 30)} months ago`
  return formatLocalDate(date, { day: "numeric", month: "short", year: "numeric" })
}

function ClientPlan({ client }: { client: Client }) {
  const live = (client.bookingPlans || []).filter((plan) => LIVE_PLAN_STATUSES.includes(plan.status))
  if (live.length === 0) return <span className="text-gray-400">None</span>
  return (
    <span className="flex min-w-0 items-center gap-1">
      <span className="truncate text-gray-700">{live[0].title}</span>
      {live.length > 1 ? <span className="shrink-0 text-xs text-gray-400">+{live.length - 1}</span> : null}
    </span>
  )
}

function ClientCredits({ client, compact = false }: { client: Client; compact?: boolean }) {
  const totalCredits = getClientCreditTotal(client)
  const balances = getClientCreditBalances(client)

  if (!client.creditSnapshot.locationScoped) {
    return <span>{compact ? formatCreditCount(totalCredits) : totalCredits}</span>
  }

  if (compact) {
    return (
      <span className="min-w-0">
        <span>{formatCreditCount(totalCredits)}</span>
        {balances.length > 0 ? (
          <span className="ml-1 text-xs text-gray-400">across {balances.length} location{balances.length === 1 ? "" : "s"}</span>
        ) : null}
      </span>
    )
  }

  const visibleBalances = balances.slice(0, 3)

  return (
    <div className="min-w-32">
      <div className="flex items-center gap-1 text-gray-700">
        <CreditCard className="h-4 w-4 shrink-0 text-gray-400" />
        <span className="font-medium">{totalCredits}</span>
        <span className="text-gray-500">total</span>
      </div>
      <div className="mt-1 space-y-0.5 text-xs text-gray-500">
        {visibleBalances.length > 0 ? (
          visibleBalances.map((balance) => (
            <div key={balance.id} className="flex max-w-44 items-center justify-between gap-2">
              <span className="truncate">{balance.locationName}</span>
              <span className="font-medium text-gray-600">{balance.credits}</span>
            </div>
          ))
        ) : (
          <span>Location credits</span>
        )}
        {balances.length > visibleBalances.length ? (
          <div>+{balances.length - visibleBalances.length} more</div>
        ) : null}
      </div>
    </div>
  )
}

function ClientLocations({ client, compact = false }: { client: Client; compact?: boolean }) {
  const locations = client.locations || []

  if (locations.length === 0) {
    return <span className="text-gray-400">None yet</span>
  }

  if (compact) {
    const [firstLocation, ...otherLocations] = locations
    return (
      <span className="min-w-0 truncate">
        {firstLocation.name}
        {otherLocations.length > 0 ? (
          <span className="ml-1 text-xs text-gray-400">+{otherLocations.length}</span>
        ) : null}
      </span>
    )
  }

  const visibleLocations = locations.slice(0, 2)

  return (
    <div className="flex max-w-48 flex-wrap items-center gap-1">
      {visibleLocations.map((location) => (
        <Badge key={location.id} variant="secondary" className="bg-gray-100 text-gray-700">
          {location.name}
        </Badge>
      ))}
      {locations.length > visibleLocations.length ? (
        <Badge variant="secondary" className="bg-gray-100 text-gray-500">
          +{locations.length - visibleLocations.length}
        </Badge>
      ) : null}
    </div>
  )
}

export default function ClientsPage() {
  const searchParams = useSearchParams()
  const router = useRouter()
  const initialFilter = searchParams.get('filter')
  
  const [clients, setClients] = useState<Client[]>([])
  const [locations, setLocations] = useState<LocationOption[]>([])
  const [loading, setLoading] = useState(true)
  const [searchQuery, setSearchQuery] = useState("")
  
  // Filters
  const [showFilters, setShowFilters] = useState(false)
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "inactive">(
    initialFilter === "inactive" ? "inactive" : "all"
  )
  const [bookingsFilter, setBookingsFilter] = useState<"all" | "0" | "1-5" | "5-10" | "10+">("all")
  const [locationFilter, setLocationFilter] = useState<string>("all")
  const [packageFilter, setPackageFilter] = useState<string>("all")
  const [segmentFilter, setSegmentFilter] = useState<string>(
    initialFilter === "at-risk" ? "at-risk" :
    initialFilter === "new" ? "new" : "all"
  )
  const [sortBy, setSortBy] = useState<"newest" | "oldest" | "name" | "bookings">("newest")
  
  // Selection
  const [selectedClients, setSelectedClients] = useState<Set<string>>(new Set())
  const [showSegmentDropdown, setShowSegmentDropdown] = useState(false)
  const [addingToSegment, setAddingToSegment] = useState(false)
  const [currentPage, setCurrentPage] = useState(1)
  const [isFilteringPending, startFilterTransition] = useTransition()
  const deferredSearchQuery = useDeferredValue(searchQuery)
  const normalizedSearchQuery = useMemo(
    () => deferredSearchQuery.trim().toLowerCase(),
    [deferredSearchQuery]
  )
  const now = useMemo(() => Date.now(), [clients])
  const packageFilterOptions = useMemo(() => {
    const options = new Map<string, string>()
    for (const client of clients) {
      for (const plan of client.bookingPlans || []) {
        if (!["active", "ending", "pending_payment"].includes(plan.status)) continue
        const key = `${plan.kind}:${plan.title}`
        const labelPrefix = plan.kind === "MEMBERSHIP" ? "Membership" : plan.kind === "PACK" ? "Pack" : plan.kind
        options.set(key, `${labelPrefix}: ${plan.title}`)
      }
    }
    return Array.from(options.entries())
      .map(([value, label]) => ({ value, label }))
      .sort((a, b) => a.label.localeCompare(b.label))
  }, [clients])

  // Fetch clients
  useEffect(() => {
    async function fetchClients() {
      try {
        const [clientsRes, locationsRes] = await Promise.all([
          fetch('/api/studio/clients'),
          fetch('/api/studio/locations'),
        ])
        if (clientsRes.ok) {
          const data = await clientsRes.json()
          setClients(Array.isArray(data) ? data : [])
        }
        if (locationsRes.ok) {
          const data = await locationsRes.json()
          setLocations(Array.isArray(data) ? data.filter((location: LocationOption) => location.isActive !== false) : [])
        }
      } catch (error) {
        console.error("Failed to fetch clients:", error)
      } finally {
        setLoading(false)
      }
    }
    fetchClients()
  }, [])

  // Helper function to check if client belongs to a segment
  const clientInSegment = useCallback((client: Client, segmentId: string): boolean => {
    const bookings = client._count.bookings
    const daysSinceCreated = Math.floor((now - new Date(client.createdAt).getTime()) / (1000 * 60 * 60 * 24))
    const daysSinceLastBooking = client.lastBookingAt
      ? Math.floor((now - new Date(client.lastBookingAt).getTime()) / (1000 * 60 * 60 * 24))
      : null
    
    switch (segmentId) {
      case "all":
        return true
      case "vip":
        return bookings >= 10
      case "active":
        return client.isActive && bookings > 0
      case "at-risk":
        return client.isActive && daysSinceLastBooking !== null && daysSinceLastBooking >= AT_RISK_DAYS
      case "new":
        return daysSinceCreated <= 30
      case "inactive":
        return !client.isActive || bookings === 0
      case "birthday-month":
        // Simulate - in production would check actual birthday
        return client.id.charCodeAt(0) % 12 === new Date().getMonth()
      default:
        return true
    }
  }, [now])

  // Filter and sort clients
  const filteredClients = useMemo(() => {
    const next = clients.filter(client => {
      const matchesSearch =
        !normalizedSearchQuery ||
        `${client.firstName} ${client.lastName} ${client.email}`.toLowerCase().includes(normalizedSearchQuery)

      const matchesStatus =
        statusFilter === "all" ? true :
        statusFilter === "active" ? client.isActive :
        !client.isActive

      const bookings = client._count.bookings
      const matchesBookings =
        bookingsFilter === "all" ? true :
        bookingsFilter === "0" ? bookings === 0 :
        bookingsFilter === "1-5" ? bookings >= 1 && bookings <= 5 :
        bookingsFilter === "5-10" ? bookings > 5 && bookings <= 10 :
        bookings > 10

      const matchesLocation =
        locationFilter === "all" ? true :
        client.locations?.some((location) => location.id === locationFilter) === true

      const matchesPackage =
        packageFilter === "all" ? true :
        packageFilter === "memberships" ? client.bookingPlans?.some((plan) => plan.kind === "MEMBERSHIP" && ["active", "ending", "pending_payment"].includes(plan.status)) === true :
        packageFilter === "packs" ? client.bookingPlans?.some((plan) => plan.kind === "PACK" && ["active", "ending", "pending_payment"].includes(plan.status)) === true :
        client.bookingPlans?.some((plan) => `${plan.kind}:${plan.title}` === packageFilter && ["active", "ending", "pending_payment"].includes(plan.status)) === true

      const matchesSegment = segmentFilter === "all" ? true : clientInSegment(client, segmentFilter)

      return matchesSearch && matchesStatus && matchesBookings && matchesLocation && matchesPackage && matchesSegment
    })

    return next.sort((a, b) => {
      switch (sortBy) {
        case "newest":
          return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        case "oldest":
          return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
        case "name":
          return `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`)
        case "bookings":
          return b._count.bookings - a._count.bookings
        default:
          return 0
      }
    })
  }, [bookingsFilter, clientInSegment, clients, locationFilter, normalizedSearchQuery, packageFilter, segmentFilter, sortBy, statusFilter])

  const totalPages = Math.max(1, Math.ceil(filteredClients.length / CLIENTS_PAGE_SIZE))
  const safeCurrentPage = Math.min(currentPage, totalPages)
  const visibleClients = useMemo(() => {
    const start = (safeCurrentPage - 1) * CLIENTS_PAGE_SIZE
    return filteredClients.slice(start, start + CLIENTS_PAGE_SIZE)
  }, [filteredClients, safeCurrentPage])
  const visibleStart = filteredClients.length === 0 ? 0 : (safeCurrentPage - 1) * CLIENTS_PAGE_SIZE + 1
  const visibleEnd = Math.min(safeCurrentPage * CLIENTS_PAGE_SIZE, filteredClients.length)

  useEffect(() => {
    setCurrentPage(1)
  }, [bookingsFilter, locationFilter, normalizedSearchQuery, packageFilter, segmentFilter, sortBy, statusFilter])

  useEffect(() => {
    if (currentPage > totalPages) setCurrentPage(totalPages)
  }, [currentPage, totalPages])

  const updateStatusFilter = (value: typeof statusFilter) => {
    startFilterTransition(() => {
      setStatusFilter(value)
      setCurrentPage(1)
    })
  }

  const updateBookingsFilter = (value: typeof bookingsFilter) => {
    startFilterTransition(() => {
      setBookingsFilter(value)
      setCurrentPage(1)
    })
  }

  const updateLocationFilter = (value: string) => {
    startFilterTransition(() => {
      setLocationFilter(value)
      setCurrentPage(1)
    })
  }

  const updatePackageFilter = (value: string) => {
    startFilterTransition(() => {
      setPackageFilter(value)
      setCurrentPage(1)
    })
  }

  const updateSegmentFilter = (value: string) => {
    startFilterTransition(() => {
      setSegmentFilter(value)
      setCurrentPage(1)
    })
  }

  const updateSortBy = (value: typeof sortBy) => {
    startFilterTransition(() => {
      setSortBy(value)
      setCurrentPage(1)
    })
  }

  const handleSelectAll = () => {
    const visibleIds = visibleClients.map((client) => client.id)
    const allVisibleSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedClients.has(id))
    const nextSelected = new Set(selectedClients)

    if (allVisibleSelected) {
      visibleIds.forEach((id) => nextSelected.delete(id))
    } else {
      visibleIds.forEach((id) => nextSelected.add(id))
    }

    setSelectedClients(nextSelected)
  }

  const handleSelectClient = (clientId: string) => {
    const newSelected = new Set(selectedClients)
    if (newSelected.has(clientId)) {
      newSelected.delete(clientId)
    } else {
      newSelected.add(clientId)
    }
    setSelectedClients(newSelected)
  }

  const handleAddToSegment = async (segmentId: string) => {
    if (selectedClients.size === 0) return
    
    setAddingToSegment(true)
    try {
      // In production, this would call an API to add clients to the segment
      await new Promise(resolve => setTimeout(resolve, 500))
      
      // Show success (in production this would be a toast)
      alert(`Added ${selectedClients.size} client(s) to segment ${segmentId}`)
      setSelectedClients(new Set())
      setShowSegmentDropdown(false)
    } catch (error) {
      console.error("Failed to add to segment:", error)
    } finally {
      setAddingToSegment(false)
    }
  }

  const clearFilters = () => {
    setSearchQuery("")
    startFilterTransition(() => {
      setStatusFilter("all")
      setBookingsFilter("all")
      setLocationFilter("all")
      setPackageFilter("all")
      setSegmentFilter("all")
      setSortBy("newest")
    })
  }

  const quickViewOptions: SegmentedOption<string>[] = useMemo(
    () => QUICK_VIEWS.map((view) => ({
      value: view.id,
      label: view.label,
      count: view.id === "all" ? clients.length : clients.filter((client) => clientInSegment(client, view.id)).length,
    })),
    [clientInSegment, clients]
  )

  const moreFilterCount = [statusFilter, bookingsFilter, locationFilter, packageFilter].filter((value) => value !== "all").length
  const hasMoreFilters = moreFilterCount > 0
  const hasActiveFilters = hasMoreFilters || segmentFilter !== "all"

  const selectedVisibleCount = visibleClients.filter((client) => selectedClients.has(client.id)).length
  const isAllSelected = visibleClients.length > 0 && selectedVisibleCount === visibleClients.length
  const isPartialSelected = selectedVisibleCount > 0 && selectedVisibleCount < visibleClients.length

  if (loading) {
    return (
      <div className="px-3 py-4 sm:px-4 sm:py-5 lg:p-8 bg-gray-50/50 min-h-screen flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-violet-600" />
      </div>
    )
  }

  return (
    <div className="px-3 py-4 sm:px-4 sm:py-5 lg:p-8 bg-gray-50/50 min-h-screen">
      {/* Header */}
      <div className="mb-6 flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Clients</h1>
          <p className="mt-1 text-sm text-gray-500">
            {hasActiveFilters || normalizedSearchQuery
              ? `Showing ${filteredClients.length.toLocaleString()} of ${clients.length.toLocaleString()}`
              : `${clients.length.toLocaleString()} people`}
            {isFilteringPending && " · updating..."}
          </p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <SettingsShortcuts
            links={[
              { href: "/studio/settings/forms", label: "Forms & waivers" },
              { href: "/studio/clients/account-access", label: "Client logins" },
            ]}
            className="[&_a]:h-10"
          />
          <Link href="/studio/clients/new" className="w-full sm:w-auto">
            <Button className="w-full bg-violet-600 hover:bg-violet-700 sm:w-auto">
              <Plus className="h-4 w-4 mr-2" />
              Add client
            </Button>
          </Link>
        </div>
      </div>

      {/* Quick views, then search, filters and sort on one line */}
      <div className="mb-4 space-y-3">
        <div className="-mx-3 overflow-x-auto px-3 sm:mx-0 sm:px-0">
          <SegmentedControl
            label="Quick views"
            look="chips"
            size="sm"
            className="flex-nowrap sm:flex-wrap"
            value={segmentFilter}
            onChange={updateSegmentFilter}
            options={quickViewOptions}
          />
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="relative w-full flex-1">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
            <Input
              placeholder="Search by name or email"
              className="h-10 border-gray-200 bg-white pl-10"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
          <div className="flex gap-2">
            <Button
              variant="outline"
              onClick={() => setShowFilters(!showFilters)}
              aria-expanded={showFilters}
              className={`h-10 flex-1 bg-white sm:flex-none ${showFilters || hasMoreFilters ? "border-violet-300 text-violet-700" : ""}`}
            >
              <Filter className="h-4 w-4 mr-2" />
              Filters
              {moreFilterCount > 0 ? (
                <span className="ml-2 rounded-full bg-violet-600 px-1.5 text-xs font-semibold text-white">{moreFilterCount}</span>
              ) : null}
            </Button>
            <Select value={sortBy} onValueChange={(v) => updateSortBy(v as typeof sortBy)}>
              <SelectTrigger className="h-10 flex-1 bg-white sm:w-44 sm:flex-none" aria-label="Sort">
                <SelectValue placeholder="Sort by" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="newest">Newest first</SelectItem>
                <SelectItem value="oldest">Oldest first</SelectItem>
                <SelectItem value="name">Name A-Z</SelectItem>
                <SelectItem value="bookings">Most bookings</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        {showFilters && (
          <DashCard padded={false} className="p-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5 lg:items-end">
              <div>
                <Label className="mb-1.5 block text-sm text-gray-500">Location</Label>
                <Select value={locationFilter} onValueChange={updateLocationFilter}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All locations</SelectItem>
                    {locations.map((location) => (
                      <SelectItem key={location.id} value={location.id}>
                        {location.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div>
                <Label className="mb-1.5 block text-sm text-gray-500">Membership or pack</Label>
                <Select value={packageFilter} onValueChange={updatePackageFilter}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Any or none</SelectItem>
                    <SelectItem value="memberships">Any membership</SelectItem>
                    <SelectItem value="packs">Any pack</SelectItem>
                    {packageFilterOptions.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div>
                <Label className="mb-1.5 block text-sm text-gray-500">Bookings</Label>
                <Select value={bookingsFilter} onValueChange={(v) => updateBookingsFilter(v as typeof bookingsFilter)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Any number</SelectItem>
                    <SelectItem value="0">None yet</SelectItem>
                    <SelectItem value="1-5">1 to 5</SelectItem>
                    <SelectItem value="5-10">6 to 10</SelectItem>
                    <SelectItem value="10+">More than 10</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div>
                <Label className="mb-1.5 block text-sm text-gray-500">Status</Label>
                <Select value={statusFilter} onValueChange={(v) => updateStatusFilter(v as typeof statusFilter)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All statuses</SelectItem>
                    <SelectItem value="active">Active</SelectItem>
                    <SelectItem value="inactive">Inactive</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {hasActiveFilters && (
                <Button variant="ghost" onClick={clearFilters} className="w-full text-gray-500 lg:w-auto">
                  <X className="h-4 w-4 mr-2" />
                  Clear all
                </Button>
              )}
            </div>
          </DashCard>
        )}
      </div>

      {/* Selection Actions */}
      {selectedClients.size > 0 && (
        <Card className="mb-4 border-0 bg-violet-50 shadow-none ring-1 ring-violet-200">
          <CardContent className="p-4">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex items-center gap-3">
                <CheckSquare className="h-5 w-5 text-violet-600" />
                <span className="font-medium text-violet-900">
                  {selectedClients.size} client{selectedClients.size > 1 ? 's' : ''} selected
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                {/* Add to Segment Dropdown */}
                <div className="relative">
                  <Button 
                    className="w-full bg-violet-600 hover:bg-violet-700 sm:w-auto"
                    onClick={() => setShowSegmentDropdown(!showSegmentDropdown)}
                    disabled={addingToSegment}
                  >
                    {addingToSegment ? (
                      <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                    ) : (
                      <UserPlus className="h-4 w-4 mr-2" />
                    )}
                    Add to Segment
                    <ChevronDown className="h-4 w-4 ml-2" />
                  </Button>
                  
                  {showSegmentDropdown && (
                    <>
                      <div
                        className="fixed inset-0 z-40"
                        onClick={() => setShowSegmentDropdown(false)}
                      />
                      <div className="absolute right-0 top-full mt-2 w-[min(20rem,80vw)] sm:w-64 bg-white rounded-lg shadow-lg border border-gray-200 z-50">
                        <div className="p-2">
                          <p className="text-xs font-medium text-gray-500 px-3 py-2">SELECT SEGMENT</p>
                          {availableSegments.map(segment => (
                            <button
                              key={segment.id}
                              onClick={() => handleAddToSegment(segment.id)}
                              className="w-full text-left px-3 py-2 rounded-md hover:bg-violet-50 transition-colors"
                            >
                              <p className="font-medium text-gray-900">{segment.name}</p>
                              <p className="text-xs text-gray-500">{segment.description}</p>
                            </button>
                          ))}
                        </div>
                        <div className="border-t border-gray-100 p-2">
                          <Link href="/studio/marketing/segments/new">
                            <button className="w-full text-left px-3 py-2 rounded-md hover:bg-gray-50 text-violet-600 font-medium flex items-center gap-2">
                              <Plus className="h-4 w-4" />
                              Create New Segment
                            </button>
                          </Link>
                        </div>
                      </div>
                    </>
                  )}
                </div>

                <Button 
                  variant="outline"
                  onClick={() => setSelectedClients(new Set())}
                  className="w-full sm:w-auto"
                >
                  <X className="h-4 w-4 mr-2" />
                  Clear Selection
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Clients list */}
      {filteredClients.length > 0 ? (
        <DashCard padded={false} className="overflow-hidden">
          <div className="flex items-center justify-between border-b border-gray-100 px-4 py-2.5 md:hidden">
            <button
              type="button"
              onClick={handleSelectAll}
              className="flex items-center gap-2 text-sm font-medium text-gray-600 transition-colors hover:text-violet-700"
            >
              {isAllSelected ? (
                <CheckSquare className="h-5 w-5 text-violet-600" />
              ) : isPartialSelected ? (
                <span className="relative">
                  <Square className="h-5 w-5" />
                  <Minus className="absolute left-1 top-1 h-3 w-3" />
                </span>
              ) : (
                <Square className="h-5 w-5" />
              )}
              Select this page
            </button>
          </div>

          {/* Phones: one card per person */}
          <ul className="divide-y divide-gray-100 md:hidden">
            {visibleClients.map((client) => {
              const lastClass = describeLastClass(client.lastBookingAt, now)
              return (
                <li key={client.id} className={`flex items-start gap-3 px-4 py-3 ${selectedClients.has(client.id) ? "bg-violet-50/60" : ""}`}>
                  <button
                    type="button"
                    onClick={() => handleSelectClient(client.id)}
                    aria-label={`Select ${client.firstName} ${client.lastName}`}
                    className="mt-2.5 text-gray-400 transition-colors hover:text-violet-600"
                  >
                    {selectedClients.has(client.id) ? <CheckSquare className="h-5 w-5 text-violet-600" /> : <Square className="h-5 w-5" />}
                  </button>
                  <Link href={`/studio/clients/${client.id}`} className="flex min-w-0 flex-1 items-start gap-3">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-violet-100 text-sm font-semibold text-violet-700">
                      {client.firstName[0]}{client.lastName[0]}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <span className="truncate font-medium text-gray-900">{client.firstName} {client.lastName}</span>
                        {!client.isActive ? <Badge variant="secondary" className="shrink-0">Inactive</Badge> : null}
                      </span>
                      <span className="block truncate text-sm text-gray-500">{client.email}</span>
                      <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-gray-500">
                        <span>{client._count.bookings} booking{client._count.bookings === 1 ? "" : "s"}</span>
                        <span>{!lastClass ? "No classes yet" : lastClass === NEXT_CLASS_BOOKED ? lastClass : `Last class ${lastClass.toLowerCase()}`}</span>
                        <span className="flex items-center gap-1"><CreditCard className="h-3.5 w-3.5 text-gray-400" /><ClientCredits client={client} compact /></span>
                      </span>
                    </span>
                    <ChevronRight className="mt-2.5 h-4 w-4 shrink-0 text-gray-300" />
                  </Link>
                </li>
              )
            })}
          </ul>

          {/* Larger screens: a slim table, the whole row opens the client */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[880px] text-sm">
              <thead className="border-b border-gray-100 bg-gray-50/70 text-xs font-medium uppercase tracking-wide text-gray-500">
                <tr>
                  <th className="w-12 px-4 py-3 text-left">
                    <button
                      type="button"
                      onClick={handleSelectAll}
                      aria-label="Select this page"
                      className="flex items-center justify-center text-gray-400 transition-colors hover:text-violet-600"
                    >
                      {isAllSelected ? (
                        <CheckSquare className="h-5 w-5 text-violet-600" />
                      ) : isPartialSelected ? (
                        <span className="relative">
                          <Square className="h-5 w-5" />
                          <Minus className="absolute left-1 top-1 h-3 w-3" />
                        </span>
                      ) : (
                        <Square className="h-5 w-5" />
                      )}
                    </button>
                  </th>
                  <th className="px-4 py-3 text-left">Client</th>
                  <th className="px-4 py-3 text-left">Location</th>
                  <th className="px-4 py-3 text-left">Plan</th>
                  <th className="px-4 py-3 text-right">Bookings</th>
                  <th className="px-4 py-3 text-left">Last class</th>
                  <th className="px-4 py-3 text-left">Credits</th>
                  <th className="w-8 px-2 py-3" aria-hidden />
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {visibleClients.map((client) => {
                  const lastClass = describeLastClass(client.lastBookingAt, now)
                  return (
                    <tr
                      key={client.id}
                      onClick={() => router.push(`/studio/clients/${client.id}`)}
                      className={`group cursor-pointer transition-colors hover:bg-gray-50 ${selectedClients.has(client.id) ? "bg-violet-50/60" : ""}`}
                    >
                      <td className="px-4 py-2.5">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            handleSelectClient(client.id)
                          }}
                          aria-label={`Select ${client.firstName} ${client.lastName}`}
                          className="flex items-center justify-center text-gray-400 transition-colors hover:text-violet-600"
                        >
                          {selectedClients.has(client.id) ? <CheckSquare className="h-5 w-5 text-violet-600" /> : <Square className="h-5 w-5" />}
                        </button>
                      </td>
                      <td className="max-w-[18rem] px-4 py-2.5">
                        <Link
                          href={`/studio/clients/${client.id}`}
                          onClick={(e) => e.stopPropagation()}
                          className="flex min-w-0 items-center gap-3"
                        >
                          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-violet-100 text-xs font-semibold text-violet-700">
                            {client.firstName[0]}{client.lastName[0]}
                          </span>
                          <span className="min-w-0">
                            <span className="flex items-center gap-2">
                              <span className="truncate font-medium text-gray-900 group-hover:text-violet-700">
                                {client.firstName} {client.lastName}
                              </span>
                              {!client.isActive ? <Badge variant="secondary" className="shrink-0">Inactive</Badge> : null}
                            </span>
                            <span className="block truncate text-xs text-gray-500">{client.email}</span>
                          </span>
                        </Link>
                      </td>
                      <td className="px-4 py-2.5 text-gray-700">
                        <ClientLocations client={client} compact />
                      </td>
                      <td className="max-w-[12rem] px-4 py-2.5">
                        <ClientPlan client={client} />
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-gray-700">{client._count.bookings}</td>
                      <td className="whitespace-nowrap px-4 py-2.5 text-gray-700">
                        {lastClass ?? <span className="text-gray-400">None yet</span>}
                      </td>
                      <td className="px-4 py-2.5 text-gray-700">
                        <ClientCredits client={client} compact />
                      </td>
                      <td className="px-2 py-2.5">
                        <ChevronRight className="h-4 w-4 text-gray-300 group-hover:text-violet-600" />
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          {filteredClients.length > CLIENTS_PAGE_SIZE ? (
            <div className="flex flex-col gap-3 border-t border-gray-100 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm text-gray-500">
                {visibleStart}-{visibleEnd} of {filteredClients.length.toLocaleString()}
              </p>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setCurrentPage((page) => Math.max(1, page - 1))}
                  disabled={safeCurrentPage <= 1}
                >
                  <ChevronLeft className="mr-1 h-4 w-4" />
                  Previous
                </Button>
                <span className="min-w-20 text-center text-sm text-gray-600">
                  Page {safeCurrentPage} of {totalPages}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setCurrentPage((page) => Math.min(totalPages, page + 1))}
                  disabled={safeCurrentPage >= totalPages}
                >
                  Next
                  <ChevronRight className="ml-1 h-4 w-4" />
                </Button>
              </div>
            </div>
          ) : null}
        </DashCard>
      ) : (
        <DashCard className="px-6 py-12 text-center">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-gray-100">
            {hasActiveFilters || normalizedSearchQuery ? (
              <Filter className="h-7 w-7 text-gray-400" />
            ) : (
              <Users className="h-7 w-7 text-gray-400" />
            )}
          </div>
          <h3 className="mb-1 text-lg font-medium text-gray-900">
            {hasActiveFilters || normalizedSearchQuery ? "Nobody matches" : "No clients yet"}
          </h3>
          <p className="mb-6 text-gray-500">
            {hasActiveFilters || normalizedSearchQuery
              ? "Try another search or clear the filters."
              : "Clients appear here when they book a class, or you can add one."}
          </p>
          {hasActiveFilters || normalizedSearchQuery ? (
            <Button variant="outline" onClick={clearFilters}>
              <X className="h-4 w-4 mr-2" />
              Clear search and filters
            </Button>
          ) : (
            <Link href="/studio/clients/new">
              <Button className="bg-violet-600 hover:bg-violet-700">
                <Plus className="h-4 w-4 mr-2" />
                Add client
              </Button>
            </Link>
          )}
        </DashCard>
      )}
    </div>
  )
}
