"use client"

import { type CSSProperties, useState, useEffect, useCallback, use, useRef } from "react"
import Link from "next/link"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { ClientHealthNotesCard } from "@/components/clients/client-health-notes-card"
import { ClientStorePurchasePanel } from "@/components/clients/client-store-purchase-panel"
import { ClientMembershipArrangementPanel } from "@/components/clients/client-membership-arrangement-panel"
import { ClientFormsPanel } from "@/components/clients/client-forms-panel"
import {
  ClientNotesPanel,
  type ClientLegacyNoteRecord,
  type ClientNoteRecord,
} from "@/components/clients/client-notes-panel"
import { 
  ArrowLeft, 
  Mail, 
  Phone, 
  Calendar, 
  CreditCard, 
  Clock, 
  Loader2,
  DollarSign,
  TrendingUp,
  MapPin,
  Star,
  BarChart3,
  Users,
  BookOpen,
  Gift,
  Activity,
  MessageSquare,
  Send,
  Ban,
  Trash2,
  ExternalLink,
  UserPlus,
  Banknote,
  X,
  KeyRound,
  Copy,
  Pencil,
} from "lucide-react"
import { useRouter } from "next/navigation"
import { toMajorCurrencyAmount } from "@/lib/currency-minor-units"
import { formatCurrency } from "@/lib/utils"
import { buildShades, resolveStudioPrimaryColor } from "@/lib/brand-color"

interface Client {
  id: string
  firstName: string
  lastName: string
  email: string
  phone: string | null
  healthIssues: string | null
  classNotes: string | null
  staffNotes: string | null
  credits: number
  isActive: boolean
  marketingEmailOptIn: boolean
  marketingSmsOptIn: boolean
  marketingConsentSource: string | null
  marketingConsentUpdatedAt: string | null
  createdAt: string
}

interface Booking {
  id: string
  status: string
  createdAt: string
  notes: string | null
  paidAmount: number | null
  classSession: {
    startTime: string
    classType: { name: string }
    teacher: { user: { firstName: string; lastName: string } }
    location: { name: string }
  }
}

interface ClientStats {
  totalSpent: number
  totalBookings: number
  completedClasses: number
  cancelRate: number
  avgBookingsPerMonth: number
  membershipType: string
  favoriteClass: string
  favoriteTeacher: string
  favoriteLocation: string
  classBreakdown: { name: string; count: number }[]
  teacherBreakdown: { name: string; count: number }[]
  locationBreakdown: { name: string; count: number }[]
  monthlyBookings: { month: string; count: number }[]
  activityTimeline: { date: string; action: string; details: string }[]
}

interface MessageThreadItem {
  id: string
  channel: "CHAT" | "EMAIL" | "SMS"
  direction: "INBOUND" | "OUTBOUND"
  status?: string
  subject: string | null
  body: string
  fromName: string | null
  toName?: string | null
  createdAt: string
  sentAt?: string | null
}

interface BookingPlanSummary {
  id: string
  kind: string
  status: string
  title: string
  autoRenew: boolean
  creditsPerRenewal: number | null
  pricePerCycle: number | null
  currency: string
  nextChargeAt: string | null
  cancelledAt: string | null
  currentIntervalStart: string | null
  currentIntervalEnd: string | null
  locationId: string | null
  classTypeName: string | null
  teacherName: string | null
  locationName: string | null
}

type CreditAdjustmentType = "GENERAL" | "MEMBERSHIP"

function getCurrentMembershipCreditExpiry(plan: BookingPlanSummary) {
  const value = plan.currentIntervalEnd || plan.nextChargeAt
  if (!value) return null
  const expiry = new Date(value)
  return Number.isNaN(expiry.getTime()) || expiry <= new Date() ? null : expiry
}

function isCurrentMembershipCreditPlan(plan: BookingPlanSummary) {
  return (
    plan.kind === "MEMBERSHIP" &&
    (plan.status === "active" || plan.status === "ending") &&
    Boolean(getCurrentMembershipCreditExpiry(plan))
  )
}

interface VaultEnrollmentSummary {
  id: string
  status: string
  enrolledAt: string
  paidAmount: number | null
  paidAt: string | null
  paymentMethod: string | null
  course: {
    id: string
    title: string
    price: number
    currency: string
  }
}

interface VaultSubscriptionSummary {
  id: string
  status: string
  interval: string
  startedAt: string
  currentPeriodEnd: string
  cancelledAt: string | null
  paidAmount: number | null
  plan: {
    id: string
    name: string
    audience: string
    monthlyPrice: number
    quarterlyPrice: number | null
    yearlyPrice: number | null
    currency: string
  }
}

interface VaultBundleSubscriptionSummary {
  id: string
  status: string
  startedAt: string
  currentPeriodEnd: string
  cancelledAt: string | null
  bundle: {
    id: string
    title: string
    price: number
    currency: string
    subscriptionInterval: string | null
  }
}

interface MerchOrderSummary {
  id: string
  orderNumber: string
  total: number
  paymentStatus: string
  paymentMethod: string | null
  paymentId: string | null
  payment: {
    currency: string
  } | null
  status: string
  paidAt: string | null
  createdAt: string
  initiatedByUser: {
    firstName: string
    lastName: string
  } | null
  items: Array<{
    id: string
    productName: string
    variantName: string | null
    quantity: number
    unitPrice: number
    totalPrice: number
  }>
}

interface PaymentSummary {
  id: string
  amount: number
  currency: string
  status: string
  description: string | null
  receiptUrl: string | null
  refundedAmount: number | null
  refundedAt: string | null
  createdAt: string
  origin: string
  collectionMethod: string
  stripePaymentIntentId: string | null
  stripeChargeId: string | null
  stripeProcessor: string
  stripeConnectedAccountId: string | null
  provider: string | null
  providerSessionId: string | null
  providerTransactionId: string | null
  providerChargeId: string | null
  providerAccount: {
    id: string
    label: string
    provider: string
  } | null
  providerLocation: {
    id: string
    name: string
  } | null
  initiatedByUser: {
    firstName: string
    lastName: string
  } | null
}

interface PaymentProviderState {
  localStatus: string
  providerStatus: string
  displayStatus: string
  amountMinor: number
  amountRefundedMinor: number
  currency: string
  refundEligible: boolean
  refundBlockedReason: string | null
  error?: string
}

interface ClientCommerce {
  bookingPlans: BookingPlanSummary[]
  vaultEnrollments: VaultEnrollmentSummary[]
  vaultSubscriptions: VaultSubscriptionSummary[]
  vaultBundleSubscriptions: VaultBundleSubscriptionSummary[]
  merchOrders: MerchOrderSummary[]
  payments: PaymentSummary[]
  locationScopedCreditsEnabled?: boolean
  locationCreditBalances?: Array<{
    id: string
    credits: number
    location: {
      id: string
      name: string
    }
  }>
}

interface StudioLocationOption {
  id: string
  name: string
  isActive?: boolean
}

type ClientProfileBookingMode = "existing_external" | "existing_card" | "existing_credit" | "existing_comp"

interface UpcomingClassOption {
  id: string
  startTime: string
  endTime: string
  capacity: number
  classType: { id: string; name: string; price: number }
  teacher: { user: { firstName: string; lastName: string } }
  location: { id: string; name: string }
  _count: { bookings: number }
}

const DEFAULT_REPORT_PERIOD = "all"
const CUSTOM_PERIOD_VALUE = "custom"
const MANUAL_PAYMENT_CURRENCIES = ["gbp", "eur", "usd"]

function formatStoreCollectionMethodLabel(value: string | null | undefined) {
  if (value === "CARD_ON_FILE") return "Charge payment method on file"
  if (value === "TAP_TO_PAY") return "Take payment in store"
  if (value === "ONLINE") return "Online checkout"
  if (value === "EXTERNAL") return "External payment"
  return "Uncollected"
}

function formatPaymentOriginLabel(value: string) {
  if (value === "GIFT") return "Gift Credits"
  return value
    .replaceAll("_", " ")
    .toLowerCase()
    .replace(/(^|\s)\w/g, (match) => match.toUpperCase())
}

function stripePaymentDashboardUrl(payment: PaymentSummary) {
  if (!payment.stripePaymentIntentId) return null
  const paymentId = encodeURIComponent(payment.stripePaymentIntentId)
  if (payment.stripeProcessor === "PRIMARY" && payment.stripeConnectedAccountId) {
    return `https://dashboard.stripe.com/${encodeURIComponent(payment.stripeConnectedAccountId)}/payments/${paymentId}`
  }
  return `https://dashboard.stripe.com/payments/${paymentId}`
}

function importedBookingSource(notes: string | null | undefined) {
  const match = notes?.match(/LegitFit service used:\s*(.+)$/i)
  const value = match?.[1]?.trim()
  return value && value.toLowerCase() !== "n/a" ? value : null
}

const emptyClientStats: ClientStats = {
  totalSpent: 0,
  totalBookings: 0,
  completedClasses: 0,
  cancelRate: 0,
  avgBookingsPerMonth: 0,
  membershipType: "No active credits",
  favoriteClass: "No data yet",
  favoriteTeacher: "No data yet",
  favoriteLocation: "No data yet",
  classBreakdown: [],
  teacherBreakdown: [],
  locationBreakdown: [],
  monthlyBookings: [],
  activityTimeline: []
}

