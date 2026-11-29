"use client"

import { useState, useEffect, use, useRef } from "react"
import Link from "next/link"
import Image from "next/image"
import { useSearchParams } from "next/navigation"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import {
  ProviderEmbeddedCheckout,
  type ProviderCheckoutEnvelope,
} from "@/components/payments/provider-embedded-checkout"
import { CustomerSavedMethodConsent } from "@/components/payments/customer-saved-method-consent"
import { Badge } from "@/components/ui/badge"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { CourseChat } from "@/components/vault/course-chat"
import { VaultFolderView } from "@/components/vault/vault-folder-view"
import { storedClientAuthHeaders } from "@/lib/client-browser-session"
import { PROVIDER_CUSTOMER_SAVED_METHOD_CONSENT_VERSION } from "@/lib/payments/provider-customer-saved-method-consent"
import {
  BookOpen,
  Loader2,
  Users,
  Star,
  Play,
  Clock,
  CheckCircle,
  Lock,
  ArrowLeft,
  MessageSquare,
  Award,
} from "lucide-react"
import { friendlyErrorMessage } from "@/lib/plain-words"

interface Course {
  id: string
  title: string
  slug: string
  subtitle: string | null
  description: string
  thumbnailUrl: string | null
  promoVideoUrl: string | null
  audience: string
  category: string | null
  difficulty: string | null
  pricingType: string
  price: number
  currency: string
  subscriptionPrice: number | null
  subscriptionInterval: string | null
  accessType: string
  hasCommunity: boolean
  hasCertificate: boolean
  isPublished: boolean
  enrollmentCount: number
  averageRating: number
  totalLessons: number
  isEnrolled: boolean
  enrollment: {
    id: string
    status: string
    progressPercent: number
    progress: Array<{ lessonId: string; isCompleted: boolean }>
  } | null
  modules: Array<{
    id: string
    title: string
    description: string | null
    order: number
    lessons: Array<{
      id: string
      title: string
      description: string | null
      contentType: string
      videoDuration: number | null
      isPreview: boolean
      order: number
    }>
  }>
  instructors: Array<{
    role: string
    teacher: {
      user: { firstName: string; lastName: string }
    }
  }>
  chatRoom: { id: string; isEnabled: boolean } | null
  reviews: Array<{
    id: string
    rating: number
    title: string | null
    content: string | null
    client: { firstName: string; lastName: string } | null
    teacher: { user: { firstName: string; lastName: string } } | null
  }>
  studio: { name: string; subdomain: string }
}

