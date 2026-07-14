"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { useParams, useSearchParams } from "next/navigation"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { startEmbedAutoResize } from "@/lib/embed-resize"
import { resolveStudioPrimaryColor } from "@/lib/brand-color"
import { resolveEmbedFontFamily, resolveEmbedFontGoogleHref, resolveEmbedFontKey } from "@/lib/embed-fonts"
import { formatCurrency } from "@/lib/utils"
import type { StudioBookingFlowConfig } from "@/lib/booking-flow-config"
import {
  BookOpen,
  ExternalLink,
  Layers3,
  Loader2,
  Play,
  Sparkles,
  Users,
} from "lucide-react"

type SubscriptionPlan = {
  id: string
  name: string
  description: string
  monthlyPrice: number
  quarterlyPrice: number | null
  yearlyPrice: number | null
  currency: string
  features: string[]
}

type Course = {
  id: string
  title: string
  slug: string
  subtitle: string | null
  description: string
  category: string | null
  pricingType: string
  price: number
  subscriptionPrice: number | null
  enrollmentCount: number
  averageRating: number
}

type StudioData = {
  id: string
  name: string
  primaryColor: string | null
  bookingFontKey?: string | null
  stripeCurrency?: string | null
  defaultCurrency?: string | null
  bookingFlowConfig?: StudioBookingFlowConfig
}

