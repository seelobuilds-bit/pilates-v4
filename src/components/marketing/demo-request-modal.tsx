"use client"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { ArrowRight, Check, Loader2, X } from "lucide-react"

type DemoRequestModalProps = {
  open: boolean
  submitted: boolean
  loading: boolean
  fieldPrefix?: string
  referralSource?: string
  variant?: "default" | "dark" | "blackHeader"
  onClose: () => void
  onSubmit: (event: React.FormEvent<HTMLFormElement>, referralSource: string) => Promise<void> | void
}

export default function DemoRequestModal({
  open,
  submitted,
  loading,
  fieldPrefix = "demo",
  referralSource = "website",
  variant = "default",
  onClose,
  onSubmit,
}: DemoRequestModalProps) {
  if (!open) return null

  const isDark = variant === "dark"
  const isBlackHeader = variant === "blackHeader"

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />

      <div
        className={`relative w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl shadow-2xl ${isDark ? "bg-[#0f0f0f] text-white border border-white/10" : "bg-white"}`}
        role="dialog"
        aria-modal="true"
        aria-label="Book demo request form"
      >
        <button
          className={`absolute top-4 right-4 z-10 p-1 transition-colors ${(isDark || isBlackHeader) ? "text-white/55 hover:text-white/85" : "text-gray-400 hover:text-gray-600"}`}
          onClick={onClose}
        >
          <X className="w-5 h-5" />
        </button>

        {!submitted ? (
          <>
            <div className={isDark || isBlackHeader ? "border-b border-white/10 bg-[#111111] px-6 py-8 text-white" : "bg-gradient-to-r from-[#e3120b] to-[#b10e08] px-6 py-8 text-white"}>
              <h3 className="text-2xl font-bold mb-2">Book Your Demo</h3>
              <p className={isDark || isBlackHeader ? "text-white/70" : "text-white/80"}>See how CURRENT can transform your studio in a free 30-minute call.</p>
            </div>

            <form onSubmit={(event) => onSubmit(event, referralSource)} className="p-6 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label className={isDark ? "text-white/80" : ""} htmlFor={`${fieldPrefix}-first-name`}>First Name</Label>
                  <Input className={isDark ? "border-white/10 bg-white/5 text-white placeholder:text-white/35" : ""} id={`${fieldPrefix}-first-name`} name="firstName" required placeholder="Sarah" />
                </div>
                <div className="space-y-2">
                  <Label className={isDark ? "text-white/80" : ""} htmlFor={`${fieldPrefix}-last-name`}>Last Name</Label>
                  <Input className={isDark ? "border-white/10 bg-white/5 text-white placeholder:text-white/35" : ""} id={`${fieldPrefix}-last-name`} name="lastName" required placeholder="Chen" />
                </div>
              </div>

              <div className="space-y-2">
                <Label className={isDark ? "text-white/80" : ""} htmlFor={`${fieldPrefix}-email`}>Work Email</Label>
                <Input className={isDark ? "border-white/10 bg-white/5 text-white placeholder:text-white/35" : ""} id={`${fieldPrefix}-email`} name="email" type="email" required placeholder="sarah@yourstudio.com" />
              </div>

              <div className="space-y-2">
                <Label className={isDark ? "text-white/80" : ""} htmlFor={`${fieldPrefix}-studio`}>Studio Name</Label>
                <Input className={isDark ? "border-white/10 bg-white/5 text-white placeholder:text-white/35" : ""} id={`${fieldPrefix}-studio`} name="studioName" required placeholder="Align Pilates" />
              </div>

              <div className="space-y-2">
                <Label className={isDark ? "text-white/80" : ""} htmlFor={`${fieldPrefix}-message`}>What&apos;s your biggest challenge right now? (Optional)</Label>
                <Textarea
                  className={isDark ? "border-white/10 bg-white/5 text-white placeholder:text-white/35" : ""}
                  id={`${fieldPrefix}-message`}
                  name="message"
                  placeholder="Managing schedules, retaining clients, too much admin..."
                  rows={3}
                />
              </div>

              <Button
                type="submit"
                className={`motion-shine w-full h-12 text-lg ${isDark ? "bg-[#e3120b] hover:bg-[#b10e08] text-white" : isBlackHeader ? "bg-[#111111] hover:bg-[#0a0a0a] text-white" : "bg-gradient-to-r from-[#e3120b] to-[#b10e08] hover:from-[#d4100a] hover:to-[#9f0d07]"}`}
                disabled={loading}
              >
                {loading ? (
                  <>
                    <Loader2 className="w-5 h-5 mr-2 animate-spin" />
                    Submitting...
                  </>
                ) : (
                  <>
                    Request Demo
                    <ArrowRight className="w-5 h-5 ml-2" />
                  </>
                )}
              </Button>

              <p className={`text-center text-xs ${isDark ? "text-white/45" : "text-gray-500"}`}>We&apos;ll reach out within 24 hours to schedule your call.</p>
            </form>
          </>
        ) : (
          <div className="p-8 text-center">
            <div className={`mx-auto mb-6 flex h-16 w-16 items-center justify-center rounded-full ${isDark ? "bg-white/10" : "bg-emerald-100"}`}>
              <Check className={`h-8 w-8 ${isDark ? "text-white" : "text-emerald-600"}`} />
            </div>
            <h3 className={`mb-2 text-2xl font-bold ${isDark ? "text-white" : "text-gray-900"}`}>You&apos;re all set!</h3>
            <p className={`mb-6 ${isDark ? "text-white/70" : "text-gray-600"}`}>
              Thanks for your interest in CURRENT. We&apos;ll reach out within 24 hours to schedule your personalized demo.
            </p>
            <Button className={isDark ? "motion-shine bg-[#e3120b] hover:bg-[#b10e08] text-white" : "motion-shine bg-gradient-to-r from-[#e3120b] to-[#b10e08] hover:from-[#d4100a] hover:to-[#9f0d07]"} onClick={onClose}>
              Close
            </Button>
          </div>
        )}
      </div>
    </div>
  )
}