// Old one-off paid courses keep this page and its checkout. Every other course is a folder of
// videos (VaultFolderView below), which is what members see for Tommy's free and paid videos.
function LegacyVaultCoursePage({
  params,
  courseId,
}: {
  params: Promise<{ subdomain: string; slug: string }>
  courseId: string
}) {
  const resolvedParams = use(params)
  const searchParams = useSearchParams()
  const affiliateCode = searchParams.get("ref")
  
  const [loading, setLoading] = useState(true)
  const [course, setCourse] = useState<Course | null>(null)
  const [enrolling, setEnrolling] = useState(false)
  const [checkoutError, setCheckoutError] = useState<string | null>(null)
  const [providerCheckout, setProviderCheckout] = useState<ProviderCheckoutEnvelope | null>(null)
  const [clientSignedIn, setClientSignedIn] = useState(false)
  const [customerSavedMethodAvailable, setCustomerSavedMethodAvailable] = useState(false)
  const confirmingCheckoutRef = useRef<string | null>(null)

  useEffect(() => {
    fetchCourse()
  }, [courseId])

  useEffect(() => {
    const checkoutId = searchParams.get("provider_checkout_id")
    const purpose = searchParams.get("provider_checkout_purpose")
    if (
      !checkoutId ||
      purpose !== "VAULT_COURSE" ||
      confirmingCheckoutRef.current === checkoutId
    ) {
      return
    }
    confirmingCheckoutRef.current = checkoutId
    let cancelled = false
    void (async () => {
      setEnrolling(true)
      setCheckoutError(null)
      try {
        let latest: Record<string, unknown> | null = null
        for (let attempt = 0; attempt < 5; attempt += 1) {
          const response = await fetch(
            `/api/booking/${resolvedParams.subdomain}/vault/checkout/confirm`,
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                ...storedClientAuthHeaders(resolvedParams.subdomain),
              },
              body: JSON.stringify({ checkoutId }),
            }
          )
          const payload = (await response.json().catch(() => ({}))) as Record<
            string,
            unknown
          >
          latest = payload
          if (!response.ok) {
            throw new Error(
              typeof payload.error === "string"
                ? payload.error
                : "Payment could not be confirmed safely."
            )
          }
          if (payload.status === "SUCCEEDED") {
            if (typeof window !== "undefined") {
              window.localStorage.removeItem(
                `vault_course_purchase_attempt:${resolvedParams.subdomain}:${resolvedParams.slug}`
              )
            }
            await fetchCourse()
            return
          }
          if (payload.status === "FAILED") {
            if (typeof window !== "undefined") {
              window.localStorage.removeItem(
                `vault_course_purchase_attempt:${resolvedParams.subdomain}:${resolvedParams.slug}`
              )
            }
            throw new Error(
              typeof payload.message === "string"
                ? payload.message
                : "Payment was not completed."
            )
          }
          if (payload.status === "MANUAL_REVIEW") {
            throw new Error(
              typeof payload.message === "string"
                ? payload.message
                : "Payment needs review. Do not try to pay again."
            )
          }
          if (attempt < 4) {
            await new Promise((resolve) => setTimeout(resolve, 1_200))
          }
        }
        throw new Error(
          typeof latest?.message === "string"
            ? latest.message
            : "Payment is still being confirmed. Do not pay again; refresh shortly."
        )
      } catch (error) {
        if (!cancelled) {
          setCheckoutError(
            friendlyErrorMessage(error, "Payment could not be confirmed")
          )
        }
      } finally {
        if (!cancelled) setEnrolling(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [resolvedParams.slug, resolvedParams.subdomain, searchParams])

  async function fetchCourse() {
    try {
      // The folder lookup already found this course by its address (searching by the address
      // matched titles only, so every course showed "Course not found").
      const detailRes = await fetch(
        `/api/vault/courses/${courseId}?subdomain=${encodeURIComponent(resolvedParams.subdomain)}`,
        { headers: storedClientAuthHeaders(resolvedParams.subdomain) }
      )
      if (detailRes.ok) {
        const fullCourse = await detailRes.json()
        setCourse(fullCourse)
        const [meRes, capabilityRes] = await Promise.all([
          fetch(`/api/booking/${resolvedParams.subdomain}/me`, {
            headers: storedClientAuthHeaders(resolvedParams.subdomain),
          }),
          fetch(
            `/api/booking/${resolvedParams.subdomain}/payment-capabilities?currency=${encodeURIComponent(String(fullCourse.currency || "usd"))}`,
            { cache: "no-store" }
          ),
        ])
        setClientSignedIn(meRes.ok)
        const capability = await capabilityRes.json().catch(() => ({}))
        setCustomerSavedMethodAvailable(
          capabilityRes.ok &&
            capability.customerSavedMethodCheckout === true
        )
      }
    } catch (err) {
      console.error("Failed to fetch course:", err)
    }
    setLoading(false)
  }

  async function enroll() {
    if (!course) return
    
    setEnrolling(true)
    try {
      setCheckoutError(null)
      if (course.pricingType === "ONE_TIME") {
        const storageKey = `vault_course_purchase_attempt:${resolvedParams.subdomain}:${course.slug}`
        let purchaseAttemptId = window.localStorage.getItem(storageKey)
        if (!purchaseAttemptId) {
          purchaseAttemptId = `vault_course_${window.crypto.randomUUID().replace(/-/g, "")}`
          window.localStorage.setItem(storageKey, purchaseAttemptId)
        }
        const res = await fetch(
          `/api/booking/${resolvedParams.subdomain}/vault/checkout`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              ...storedClientAuthHeaders(resolvedParams.subdomain),
            },
            body: JSON.stringify({
              kind: "COURSE",
              courseId: course.id,
              affiliateCode,
              purchaseAttemptId,
              checkoutPresentation: "EMBEDDED_WEB",
              customerSavedMethodConsent:
                clientSignedIn &&
                customerSavedMethodAvailable
                  ? {
                      accepted: true,
                      version:
                        PROVIDER_CUSTOMER_SAVED_METHOD_CONSENT_VERSION,
                    }
                  : undefined,
            }),
          }
        )
        const data = await res.json().catch(() => ({}))
        if (!res.ok) {
          throw new Error(data.error || "Paid course checkout is unavailable")
        }
        if (
          data.checkoutMode !== "PROVIDER_CHECKOUT" ||
          data.checkout?.purpose !== "VAULT_COURSE"
        ) {
          throw new Error("The studio did not return a supported course checkout")
        }
        if (data.checkout.presentation?.kind === "EMBEDDED_WEB") {
          setProviderCheckout(data.checkout as ProviderCheckoutEnvelope)
          setEnrolling(false)
          return
        }
        if (data.checkout.presentation?.kind !== "HOSTED_REDIRECT") {
          throw new Error("The studio did not return a supported course checkout")
        }
        const checkoutUrl = new URL(data.checkout.presentation.url)
        if (checkoutUrl.protocol !== "https:") {
          throw new Error("The provider checkout link is not secure")
        }
        window.location.assign(checkoutUrl.toString())
        return
      }
      if (course.pricingType !== "FREE") {
        throw new Error(
          "This course is available through a Vault subscription rather than an individual purchase."
        )
      }
      const res = await fetch(
        `/api/booking/${resolvedParams.subdomain}/vault/enrollments`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...storedClientAuthHeaders(resolvedParams.subdomain),
          },
          body: JSON.stringify({
            courseId: course.id,
            affiliateCode,
          }),
        }
      )

      if (res.ok) {
        const data = await res.json()
        setCourse((current) =>
          current
            ? { ...current, isEnrolled: true, enrollment: data.enrollment }
            : current
        )
      } else {
        const data = await res.json().catch(() => ({}))
        throw new Error(data.error || "Failed to enroll")
      }
    } catch (err) {
      console.error("Failed to enroll:", err)
      setCheckoutError(friendlyErrorMessage(err, "Failed to enroll"))
    }
    setEnrolling(false)
  }

  function formatDuration(seconds: number | null) {
    if (!seconds) return ""
    const mins = Math.floor(seconds / 60)
    return `${mins} min`
  }

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-violet-600" />
      </div>
    )
  }

  if (!course) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-center">
          <BookOpen className="h-12 w-12 mx-auto text-gray-300 mb-4" />
          <h2 className="text-xl font-semibold text-gray-900 mb-2">Course not found</h2>
          <Link href={`/${resolvedParams.subdomain}/vault`}>
            <Button variant="outline">
              <ArrowLeft className="h-4 w-4 mr-2" />
              Back to Vault
            </Button>
          </Link>
        </div>
      </div>
    )
  }

  const completedLessons = course.enrollment?.progress.filter(p => p.isCompleted).length || 0

  if (providerCheckout) {
    return (
      <div className="min-h-screen bg-gray-50 px-4 py-12">
        <Card className="mx-auto max-w-2xl border-0 shadow-sm">
          <CardContent className="p-6">
            <h1 className="mb-5 text-xl font-semibold text-gray-900">Complete your card payment</h1>
            {clientSignedIn && customerSavedMethodAvailable ? (
              <div className="mb-4">
                <CustomerSavedMethodConsent
                />
              </div>
            ) : null}
            <ProviderEmbeddedCheckout
              checkout={providerCheckout}
              onRestart={() => {
                window.localStorage.removeItem(
                  `vault_course_purchase_attempt:${resolvedParams.subdomain}:${resolvedParams.slug}`
                )
                setProviderCheckout(null)
                setCheckoutError(null)
              }}
              onCancel={() => {
                window.localStorage.removeItem(
                  `vault_course_purchase_attempt:${resolvedParams.subdomain}:${resolvedParams.slug}`
                )
                setProviderCheckout(null)
              }}
            />
          </CardContent>
        </Card>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-gray-50">
      {/* Hero Section */}
      <div className="bg-gradient-to-r from-violet-600 to-purple-600 text-white">
        <div className="max-w-7xl mx-auto px-4 py-8">
          <Link 
            href={`/${resolvedParams.subdomain}/vault`} 
            className="inline-flex items-center gap-2 text-white/80 hover:text-white mb-4"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to Vault
          </Link>
          
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
            {/* Course Info */}
            <div className="lg:col-span-2">
              <div className="flex items-center gap-2 mb-4">
                {course.category && (
                  <Badge className="bg-white/20 text-white">{course.category}</Badge>
                )}
                {course.difficulty && (
                  <Badge className="bg-white/20 text-white">{course.difficulty}</Badge>
                )}
              </div>
              
              <h1 className="text-3xl md:text-4xl font-bold mb-2">{course.title}</h1>
              {course.subtitle && (
                <p className="text-xl text-white/80 mb-4">{course.subtitle}</p>
              )}
              
              <div className="flex flex-wrap items-center gap-4 text-white/80 mb-6">
                <span className="flex items-center gap-1">
                  <Users className="h-4 w-4" />
                  {course.enrollmentCount} students
                </span>
                <span className="flex items-center gap-1">
                  <Play className="h-4 w-4" />
                  {course.totalLessons} lessons
                </span>
                {course.averageRating > 0 && (
                  <span className="flex items-center gap-1">
                    <Star className="h-4 w-4 fill-amber-400 text-amber-400" />
                    {course.averageRating.toFixed(1)}
                  </span>
                )}
                {course.hasCertificate && (
                  <span className="flex items-center gap-1">
                    <Award className="h-4 w-4" />
                    Certificate
                  </span>
                )}
              </div>
              
              {/* Instructors */}
              {course.instructors.length > 0 && (
                <div className="flex items-center gap-2">
                  <span className="text-white/60">By</span>
                  {course.instructors.map((inst, i) => (
                    <span key={i} className="font-medium">
                      {inst.teacher.user.firstName} {inst.teacher.user.lastName}
                      {i < course.instructors.length - 1 && ", "}
                    </span>
                  ))}
                </div>
              )}
            </div>
            
            {/* Enrollment Card */}
            <div className="lg:col-span-1">
              <Card className="border-0 shadow-lg">
                <CardContent className="p-6">
                  {course.thumbnailUrl && (
                    <Image
                      src={course.thumbnailUrl} 
                      alt={course.title}
                      width={800}
                      height={450}
                      className="w-full aspect-video object-cover rounded-lg mb-4"
                    />
                  )}
                  
                  {course.isEnrolled ? (
                    <div className="space-y-4">
                      <div className="p-3 bg-green-50 rounded-lg">
                        <div className="flex items-center gap-2 text-green-700 mb-2">
                          <CheckCircle className="h-5 w-5" />
                          <span className="font-medium">Enrolled</span>
                        </div>
                        <div className="h-2 bg-green-200 rounded-full overflow-hidden">
                          <div 
                            className="h-full bg-green-500 transition-all"
                            style={{ width: `${course.enrollment?.progressPercent || 0}%` }}
                          />
                        </div>
                        <p className="text-sm text-green-600 mt-1">
                          {completedLessons} of {course.totalLessons} lessons completed
                        </p>
                      </div>
                      <Button className="w-full bg-violet-600 hover:bg-violet-700">
                        Continue Learning
                      </Button>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      <div className="text-center">
                        {course.pricingType === "FREE" ? (
                          <div className="text-3xl font-bold text-green-600">Free</div>
                        ) : course.pricingType === "SUBSCRIPTION" ? (
                          <div>
                            <span className="text-3xl font-bold text-gray-900">
                              ${course.subscriptionPrice}
                            </span>
                            <span className="text-gray-500">/{course.subscriptionInterval}</span>
                          </div>
                        ) : (
                          <div className="text-3xl font-bold text-gray-900">${course.price}</div>
                        )}
                      </div>

                      {course.pricingType === "ONE_TIME" &&
                      clientSignedIn &&
                      customerSavedMethodAvailable ? (
                        <CustomerSavedMethodConsent
                        />
                      ) : null}
                      
                      <Button 
                        onClick={enroll}
                        disabled={
                          enrolling ||
                          (course.pricingType !== "FREE" &&
                            course.pricingType !== "ONE_TIME")
                        }
                        className="w-full bg-violet-600 hover:bg-violet-700"
                      >
                        {enrolling ? (
                          <Loader2 className="h-4 w-4 animate-spin mr-2" />
                        ) : null}
                        {course.pricingType === "FREE"
                          ? "Enroll for Free"
                          : course.pricingType === "ONE_TIME"
                            ? "Buy Securely"
                            : "Available with Subscription"}
                      </Button>

                      {checkoutError && (
                        <p className="text-xs text-center text-red-700">
                          {checkoutError}
                        </p>
                      )}
                      
                      {course.accessType === "LIFETIME" && (
                        <p className="text-xs text-center text-gray-500">
                          Lifetime access included
                        </p>
                      )}
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>
          </div>
        </div>
      </div>

      {/* Course Content */}
      <div className="max-w-7xl mx-auto px-4 py-8">
        <Tabs defaultValue="content" className="space-y-6">
          <TabsList className="bg-white border">
            <TabsTrigger value="content">
              <BookOpen className="h-4 w-4 mr-2" />
              Content
            </TabsTrigger>
            <TabsTrigger value="overview">
              <Play className="h-4 w-4 mr-2" />
              Overview
            </TabsTrigger>
            {course.hasCommunity && course.chatRoom?.isEnabled && (
              <TabsTrigger value="community">
                <MessageSquare className="h-4 w-4 mr-2" />
                Community
              </TabsTrigger>
            )}
            {course.reviews.length > 0 && (
              <TabsTrigger value="reviews">
                <Star className="h-4 w-4 mr-2" />
                Reviews ({course.reviews.length})
              </TabsTrigger>
            )}
          </TabsList>

          {/* Content Tab */}
          <TabsContent value="content">
            <Card className="border-0 shadow-sm">
              <CardContent className="p-6">
                <h3 className="font-semibold text-gray-900 mb-4">Course Content</h3>
                <p className="text-sm text-gray-500 mb-6">
                  {course.modules.length} modules • {course.totalLessons} lessons
                </p>
                
                <div className="space-y-4">
                  {course.modules.map((module, moduleIndex) => (
                    <div key={module.id} className="border rounded-lg overflow-hidden">
                      <div className="p-4 bg-gray-50">
                        <h4 className="font-medium text-gray-900">
                          Module {moduleIndex + 1}: {module.title}
                        </h4>
                        {module.description && (
                          <p className="text-sm text-gray-500 mt-1">{module.description}</p>
                        )}
                      </div>
                      
                      <div className="divide-y">
                        {module.lessons.map((lesson, lessonIndex) => {
                          const isCompleted = course.enrollment?.progress.some(
                            p => p.lessonId === lesson.id && p.isCompleted
                          )
                          const canAccess = course.isEnrolled || lesson.isPreview
                          
                          return (
                            <div 
                              key={lesson.id}
                              className={`p-4 flex items-center gap-4 ${canAccess ? "hover:bg-gray-50 cursor-pointer" : "opacity-60"}`}
                            >
                              <div className="w-8 h-8 flex items-center justify-center">
                                {isCompleted ? (
                                  <CheckCircle className="h-5 w-5 text-green-500" />
                                ) : canAccess ? (
                                  <Play className="h-5 w-5 text-violet-600" />
                                ) : (
                                  <Lock className="h-5 w-5 text-gray-400" />
                                )}
                              </div>
                              
                              <div className="flex-1">
                                <p className="font-medium text-gray-900">
                                  {lessonIndex + 1}. {lesson.title}
                                </p>
                                <div className="flex items-center gap-2 text-sm text-gray-500">
                                  <Badge variant="secondary" className="text-xs">
                                    {lesson.contentType}
                                  </Badge>
                                  {lesson.videoDuration && (
                                    <span className="flex items-center gap-1">
                                      <Clock className="h-3 w-3" />
                                      {formatDuration(lesson.videoDuration)}
                                    </span>
                                  )}
                                  {lesson.isPreview && (
                                    <Badge className="bg-green-100 text-green-700 text-xs">
                                      Preview
                                    </Badge>
                                  )}
                                </div>
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          {/* Overview Tab */}
          <TabsContent value="overview">
            <Card className="border-0 shadow-sm">
              <CardContent className="p-6">
                <h3 className="font-semibold text-gray-900 mb-4">About This Course</h3>
                <div className="prose prose-violet max-w-none">
                  <p className="text-gray-600 whitespace-pre-wrap">{course.description}</p>
                </div>
                
                {course.instructors.length > 0 && (
                  <div className="mt-8 pt-8 border-t">
                    <h4 className="font-semibold text-gray-900 mb-4">Instructors</h4>
                    <div className="space-y-4">
                      {course.instructors.map((inst, i) => (
                        <div key={i} className="flex items-center gap-4">
                          <div className="w-12 h-12 bg-violet-100 rounded-full flex items-center justify-center">
                            <span className="text-violet-700 font-medium">
                              {inst.teacher.user.firstName[0]}{inst.teacher.user.lastName[0]}
                            </span>
                          </div>
                          <div>
                            <p className="font-medium text-gray-900">
                              {inst.teacher.user.firstName} {inst.teacher.user.lastName}
                            </p>
                            <p className="text-sm text-gray-500 capitalize">{inst.role}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          {/* Community Tab */}
          {course.hasCommunity && course.chatRoom?.isEnabled && (
            <TabsContent value="community">
              {course.isEnrolled ? (
                <CourseChat courseId={course.id} courseName={course.title} />
              ) : (
                <Card className="border-0 shadow-sm">
                  <CardContent className="p-12 text-center">
                    <Lock className="h-12 w-12 mx-auto text-gray-300 mb-4" />
                    <h3 className="text-lg font-medium text-gray-900 mb-2">
                      Enroll to Join the Community
                    </h3>
                    <p className="text-gray-500 mb-4">
                      Get access to the course community chat where you can connect with instructors and fellow students.
                    </p>
                    {course.pricingType === "ONE_TIME" &&
                    clientSignedIn &&
                    customerSavedMethodAvailable ? (
                      <div className="mx-auto mb-4 max-w-xl text-left">
                        <CustomerSavedMethodConsent
                        />
                      </div>
                    ) : null}
                    <Button
                      onClick={enroll}
                      disabled={
                        enrolling ||
                        (course.pricingType !== "FREE" &&
                          course.pricingType !== "ONE_TIME")
                      }
                      className="bg-violet-600 hover:bg-violet-700"
                    >
                      {course.pricingType === "FREE"
                        ? "Enroll for Free"
                        : course.pricingType === "ONE_TIME"
                          ? "Buy Securely"
                          : "Available with Subscription"}
                    </Button>
                  </CardContent>
                </Card>
              )}
            </TabsContent>
          )}

          {/* Reviews Tab */}
          {course.reviews.length > 0 && (
            <TabsContent value="reviews">
              <Card className="border-0 shadow-sm">
                <CardContent className="p-6">
                  <h3 className="font-semibold text-gray-900 mb-4">Student Reviews</h3>
                  <div className="space-y-4">
                    {course.reviews.map(review => (
                      <div key={review.id} className="p-4 bg-gray-50 rounded-lg">
                        <div className="flex items-center gap-2 mb-2">
                          <div className="flex">
                            {[...Array(5)].map((_, i) => (
                              <Star 
                                key={i}
                                className={`h-4 w-4 ${i < review.rating ? "text-amber-400 fill-amber-400" : "text-gray-300"}`}
                              />
                            ))}
                          </div>
                          <span className="font-medium text-gray-900">
                            {review.client 
                              ? `${review.client.firstName} ${review.client.lastName}`
                              : review.teacher
                              ? `${review.teacher.user.firstName} ${review.teacher.user.lastName}`
                              : "Anonymous"
                            }
                          </span>
                        </div>
                        {review.title && (
                          <p className="font-medium text-gray-900 mb-1">{review.title}</p>
                        )}
                        {review.content && (
                          <p className="text-gray-600">{review.content}</p>
                        )}
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>
            </TabsContent>
          )}
        </Tabs>
      </div>
    </div>
  )
}




export default function VaultFolderPage({
  params,
}: {
  params: Promise<{ subdomain: string; slug: string }>
}) {
  const { subdomain, slug } = use(params)
  const searchParams = useSearchParams()
  const [studio, setStudio] = useState<{ name: string | null; primaryColor: string | null } | null>(null)

  useEffect(() => {
    let cancelled = false
    void fetch(`/api/booking/${subdomain}/data`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data) setStudio({ name: data.name ?? null, primaryColor: data.primaryColor ?? null })
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [subdomain])

  return (
    <VaultFolderView
      subdomain={subdomain}
      slug={slug}
      initialVideoId={searchParams.get("video")}
      primaryColor={studio?.primaryColor || "#111827"}
      studioName={studio?.name ?? null}
      renderLegacyCourse={(courseId) => <LegacyVaultCoursePage params={params} courseId={courseId} />}
    />
  )
}
