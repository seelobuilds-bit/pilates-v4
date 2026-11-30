"use client"

import { useEffect, useMemo, useState } from "react"
import { Headphones, Loader2, Send } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { formatLocalDateTime } from "@/lib/date-locale"

type SupportConversation = {
  id: string
  subject: string
  status: string
  category?: string | null
  lastMessageAt: string
}

export function GrowthAcademySupportPanel() {
  const [subject, setSubject] = useState("Growth Academy question")
  const [message, setMessage] = useState("")
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [conversations, setConversations] = useState<SupportConversation[]>([])

  useEffect(() => {
    async function fetchConversations() {
      try {
        const res = await fetch("/api/support/conversations")
        if (!res.ok) return
        const data = await res.json()
        setConversations(Array.isArray(data.conversations) ? data.conversations : [])
      } catch (error) {
        console.error("Failed to load support conversations:", error)
      } finally {
        setLoading(false)
      }
    }

    fetchConversations()
  }, [])

  const growthAcademyConversations = useMemo(
    () => conversations.filter((conversation) => conversation.category === "growth_academy").slice(0, 5),
    [conversations]
  )

  async function handleSubmit() {
    if (!subject.trim() || !message.trim()) return
    try {
      setSaving(true)
      const res = await fetch("/api/support/conversations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          subject,
          message,
          category: "growth_academy",
        }),
      })
      if (!res.ok) return
      const data = await res.json()
      setConversations((prev) => [data.conversation, ...prev])
      setMessage("")
    } catch (error) {
      console.error("Failed to create support conversation:", error)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card className="border-0 shadow-sm">
      <CardContent className="p-6">
        <div className="mb-4 flex items-center gap-2">
          <Headphones className="h-5 w-5 text-gray-400" />
          <div>
            <h3 className="font-semibold text-gray-900">Ask Current</h3>
            <p className="text-sm text-gray-500">
              Private messages to the Current team for module questions, growth feedback, or anything you want help with directly.
            </p>
          </div>
        </div>

        <div className="grid gap-6 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)]">
          <div className="space-y-3">
            <Input value={subject} onChange={(event) => setSubject(event.target.value)} placeholder="Subject" />
            <Textarea
              value={message}
              onChange={(event) => setMessage(event.target.value)}
              placeholder="Ask your question, tell us which module you're on, or describe what kind of growth support you need."
              className="min-h-32"
            />
            <div className="flex justify-end">
                <Button
                  onClick={handleSubmit}
                  disabled={saving || !subject.trim() || !message.trim()}
                  className="text-white transition-opacity hover:opacity-90"
                  style={{ backgroundColor: "var(--studio-600, #e3120b)" }}
                >
                  {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}
                  Send to Current
                </Button>
            </div>
          </div>

          <div className="space-y-3">
            <h4 className="text-sm font-semibold text-gray-900">Recent Private Threads</h4>
            {loading ? (
              <div className="flex items-center gap-2 text-sm text-gray-500">
                <Loader2 className="h-4 w-4 animate-spin" />
                Loading threads
              </div>
            ) : growthAcademyConversations.length > 0 ? (
              growthAcademyConversations.map((conversation) => (
                <div key={conversation.id} className="rounded-xl border border-gray-200 bg-gray-50 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-medium text-gray-900">{conversation.subject}</p>
                    <span className="text-xs uppercase tracking-wide text-gray-500">{conversation.status}</span>
                  </div>
                  <p className="mt-1 text-xs text-gray-500">
                    Updated {formatLocalDateTime(new Date(conversation.lastMessageAt))}
                  </p>
                </div>
              ))
            ) : (
              <div className="rounded-xl border border-dashed border-gray-300 p-4 text-sm text-gray-500">
                No Growth Academy conversations yet.
              </div>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  )
}