export default function VaultEmbedPage() {
  const params = useParams()
  const searchParams = useSearchParams()
  const subdomain = params.subdomain as string
  const queryFontParam = searchParams.get("font")

  const [loading, setLoading] = useState(true)
  const [studio, setStudio] = useState<StudioData | null>(null)
  const [plans, setPlans] = useState<SubscriptionPlan[]>([])
  const [courses, setCourses] = useState<Course[]>([])
  const [bookingFontFamily, setBookingFontFamily] = useState(resolveEmbedFontFamily("inter"))
  const [bookingFontHref, setBookingFontHref] = useState<string | null>(null)

  useEffect(() => startEmbedAutoResize(), [])

  useEffect(() => {
    async function fetchData() {
      try {
        const [studioRes, plansRes, coursesRes] = await Promise.all([
          fetch(`/api/booking/${subdomain}/data`, { cache: "no-store" }),
          fetch(`/api/booking/${subdomain}/subscription-plans`, { cache: "no-store" }),
          fetch(`/api/vault/courses?published=true&subdomain=${encodeURIComponent(subdomain)}`, { cache: "no-store" }),
        ])

        if (studioRes.ok) {
          const studioData = await studioRes.json()
          setStudio(studioData)
        }

        if (plansRes.ok) {
          const planData = await plansRes.json()
          setPlans(Array.isArray(planData?.plans) ? planData.plans : [])
        }

        if (coursesRes.ok) {
          const courseData = await coursesRes.json()
          const nextCourses = Array.isArray(courseData?.courses)
            ? courseData.courses.filter(
                (course: Course & { audience?: string; isPublished?: boolean }) =>
                  course.isPublished !== false &&
                  (course.audience === "CLIENTS" || course.audience === "ALL")
              )
            : []
          setCourses(nextCourses)
        }
      } catch (error) {
        console.error("Failed to load vault embed:", error)
      } finally {
        setLoading(false)
      }
    }

    void fetchData()
  }, [subdomain])

  useEffect(() => {
    if (typeof window === "undefined") return
    const stored = window.localStorage.getItem(`embed-font:${subdomain}`)
    const fontKey =
      (queryFontParam ? resolveEmbedFontKey(queryFontParam) : null) ||
      (studio?.bookingFontKey ? resolveEmbedFontKey(studio.bookingFontKey) : null) ||
      (stored ? resolveEmbedFontKey(stored) : null) ||
      "inter"
    setBookingFontFamily(resolveEmbedFontFamily(fontKey))
    setBookingFontHref(resolveEmbedFontGoogleHref(fontKey))
  }, [queryFontParam, studio?.bookingFontKey, subdomain])

  useEffect(() => {
    if (!bookingFontHref || typeof document === "undefined") return
    const existing = document.querySelector(`link[data-booking-font-href="${bookingFontHref}"]`)
    if (existing) return

    const link = document.createElement("link")
    link.rel = "stylesheet"
    link.href = bookingFontHref
    link.setAttribute("data-booking-font-href", bookingFontHref)
    document.head.appendChild(link)
  }, [bookingFontHref])

  if (loading) {
    return (
      <div className="booking-font-scope flex min-h-[720px] items-center justify-center bg-transparent px-4 py-10" style={{ "--booking-font-family": bookingFontFamily } as React.CSSProperties}>
        <div className="text-center">
          <Loader2 className="mx-auto mb-3 h-8 w-8 animate-spin text-violet-600" />
          <p className="text-sm text-gray-500">Loading vault embed…</p>
        </div>
      </div>
    )
  }

  const primaryColor = resolveStudioPrimaryColor(studio?.primaryColor)
  const vaultFlow = studio?.bookingFlowConfig?.vault
  const fallbackCurrency = (studio?.defaultCurrency || studio?.stripeCurrency || "usd").toLowerCase()
  const showSubscriptionPlans = vaultFlow?.showSubscriptionPlans !== false && plans.length > 0
  const showBundles = vaultFlow?.showBundles !== false
  const showCourses = vaultFlow?.showCourses !== false && courses.length > 0
  const hasVisibleVaultContent = showSubscriptionPlans || showBundles || showCourses

  return (
    <div
      className="booking-font-scope min-h-[720px] bg-transparent px-4 py-6"
      style={{ "--booking-font-family": bookingFontFamily } as React.CSSProperties}
    >
      <div className="mx-auto max-w-5xl space-y-6">
        <div className="rounded-[32px] border border-white/70 bg-white/90 px-6 py-8 shadow-[0_24px_60px_rgba(15,23,42,0.08)] backdrop-blur">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <Badge className="mb-3 border-0" style={{ backgroundColor: primaryColor, color: "#fff" }}>
                Vault Embed
              </Badge>
              <h1 className="text-3xl font-semibold tracking-tight text-gray-900">
                {vaultFlow?.headline || "Train Beyond The Studio"}
              </h1>
              <p className="mt-2 max-w-2xl text-sm text-gray-500">
                {vaultFlow?.subheadline ||
                  `Sell subscriptions, signature programmes, and on-demand training from ${studio?.name || "your studio"} in one place.`}
              </p>
            </div>
            <Button asChild variant="outline" className="rounded-full">
              <Link href={`/${subdomain}/vault`}>
                Open Full Vault
                <ExternalLink className="ml-2 h-4 w-4" />
              </Link>
            </Button>
          </div>
        </div>

        {vaultFlow?.enabled === false ? (
          <Card className="border-0 shadow-sm">
            <CardContent className="p-8 text-center">
              <Layers3 className="mx-auto mb-3 h-10 w-10 text-gray-300" />
              <h2 className="text-lg font-semibold text-gray-900">Vault embed is currently turned off</h2>
              <p className="mt-2 text-sm text-gray-500">
                Enable it in Booking Flow settings when you are ready to share subscriptions and courses publicly.
              </p>
            </CardContent>
          </Card>
        ) : (
          <>
            {showSubscriptionPlans ? (
              <section className="space-y-3">
                <div className="flex items-center gap-2">
                  <Sparkles className="h-4 w-4" style={{ color: primaryColor }} />
                  <h2 className="text-sm font-semibold uppercase tracking-[0.18em] text-gray-500">
                    Subscription Plans
                  </h2>
                </div>
                <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                  {plans.map((plan) => (
                    <Card key={plan.id} className="border-0 shadow-sm">
                      <CardContent className="space-y-4 p-5">
                        <div className="space-y-1">
                          <p className="text-lg font-semibold text-gray-900">{plan.name}</p>
                          <p className="text-sm text-gray-500">{plan.description}</p>
                        </div>
                        <div className="space-y-1">
                          <p className="text-2xl font-semibold text-gray-900">
                            {formatCurrency(plan.monthlyPrice, plan.currency || fallbackCurrency)}
                            <span className="ml-1 text-sm font-normal text-gray-500">/month</span>
                          </p>
                          {plan.yearlyPrice ? (
                            <p className="text-xs text-gray-500">
                              {formatCurrency(plan.yearlyPrice, plan.currency || fallbackCurrency)} billed yearly
                            </p>
                          ) : null}
                        </div>
                        <div className="space-y-2">
                          {plan.features.slice(0, 4).map((feature) => (
                            <div key={feature} className="flex items-start gap-2 text-sm text-gray-600">
                              <span className="mt-1 h-1.5 w-1.5 rounded-full" style={{ backgroundColor: primaryColor }} />
                              <span>{feature}</span>
                            </div>
                          ))}
                        </div>
                        <Button asChild className="w-full" style={{ backgroundColor: primaryColor }}>
                          <Link href={`/${subdomain}/account`}>Sign in to Subscribe</Link>
                        </Button>
                      </CardContent>
                    </Card>
                  ))}
                </div>
              </section>
            ) : null}

            {showBundles ? (
              <Card className="border-0 shadow-sm">
                <CardContent className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <div className="flex items-center gap-2">
                      <Layers3 className="h-4 w-4" style={{ color: primaryColor }} />
                      <p className="font-medium text-gray-900">Bundles & memberships</p>
                    </div>
                    <p className="mt-1 text-sm text-gray-500">
                      Use the full vault to package courses together and sell membership-style access.
                    </p>
                  </div>
                  <Button asChild variant="outline">
                    <Link href={`/${subdomain}/vault`}>View Vault Options</Link>
                  </Button>
                </CardContent>
              </Card>
            ) : null}

            {showCourses ? (
              <section className="space-y-3">
                <div className="flex items-center gap-2">
                  <BookOpen className="h-4 w-4" style={{ color: primaryColor }} />
                  <h2 className="text-sm font-semibold uppercase tracking-[0.18em] text-gray-500">
                    Featured Courses
                  </h2>
                </div>
                <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                  {courses.slice(0, 6).map((course) => (
                    <Card key={course.id} className="border-0 shadow-sm">
                      <CardContent className="space-y-4 p-5">
                        <div className="space-y-2">
                          <div className="flex items-center justify-between gap-3">
                            <p className="text-lg font-semibold text-gray-900">{course.title}</p>
                            {course.category ? <Badge variant="outline">{course.category}</Badge> : null}
                          </div>
                          <p className="text-sm text-gray-500">
                            {course.subtitle || course.description}
                          </p>
                        </div>
                        <div className="flex items-center gap-4 text-xs text-gray-500">
                          <span className="inline-flex items-center gap-1">
                            <Users className="h-3.5 w-3.5" />
                            {course.enrollmentCount} enrolled
                          </span>
                          {course.averageRating > 0 ? (
                            <span className="inline-flex items-center gap-1">
                              <Play className="h-3.5 w-3.5" />
                              {course.averageRating.toFixed(1)} rated
                            </span>
                          ) : null}
                        </div>
                        <div className="flex items-center justify-between">
                          <p className="text-sm font-medium text-gray-900">
                            {course.pricingType === "FREE"
                              ? "Free"
                              : course.pricingType === "SUBSCRIPTION"
                                ? "Included with subscription"
                                : formatCurrency(course.price, fallbackCurrency)}
                          </p>
                          <Button asChild variant="outline" size="sm">
                            <Link href={`/${subdomain}/vault/${course.slug}`}>Open</Link>
                          </Button>
                        </div>
                      </CardContent>
                    </Card>
                  ))}
                </div>
              </section>
            ) : null}

            {!hasVisibleVaultContent ? (
              <Card className="border-0 shadow-sm">
                <CardContent className="p-8 text-center">
                  <BookOpen className="mx-auto mb-3 h-10 w-10 text-gray-300" />
                  <h2 className="text-lg font-semibold text-gray-900">No vault offers are visible yet</h2>
                  <p className="mt-2 text-sm text-gray-500">
                    Add a published course or subscription plan, or turn on the sections you want to share in Booking Flow settings.
                  </p>
                </CardContent>
              </Card>
            ) : null}
          </>
        )}
      </div>
    </div>
  )
}
