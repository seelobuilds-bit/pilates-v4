"use client"

import { useEffect, useMemo, useState } from "react"
import { useParams } from "next/navigation"
import { Loader2, Star } from "lucide-react"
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

export default function ReviewRequestPage() {
  const params = useParams<{ token: string }>()
  const token = params?.token
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [submittedMessage, setSubmittedMessage] = useState<string | null>(null)
  const [review, setReview] = useState<ReviewPayload | null>(null)
  const [rating, setRating] = useState<number>(5)
  const [comment, setComment] = useState("")

  useEffect(() => {
    async function loadReview() {
      if (!token) return
      try {
        const res = await fetch(`/api/reviews/${token}`)
        const data = await res.json().catch(() => null)
        if (!res.ok) {
          setError(data?.error || "We couldn't load this review request.")
          return
        }
        setReview(data)
        setRating(data.rating ?? 5)
        setComment(data.comment ?? "")
        if (data.status !== "REQUESTED") {
          setSubmittedMessage(data.status === "APPROVED"
            ? "Thanks. Your review is now live on the teacher profile."
            : data.status === "SUBMITTED"
              ? "Thanks. Your review has been submitted and is waiting for studio approval."
              : "Thanks. Your review has already been submitted.")
        }
      } catch (loadError) {
        console.error("Failed to load review request", loadError)
        setError("We couldn't load this review request.")
      } finally {
        setLoading(false)
      }
    }

    loadReview()
  }, [token])

  const reviewDateLabel = useMemo(() => {
    if (!review?.classSession.startTime) return ""
    return new Date(review.classSession.startTime).toLocaleString()
  }, [review?.classSession.startTime])

  async function handleSubmit() {
    if (!token || saving || review?.status !== "REQUESTED") return
    setSaving(true)
    setError(null)
    try {
      const res = await fetch(`/api/reviews/${token}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rating, comment }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) {
        setError(data?.error || "We couldn't save your review.")
        return
      }
      setSubmittedMessage(
        data?.autoPublished
          ? "Thanks. Your review is now live on the teacher profile."
          : "Thanks. Your review has been submitted and is waiting for studio approval."
      )
      setReview((current) => current ? { ...current, status: data.review.status } : current)
    } catch (submitError) {
      console.error("Failed to submit review", submitError)
      setError("We couldn't save your review.")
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

  if (!review || error) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gray-50 px-4">
        <Card className="w-full max-w-xl border-0 shadow-sm">
          <CardContent className="p-8 text-center">
            <h1 className="text-xl font-semibold text-gray-900">Review link unavailable</h1>
            <p className="mt-2 text-sm text-gray-500">{error || "This review request could not be found."}</p>
          </CardContent>
        </Card>
      </div>
    )
  }

  return (
    <div
      className="min-h-screen px-4 py-10"
      style={{ backgroundColor: review.studio.canvasColor || "#f9f9f9" }}
    >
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
              style={{
                backgroundColor: `${review.studio.primaryColor}18`,
                color: review.studio.primaryColor,
              }}
            >
              {review.studio.name}
            </div>
            <CardTitle className="text-2xl">Leave a class review</CardTitle>
            <CardDescription>
              Share feedback for {review.teacher.name} after {review.classSession.className} at{" "}
              {review.classSession.locationName} on {reviewDateLabel}.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            <div className="space-y-3">
              <p className="text-sm font-medium text-gray-900">How was your experience?</p>
              <div className="flex items-center gap-2">
                {Array.from({ length: 5 }).map((_, index) => {
                  const value = index + 1
                  return (
                    <button
                      key={value}
                      type="button"
                      onClick={() => setRating(value)}
                      disabled={saving || review.status !== "REQUESTED"}
                      aria-pressed={value === rating}
                      className="transition-transform hover:scale-105"
                      aria-label={`Rate ${value} stars`}
                    >
                      <Star
                        className={cn(
                          "h-8 w-8",
                          value <= rating ? "fill-current" : "text-gray-200"
                        )}
                        style={{ color: value <= rating ? review.studio.primaryColor : undefined }}
                      />
                    </button>
                  )
                })}
              </div>
            </div>

            <div className="space-y-3">
              <label htmlFor="review-comment" className="text-sm font-medium text-gray-900">Optional comment</label>
              <Textarea
                id="review-comment"
                disabled={saving || review.status !== "REQUESTED"}
                value={comment}
                onChange={(event) => setComment(event.target.value)}
                placeholder="Tell us what stood out, what helped, or what could have been better."
                className="min-h-36"
              />
              <p className="text-xs text-gray-500">
                Reviews at {review.studio.reviewAutoPublishMinRating}+ stars publish automatically. Lower ratings stay private until the studio approves them.
              </p>
            </div>

            {submittedMessage ? (
              <div
                role="status"
                className="rounded-xl border px-4 py-3 text-sm"
                style={{
                  borderColor: `${review.studio.primaryColor}33`,
                  backgroundColor: `${review.studio.primaryColor}12`,
                  color: review.studio.textPrimary,
                }}
              >
                {submittedMessage}
              </div>
            ) : null}

            {error ? <p className="text-sm text-red-600">{error}</p> : null}

            <Button
              onClick={handleSubmit}
              disabled={saving || review.status !== "REQUESTED"}
              className="w-full"
              style={{
                backgroundColor: review.studio.primaryColor,
              }}
            >
              {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              {review.status === "REQUESTED" ? "Submit review" : "Review submitted"}
            </Button>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