export default function ClientDetailPage({
  params,
}: {
  params: Promise<{ clientId: string }>
}) {
  const resolvedParams = use(params)
  const router = useRouter()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [client, setClient] = useState<Client | null>(null)
  const [bookings, setBookings] = useState<Booking[]>([])
  const [stats, setStats] = useState<ClientStats | null>(null)
  const [messages, setMessages] = useState<MessageThreadItem[]>([])
  const [notes, setNotes] = useState<ClientNoteRecord[]>([])
  const [legacyStaffNotes, setLegacyStaffNotes] = useState<string | null>(null)
  const [commerce, setCommerce] = useState<ClientCommerce | null>(null)
  const [studioLocations, setStudioLocations] = useState<StudioLocationOption[]>([])
  const [currency, setCurrency] = useState("usd")
  const [studioColor, setStudioColor] = useState("#e3120b")
  const [formsEnabled, setFormsEnabled] = useState(true)
  const [storeEnabled, setStoreEnabled] = useState(true)
  const [showAllBookings, setShowAllBookings] = useState(false)
  const [showAllSubscriptions, setShowAllSubscriptions] = useState(false)
  const [showAllPayments, setShowAllPayments] = useState(false)
  const [paymentProviderStates, setPaymentProviderStates] = useState<Record<string, PaymentProviderState>>({})
  const [refundingPaymentId, setRefundingPaymentId] = useState<string | null>(null)
  const [refundConfirmationPayment, setRefundConfirmationPayment] = useState<PaymentSummary | null>(null)
  const [paymentActionFeedback, setPaymentActionFeedback] = useState<Record<string, { type: "success" | "error"; text: string }>>({})
  const [cancellingPlanId, setCancellingPlanId] = useState<string | null>(null)
  const [editingContact, setEditingContact] = useState(false)
  const [contactDraft, setContactDraft] = useState({ firstName: "", lastName: "", email: "", phone: "" })
  const [savingContact, setSavingContact] = useState(false)
  const [contactError, setContactError] = useState<string | null>(null)
  const [updatingCredits, setUpdatingCredits] = useState(false)
  const [creditAdjustAmount, setCreditAdjustAmount] = useState("1")
  const [creditAdjustmentType, setCreditAdjustmentType] = useState<CreditAdjustmentType>("GENERAL")
  const [creditMembershipPlanId, setCreditMembershipPlanId] = useState("")
  const [updatingLocationCredits, setUpdatingLocationCredits] = useState(false)
  const [locationCreditAdjustAmount, setLocationCreditAdjustAmount] = useState("1")
  const [locationCreditAdjustLocationId, setLocationCreditAdjustLocationId] = useState("")
  const [savingHealthNotes, setSavingHealthNotes] = useState(false)
  const [savingMarketingConsent, setSavingMarketingConsent] = useState(false)
  const [activeTab, setActiveTab] = useState("reports")
  const [messageType, setMessageType] = useState<"chat" | "email" | "sms">("chat")
  const [emailSubject, setEmailSubject] = useState("")
  const [messageBody, setMessageBody] = useState("")
  const [sendingMessage, setSendingMessage] = useState(false)
  const [reportPeriod, setReportPeriod] = useState(DEFAULT_REPORT_PERIOD)
  const [customStartDate, setCustomStartDate] = useState("")
  const [customEndDate, setCustomEndDate] = useState("")
  const [showBookClientModal, setShowBookClientModal] = useState(false)
  const [profileBookingMode, setProfileBookingMode] = useState<ClientProfileBookingMode>("existing_credit")
  const [upcomingClasses, setUpcomingClasses] = useState<UpcomingClassOption[]>([])
  const [selectedClassSessionId, setSelectedClassSessionId] = useState("")
  const [profileBookingAmount, setProfileBookingAmount] = useState("")
  const [profileBookingSlotQuantity, setProfileBookingSlotQuantity] = useState("1")
  const [profileBookingCurrency, setProfileBookingCurrency] = useState("gbp")
  const [loadingUpcomingClasses, setLoadingUpcomingClasses] = useState(false)
  const [profileBookingSubmitting, setProfileBookingSubmitting] = useState(false)
  const [profileBookingError, setProfileBookingError] = useState<string | null>(null)
  const [settingOneTimePassword, setSettingOneTimePassword] = useState(false)
  const [oneTimePassword, setOneTimePassword] = useState("")
  const [oneTimePasswordMessage, setOneTimePasswordMessage] = useState<{ type: "success" | "error"; text: string } | null>(null)
  const messagesEndRef = useRef<HTMLDivElement>(null)

  const fetchClient = useCallback(async () => {
    setLoading(true)
    try {
      const params = new URLSearchParams()
      if (reportPeriod === "today") {
        const today = new Date().toISOString().slice(0, 10)
        params.set("startDate", today)
        params.set("endDate", today)
      } else if (reportPeriod === "all") {
        params.set("startDate", "2020-01-01")
        params.set("endDate", new Date().toISOString().slice(0, 10))
      } else if (reportPeriod === CUSTOM_PERIOD_VALUE && customStartDate && customEndDate) {
        params.set("startDate", customStartDate)
        params.set("endDate", customEndDate)
      } else {
        params.set("days", reportPeriod === CUSTOM_PERIOD_VALUE ? DEFAULT_REPORT_PERIOD : reportPeriod)
      }

      const [res, moduleRes] = await Promise.all([
        fetch(`/api/studio/clients/${resolvedParams.clientId}?${params.toString()}`, {
          cache: "no-store",
        }),
        fetch("/api/studio/module-access"),
      ])

      if (!res.ok) {
        setError("We couldn't load this client right now.")
        return
      }

      const data = await res.json()
      setClient(data.client)
      setBookings(data.bookings || [])
      setStats(data.stats || emptyClientStats)
      setNotes(data.notes || [])
      setLegacyStaffNotes(typeof data.legacyStaffNotes === "string" ? data.legacyStaffNotes : null)
      setCommerce(data.commerce || null)
      if (moduleRes.ok) {
        const moduleData = await moduleRes.json()
        setFormsEnabled(moduleData?.formsEnabled !== false)
        setStoreEnabled(moduleData?.storeEnabled !== false)
        setStudioColor(resolveStudioPrimaryColor(moduleData?.primaryColor))
      }
      const locationsRes = await fetch("/api/studio/locations")
      if (locationsRes.ok) {
        const locationsData = await locationsRes.json()
        setStudioLocations(
          Array.isArray(locationsData)
            ? locationsData.filter((location: StudioLocationOption) => location.isActive !== false)
            : []
        )
      }
      setError(null)
    } catch (error) {
      console.error("Error fetching client:", error)
      setError("We couldn't load this client right now.")
    } finally {
      setLoading(false)
    }
  }, [customEndDate, customStartDate, reportPeriod, resolvedParams.clientId])

  const fetchMessages = useCallback(async () => {
    try {
      const res = await fetch(`/api/studio/messages?clientId=${resolvedParams.clientId}`)
      if (!res.ok) {
        setMessages([])
        return
      }

      const data = await res.json()
      setMessages(data.messages || [])
    } catch (error) {
      console.error("Failed to fetch client messages:", error)
      setMessages([])
    }
  }, [resolvedParams.clientId])

  useEffect(() => {
    void fetchClient()

    const fetchCurrency = async () => {
      try {
        const res = await fetch("/api/studio/settings")
        if (!res.ok) return
        const data = await res.json()
        setCurrency((data.stripeCurrency || "usd").toLowerCase())
      } catch (error) {
        console.error("Failed to fetch studio currency:", error)
      }
    }

    fetchCurrency()
  }, [fetchClient])

  useEffect(() => {
    const candidates = (commerce?.payments || [])
      .filter(
        (payment) =>
          (["PENDING", "SUCCEEDED"].includes(payment.status) &&
            Boolean(payment.stripePaymentIntentId)) ||
          (payment.status === "SUCCEEDED" &&
            Boolean(payment.provider) &&
            Boolean(payment.providerTransactionId))
      )
      .slice(0, 10)
    if (candidates.length === 0) {
      setPaymentProviderStates({})
      return
    }

    let cancelled = false
    void Promise.all(
      candidates.map(async (payment) => {
        try {
          const response = await fetch(
            `/api/studio/clients/${resolvedParams.clientId}/payments/${payment.id}/provider`,
            { cache: "no-store" }
          )
          const data = await response.json()
          if (!response.ok) {
            throw new Error(data.error || "Processor status could not be verified")
          }
          return [payment.id, data as PaymentProviderState] as const
        } catch (error) {
          return [
            payment.id,
            {
              localStatus: payment.status,
              providerStatus: "UNKNOWN",
              displayStatus: "VERIFYING",
              amountMinor: payment.amount,
              amountRefundedMinor: 0,
              currency: payment.currency,
              refundEligible: false,
              refundBlockedReason: null,
              error: error instanceof Error ? error.message : "Processor status could not be verified",
            } satisfies PaymentProviderState,
          ] as const
        }
      })
    ).then((entries) => {
      if (!cancelled) setPaymentProviderStates(Object.fromEntries(entries))
    })

    return () => {
      cancelled = true
    }
  }, [commerce, resolvedParams.clientId])

  const refundUnsettledPayment = async (payment: PaymentSummary) => {
    const providerState = paymentProviderStates[payment.id]
    if (!providerState?.refundEligible || !client) return
    const formattedAmount = formatCurrency(
      toMajorCurrencyAmount(payment.amount, payment.currency || currency),
      payment.currency || currency
    )
    const processorLabel = payment.providerAccount?.label || payment.provider || "the original processor"
    const isProviderNeutral = Boolean(payment.provider && payment.providerTransactionId)
    const isSettledStripe =
      payment.status === "SUCCEEDED" && Boolean(payment.stripePaymentIntentId)

    setRefundingPaymentId(payment.id)
    setPaymentActionFeedback((current) => {
      const next = { ...current }
      delete next[payment.id]
      return next
    })
    try {
      const response = await fetch(
        `/api/studio/clients/${resolvedParams.clientId}/payments/${payment.id}/provider`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            confirmation: isProviderNeutral
              ? "REFUND_FULL_PROVIDER_PAYMENT"
              : isSettledStripe
                ? "REFUND_FULL_STRIPE_PAYMENT"
              : "REFUND_FULL_UNSETTLED_PAYMENT",
          }),
        }
      )
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || "The refund could not be completed safely")
      setPaymentActionFeedback((current) => ({
        ...current,
        [payment.id]: {
          type: "success",
          text:
            data.refundStatus === "SUCCEEDED"
              ? `The ${formattedAmount} refund was confirmed by ${processorLabel}.`
              : `${processorLabel} is processing the ${formattedAmount} refund.`,
        },
      }))
      await fetchClient()
    } catch (error) {
      setPaymentActionFeedback((current) => ({
        ...current,
        [payment.id]: {
          type: "error",
          text: error instanceof Error ? error.message : "The refund could not be completed safely",
        },
      }))
    } finally {
      setRefundingPaymentId(null)
    }
  }

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" })
  }, [messages, activeTab])

  useEffect(() => {
    const locationOptions = studioLocations.length > 0
      ? studioLocations
      : (commerce?.locationCreditBalances || []).map((balance) => balance.location)
    if (locationOptions.length === 0) {
      setLocationCreditAdjustLocationId("")
      return
    }
    if (!locationOptions.some((location) => location.id === locationCreditAdjustLocationId)) {
      setLocationCreditAdjustLocationId(locationOptions[0].id)
    }
  }, [commerce?.locationCreditBalances, locationCreditAdjustLocationId, studioLocations])

  useEffect(() => {
    if (creditAdjustmentType !== "MEMBERSHIP") {
      setCreditMembershipPlanId("")
      return
    }

    const locationScoped =
      commerce?.locationScopedCreditsEnabled === true ||
      (commerce?.locationCreditBalances?.length || 0) > 0
    const eligiblePlans = (commerce?.bookingPlans || []).filter(
      (plan) =>
        isCurrentMembershipCreditPlan(plan) &&
        (!locationScoped ||
          plan.locationId === locationCreditAdjustLocationId)
    )
    if (!eligiblePlans.some((plan) => plan.id === creditMembershipPlanId)) {
      setCreditMembershipPlanId(eligiblePlans[0]?.id || "")
    }
  }, [commerce, creditAdjustmentType, creditMembershipPlanId, locationCreditAdjustLocationId])

  useEffect(() => {
    if (activeTab !== "communications") return
    void fetchMessages()
  }, [activeTab, fetchMessages])

  const selectedUpcomingClass = upcomingClasses.find((classOption) => classOption.id === selectedClassSessionId) || null

  async function openBookClientModal() {
    setShowBookClientModal(true)
    setProfileBookingError(null)
    setProfileBookingMode("existing_credit")
    setProfileBookingSlotQuantity("1")
    setProfileBookingCurrency(currency || "gbp")
    setLoadingUpcomingClasses(true)
    try {
      const start = new Date()
      const end = new Date()
      end.setDate(end.getDate() + 60)
      const res = await fetch(
        `/api/studio/schedule?start=${start.toISOString().slice(0, 10)}&end=${end.toISOString().slice(0, 10)}`
      )
      const data = await res.json().catch(() => [])
      const classes = Array.isArray(data) ? data : []
      setUpcomingClasses(classes)
      const firstClass = classes[0] as UpcomingClassOption | undefined
      setSelectedClassSessionId(firstClass?.id || "")
      setProfileBookingAmount(firstClass?.classType?.price ? String(firstClass.classType.price) : "0")
    } catch (error) {
      console.error("Failed to fetch upcoming classes:", error)
      setUpcomingClasses([])
      setProfileBookingError("Could not load upcoming classes")
    } finally {
      setLoadingUpcomingClasses(false)
    }
  }

  function closeBookClientModal() {
    if (profileBookingSubmitting) return
    setShowBookClientModal(false)
  }

  async function handleProfileBookingSubmit() {
    if (!selectedClassSessionId) {
      setProfileBookingError("Select a class")
      return
    }

    setProfileBookingSubmitting(true)
    setProfileBookingError(null)

    try {
      const res = await fetch(`/api/studio/clients/${resolvedParams.clientId}/bookings`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          classSessionId: selectedClassSessionId,
          mode: profileBookingMode,
          amount: Number(profileBookingAmount || selectedUpcomingClass?.classType.price || 0),
          currency: profileBookingMode === "existing_card" ? currency : profileBookingCurrency,
          quantity: Math.max(1, parseInt(profileBookingSlotQuantity, 10) || 1),
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(data.error || "Failed to book client")
      }

      setShowBookClientModal(false)
      await fetchClient()
    } catch (error) {
      setProfileBookingError(error instanceof Error ? error.message : "Failed to book client")
    } finally {
      setProfileBookingSubmitting(false)
    }
  }

  async function adjustCredits(delta: number) {
    if (!client) return

    setUpdatingCredits(true)
    try {
      const res = await fetch(`/api/studio/clients/${resolvedParams.clientId}/credits`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          delta,
          operationId: crypto.randomUUID(),
          creditType: delta > 0 ? creditAdjustmentType : "GENERAL",
          membershipPlanId:
            delta > 0 && creditAdjustmentType === "MEMBERSHIP"
              ? creditMembershipPlanId
              : null,
        }),
      })

      const data = await res.json().catch(() => null)
      if (!res.ok) {
        throw new Error(data?.error || "Failed to update credits")
      }

      setClient((prev) => (prev ? { ...prev, credits: data.totalCredits } : prev))
      setStats((prev) =>
        prev
          ? {
              ...prev,
              membershipType:
                data.totalCredits > 0
                  ? `${data.totalCredits} active credit${data.totalCredits === 1 ? "" : "s"}`
                  : "No active credits",
            }
          : prev
      )
      await fetchClient()
    } catch (creditError) {
      console.error("Failed to update credits:", creditError)
      window.alert(creditError instanceof Error ? creditError.message : "Failed to update credits")
    } finally {
      setUpdatingCredits(false)
    }
  }

  async function handleSetOneTimePassword() {
    if (!client) return
    if (!confirm(`Set a new temporary password for ${client.firstName} ${client.lastName}? Their current password will be replaced until they successfully create a new one.`)) {
      return
    }

    setSettingOneTimePassword(true)
    setOneTimePassword("")
    setOneTimePasswordMessage(null)

    try {
      const res = await fetch(`/api/studio/clients/${resolvedParams.clientId}/one-time-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      })
      const data = await res.json().catch(() => null)

      if (!res.ok) {
        setOneTimePasswordMessage({ type: "error", text: data?.error || "Failed to set one-time password" })
        return
      }

      setOneTimePassword(data.oneTimePassword || "")
      setOneTimePasswordMessage({
        type: "success",
        text: `Temporary password set. It expires in ${data.expiresInHours || 24} hours and remains usable until the client successfully creates a new password.`,
      })
    } catch (error) {
      console.error("Failed to set one-time password:", error)
      setOneTimePasswordMessage({ type: "error", text: "Failed to set one-time password" })
    } finally {
      setSettingOneTimePassword(false)
    }
  }

  async function adjustLocationCredits(delta: number) {
    if (!client || !locationCreditAdjustLocationId) return

    setUpdatingLocationCredits(true)
    try {
      const res = await fetch(`/api/studio/clients/${resolvedParams.clientId}/credits`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          locationId: locationCreditAdjustLocationId,
          delta,
          operationId: crypto.randomUUID(),
          creditType: delta > 0 ? creditAdjustmentType : "GENERAL",
          membershipPlanId:
            delta > 0 && creditAdjustmentType === "MEMBERSHIP"
              ? creditMembershipPlanId
              : null,
        }),
      })

      const data = await res.json().catch(() => null)
      if (!res.ok) {
        throw new Error(data?.error || "Failed to adjust location credits")
      }

      setCommerce((prev) =>
        prev
          ? {
              ...prev,
              locationCreditBalances: data.balances || [],
            }
          : prev
      )
      setStats((prev) =>
        prev
          ? {
              ...prev,
              membershipType:
                data.totalCredits > 0
                  ? `${data.totalCredits} active credit${data.totalCredits === 1 ? "" : "s"}`
                  : "No active credits",
            }
          : prev
      )
      await fetchClient()
    } catch (creditError) {
      console.error("Failed to update location credits:", creditError)
      window.alert(creditError instanceof Error ? creditError.message : "Failed to update location credits")
    } finally {
      setUpdatingLocationCredits(false)
    }
  }

  function startEditingContact() {
    if (!client) return
    setContactDraft({
      firstName: client.firstName,
      lastName: client.lastName,
      email: client.email,
      phone: client.phone || "",
    })
    setContactError(null)
    setEditingContact(true)
  }

  function cancelEditingContact() {
    setEditingContact(false)
    setContactError(null)
  }

  async function saveContactDetails() {
    if (!client) return

    setSavingContact(true)
    setContactError(null)
    try {
      const res = await fetch(`/api/studio/clients/${resolvedParams.clientId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          firstName: contactDraft.firstName,
          lastName: contactDraft.lastName,
          email: contactDraft.email,
          phone: contactDraft.phone,
        }),
      })

      const data = await res.json().catch(() => null)
      if (!res.ok) {
        throw new Error(data?.error || "Failed to update contact details")
      }

      setClient((prev) =>
        prev
          ? {
              ...prev,
              firstName: data.firstName,
              lastName: data.lastName,
              email: data.email,
              phone: data.phone,
              marketingSmsOptIn: data.marketingSmsOptIn,
            }
          : prev
      )
      setEditingContact(false)
    } catch (contactUpdateError) {
      setContactError(
        contactUpdateError instanceof Error
          ? contactUpdateError.message
          : "Failed to update contact details"
      )
    } finally {
      setSavingContact(false)
    }
  }

  async function saveHealthNotes(nextHealthNotes: string) {
    if (!client) return

    setSavingHealthNotes(true)
    try {
      const res = await fetch(`/api/studio/clients/${resolvedParams.clientId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          firstName: client.firstName,
          lastName: client.lastName,
          phone: client.phone,
          isActive: client.isActive,
          healthIssues: nextHealthNotes,
        }),
      })

      if (!res.ok) {
        throw new Error("Failed to update health notes")
      }

      const updatedClient = await res.json()
      setClient((prev) =>
        prev
          ? {
              ...prev,
              healthIssues: updatedClient.healthIssues,
            }
          : prev
      )
    } catch (noteError) {
      console.error("Failed to update health notes:", noteError)
    } finally {
      setSavingHealthNotes(false)
    }
  }

  async function updateMarketingConsent(nextValues: { marketingEmailOptIn?: boolean; marketingSmsOptIn?: boolean }) {
    if (!client) return

    setSavingMarketingConsent(true)
    try {
      const res = await fetch(`/api/studio/clients/${resolvedParams.clientId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          firstName: client.firstName,
          lastName: client.lastName,
          phone: client.phone,
          isActive: client.isActive,
          ...nextValues,
        }),
      })

      if (!res.ok) {
        throw new Error("Failed to update marketing consent")
      }

      const updatedClient = await res.json()
      setClient((prev) =>
        prev
          ? {
              ...prev,
              marketingEmailOptIn: updatedClient.marketingEmailOptIn,
              marketingSmsOptIn: updatedClient.marketingSmsOptIn,
              marketingConsentSource: updatedClient.marketingConsentSource,
              marketingConsentUpdatedAt: updatedClient.marketingConsentUpdatedAt,
            }
          : prev
      )
    } catch (consentError) {
      console.error("Failed to update marketing consent:", consentError)
    } finally {
      setSavingMarketingConsent(false)
    }
  }

  async function sendMessage() {
    if (!client || !messageBody.trim()) return
    if (messageType === "email" && !emailSubject.trim()) return

    setSendingMessage(true)
    try {
      const res = await fetch("/api/studio/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clientId: client.id,
          channel: messageType,
          subject: messageType === "email" ? emailSubject : undefined,
          message: messageBody,
        }),
      })

      if (!res.ok) {
        const data = await res.json().catch(() => null)
        throw new Error(data?.error || "Failed to send message")
      }

      setEmailSubject("")
      setMessageBody("")
      setActiveTab("communications")
      await fetchMessages()
    } catch (messageError) {
      console.error("Failed to send message:", messageError)
    } finally {
      setSendingMessage(false)
    }
  }

  async function cancelBookingPlan(plan: BookingPlanSummary) {
    if (!client) return
    if (!plan.autoRenew || plan.status === "cancelled") return

    const label = plan.kind === "MEMBERSHIP" ? "membership rebilling" : "class pack auto-renew"
    if (!confirm(`Cancel ${label} for ${client.firstName} ${client.lastName}? Current usable credits stay on the profile.`)) {
      return
    }

    setCancellingPlanId(plan.id)
    try {
      const res = await fetch(`/api/studio/clients/${resolvedParams.clientId}/booking-plans/${plan.id}/cancel`, {
        method: "POST",
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) {
        throw new Error(data?.error || "Failed to cancel plan")
      }
      await fetchClient()
    } catch (error) {
      console.error("Failed to cancel booking plan:", error)
      alert(error instanceof Error ? error.message : "Failed to cancel plan")
    } finally {
      setCancellingPlanId(null)
    }
  }

  const legacyNotes: ClientLegacyNoteRecord[] = [
    client?.classNotes?.trim()
      ? {
          label: "Client note for teachers",
          content: client.classNotes.trim(),
        }
      : null,
    legacyStaffNotes?.trim()
      ? {
          label: "Imported team note",
          content: legacyStaffNotes.trim(),
        }
      : null,
  ].filter((note): note is ClientLegacyNoteRecord => note !== null)

  if (loading) {
    return (
      <div className="px-3 py-4 sm:px-4 sm:py-5 lg:p-8 bg-gray-50/50 min-h-screen flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin" style={{ color: studioColor }} />
      </div>
    )
  }

  if (error) {
    return (
      <div className="p-8 bg-gray-50/50 min-h-screen">
        <div className="max-w-md mx-auto mt-12 text-center">
          <p className="text-gray-900 font-semibold mb-2">Unable to load client</p>
          <p className="text-gray-500 mb-4">{error}</p>
          <div className="flex flex-col sm:flex-row gap-2 justify-center">
            <Button variant="outline" onClick={() => window.location.reload()}>Try again</Button>
            <Link href="/studio/clients">
              <Button variant="outline">Back to Clients</Button>
            </Link>
          </div>
        </div>
      </div>
    )
  }

  if (!client) {
    return (
      <div className="px-3 py-4 sm:px-4 sm:py-5 lg:p-8 bg-gray-50/50 min-h-screen">
        <div className="text-center py-12">
          <p className="text-gray-500 mb-4">Client not found</p>
          <Link href="/studio/clients">
            <Button variant="outline">Back to Clients</Button>
          </Link>
        </div>
      </div>
    )
  }

  const safeStats = stats || emptyClientStats
  const hasClientReportData =
    safeStats.totalBookings > 0 ||
    safeStats.totalSpent > 0 ||
    safeStats.classBreakdown.length > 0 ||
    safeStats.teacherBreakdown.length > 0 ||
    safeStats.monthlyBookings.some((month) => month.count > 0)

  const formatMessageTimestamp = (value: string) => {
    const parsedDate = new Date(value)
    if (Number.isNaN(parsedDate.getTime())) {
      return value
    }
    return parsedDate.toLocaleString([], {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit"
    })
  }

  const visibleBookings = showAllBookings ? bookings : bookings.slice(0, 4)
  const subscriptionItems = [
    ...(commerce?.bookingPlans.map((plan) => ({ kind: "bookingPlan" as const, id: `booking-plan-${plan.id}`, plan })) || []),
    ...(commerce?.vaultSubscriptions.map((subscription) => ({
      kind: "vaultSubscription" as const,
      id: `vault-subscription-${subscription.id}`,
      subscription,
    })) || []),
    ...(commerce?.vaultBundleSubscriptions.map((subscription) => ({
      kind: "vaultBundleSubscription" as const,
      id: `vault-bundle-${subscription.id}`,
      subscription,
    })) || []),
  ]
  const visibleSubscriptionItems = showAllSubscriptions ? subscriptionItems : subscriptionItems.slice(0, 4)
  const merchPaymentIds = new Set(
    (commerce?.merchOrders.map((order) => order.paymentId).filter(Boolean) as string[] | undefined) || []
  )
  const paymentItems = [
    ...(commerce?.vaultEnrollments.map((enrollment) => ({
      kind: "vaultEnrollment" as const,
      id: `vault-enrollment-${enrollment.id}`,
      occurredAt: enrollment.paidAt || enrollment.enrolledAt,
      enrollment,
    })) || []),
    ...(commerce?.merchOrders.map((order) => ({
      kind: "merchOrder" as const,
      id: `merch-order-${order.id}`,
      occurredAt: order.paidAt || order.createdAt,
      order,
    })) || []),
    ...(commerce?.payments
      .filter((payment) => !merchPaymentIds.has(payment.id))
      .map((payment) => ({
        kind: "payment" as const,
        id: `payment-${payment.id}`,
        occurredAt: payment.createdAt,
        payment,
      })) || []),
  ].sort((first, second) => new Date(second.occurredAt).getTime() - new Date(first.occurredAt).getTime())
  const visiblePaymentItems = showAllPayments ? paymentItems : paymentItems.slice(0, 4)
  const locationCreditBalances = commerce?.locationCreditBalances || []
  const locationCreditBalanceByLocationId = new Map(
    locationCreditBalances.map((balance) => [balance.location.id, balance])
  )
  const locationCreditRows = studioLocations.length > 0
    ? studioLocations.map((location) => ({
        id: locationCreditBalanceByLocationId.get(location.id)?.id || `location-${location.id}`,
        credits: locationCreditBalanceByLocationId.get(location.id)?.credits || 0,
        location,
      }))
    : locationCreditBalances
  const locationScopedCreditsEnabled = commerce?.locationScopedCreditsEnabled === true || locationCreditBalances.length > 0
  const hasLocationCreditBalances = locationScopedCreditsEnabled
  const totalLocationCredits = locationCreditRows.reduce((sum, balance) => sum + balance.credits, 0)
  const membershipCreditPlanOptions = (commerce?.bookingPlans || []).filter(
    (plan) =>
      isCurrentMembershipCreditPlan(plan) &&
      (!locationScopedCreditsEnabled ||
        plan.locationId === locationCreditAdjustLocationId)
  )
  const selectedMembershipCreditPlan =
    membershipCreditPlanOptions.find((plan) => plan.id === creditMembershipPlanId) || null
  const canAddSelectedCreditType =
    creditAdjustmentType === "GENERAL" || Boolean(selectedMembershipCreditPlan)
  const studioShades = buildShades(studioColor)
  const studioAccentStyles = {
    "--client-accent": studioShades[600],
    "--client-accent-soft": studioShades[50],
    "--client-accent-muted": studioShades[100],
  } as CSSProperties

  return (
    <div className="px-3 py-4 sm:px-4 sm:py-5 lg:p-8 bg-gray-50/50 min-h-screen">
      {showBookClientModal && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-black/50 p-4">
          <Card className="mx-auto my-4 w-full max-w-[680px] shadow-xl sm:my-8">
            <CardContent className="p-4 sm:p-6">
              <div className="mb-5 flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div
                    className="flex h-10 w-10 items-center justify-center rounded-lg"
                    style={{ backgroundColor: studioShades[100], color: studioShades[700] }}
                  >
                    <UserPlus className="h-5 w-5" />
                  </div>
                  <div>
                    <h2 className="text-lg font-semibold text-gray-900">Book Client Into Class</h2>
                    <p className="text-sm text-gray-500">
                      {client.firstName} {client.lastName}
                    </p>
                  </div>
                </div>
                <Button variant="ghost" size="sm" onClick={closeBookClientModal} disabled={profileBookingSubmitting}>
                  <X className="h-4 w-4" />
                </Button>
              </div>

              <div className="mb-4">
                <Label>Class</Label>
                {loadingUpcomingClasses ? (
                  <div className="mt-1 flex items-center gap-2 rounded-lg border border-gray-200 bg-white p-3 text-sm text-gray-500">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Loading upcoming classes...
                  </div>
                ) : (
                  <Select
                    value={selectedClassSessionId}
                    onValueChange={(value) => {
                      setSelectedClassSessionId(value)
                      const nextClass = upcomingClasses.find((classOption) => classOption.id === value)
                      const nextQuantity = Math.max(1, parseInt(profileBookingSlotQuantity, 10) || 1)
                      setProfileBookingAmount(nextClass?.classType.price ? String(nextClass.classType.price * nextQuantity) : "0")
                    }}
                  >
                    <SelectTrigger className="mt-1">
                      <SelectValue placeholder="Select an upcoming class" />
                    </SelectTrigger>
                    <SelectContent>
                      {upcomingClasses.map((classOption) => (
                        <SelectItem key={classOption.id} value={classOption.id}>
                          {new Date(classOption.startTime).toLocaleDateString()}{" "}
                          {new Date(classOption.startTime).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                          {" - "}
                          {classOption.classType.name} at {classOption.location.name}
                          {" ("}
                          {classOption._count.bookings}/{classOption.capacity}
                          {")"}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </div>

              <div className="mb-4 grid gap-3 sm:grid-cols-2">
                <div>
                  <Label>Slots to book</Label>
                  <Input
                    type="number"
                    min="1"
                    max={selectedUpcomingClass ? Math.max(1, selectedUpcomingClass.capacity - selectedUpcomingClass._count.bookings) : 20}
                    value={profileBookingSlotQuantity}
                    onChange={(event) => {
                      const nextQuantity = Math.max(1, parseInt(event.target.value, 10) || 1)
                      setProfileBookingSlotQuantity(String(nextQuantity))
                      setProfileBookingAmount(String((selectedUpcomingClass?.classType.price || 0) * nextQuantity))
                    }}
                    className="mt-1"
                  />
                  {selectedUpcomingClass ? (
                    <p className="mt-1 text-xs text-gray-500">
                      {Math.max(0, selectedUpcomingClass.capacity - selectedUpcomingClass._count.bookings)} spot{Math.max(0, selectedUpcomingClass.capacity - selectedUpcomingClass._count.bookings) === 1 ? "" : "s"} available
                    </p>
                  ) : null}
                </div>
                {profileBookingMode !== "existing_card" ? (
                  <div>
                    <Label>Currency</Label>
                    <Select value={profileBookingCurrency} onValueChange={setProfileBookingCurrency}>
                      <SelectTrigger className="mt-1">
                        <SelectValue placeholder="Currency" />
                      </SelectTrigger>
                      <SelectContent>
                        {Array.from(new Set([currency || "gbp", ...MANUAL_PAYMENT_CURRENCIES])).map((currencyOption) => (
                          <SelectItem key={currencyOption} value={currencyOption}>
                            {currencyOption.toUpperCase()}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <p className="mt-1 text-xs text-gray-500">Used for paid outside app records.</p>
                  </div>
                ) : (
                  <div>
                    <Label>Currency</Label>
                    <div className="mt-1 rounded-md border border-gray-200 bg-gray-50 px-3 py-2 text-sm font-semibold uppercase text-gray-600">
                      {currency}
                    </div>
                    <p className="mt-1 text-xs text-gray-500">Saved-card charges use the selected class account.</p>
                  </div>
                )}
              </div>

              <div className="mb-4 grid gap-2 sm:grid-cols-2">
                {[
                  {
                    mode: "existing_credit" as const,
                    title: "Use credit",
                    text: "Debit one class credit",
                    icon: Gift,
                  },
                  {
                    mode: "existing_card" as const,
                    title: "Charge saved card",
                    text: "Use the saved Stripe card",
                    icon: CreditCard,
                  },
                  {
                    mode: "existing_comp" as const,
                    title: "No charge",
                    text: "Book without payment or credit",
                    icon: UserPlus,
                  },
                  {
                    mode: "existing_external" as const,
                    title: "Paid outside app",
                    text: "Record external payment",
                    icon: Banknote,
                  },
                ].map((option) => {
                  const Icon = option.icon
                  const isSelected = profileBookingMode === option.mode
                  return (
                    <button
                      key={option.mode}
                      type="button"
                      className={`rounded-lg border p-3 text-left transition ${
                        isSelected
                          ? "border-violet-300 bg-violet-50 text-violet-900"
                          : "border-gray-200 bg-white text-gray-700 hover:bg-gray-50"
                      }`}
                      onClick={() => {
                        setProfileBookingMode(option.mode)
                        setProfileBookingError(null)
                      }}
                    >
                      <div className="flex items-center gap-2">
                        <Icon className="h-4 w-4" />
                        <span className="font-medium">{option.title}</span>
                      </div>
                      <p className="mt-1 text-xs opacity-80">{option.text}</p>
                    </button>
                  )
                })}
              </div>

              {(profileBookingMode === "existing_external" || profileBookingMode === "existing_card") && (
                <div className="mb-4">
                  <Label>{profileBookingMode === "existing_card" ? "Amount to charge" : "Amount paid outside app"}</Label>
                  <div className="mt-1 flex overflow-hidden rounded-md border border-input bg-white focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2">
                    <div className="flex min-w-[76px] items-center justify-center border-r bg-gray-50 px-3 text-sm font-semibold uppercase text-gray-600">
                      {profileBookingMode === "existing_card" ? currency : profileBookingCurrency}
                    </div>
                    <Input
                      type="number"
                      min="0"
                      step="0.01"
                      value={profileBookingAmount}
                      onChange={(event) => setProfileBookingAmount(event.target.value)}
                      className="mt-0 border-0 focus-visible:ring-0 focus-visible:ring-offset-0"
                    />
                  </div>
                </div>
              )}

              {profileBookingError ? (
                <div className="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
                  {profileBookingError}
                </div>
              ) : null}

              <div className="flex flex-col gap-2 sm:flex-row">
                <Button variant="outline" className="w-full flex-1" onClick={closeBookClientModal} disabled={profileBookingSubmitting}>
                  Cancel
                </Button>
                <Button
                  className="w-full flex-1 bg-violet-600 hover:bg-violet-700"
                  onClick={handleProfileBookingSubmit}
                  disabled={profileBookingSubmitting || loadingUpcomingClasses || !selectedClassSessionId}
                >
                  {profileBookingSubmitting ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <>
                      <UserPlus className="mr-2 h-4 w-4" />
                      Book client
                    </>
                  )}
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Header */}
      <div className="mb-8">
        <Link href="/studio/clients" className="inline-flex items-center gap-2 text-sm text-gray-500 hover:text-gray-900 mb-4">
          <ArrowLeft className="h-4 w-4" />
          Back to Clients
        </Link>
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="flex items-center gap-3 sm:gap-4">
            <div
              className="w-12 h-12 sm:w-16 sm:h-16 rounded-full flex items-center justify-center text-lg sm:text-xl font-semibold"
              style={{ backgroundColor: studioShades[100], color: studioShades[700] }}
            >
              {client.firstName[0]}{client.lastName[0]}
            </div>
            <div>
              <h1 className="text-xl sm:text-2xl font-bold text-gray-900">
                {client.firstName} {client.lastName}
              </h1>
              <p className="text-gray-500">Client since {new Date(client.createdAt).toLocaleDateString()}</p>
            </div>
          </div>
          <div className="flex w-full flex-wrap items-center gap-2 lg:w-auto lg:justify-end">
            <Badge variant={client.isActive ? "success" : "secondary"} className="text-sm shrink-0">
              {client.isActive ? "Active" : "Inactive"}
            </Badge>
            <Button 
              variant="outline" 
              size="sm"
              className="w-full sm:w-auto"
              onClick={() => setActiveTab("communications")}
            >
              <Mail className="h-4 w-4 mr-2" />
              Send Message
            </Button>
            <Button
              size="sm"
              className="w-full bg-violet-600 hover:bg-violet-700 sm:w-auto"
              onClick={() => void openBookClientModal()}
            >
              <UserPlus className="h-4 w-4 mr-2" />
              Book Into Class
            </Button>
            <Button
              variant="outline"
              size="sm"
              className={`w-full sm:w-auto ${client.isActive ? "text-amber-600 border-amber-200 hover:bg-amber-50" : "text-emerald-600 border-emerald-200 hover:bg-emerald-50"}`}
              onClick={async () => {
                if (!confirm(client.isActive 
                  ? "Remove access? This client won't be able to log in or book classes." 
                  : "Restore access? This client will be able to log in and book again.")) return
                try {
                  const res = await fetch(`/api/studio/clients/${resolvedParams.clientId}`, {
                    method: "PATCH",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ isActive: !client.isActive })
                  })
                  if (res.ok) {
                    setClient({ ...client, isActive: !client.isActive })
                  }
                } catch (error) {
                  console.error("Failed to update client:", error)
                }
              }}
            >
              <Ban className="h-4 w-4 mr-1" />
              {client.isActive ? "Remove Access" : "Restore Access"}
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="w-full sm:w-auto text-red-600 border-red-200 hover:bg-red-50"
              onClick={async () => {
                if (!confirm("Are you sure you want to delete this client? This will also delete their booking history. This action cannot be undone.")) return
                try {
                  const res = await fetch(`/api/studio/clients/${resolvedParams.clientId}`, {
                    method: "DELETE"
                  })
                  if (res.ok) {
                    router.push("/studio/clients")
                  } else {
                    const data = await res.json()
                    alert(data.error || "Failed to delete client")
                  }
                } catch (error) {
                  console.error("Failed to delete client:", error)
                  alert("Failed to delete client")
                }
              }}
            >
              <Trash2 className="h-4 w-4 mr-1" />
              Delete
            </Button>
          </div>
        </div>
      </div>

      {/* Stats Row */}
      {stats && hasClientReportData && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
          <Card className="border-0 shadow-sm">
            <CardContent className="p-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-lg bg-emerald-100 flex items-center justify-center">
                  <DollarSign className="h-5 w-5 text-emerald-600" />
                </div>
                <div>
                  <p className="text-2xl font-bold text-gray-900">{formatCurrency(safeStats.totalSpent, currency)}</p>
                  <p className="text-sm text-gray-500">Total Spent</p>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card className="border-0 shadow-sm">
            <CardContent className="p-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-lg bg-violet-100 flex items-center justify-center">
                  <Calendar className="h-5 w-5 text-violet-600" />
                </div>
                <div>
                  <p className="text-2xl font-bold text-gray-900">{safeStats.totalBookings}</p>
                  <p className="text-sm text-gray-500">Total Bookings</p>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card className="border-0 shadow-sm">
            <CardContent className="p-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-lg bg-blue-100 flex items-center justify-center">
                  <TrendingUp className="h-5 w-5 text-blue-600" />
                </div>
                <div>
                  <p className="text-2xl font-bold text-gray-900">{safeStats.avgBookingsPerMonth}</p>
                  <p className="text-sm text-gray-500">Bookings/Month</p>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card className="border-0 shadow-sm">
            <CardContent className="p-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-lg bg-amber-100 flex items-center justify-center">
                  <CreditCard className="h-5 w-5 text-amber-600" />
                </div>
                <div>
                  <p className="text-2xl font-bold text-gray-900">{hasLocationCreditBalances ? totalLocationCredits : client.credits}</p>
                  <p className="text-sm text-gray-500">{hasLocationCreditBalances ? "Location Credits" : "Credits"}</p>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {hasLocationCreditBalances ? (
        <Card className="mb-6 border-0 shadow-sm">
          <CardContent className="p-4">
            <div className="mb-3 flex items-center gap-2">
              <CreditCard className="h-5 w-5 text-amber-600" />
              <h2 className="font-semibold text-gray-900">Location Credit Balances</h2>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              {locationCreditRows.map((balance) => (
                <div key={balance.id} className="rounded-lg border border-amber-100 bg-amber-50/50 p-3">
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-sm font-medium text-gray-700">{balance.location.name}</p>
                    <Badge variant="secondary" className="bg-white text-amber-700">
                      Location locked
                    </Badge>
                  </div>
                  <p className="mt-2 text-xl font-bold text-gray-900">
                    {balance.credits} credit{balance.credits === 1 ? "" : "s"}
                  </p>
                </div>
              ))}
            </div>
            <div className="mt-4 border-t border-amber-100 pt-4">
              <h3 className="text-sm font-semibold text-gray-900">Adjust location credits</h3>
              <p className="mt-1 text-xs text-gray-500">
                Choose the location first so credits stay locked to the correct studio.
              </p>
              <div className="mt-3 grid gap-3 xl:grid-cols-[1fr_120px_210px_1fr_auto_auto] xl:items-end">
                <div className="space-y-2">
                  <Label htmlFor="locationCreditAdjustLocation">Location</Label>
                  <Select value={locationCreditAdjustLocationId} onValueChange={setLocationCreditAdjustLocationId}>
                    <SelectTrigger id="locationCreditAdjustLocation">
                      <SelectValue placeholder="Choose location" />
                    </SelectTrigger>
                    <SelectContent>
                      {locationCreditRows.map((balance) => (
                        <SelectItem key={balance.location.id} value={balance.location.id}>
                          {balance.location.name} ({balance.credits} credit{balance.credits === 1 ? "" : "s"})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="locationCreditAdjustAmount">Credits</Label>
                  <Input
                    id="locationCreditAdjustAmount"
                    type="number"
                    min="1"
                    value={locationCreditAdjustAmount}
                    onChange={(event) => setLocationCreditAdjustAmount(event.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="locationCreditAdjustmentType">Credit type</Label>
                  <Select
                    value={creditAdjustmentType}
                    onValueChange={(value) => setCreditAdjustmentType(value as CreditAdjustmentType)}
                  >
                    <SelectTrigger id="locationCreditAdjustmentType">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="GENERAL">General credit</SelectItem>
                      <SelectItem value="MEMBERSHIP">Current membership credit</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  {creditAdjustmentType === "MEMBERSHIP" ? (
                    <>
                      <Label htmlFor="locationCreditMembershipPlan">Membership</Label>
                      <Select
                        value={creditMembershipPlanId}
                        onValueChange={setCreditMembershipPlanId}
                        disabled={membershipCreditPlanOptions.length === 0}
                      >
                        <SelectTrigger id="locationCreditMembershipPlan">
                          <SelectValue placeholder="Choose membership" />
                        </SelectTrigger>
                        <SelectContent>
                          {membershipCreditPlanOptions.map((plan) => (
                            <SelectItem key={plan.id} value={plan.id}>
                              {plan.title}{plan.locationName ? ` — ${plan.locationName}` : ""}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </>
                  ) : (
                    <p className="pb-2 text-xs text-gray-500">
                      General credits do not expire with the membership period.
                    </p>
                  )}
                </div>
                <Button
                  variant="outline"
                  disabled={updatingLocationCredits || !locationCreditAdjustLocationId || !canAddSelectedCreditType}
                  onClick={() =>
                    void adjustLocationCredits(Math.max(1, parseInt(locationCreditAdjustAmount, 10) || 1))
                  }
                >
                  Add
                </Button>
                <Button
                  variant="outline"
                  disabled={updatingLocationCredits || !locationCreditAdjustLocationId}
                  onClick={() =>
                    void adjustLocationCredits(-Math.max(1, parseInt(locationCreditAdjustAmount, 10) || 1))
                  }
                >
                  Remove
                </Button>
              </div>
              {creditAdjustmentType === "MEMBERSHIP" ? (
                <p className="mt-2 text-xs text-emerald-700">
                  {selectedMembershipCreditPlan
                    ? `This credit will belong to ${selectedMembershipCreditPlan.title} and expire at the end of its current period on ${getCurrentMembershipCreditExpiry(selectedMembershipCreditPlan)?.toLocaleDateString()}.`
                    : "This client has no current membership matching the selected location."}
                </p>
              ) : null}
            </div>
          </CardContent>
        </Card>
      ) : null}

      {/* Tabs */}
      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-6">
        <TabsList className="app-scrollbar w-fit max-w-full justify-start overflow-x-auto bg-white shadow-sm border-0" style={studioAccentStyles}>
          <TabsTrigger value="reports" className="data-[state=active]:bg-[var(--client-accent-soft)] data-[state=active]:text-[var(--client-accent)]">
            <BarChart3 className="h-4 w-4 mr-2" />
            Reports
          </TabsTrigger>
          <TabsTrigger value="communications" className="data-[state=active]:bg-[var(--client-accent-soft)] data-[state=active]:text-[var(--client-accent)]">
            <MessageSquare className="h-4 w-4 mr-2" />
            Communications
          </TabsTrigger>
          <TabsTrigger value="commerce" className="data-[state=active]:bg-[var(--client-accent-soft)] data-[state=active]:text-[var(--client-accent)]">
            <CreditCard className="h-4 w-4 mr-2" />
            Bookings & Commerce
          </TabsTrigger>
          <TabsTrigger value="activity" className="data-[state=active]:bg-[var(--client-accent-soft)] data-[state=active]:text-[var(--client-accent)]">
            <Activity className="h-4 w-4 mr-2" />
            Activity
          </TabsTrigger>
          <TabsTrigger value="profile" className="data-[state=active]:bg-[var(--client-accent-soft)] data-[state=active]:text-[var(--client-accent)]">
            <Users className="h-4 w-4 mr-2" />
            Profile
          </TabsTrigger>
        </TabsList>

        {/* Reports Tab */}
        <TabsContent value="reports" className="space-y-6">
          <Card className="border-0 shadow-sm">
            <CardContent className="p-4 space-y-4">
              <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                <div className="space-y-2 md:col-span-1">
                  <Label>Report period</Label>
                  <Select value={reportPeriod} onValueChange={setReportPeriod}>
                    <SelectTrigger>
                      <SelectValue placeholder="Select period" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="today">Today</SelectItem>
                      <SelectItem value="all">All history</SelectItem>
                      <SelectItem value="7">Last 7 days</SelectItem>
                      <SelectItem value="30">Last 30 days</SelectItem>
                      <SelectItem value="90">Last 90 days</SelectItem>
                      <SelectItem value={CUSTOM_PERIOD_VALUE}>Custom range</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                {reportPeriod === CUSTOM_PERIOD_VALUE && (
                  <>
                    <div className="space-y-2">
                      <Label htmlFor="client-custom-start">Start date</Label>
                      <Input
                        id="client-custom-start"
                        type="date"
                        value={customStartDate}
                        onChange={(event) => setCustomStartDate(event.target.value)}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="client-custom-end">End date</Label>
                      <Input
                        id="client-custom-end"
                        type="date"
                        value={customEndDate}
                        onChange={(event) => setCustomEndDate(event.target.value)}
                      />
                    </div>
                  </>
                )}
              </div>
              {reportPeriod === CUSTOM_PERIOD_VALUE && (!customStartDate || !customEndDate) && (
                <p className="text-sm text-gray-500">Choose both start and end dates to load custom report data.</p>
              )}
            </CardContent>
          </Card>
          {stats && hasClientReportData && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Preferences */}
              <Card className="border-0 shadow-sm">
                <CardContent className="p-6">
                  <div className="flex items-center gap-2 mb-4">
                    <Star className="h-5 w-5 text-gray-400" />
                    <h3 className="font-semibold text-gray-900">Preferences</h3>
                  </div>
                  <div className="space-y-4">
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between p-3 bg-violet-50 rounded-lg">
                      <div className="flex items-center gap-3 min-w-0">
                        <BookOpen className="h-5 w-5 text-violet-500" />
                        <span className="text-sm text-gray-600">Favorite Class</span>
                      </div>
                      <span className="font-medium text-violet-700 truncate">{safeStats.favoriteClass}</span>
                    </div>
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between p-3 bg-blue-50 rounded-lg">
                      <div className="flex items-center gap-3 min-w-0">
                        <Users className="h-5 w-5 text-blue-500" />
                        <span className="text-sm text-gray-600">Favorite Teacher</span>
                      </div>
                      <span className="font-medium text-blue-700 truncate">{safeStats.favoriteTeacher}</span>
                    </div>
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between p-3 bg-emerald-50 rounded-lg">
                      <div className="flex items-center gap-3 min-w-0">
                        <MapPin className="h-5 w-5 text-emerald-500" />
                        <span className="text-sm text-gray-600">Favorite Location</span>
                      </div>
                      <span className="font-medium text-emerald-700 truncate">{safeStats.favoriteLocation}</span>
                    </div>
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between p-3 bg-amber-50 rounded-lg">
                      <div className="flex items-center gap-3 min-w-0">
                        <Gift className="h-5 w-5 text-amber-500" />
                        <span className="text-sm text-gray-600">Membership</span>
                      </div>
                      <span className="font-medium text-amber-700 truncate">{safeStats.membershipType}</span>
                    </div>
                  </div>
                </CardContent>
              </Card>

              {/* Performance */}
              <Card className="border-0 shadow-sm">
                <CardContent className="p-6">
                  <div className="flex items-center gap-2 mb-4">
                    <TrendingUp className="h-5 w-5 text-gray-400" />
                    <h3 className="font-semibold text-gray-900">Performance</h3>
                  </div>
                  <div className="grid grid-cols-2 gap-4">
                    <div className="p-4 bg-emerald-50 rounded-xl text-center">
                      <p className="text-2xl font-bold text-emerald-600">{safeStats.completedClasses}</p>
                      <p className="text-sm text-emerald-700">Classes Completed</p>
                    </div>
                    <div className="p-4 bg-red-50 rounded-xl text-center">
                      <p className="text-2xl font-bold text-red-600">{safeStats.cancelRate}%</p>
                      <p className="text-sm text-red-700">Cancel Rate</p>
                    </div>
                  </div>
                </CardContent>
              </Card>

              {/* Class Breakdown */}
              <Card className="border-0 shadow-sm">
                <CardContent className="p-6">
                  <div className="flex items-center gap-2 mb-4">
                    <BookOpen className="h-5 w-5 text-gray-400" />
                    <h3 className="font-semibold text-gray-900">Classes Attended</h3>
                  </div>
                  <div className="space-y-3">
                    {safeStats.classBreakdown.map((cls, i) => {
                      const total = safeStats.classBreakdown.reduce((a, c) => a + c.count, 0)
                      const pct = Math.round((cls.count / total) * 100)
                      return (
                        <div key={i}>
                          <div className="flex items-center justify-between mb-1">
                            <span className="text-sm font-medium text-gray-700">{cls.name}</span>
                            <span className="text-sm text-gray-500">{cls.count} ({pct}%)</span>
                          </div>
                          <div className="w-full bg-gray-100 rounded-full h-2">
                            <div 
                              className="bg-violet-500 h-2 rounded-full" 
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </CardContent>
              </Card>

              {/* Teacher Breakdown */}
              <Card className="border-0 shadow-sm">
                <CardContent className="p-6">
                  <div className="flex items-center gap-2 mb-4">
                    <Users className="h-5 w-5 text-gray-400" />
                    <h3 className="font-semibold text-gray-900">Teachers Booked</h3>
                  </div>
                  <div className="space-y-3">
                    {safeStats.teacherBreakdown.map((teacher, i) => (
                      <div key={i} className="flex items-center justify-between p-3 bg-gray-50 rounded-lg">
                        <div className="flex items-center gap-3">
                          <div className="w-8 h-8 rounded-full bg-blue-100 text-blue-600 flex items-center justify-center text-sm font-medium">
                            {teacher.name.split(' ').map(n => n[0]).join('')}
                          </div>
                          <span className="font-medium text-gray-900">{teacher.name}</span>
                        </div>
                        <span className="text-gray-500">{teacher.count} classes</span>
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>

              {/* Monthly Bookings Chart */}
              <Card className="border-0 shadow-sm lg:col-span-2">
                <CardContent className="p-6">
                  <div className="flex items-center gap-2 mb-4">
                    <Calendar className="h-5 w-5 text-gray-400" />
                    <h3 className="font-semibold text-gray-900">Booking History</h3>
                  </div>
                  <div className="flex items-end justify-between h-32 gap-4">
                    {safeStats.monthlyBookings.map((month, i) => {
                      const maxCount = Math.max(...safeStats.monthlyBookings.map(m => m.count))
                      const height = maxCount > 0 ? (month.count / maxCount) * 100 : 0
                      return (
                        <div key={i} className="flex-1 flex flex-col items-center gap-2">
                          <span className="text-sm font-medium text-gray-900">{month.count}</span>
                          <div 
                            className="w-full bg-violet-500 rounded-t"
                            style={{ height: `${height}%` }}
                          />
                          <span className="text-xs text-gray-500">{month.month}</span>
                        </div>
                      )
                    })}
                  </div>
                </CardContent>
              </Card>
            </div>
          )}
          {(!stats || !hasClientReportData) && (
            <Card className="border-0 shadow-sm">
              <CardContent className="p-10 text-center">
                <BarChart3 className="h-10 w-10 text-gray-300 mx-auto mb-3" />
                <h3 className="text-lg font-semibold text-gray-900 mb-1">No data in selected period</h3>
                <p className="text-gray-500">
                  Try changing your date range or check back once more activity is recorded.
                </p>
              </CardContent>
            </Card>
          )}
        </TabsContent>

        {/* Communications Tab */}
        <TabsContent value="communications">
          <Card className="border-0 shadow-sm">
            <CardContent className="p-6">
              <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h3 className="font-semibold text-gray-900">Conversation</h3>
                  <p className="text-sm text-gray-500">Send chat, email, or SMS directly from the client profile.</p>
                </div>
              </div>

              <div className="mb-4 flex flex-col items-start gap-3 border-b bg-white pb-4 sm:flex-row sm:items-center sm:gap-4">
                <span className="text-sm font-medium text-gray-700">Send via:</span>
                <div className="grid w-full grid-cols-3 gap-2 sm:flex sm:w-auto">
                  <Button
                    size="sm"
                    variant={messageType === "chat" ? "default" : "outline"}
                    onClick={() => setMessageType("chat")}
                    className={messageType === "chat" ? "hover:opacity-95" : ""}
                    style={messageType === "chat" ? { backgroundColor: studioShades[600], color: "#fff" } : undefined}
                  >
                    <MessageSquare className="mr-1 h-4 w-4" />
                    Chat
                  </Button>
                  <Button
                    size="sm"
                    variant={messageType === "email" ? "default" : "outline"}
                    onClick={() => setMessageType("email")}
                    className={messageType === "email" ? "hover:opacity-95" : ""}
                    style={messageType === "email" ? { backgroundColor: studioShades[600], color: "#fff" } : undefined}
                  >
                    <Mail className="mr-1 h-4 w-4" />
                    Email
                  </Button>
                  <Button
                    size="sm"
                    variant={messageType === "sms" ? "default" : "outline"}
                    onClick={() => setMessageType("sms")}
                    disabled={!client.phone}
                    className={messageType === "sms" ? "hover:opacity-95" : ""}
                    style={messageType === "sms" ? { backgroundColor: studioShades[600], color: "#fff" } : undefined}
                  >
                    <MessageSquare className="mr-1 h-4 w-4" />
                    SMS
                  </Button>
                </div>
              </div>

              <div className="space-y-4">
                {messages.length === 0 ? (
                  <div className="py-12 text-center text-gray-500">
                    <MessageSquare className="mx-auto mb-4 h-12 w-12 text-gray-200" />
                    <p>No messages yet</p>
                    <p className="text-sm">Start the conversation below.</p>
                  </div>
                ) : (
                  <>
                    {messages.map((msg) => (
                      <div
                        key={msg.id}
                        className={`flex ${msg.direction === "OUTBOUND" ? "justify-end" : "justify-start"}`}
                      >
                        <div
                          className={`max-w-[85%] rounded-2xl px-4 py-3 sm:max-w-[70%] ${
                            msg.direction === "OUTBOUND"
                              ? msg.channel === "EMAIL"
                                ? "rounded-br-md bg-emerald-600 text-white"
                                : msg.channel === "SMS"
                                  ? "rounded-br-md bg-blue-600 text-white"
                                  : "rounded-br-md bg-violet-600 text-white"
                              : "rounded-bl-md bg-gray-50 text-gray-900"
                          }`}
                        >
                          <div className={`mb-1 flex items-center gap-2 text-xs ${msg.direction === "OUTBOUND" ? "text-white/70" : "text-gray-500"}`}>
                            <Badge variant="outline" className={msg.direction === "OUTBOUND" ? "border-white/30 text-white/80" : ""}>
                              {msg.channel === "EMAIL" ? <><Mail className="mr-1 h-3 w-3" />Email</> : msg.channel === "SMS" ? <><MessageSquare className="mr-1 h-3 w-3" />SMS</> : <><MessageSquare className="mr-1 h-3 w-3" />Chat</>}
                            </Badge>
                            {msg.fromName ? <span>{msg.fromName}</span> : null}
                          </div>
                          {msg.channel === "EMAIL" && msg.subject ? (
                            <p className={`mb-1 text-sm font-medium ${msg.direction === "OUTBOUND" ? "text-white" : "text-gray-900"}`}>{msg.subject}</p>
                          ) : null}
                          <p className="whitespace-pre-wrap text-sm">{msg.body}</p>
                          <p className={`mt-2 text-xs ${msg.direction === "OUTBOUND" ? "text-white/60" : "text-gray-400"}`}>
                            {formatMessageTimestamp(msg.createdAt)}
                          </p>
                        </div>
                      </div>
                    ))}
                    <div ref={messagesEndRef} />
                  </>
                )}

                <div className="space-y-3 border-t pt-4">
                  {messageType === "email" ? (
                    <Input
                      placeholder="Subject"
                      value={emailSubject}
                      onChange={(e) => setEmailSubject(e.target.value)}
                    />
                  ) : null}
                  <div className="flex items-end gap-3">
                    <Textarea
                      placeholder={
                        messageType === "chat"
                          ? "Write a chat message..."
                          : messageType === "email"
                            ? "Write your email..."
                            : "Write your SMS..."
                      }
                      value={messageBody}
                      onChange={(e) => setMessageBody(e.target.value)}
                      rows={3}
                      className="flex-1 resize-none"
                    />
                    <Button
                      onClick={() => void sendMessage()}
                      disabled={sendingMessage || !messageBody.trim() || (messageType === "email" && !emailSubject.trim())}
                      className={
                        "hover:opacity-95"
                      }
                      style={{ backgroundColor: studioShades[600], color: "#fff" }}
                    >
                      {sendingMessage ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                    </Button>
                  </div>
                  <p className="text-xs text-gray-400">
                    {messageType === "chat"
                      ? "Chat stays inside the shared inbox thread. Email and SMS also appear here after sending."
                      : "All messages are shared across the studio inbox and stay attached to this client."}
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="commerce" className="space-y-6">
            <ClientMembershipArrangementPanel clientId={resolvedParams.clientId} />
            {storeEnabled ? (
              <ClientStorePurchasePanel
                endpointBase={`/api/studio/clients/${resolvedParams.clientId}/store-purchases`}
                clientName={client ? `${client.firstName} ${client.lastName}`.trim() : "this client"}
                mode="owner"
                onPurchaseCreated={() => void fetchClient()}
              />
            ) : null}

            <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
              <Card className="border-0 shadow-sm">
                <CardContent className="p-6">
                  <div className="mb-4 flex items-center justify-between gap-3">
                    <h3 className="font-semibold text-gray-900">Memberships, Packs & Rebilling</h3>
                    {subscriptionItems.length > 4 ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => setShowAllSubscriptions((current) => !current)}
                      >
                        {showAllSubscriptions ? "Show less" : `Show ${subscriptionItems.length - 4} more`}
                      </Button>
                    ) : null}
                  </div>
                <div className="space-y-3">
                  {visibleSubscriptionItems.map((item) => {
                    if (item.kind === "bookingPlan") {
                      const { plan } = item
                      return (
                        <div key={plan.id} className="rounded-xl border border-gray-100 bg-gray-50 p-4">
                          <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                            <div>
                              <p className="font-medium text-gray-900">{plan.title}</p>
                              <p className="text-sm text-gray-500">
                                {plan.kind === "MEMBERSHIP" ? "Membership" : plan.kind === "PACK" ? "Class pack" : plan.kind.replaceAll("_", " ")} • {plan.autoRenew ? "Auto-renews" : "Manual"}
                              </p>
                              {(plan.classTypeName || plan.teacherName || plan.locationName) && (
                                <p className="mt-1 text-sm text-gray-500">
                                  {[plan.classTypeName, plan.teacherName, plan.locationName].filter(Boolean).join(" • ")}
                                </p>
                              )}
                            </div>
                            <Badge variant={plan.status === "active" ? "success" : "secondary"}>
                              {plan.status}
                            </Badge>
                          </div>
                          <div className="mt-3 grid gap-3 text-sm text-gray-600 sm:grid-cols-2">
                            <div>
                              <p className="text-xs uppercase tracking-wide text-gray-400">Price per cycle</p>
                              <p className="font-medium text-gray-900">
                                {plan.pricePerCycle !== null ? formatCurrency(plan.pricePerCycle, plan.currency || currency) : "Included"}
                              </p>
                            </div>
                            <div>
                              <p className="text-xs uppercase tracking-wide text-gray-400">
                                {plan.kind === "MEMBERSHIP" ? "Next rebill" : "Next charge"}
                              </p>
                              <p className="font-medium text-gray-900">
                                {plan.nextChargeAt ? new Date(plan.nextChargeAt).toLocaleString() : "Not scheduled"}
                              </p>
                            </div>
                          </div>
                          {plan.cancelledAt ? (
                            <p className="mt-3 text-xs text-gray-500">
                              Cancelled {new Date(plan.cancelledAt).toLocaleString()}
                            </p>
                          ) : null}
                          {plan.autoRenew && plan.status !== "cancelled" ? (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="mt-4 w-full border-red-200 text-red-600 hover:bg-red-50 sm:w-auto"
                              disabled={cancellingPlanId === plan.id}
                              onClick={() => void cancelBookingPlan(plan)}
                            >
                              {cancellingPlanId === plan.id ? (
                                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                              ) : (
                                <X className="mr-2 h-4 w-4" />
                              )}
                              {plan.kind === "MEMBERSHIP" ? "Cancel Membership" : "Cancel Auto-Renew"}
                            </Button>
                          ) : null}
                        </div>
                      )
                    }

                    if (item.kind === "vaultSubscription") {
                      const { subscription } = item
                      return (
                        <div key={subscription.id} className="rounded-xl border border-gray-100 bg-gray-50 p-4">
                          <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                            <div>
                              <p className="font-medium text-gray-900">{subscription.plan.name}</p>
                              <p className="text-sm text-gray-500">
                                Vault subscription • {subscription.interval}
                              </p>
                            </div>
                            <Badge variant={subscription.status === "active" ? "success" : "secondary"}>
                              {subscription.status}
                            </Badge>
                          </div>
                          <div className="mt-3 grid gap-3 text-sm text-gray-600 sm:grid-cols-2">
                            <div>
                              <p className="text-xs uppercase tracking-wide text-gray-400">Current period ends</p>
                              <p className="font-medium text-gray-900">
                                {new Date(subscription.currentPeriodEnd).toLocaleString()}
                              </p>
                            </div>
                            <div>
                              <p className="text-xs uppercase tracking-wide text-gray-400">Plan value</p>
                              <p className="font-medium text-gray-900">
                                {subscription.paidAmount !== null
                                  ? formatCurrency(subscription.paidAmount, subscription.plan.currency || currency)
                                  : formatCurrency(
                                      subscription.interval === "yearly"
                                        ? subscription.plan.yearlyPrice || subscription.plan.monthlyPrice
                                        : subscription.interval === "quarterly"
                                          ? subscription.plan.quarterlyPrice || subscription.plan.monthlyPrice
                                          : subscription.plan.monthlyPrice,
                                      subscription.plan.currency || currency
                                    )}
                              </p>
                            </div>
                          </div>
                        </div>
                      )
                    }

                    const { subscription } = item
                    return (
                        <div key={subscription.id} className="rounded-xl border border-gray-100 bg-gray-50 p-4">
                          <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                            <div>
                              <p className="font-medium text-gray-900">{subscription.bundle.title}</p>
                              <p className="text-sm text-gray-500">
                                Vault bundle • {subscription.bundle.subscriptionInterval || "subscription"}
                              </p>
                            </div>
                            <Badge variant={subscription.status === "active" ? "success" : "secondary"}>
                              {subscription.status}
                            </Badge>
                          </div>
                          <div className="mt-3 grid gap-3 text-sm text-gray-600 sm:grid-cols-2">
                            <div>
                              <p className="text-xs uppercase tracking-wide text-gray-400">Current period ends</p>
                              <p className="font-medium text-gray-900">
                                {new Date(subscription.currentPeriodEnd).toLocaleString()}
                              </p>
                            </div>
                            <div>
                              <p className="text-xs uppercase tracking-wide text-gray-400">Bundle price</p>
                              <p className="font-medium text-gray-900">
                                {formatCurrency(subscription.bundle.price, subscription.bundle.currency || currency)}
                              </p>
                            </div>
                          </div>
                        </div>
                    )
                  })}

                  {subscriptionItems.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-gray-200 bg-gray-50 p-6 text-center text-sm text-gray-500">
                      No active or historical memberships, packs, or subscriptions yet.
                    </div>
                  ) : null}
                </div>
              </CardContent>
            </Card>

            <Card className="border-0 shadow-sm">
              <CardContent className="p-6">
                <div className="mb-4 flex items-center justify-between gap-3">
                  <h3 className="font-semibold text-gray-900">Purchases & Payment History</h3>
                  {paymentItems.length > 4 ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setShowAllPayments((current) => !current)}
                    >
                      {showAllPayments ? "Show less" : `Show ${paymentItems.length - 4} more`}
                    </Button>
                  ) : null}
                </div>
                <div className="space-y-3">
                  {visiblePaymentItems.map((item) => {
                    if (item.kind === "vaultEnrollment") {
                      const { enrollment } = item
                      return (
                        <div key={enrollment.id} className="rounded-xl border border-gray-100 bg-gray-50 p-4">
                          <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                            <div>
                              <p className="font-medium text-gray-900">{enrollment.course.title}</p>
                              <p className="text-sm text-gray-500">Vault course purchase</p>
                            </div>
                            <Badge variant={enrollment.status === "ACTIVE" ? "success" : "secondary"}>
                              {enrollment.status}
                            </Badge>
                          </div>
                          <div className="mt-3 grid gap-3 text-sm text-gray-600 sm:grid-cols-2">
                            <div>
                              <p className="text-xs uppercase tracking-wide text-gray-400">Paid</p>
                              <p className="font-medium text-gray-900">
                                {enrollment.paidAmount !== null
                                  ? formatCurrency(enrollment.paidAmount, enrollment.course.currency || currency)
                                  : "Not recorded"}
                              </p>
                            </div>
                            <div>
                              <p className="text-xs uppercase tracking-wide text-gray-400">Enrolled</p>
                              <p className="font-medium text-gray-900">
                                {new Date(enrollment.enrolledAt).toLocaleString()}
                              </p>
                            </div>
                          </div>
                        </div>
                      )
                    }

                    if (item.kind === "merchOrder") {
                      const { order } = item
                      const orderCurrency = order.payment?.currency || currency
                      return (
                        <div key={order.id} className="rounded-xl border border-gray-100 bg-gray-50 p-4">
                          <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                            <div>
                              <p className="font-medium text-gray-900">Order #{order.orderNumber}</p>
                              <p className="text-sm text-gray-500">Store purchase</p>
                              <div className="mt-2 flex flex-wrap gap-2 text-xs">
                                <Badge variant="outline" className="bg-white text-gray-600">
                                  {formatStoreCollectionMethodLabel(order.paymentMethod)}
                                </Badge>
                                {order.initiatedByUser && (
                                  <Badge variant="outline" className="bg-white text-gray-600">
                                    Added by {order.initiatedByUser.firstName} {order.initiatedByUser.lastName}
                                  </Badge>
                                )}
                              </div>
                            </div>
                            <div className="flex flex-col items-start gap-2 sm:items-end">
                              <Badge variant={order.status === "DELIVERED" ? "success" : "secondary"}>
                                {order.status}
                              </Badge>
                              <Badge variant="outline" className="bg-white text-gray-600">
                                {order.paymentStatus}
                              </Badge>
                            </div>
                          </div>
                          <div className="mt-3 grid gap-3 text-sm text-gray-600 sm:grid-cols-2">
                            <div>
                              <p className="text-xs uppercase tracking-wide text-gray-400">Total</p>
                              <p className="font-medium text-gray-900">{formatCurrency(order.total, orderCurrency)}</p>
                            </div>
                            <div>
                              <p className="text-xs uppercase tracking-wide text-gray-400">Ordered</p>
                              <p className="font-medium text-gray-900">{new Date(order.createdAt).toLocaleString()}</p>
                            </div>
                          </div>
                          {order.items.length > 0 ? (
                            <div className="mt-3 rounded-lg border border-gray-100 bg-white p-3 text-sm">
                              <p className="mb-2 text-xs uppercase tracking-wide text-gray-400">Items</p>
                              <div className="space-y-2">
                                {order.items.map((orderItem) => (
                                  <div key={orderItem.id} className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                                    <p className="font-medium text-gray-800">
                                      {orderItem.quantity} x {orderItem.productName}
                                      {orderItem.variantName ? ` (${orderItem.variantName})` : ""}
                                    </p>
                                    <p className="text-gray-500">{formatCurrency(orderItem.totalPrice, orderCurrency)}</p>
                                  </div>
                                ))}
                              </div>
                            </div>
                          ) : null}
                          <div className="mt-3 flex flex-wrap gap-2">
                            {order.id ? (
                              <Button asChild variant="outline" size="sm" className="h-8 bg-white text-xs">
                                <Link href={`/studio/store?tab=orders&orderId=${order.id}`}>
                                  <ExternalLink className="mr-2 h-3.5 w-3.5" />
                                  Order details
                                </Link>
                              </Button>
                            ) : null}
                            {order.paymentId ? (
                              <Button asChild variant="ghost" size="sm" className="h-8 text-xs text-gray-600">
                                <Link href={`/studio/payments?paymentId=${order.paymentId}`}>
                                  <ExternalLink className="mr-2 h-3.5 w-3.5" />
                                  Payment record
                                </Link>
                              </Button>
                            ) : null}
                          </div>
                        </div>
                      )
                    }

                    const { payment } = item
                    const stripeDashboardUrl = stripePaymentDashboardUrl(payment)
                    const needsProviderReview =
                      payment.status === "PENDING" && Boolean(payment.stripePaymentIntentId)
                    const providerState = paymentProviderStates[payment.id]
                    const displayedPaymentStatus =
                      providerState?.displayStatus ||
                      (needsProviderReview ? "VERIFYING" : payment.status.replaceAll("_", " "))
                    const paymentFeedback = paymentActionFeedback[payment.id]
                    return (
                        <div key={payment.id} className="rounded-xl border border-gray-100 bg-white p-4">
                          <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                            <div>
                              <p className="font-medium text-gray-900">{payment.description || "Studio payment"}</p>
                              <p className="text-sm text-gray-500">{new Date(payment.createdAt).toLocaleString()}</p>
                              <div className="mt-2 flex flex-wrap gap-2 text-xs">
                                <Badge variant="outline" className="bg-gray-50 text-gray-600">
                                  {formatPaymentOriginLabel(payment.origin)}
                                </Badge>
                                <Badge variant="outline" className="bg-gray-50 text-gray-600">
                                  {formatStoreCollectionMethodLabel(payment.collectionMethod)}
                                </Badge>
                                {payment.initiatedByUser && (
                                  <Badge variant="outline" className="bg-gray-50 text-gray-600">
                                    By {payment.initiatedByUser.firstName} {payment.initiatedByUser.lastName}
                                  </Badge>
                                )}
                                {payment.provider ? (
                                  <Badge variant="outline" className="bg-gray-50 text-gray-600">
                                    {payment.providerAccount?.label || payment.provider.replaceAll("_", " ")}
                                  </Badge>
                                ) : null}
                              </div>
                            </div>
                            <div className="text-right">
                              <p className="font-semibold text-gray-900">
                                {formatCurrency(toMajorCurrencyAmount(payment.amount, payment.currency || currency), payment.currency || currency)}
                              </p>
                              <Badge variant={displayedPaymentStatus === "CHARGED" ? "success" : displayedPaymentStatus === "REFUNDED" ? "secondary" : "outline"}>
                                {displayedPaymentStatus}
                              </Badge>
                            </div>
                          </div>
                          {payment.refundedAmount ? (
                            <p className="mt-2 text-sm text-gray-500">
                              Refunded {formatCurrency(payment.refundedAmount, payment.currency || currency)}
                              {payment.refundedAt ? ` on ${new Date(payment.refundedAt).toLocaleDateString()}` : ""}
                            </p>
                          ) : null}
                          {needsProviderReview ? (
                            <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                              {providerState?.error
                                ? `CURRENT is pending and Stripe could not be checked: ${providerState.error}`
                                : providerState?.displayStatus === "CHARGED"
                                  ? "Stripe confirms this payment was charged. CURRENT did not finish creating its bookings or credits."
                                  : providerState?.displayStatus
                                    ? `Stripe reports this attempt as ${providerState.displayStatus.toLowerCase()}. CURRENT did not create a booking or credits.`
                                    : "Checking the payment directly with Stripe…"}
                            </div>
                          ) : null}
                          {paymentFeedback ? (
                            <div className={`mt-3 rounded-lg px-3 py-2 text-sm ${paymentFeedback.type === "success" ? "border border-emerald-200 bg-emerald-50 text-emerald-800" : "border border-red-200 bg-red-50 text-red-700"}`}>
                              {paymentFeedback.text}
                            </div>
                          ) : null}
                          {payment.receiptUrl || stripeDashboardUrl || providerState?.refundEligible ? (
                            <div className="mt-3 flex flex-wrap gap-2">
                              {payment.receiptUrl || stripeDashboardUrl ? (
                                <Button asChild variant="outline" size="sm" className="h-8 bg-white text-xs">
                                  <a href={payment.receiptUrl || stripeDashboardUrl!} target="_blank" rel="noopener noreferrer">
                                    <ExternalLink className="mr-2 h-3.5 w-3.5" />
                                    {payment.receiptUrl ? "View receipt" : "Review in Stripe"}
                                  </a>
                                </Button>
                              ) : null}
                              {payment.receiptUrl && stripeDashboardUrl ? (
                                <Button asChild variant="ghost" size="sm" className="h-8 text-xs text-gray-600">
                                  <a href={stripeDashboardUrl} target="_blank" rel="noopener noreferrer">
                                    <ExternalLink className="mr-2 h-3.5 w-3.5" />
                                    Review in Stripe
                                  </a>
                                </Button>
                              ) : null}
                              {providerState?.refundEligible ? (
                                <Button
                                  type="button"
                                  variant="destructive"
                                  size="sm"
                                  className="h-8 text-xs"
                                  disabled={refundingPaymentId === payment.id}
                                  onClick={() => setRefundConfirmationPayment(payment)}
                                >
                                  {refundingPaymentId === payment.id ? (
                                    <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />
                                  ) : null}
                                  Refund full amount
                                </Button>
                              ) : null}
                            </div>
                          ) : null}
                        </div>
                    )
                  })}

                  {paymentItems.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-gray-200 bg-gray-50 p-6 text-center text-sm text-gray-500">
                      No standalone purchase history recorded yet. If the LegitFit booking export included a package name but no matching purchase/payment export row, that package usage is shown under Recent Bookings instead.
                    </div>
                  ) : null}
                </div>
              </CardContent>
            </Card>
          </div>
          <Card className="border-0 shadow-sm">
            <CardContent className="p-6">
              <div className="mb-4 flex items-center justify-between gap-3">
                <h3 className="font-semibold text-gray-900">Recent Bookings</h3>
                {bookings.length > 4 ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setShowAllBookings((current) => !current)}
                  >
                    {showAllBookings ? "Show less" : `Show ${bookings.length - 4} more`}
                  </Button>
                ) : null}
              </div>
              {bookings.length > 0 ? (
                <div className="space-y-3">
                  {visibleBookings.map((booking) => (
                    <div key={booking.id} className="rounded-lg border border-gray-100 bg-white p-4 shadow-sm">
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="font-semibold text-gray-900">{booking.classSession.classType.name}</p>
                            <Badge
                              variant={
                                booking.status === "CONFIRMED"
                                  ? "success"
                                  : booking.status === "CANCELLED"
                                    ? "destructive"
                                    : booking.status === "COMPLETED"
                                      ? "outline"
                                      : "secondary"
                              }
                            >
                              {booking.status}
                            </Badge>
                          </div>
                        {importedBookingSource(booking.notes) ? (
                          <p className="mt-2 rounded-md bg-violet-50 px-2 py-1 text-sm text-violet-700">
                            Booked using {importedBookingSource(booking.notes)}
                          </p>
                        ) : null}
                          <div className="mt-3 grid gap-2 text-sm text-gray-500 sm:grid-cols-3">
                            <span className="flex items-center gap-1">
                              <Clock className="h-3 w-3" />
                              {new Date(booking.classSession.startTime).toLocaleDateString()}{" "}
                              {new Date(booking.classSession.startTime).toLocaleTimeString([], {
                                hour: "2-digit",
                                minute: "2-digit",
                              })}
                            </span>
                            <span>
                              {booking.classSession.teacher.user.firstName} {booking.classSession.teacher.user.lastName}
                            </span>
                            <span className="flex items-center gap-1">
                              <MapPin className="h-3 w-3" />
                              {booking.classSession.location.name}
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="py-12 text-center">
                  <Calendar className="mx-auto mb-4 h-12 w-12 text-gray-200" />
                  <p className="text-gray-500">No bookings yet</p>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Activity Tab */}
        <TabsContent value="activity">
          <Card className="border-0 shadow-sm">
            <CardContent className="p-6">
              <h3 className="font-semibold text-gray-900 mb-4">Activity Timeline</h3>
              {stats && safeStats.activityTimeline.length > 0 && (
                <div className="space-y-4">
                  {safeStats.activityTimeline.map((activity, i) => (
                    <div key={i} className="flex gap-4">
                      <div className="flex flex-col items-center">
                        <div className={`w-3 h-3 rounded-full ${
                          activity.action === "Booked" ? "bg-violet-500" :
                          activity.action === "Completed" ? "bg-emerald-500" :
                          activity.action === "Purchased" ? "bg-blue-500" :
                          activity.action === "Cancelled" ? "bg-red-500" :
                          "bg-gray-300"
                        }`} />
                        {i < safeStats.activityTimeline.length - 1 && (
                          <div className="w-0.5 h-full bg-gray-200 my-1" />
                        )}
                      </div>
                      <div className="flex-1 pb-4">
                        <div className="flex items-center justify-between">
                          <p className="font-medium text-gray-900">{activity.action}</p>
                          <span className="text-sm text-gray-500">{activity.date}</span>
                        </div>
                        <p className="text-sm text-gray-600 mt-1">{activity.details}</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
              {(!stats || safeStats.activityTimeline.length === 0) && (
                <div className="text-center py-10">
                  <Activity className="h-10 w-10 text-gray-200 mx-auto mb-3" />
                  <p className="text-gray-500">No activity tracked yet</p>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Profile Tab */}
        <TabsContent value="profile">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card className="border-0 shadow-sm">
              <CardContent className="p-6">
                <div className="mb-4 flex items-center justify-between gap-3">
                  <h3 className="font-semibold text-gray-900">Contact Information</h3>
                  {!editingContact ? (
                    <Button type="button" variant="outline" size="sm" onClick={startEditingContact}>
                      <Pencil className="mr-2 h-4 w-4" />
                      Edit
                    </Button>
                  ) : null}
                </div>
                <div className="space-y-4">
                  {editingContact ? (
                    <div className="space-y-4 rounded-lg bg-gray-50 p-3">
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div className="space-y-1.5">
                          <Label htmlFor="client-first-name">First name</Label>
                          <Input
                            id="client-first-name"
                            value={contactDraft.firstName}
                            onChange={(event) =>
                              setContactDraft((prev) => ({ ...prev, firstName: event.target.value }))
                            }
                            className="bg-white"
                          />
                        </div>
                        <div className="space-y-1.5">
                          <Label htmlFor="client-last-name">Last name</Label>
                          <Input
                            id="client-last-name"
                            value={contactDraft.lastName}
                            onChange={(event) =>
                              setContactDraft((prev) => ({ ...prev, lastName: event.target.value }))
                            }
                            className="bg-white"
                          />
                        </div>
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="client-email">Email</Label>
                        <Input
                          id="client-email"
                          type="email"
                          value={contactDraft.email}
                          onChange={(event) =>
                            setContactDraft((prev) => ({ ...prev, email: event.target.value }))
                          }
                          className="bg-white"
                        />
                        <p className="text-xs text-gray-500">
                          This is the email the client signs in with. Changing it changes their login.
                        </p>
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="client-phone">Phone</Label>
                        <Input
                          id="client-phone"
                          type="tel"
                          value={contactDraft.phone}
                          onChange={(event) =>
                            setContactDraft((prev) => ({ ...prev, phone: event.target.value }))
                          }
                          placeholder="Not provided"
                          className="bg-white"
                        />
                        {client.marketingSmsOptIn && !contactDraft.phone.trim() ? (
                          <p className="text-xs text-amber-700">
                            Removing the phone number will also turn off SMS marketing consent.
                          </p>
                        ) : null}
                      </div>
                      {contactError ? (
                        <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                          {contactError}
                        </div>
                      ) : null}
                      <div className="flex flex-col gap-2 sm:flex-row">
                        <Button
                          type="button"
                          onClick={() => void saveContactDetails()}
                          disabled={savingContact}
                        >
                          {savingContact ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                          Save changes
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          onClick={cancelEditingContact}
                          disabled={savingContact}
                          className="bg-white"
                        >
                          Cancel
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="flex items-center gap-3 p-3 bg-gray-50 rounded-lg">
                        <Mail className="h-5 w-5 text-gray-400" />
                        <div>
                          <p className="text-sm text-gray-500">Email</p>
                          <p className="font-medium text-gray-900">{client.email}</p>
                        </div>
                      </div>
                      <div className="flex items-center gap-3 p-3 bg-gray-50 rounded-lg">
                        <Phone className="h-5 w-5 text-gray-400" />
                        <div>
                          <p className="text-sm text-gray-500">Phone</p>
                          <p className="font-medium text-gray-900">{client.phone || "Not provided"}</p>
                        </div>
                      </div>
                    </>
                  )}
                  <div className="space-y-3 rounded-lg bg-gray-50 p-3">
                    <div>
                      <p className="text-sm font-medium text-gray-900">Marketing consent</p>
                      <p className="text-xs text-gray-500">
                        {client.marketingConsentUpdatedAt
                          ? `Updated ${new Date(client.marketingConsentUpdatedAt).toLocaleDateString()}`
                          : "No consent recorded"}
                      </p>
                    </div>
                    <label className="flex items-center justify-between gap-4">
                      <span className="text-sm text-gray-700">Email marketing</span>
                      <Switch
                        checked={client.marketingEmailOptIn}
                        disabled={savingMarketingConsent}
                        onCheckedChange={(checked) => void updateMarketingConsent({ marketingEmailOptIn: checked })}
                      />
                    </label>
                    <label className="flex items-center justify-between gap-4">
                      <span className="text-sm text-gray-700">SMS marketing</span>
                      <Switch
                        checked={client.marketingSmsOptIn}
                        disabled={savingMarketingConsent || !client.phone}
                        onCheckedChange={(checked) => void updateMarketingConsent({ marketingSmsOptIn: checked })}
                      />
                    </label>
                  </div>
                  <div className="flex items-center gap-3 p-3 bg-gray-50 rounded-lg">
                    <Calendar className="h-5 w-5 text-gray-400" />
                    <div>
                      <p className="text-sm text-gray-500">Member Since</p>
                      <p className="font-medium text-gray-900">{new Date(client.createdAt).toLocaleDateString()}</p>
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card className="border-0 shadow-sm">
              <CardContent className="p-6">
                <h3 className="font-semibold text-gray-900 mb-4">Account Details</h3>
                <div className="space-y-4">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between p-3 bg-gray-50 rounded-lg">
                    <div className="flex items-center gap-3">
                      <CreditCard className="h-5 w-5 text-gray-400" />
                      <span className="text-gray-600">{hasLocationCreditBalances ? "Total Location Credits" : "Credits Balance"}</span>
                    </div>
                    <span className="font-bold text-gray-900">{hasLocationCreditBalances ? totalLocationCredits : client.credits}</span>
                  </div>
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between p-3 bg-gray-50 rounded-lg">
                    <div className="flex items-center gap-3">
                      <Activity className="h-5 w-5 text-gray-400" />
                      <span className="text-gray-600">Status</span>
                    </div>
                    <Badge variant={client.isActive ? "success" : "secondary"}>
                      {client.isActive ? "Active" : "Inactive"}
                    </Badge>
                  </div>
                  <div className="space-y-3 rounded-lg bg-gray-50 p-3">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="flex items-start gap-3">
                        <KeyRound className="mt-0.5 h-5 w-5 text-gray-400" />
                        <div>
                          <p className="font-medium text-gray-900">Temporary password</p>
                          <p className="text-sm text-gray-500">
                            Generate a temporary password if the client cannot find their setup email.
                          </p>
                        </div>
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={handleSetOneTimePassword}
                        disabled={settingOneTimePassword || !client.isActive}
                        className="w-full bg-white sm:w-auto"
                      >
                        {settingOneTimePassword ? (
                          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                        ) : (
                          <KeyRound className="mr-2 h-4 w-4" />
                        )}
                        Set Password
                      </Button>
                    </div>
                    {oneTimePasswordMessage ? (
                      <div
                        className={`rounded-md border px-3 py-2 text-sm ${
                          oneTimePasswordMessage.type === "success"
                            ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                            : "border-red-200 bg-red-50 text-red-700"
                        }`}
                      >
                        {oneTimePasswordMessage.text}
                      </div>
                    ) : null}
                    {oneTimePassword ? (
                      <div className="flex flex-col gap-2 sm:flex-row">
                        <Input value={oneTimePassword} readOnly className="bg-white font-mono" />
                        <Button
                          type="button"
                          variant="outline"
                          className="bg-white sm:min-w-28"
                          onClick={() => void navigator.clipboard?.writeText(oneTimePassword)}
                        >
                          <Copy className="mr-2 h-4 w-4" />
                          Copy
                        </Button>
                      </div>
                    ) : null}
                    <p className="text-xs text-gray-500">
                      The client is sent to create a permanent password. If setup is interrupted, they can safely try again before this password expires.
                    </p>
                  </div>
                </div>
                {!hasLocationCreditBalances ? (
                <div className="mt-4 border-t border-gray-100 pt-4">
                  <div className="mx-auto flex w-full max-w-2xl flex-col items-center gap-3">
                  <div className="grid w-full gap-3 sm:grid-cols-2">
                  <div className="flex w-full flex-col gap-2">
                    <Label htmlFor="creditAdjustAmount" className="text-xs text-gray-500">Adjust by</Label>
                    <Input
                      id="creditAdjustAmount"
                      type="number"
                      min="1"
                      value={creditAdjustAmount}
                      onChange={(e) => setCreditAdjustAmount(e.target.value)}
                      className="text-center"
                    />
                  </div>
                  <div className="flex w-full flex-col gap-2">
                    <Label htmlFor="creditAdjustmentType" className="text-xs text-gray-500">Credit type</Label>
                    <Select
                      value={creditAdjustmentType}
                      onValueChange={(value) => setCreditAdjustmentType(value as CreditAdjustmentType)}
                    >
                      <SelectTrigger id="creditAdjustmentType">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="GENERAL">General credit</SelectItem>
                        <SelectItem value="MEMBERSHIP">Current membership credit</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  </div>
                  {creditAdjustmentType === "MEMBERSHIP" ? (
                    <div className="flex w-full flex-col gap-2">
                      <Label htmlFor="creditMembershipPlan" className="text-xs text-gray-500">Membership</Label>
                      <Select
                        value={creditMembershipPlanId}
                        onValueChange={setCreditMembershipPlanId}
                        disabled={membershipCreditPlanOptions.length === 0}
                      >
                        <SelectTrigger id="creditMembershipPlan">
                          <SelectValue placeholder="Choose current membership" />
                        </SelectTrigger>
                        <SelectContent>
                          {membershipCreditPlanOptions.map((plan) => (
                            <SelectItem key={plan.id} value={plan.id}>
                              {plan.title}{plan.locationName ? ` — ${plan.locationName}` : ""}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <p className="text-xs text-emerald-700">
                        {selectedMembershipCreditPlan
                          ? `The added credit will expire with this membership period on ${getCurrentMembershipCreditExpiry(selectedMembershipCreditPlan)?.toLocaleDateString()}.`
                          : "This client has no active membership with a current billing period."}
                      </p>
                    </div>
                  ) : (
                    <p className="text-xs text-gray-500">
                      General credits remain separate from the membership and do not use its expiry.
                    </p>
                  )}
                  <div className="flex w-full flex-col justify-center gap-3 sm:flex-row">
                  <Button
                    variant="outline"
                    className="w-full sm:flex-1"
                    disabled={updatingCredits || !canAddSelectedCreditType}
                    onClick={() => void adjustCredits(Math.max(1, parseInt(creditAdjustAmount, 10) || 1))}
                  >
                    {creditAdjustmentType === "MEMBERSHIP" ? "Add Membership Credits" : "Add Credits"}
                  </Button>
                  <Button
                    variant="outline"
                    className="w-full sm:flex-1"
                    disabled={updatingCredits || client.credits <= 0}
                    onClick={() => void adjustCredits(-Math.max(1, parseInt(creditAdjustAmount, 10) || 1))}
                  >
                    Remove Credits
                  </Button>
                  <Button
                    className="w-full bg-violet-600 hover:bg-violet-700 sm:flex-1"
                    onClick={() => setActiveTab("communications")}
                  >
                    Send Message
                  </Button>
                  </div>
                  <p className="text-center text-xs text-gray-500">
                    Remove always deducts from the client&apos;s currently usable credits; it does not create a membership-specific reversal.
                  </p>
                  </div>
                </div>
                ) : (
                  <div className="mt-4 rounded-lg border border-amber-100 bg-amber-50 p-3 text-sm text-amber-800">
                    Credits are location-specific for this studio. Use the Location Credit Balances adjustment above.
                  </div>
                )}
              </CardContent>
            </Card>

            <ClientHealthNotesCard
              className="lg:col-span-2"
              value={client.healthIssues}
              saving={savingHealthNotes}
              onSave={saveHealthNotes}
            />

            {formsEnabled ? (
              <ClientFormsPanel
                className="lg:col-span-2"
                endpointBase={`/api/studio/clients/${resolvedParams.clientId}`}
                mode="owner"
              />
            ) : null}

            <div className="lg:col-span-2">
              <ClientNotesPanel
                endpointBase={`/api/studio/clients/${resolvedParams.clientId}`}
                notes={notes}
                legacyNotes={legacyNotes}
                placeholder="Shared notes for teachers and studio admins only"
              />
            </div>
          </div>
        </TabsContent>
      </Tabs>
      <Dialog
        open={Boolean(refundConfirmationPayment)}
        onOpenChange={(open) => {
          if (!open && !refundingPaymentId) setRefundConfirmationPayment(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Refund full payment?</DialogTitle>
            <DialogDescription>
              {refundConfirmationPayment && client
                ? refundConfirmationPayment.provider ||
                  (refundConfirmationPayment.status === "SUCCEEDED" &&
                    refundConfirmationPayment.stripePaymentIntentId)
                  ? `This sends ${formatCurrency(
                      toMajorCurrencyAmount(
                        refundConfirmationPayment.amount,
                        refundConfirmationPayment.currency || currency
                      ),
                      refundConfirmationPayment.currency || currency
                    )} back to ${client.firstName} ${client.lastName} through ${
                      refundConfirmationPayment.providerAccount?.label ||
                      refundConfirmationPayment.provider ||
                      "Stripe"
                    }. It cancels the linked booking when applicable and revokes unused credits from this payment.`
                  : `This sends the full payment back to ${client.firstName} ${client.lastName} through Stripe. Only continue for the duplicate unsettled charge you intend to return.`
                : "Review this payment before continuing."}
            </DialogDescription>
          </DialogHeader>
          <p className="text-sm font-medium text-red-700">
            A confirmed refund cannot be undone.
          </p>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={Boolean(refundingPaymentId)}
              onClick={() => setRefundConfirmationPayment(null)}
            >
              Keep payment
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={!refundConfirmationPayment || Boolean(refundingPaymentId)}
              onClick={() => {
                const payment = refundConfirmationPayment
                if (!payment) return
                setRefundConfirmationPayment(null)
                void refundUnsettledPayment(payment)
              }}
            >
              Refund full amount
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
