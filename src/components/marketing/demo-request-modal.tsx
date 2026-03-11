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
  variant?: "default" | "dark"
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

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />

      <div
        className={`relative w-full max-w-[38rem] max-h-[90vh] overflow-y-auto rounded-[1.75rem] shadow-2xl ${isDark ? "bg-[#0f0f0f] text-white border border-white/10" : "bg-white"}`}
        role="dialog"
        aria-modal="true"
        aria-label="Book demo request form"
      >
        <button
          className={`absolute top-4 right-4 z-10 p-1 transition-colors ${isDark ? "text-white/55 hover:text-white/85" : "text-gray-400 hover:text-gray-600"}`}
          onClick={onClose}
        >
          <X className="w-5 h-5" />
        </button>

        {!submitted ? (
          <>
            <div className={isDark ? "border-b border-white/10 bg-[#111111] px-6 py-8 text-white" : "rounded-t-[1.75rem] border-b border-white/10 bg-[#0d0d0d] px-8 py-8 text-white"}>
              <h3
                className={`mb-3 ${isDark ? "text-2xl font-bold" : "text-[2.15rem] leading-none font-normal"}`}
                style={!isDark ? { fontFamily: "var(--font-live-home-display), serif", fontStyle: "italic" } : undefined}
              >
                Book Your Demo
              </h3>
              <p className={isDark ? "text-white/70" : "max-w-[24rem] text-[1.05rem] font-medium leading-[1.45] text-white"}>
                See how CURRENT can transform your studio in a free 30-minute call.
              </p>
            </div>

            <form onSubmit={(event) => onSubmit(event, referralSource)} className={isDark ? "p-6 space-y-4" : "space-y-5 px-8 py-8"}>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label className={isDark ? "text-white/80" : "text-[0.95rem] font-semibold text-[#111111]"} htmlFor={`${fieldPrefix}-first-name`}>First Name</Label>
                  <Input className={isDark ? "border-white/10 bg-white/5 text-white placeholder:text-white/35" : "h-12 rounded-xl border-[#d9d9d9] bg-white text-[#111111] placeholder:text-[#8a8a8a]"} id={`${fieldPrefix}-first-name`} name="firstName" required placeholder="Sarah" />
                </div>
                <div className="space-y-2">
                  <Label className={isDark ? "text-white/80" : "text-[0.95rem] font-semibold text-[#111111]"} htmlFor={`${fieldPrefix}-last-name`}>Last Name</Label>
                  <Input className={isDark ? "border-white/10 bg-white/5 text-white placeholder:text-white/35" : "h-12 rounded-xl border-[#d9d9d9] bg-white text-[#111111] placeholder:text-[#8a8a8a]"} id={`${fieldPrefix}-last-name`} name="lastName" required placeholder="Chen" />
                </div>
              </div>

              <div className="space-y-2">
                <Label className={isDark ? "text-white/80" : "text-[0.95rem] font-semibold text-[#111111]"} htmlFor={`${fieldPrefix}-email`}>Work Email</Label>
                <Input className={isDark ? "border-white/10 bg-white/5 text-white placeholder:text-white/35" : "h-12 rounded-xl border-[#d9d9d9] bg-white text-[#111111] placeholder:text-[#8a8a8a]"} id={`${fieldPrefix}-email`} name="email" type="email" required placeholder="sarah@yourstudio.com" />
              </div>

              <div className="space-y-2">
                <Label className={isDark ? "text-white/80" : "text-[0.95rem] font-semibold text-[#111111]"} htmlFor={`${fieldPrefix}-studio`}>Studio Name</Label>
                <Input className={isDark ? "border-white/10 bg-white/5 text-white placeholder:text-white/35" : "h-12 rounded-xl border-[#d9d9d9] bg-white text-[#111111] placeholder:text-[#8a8a8a]"} id={`${fieldPrefix}-studio`} name="studioName" required placeholder="Align Pilates" />
              </div>

              <div className="space-y-2">
                <Label className={isDark ? "text-white/80" : "text-[0.95rem] font-semibold text-[#111111]"} htmlFor={`${fieldPrefix}-message`}>What&apos;s your biggest challenge right now? (Optional)</Label>
                <Textarea
                  className={isDark ? "border-white/10 bg-white/5 text-white placeholder:text-white/35" : "min-h-[5.9rem] rounded-xl border-[#d9d9d9] bg-white text-[#111111] placeholder:text-[#8a8a8a]"}
                  id={`${fieldPrefix}-message`}
                  name="message"
                  placeholder="Managing schedules, retaining clients, too much admin..."
                  rows={3}
                />
              </div>

              <Button
                type="submit"
                className={`motion-shine w-full h-14 text-lg ${isDark ? "bg-[#e3120b] hover:bg-[#b10e08] text-white" : "rounded-xl bg-[#0d0d0d] text-white hover:bg-[#111111]"}`}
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

              <p className={`text-center text-xs ${isDark ? "text-white/45" : "text-[#8a8a8a]"}`}>We&apos;ll reach out within 24 hours to schedule your call.</p>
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
            <Button className={isDark ? "motion-shine bg-[#e3120b] hover:bg-[#b10e08] text-white" : "motion-shine bg-gradient-to-r from-pink-500 to-violet-600"} onClick={onClose}>
              Close
            </Button>
          </div>
        )}
      </div>
    </div>
  )
}
