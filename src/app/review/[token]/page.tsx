"use client"

import { useEffect, useMemo, useState } from "react"
import { useParams } from "next/navigation"
import { CheckCircle2, Loader2, Star } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { cn } from "@/lib/utils"

type ReviewPayload = {
  status: string
  rating: number | null
  comment: string | null
  studio: {
    name: string
    primaryColor: string
    canvasColor: string
    surfaceColor: string
    textPrimary: string
    textMuted: string
    reviewAutoPublishMinRating: number
  }
  teacher: {
    name: string
  }
  classSession: {
    className: string
    locationName: string
    startTime: string
  }
}

const RATING_WORDS = ["", "Poor", "Fair", "Good", "Very good", "Excellent"]

function StatusCard({ title, message, review }: { title: string; message: string; review?: ReviewPayload | null }) {
  return (
    <div
      className="flex min-h-screen items-center justify-center px-4"
      style={{ backgroundColor: review?.studio.canvasColor || "#f9fafb" }}
    >
      <Card className="w-full max-w-xl border-0 shadow-sm" style={{ backgroundColor: review?.studio.surfaceColor || "#ffffff" }}>
        <CardContent className="space-y-3 p-8 text-center">
          {review ? (
            <CheckCircle2 className="mx-auto h-10 w-10" style={{ color: review.studio.primaryColor }} />
          ) : null}
          <h1 className="text-xl font-semibold text-gray-900">{title}</h1>
          <p className="text-sm text-gray-500">{message}</p>
          {review ? <p className="text-xs uppercase tracking-[0.18em] text-gray-400">{review.studio.name}</p> : null}
        </CardContent>
      </Card>
    </div>
  )
}

export default function ReviewRequestPage() {
  const params = useParams<{ token: string }>()
  const token = params?.token
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  // A link that can't be loaded replaces the page; a failed save keeps the form and shows why.
  const [loadError, setLoadError] = useState<string | null>(null)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [submitted, setSubmitted] = useState<{ published: boolean } | null>(null)
  const [review, setReview] = useState<ReviewPayload | null>(null)
  // No stars until the customer picks: one click on "Submit" must not send a 5-star review.
  const [rating, setRating] = useState(0)
  const [comment, setComment] = useState("")

  useEffect(() => {
    async function loadReview() {
      if (!token) return
      try {
        const res = await fetch(`/api/reviews/${token}`, { cache: "no-store" })
        const data = await res.json().catch(() => null)
        if (!res.ok) {
          setLoadError(data?.error || "We couldn't load this review request.")
          return
        }
        setReview(data)
      } catch (error) {
        console.error("Failed to load review request", error)
        setLoadError("We couldn't load this review request. Please check your connection and try again.")
      } finally {
        setLoading(false)
      }
    }

    void loadReview()
  }, [token])

  const reviewDateLabel = useMemo(() => {
    if (!review?.classSession.startTime) return ""
    return new Date(review.classSession.startTime).toLocaleString("en-IE", {
      weekday: "long",
      day: "numeric",
      month: "long",
      hour: "2-digit",
      minute: "2-digit",
    })
  }, [review?.classSession.startTime])

  async function handleSubmit() {
    if (!token || saving || submitted) return
    if (rating < 1) {
      setSubmitError("Choose a star rating first.")
      return
    }
    setSaving(true)
    setSubmitError(null)
    try {
      const res = await fetch(`/api/reviews/${token}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rating, comment }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) {
        setSubmitError(data?.error || "We couldn't save your review. Please try again.")
        return
      }
      setSubmitted({ published: Boolean(data?.autoPublished) })
    } catch (error) {
      console.error("Failed to submit review", error)
      setSubmitError("We couldn't save your review. Please check your connection and try again.")
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gray-50">
        <Loader2 className="h-8 w-8 animate-spin text-gray-400" />
      </div>
    )
  }

  if (!review) {
    return <StatusCard title="Review link unavailable" message={loadError || "This review request could not be found."} />
  }

  if (submitted) {
    return (
      <StatusCard
        review={review}
        title="Thank you for your review"
        message={`${review.studio.name} will pass your feedback on to ${review.teacher.name}.`}
      />
    )
  }

  if (review.status !== "REQUESTED") {
    return (
      <StatusCard
        review={review}
        title="You've already reviewed this class"
        message={`Thanks for your feedback about ${review.classSession.className} with ${review.teacher.name}.`}
      />
    )
  }

  const primaryColor = review.studio.primaryColor

  return (
    <div className="min-h-screen px-4 py-10" style={{ backgroundColor: review.studio.canvasColor || "#f9f9f9" }}>
      <div className="mx-auto max-w-2xl">
        <Card
          className="border-0 shadow-sm"
          style={{
            backgroundColor: review.studio.surfaceColor || "#ffffff",
            color: review.studio.textPrimary || "#111827",
          }}
        >
          <CardHeader className="space-y-3">
            <div
              className="inline-flex w-fit rounded-full px-3 py-1 text-xs font-semibold uppercase tracking-[0.18em]"
              style={{ backgroundColor: `${primaryColor}18`, color: primaryColor }}
            >
              {review.studio.name}
            </div>
            <CardTitle className="text-2xl">How was your class with {review.teacher.name}?</CardTitle>
            <CardDescription>
              {review.classSession.className} at {review.classSession.locationName}, {reviewDateLabel}.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            <div className="space-y-3">
              <p className="text-sm font-medium text-gray-900">Your rating</p>
              <div className="flex items-center gap-2" role="radiogroup" aria-label="Rating">
                {Array.from({ length: 5 }).map((_, index) => {
                  const value = index + 1
                  return (
                    <button
                      key={value}
                      type="button"
                      role="radio"
                      aria-checked={rating === value}
                      onClick={() => {
                        setRating(value)
                        setSubmitError(null)
                      }}
                      className="rounded-md transition-transform hover:scale-105 focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2"
                      aria-label={`${value} star${value === 1 ? "" : "s"}`}
                    >
                      <Star
                        className={cn("h-9 w-9", value <= rating ? "fill-current" : "text-gray-200")}
                        style={{ color: value <= rating ? primaryColor : undefined }}
                      />
                    </button>
                  )
                })}
                {rating > 0 ? <span className="ml-2 text-sm text-gray-500">{RATING_WORDS[rating]}</span> : null}
              </div>
            </div>

            <div className="space-y-3">
              <label htmlFor="review-comment" className="text-sm font-medium text-gray-900">
                Anything you&apos;d like to say? (optional)
              </label>
              <Textarea
                id="review-comment"
                value={comment}
                onChange={(event) => setComment(event.target.value)}
                placeholder="What stood out, what helped, or what could have been better."
                className="min-h-36"
                maxLength={2000}
              />
              <p className="text-xs text-gray-500">Your review goes to the studio. They may share it on the teacher&apos;s page.</p>
            </div>

            {submitError ? <p className="text-sm text-red-600" role="alert">{submitError}</p> : null}

            <Button
              onClick={() => void handleSubmit()}
              disabled={saving || rating < 1}
              className="w-full"
              style={{ backgroundColor: primaryColor }}
            >
              {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              Send review
            </Button>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
