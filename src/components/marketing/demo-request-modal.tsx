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
  onClose: () => void
  onSubmit: (event: React.FormEvent<HTMLFormElement>, referralSource: string) => Promise<void> | void
}

export default function DemoRequestModal({
  open,
  submitted,
  loading,
  fieldPrefix = "demo",
  referralSource = "website",
  onClose,
  onSubmit,
}: DemoRequestModalProps) {
  if (!open) return null

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />

      <div
        className="relative bg-white rounded-2xl shadow-2xl w-full max-w-md max-h-[90vh] overflow-y-auto"
        role="dialog"
        aria-modal="true"
        aria-label="Book demo request form"
      >
        <button className="absolute top-4 right-4 p-1 text-gray-400 hover:text-gray-600 transition-colors z-10" onClick={onClose}>
          <X className="w-5 h-5" />
        </button>

        {!submitted ? (
          <>
            <div className="bg-gradient-to-r from-pink-500 to-violet-600 px-6 py-8 text-white">
              <h3 className="text-2xl font-bold mb-2">Book Your Demo</h3>
              <p className="text-white/80">See how CURRENT can transform your studio in a free 30-minute call.</p>
            </div>

            <form onSubmit={(event) => onSubmit(event, referralSource)} className="p-6 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor={`${fieldPrefix}-first-name`}>First Name</Label>
                  <Input id={`${fieldPrefix}-first-name`} name="firstName" required placeholder="Sarah" />
                </div>
                <div className="space-y-2">
                  <Label htmlFor={`${fieldPrefix}-last-name`}>Last Name</Label>
                  <Input id={`${fieldPrefix}-last-name`} name="lastName" required placeholder="Chen" />
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor={`${fieldPrefix}-email`}>Work Email</Label>
                <Input id={`${fieldPrefix}-email`} name="email" type="email" required placeholder="sarah@yourstudio.com" />
              </div>

              <div className="space-y-2">
                <Label htmlFor={`${fieldPrefix}-studio`}>Studio Name</Label>
                <Input id={`${fieldPrefix}-studio`} name="studioName" required placeholder="Align Pilates" />
              </div>

              <div className="space-y-2">
                <Label htmlFor={`${fieldPrefix}-message`}>What&apos;s your biggest challenge right now? (Optional)</Label>
                <Textarea
                  id={`${fieldPrefix}-message`}
                  name="message"
                  placeholder="Managing schedules, retaining clients, too much admin..."
                  rows={3}
                />
              </div>

              <Button
                type="submit"
                className="motion-shine w-full bg-gradient-to-r from-pink-500 to-violet-600 hover:from-pink-600 hover:to-violet-700 h-12 text-lg"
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

              <p className="text-xs text-gray-500 text-center">We&apos;ll reach out within 24 hours to schedule your call.</p>
            </form>
          </>
        ) : (
          <div className="p-8 text-center">
            <div className="w-16 h-16 bg-emerald-100 rounded-full flex items-center justify-center mx-auto mb-6">
              <Check className="w-8 h-8 text-emerald-600" />
            </div>
            <h3 className="text-2xl font-bold text-gray-900 mb-2">You&apos;re all set!</h3>
            <p className="text-gray-600 mb-6">
              Thanks for your interest in CURRENT. We&apos;ll reach out within 24 hours to schedule your personalized demo.
            </p>
            <Button className="motion-shine bg-gradient-to-r from-pink-500 to-violet-600" onClick={onClose}>
              Close
            </Button>
          </div>
        )}
      </div>
    </div>
  )
}
