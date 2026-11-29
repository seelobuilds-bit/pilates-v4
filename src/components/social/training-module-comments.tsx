"use client"

import { useEffect, useState } from "react"
import { Loader2, MessageSquare, Send } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { formatLocalDateTime } from "@/lib/date-locale"

type TrainingComment = {
  id: string
  content: string
  authorName: string
  authorRole: string
  createdAt: string
}

export function TrainingModuleComments({ moduleId }: { moduleId: string }) {
  const [comments, setComments] = useState<TrainingComment[]>([])
  const [content, setContent] = useState("")
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    async function fetchComments() {
      try {
        const res = await fetch(`/api/social-media/training/modules/${moduleId}/comments`)
        if (!res.ok) return
        const data = await res.json()
        setComments(Array.isArray(data.comments) ? data.comments : [])
      } catch (error) {
        console.error("Failed to fetch module comments:", error)
      } finally {
        setLoading(false)
      }
    }

    fetchComments()
  }, [moduleId])

  async function handleSubmit() {
    if (!content.trim()) return
    try {
      setSaving(true)
      const res = await fetch(`/api/social-media/training/modules/${moduleId}/comments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content }),
      })
      if (!res.ok) return
      const data = await res.json()
      setComments((prev) => [...prev, data.comment])
      setContent("")
    } catch (error) {
      console.error("Failed to save module comment:", error)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="rounded-2xl border border-gray-200 bg-gray-50 p-4">
      <div className="mb-4 flex items-center gap-2">
        <MessageSquare className="h-4 w-4 text-gray-400" />
        <div>
          <h3 className="font-semibold text-gray-900">Module Comments</h3>
          <p className="text-xs text-gray-500">Private to your studio team for this module.</p>
        </div>
      </div>

      <div className="mb-4 space-y-3">
        {loading ? (
          <div className="flex items-center gap-2 text-sm text-gray-500">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading comments
          </div>
        ) : comments.length > 0 ? (
          comments.map((comment) => (
            <div key={comment.id} className="rounded-xl bg-white p-3 shadow-sm">
              <div className="mb-1 flex flex-wrap items-center gap-2 text-xs text-gray-500">
                <span className="font-medium text-gray-900">{comment.authorName}</span>
                <span>{comment.authorRole}</span>
                <span>•</span>
                <span>{formatLocalDateTime(new Date(comment.createdAt))}</span>
              </div>
              <p className="text-sm text-gray-700">{comment.content}</p>
            </div>
          ))
        ) : (
          <div className="rounded-xl border border-dashed border-gray-300 bg-white p-4 text-sm text-gray-500">
            No comments yet. Drop in questions, notes, or practical takeaways from this module.
          </div>
        )}
      </div>

      <div className="space-y-3">
        <Textarea
          value={content}
          onChange={(event) => setContent(event.target.value)}
          placeholder="Ask a question, add a note for the team, or share how you're applying this."
          className="min-h-28 bg-white"
        />
        <div className="flex justify-end">
          <Button
            onClick={handleSubmit}
            disabled={saving || !content.trim()}
            className="text-white transition-opacity hover:opacity-90"
            style={{ backgroundColor: "var(--studio-600, #e3120b)" }}
          >
            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}
            Post comment
          </Button>
        </div>
      </div>
    </div>
  )
}
