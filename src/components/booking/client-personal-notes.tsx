"use client"

import { useId, useState } from "react"
import { Edit, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { CLIENT_PERSONAL_NOTE_MAX_LENGTH, type ClientPersonalNotes as Notes } from "@/lib/client-personal-notes"
import { friendlyErrorMessage } from "@/lib/plain-words"

const fields = [
  { key: "classNotes", label: "Notes for Teachers", placeholder: "Your experience, goals, or anything you want teachers to know" },
  { key: "healthIssues", label: "Health Issues", placeholder: "Injuries, health conditions, or anything teachers should be aware of" },
] as const

export function ClientPersonalNotes({ subdomain, notes, authHeaders, primaryColor, onSaved }: {
  subdomain: string
  notes: Partial<Notes>
  authHeaders: () => Record<string, string>
  primaryColor: string
  onSaved: (notes: Notes) => void
}) {
  const id = useId()
  const [editing, setEditing] = useState<keyof Notes | null>(null)
  const [draft, setDraft] = useState("")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)

  async function save() {
    if (!editing || saving) return
    setSaving(true)
    setError(null)
    try {
      const response = await fetch(`/api/booking/${subdomain}/profile`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ [editing]: draft }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || "Could not save your notes. Please try again.")
      onSaved({ healthIssues: result.healthIssues, classNotes: result.classNotes })
      setEditing(null)
      setSaved(true)
    } catch (error) {
      setError(friendlyErrorMessage(error, "Could not save your notes. Please try again."))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card className="border-0 shadow-sm">
      <CardHeader className="pb-3">
        <CardTitle className="text-lg">Your notes</CardTitle>
        <p className="text-sm text-gray-500">These notes are visible to your studio and teachers before class. You can update or remove them anytime.</p>
      </CardHeader>
      <CardContent className="space-y-4">
        {fields.map(({ key, label, placeholder }) => (
          <div key={key} className="space-y-2 rounded-lg bg-gray-50 p-3">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor={`${id}-${key}`}>{label}</Label>
              {editing !== key && (
                <Button variant="ghost" size="sm" disabled={editing !== null} aria-label={`Edit ${label}`} onClick={() => {
                  setEditing(key)
                  setDraft(notes[key] || "")
                  setError(null)
                  setSaved(false)
                }}>
                  <Edit className="mr-2 h-4 w-4" />Edit
                </Button>
              )}
            </div>
            {editing === key ? (
              <>
                <Textarea id={`${id}-${key}`} value={draft} onChange={event => setDraft(event.target.value)} maxLength={CLIENT_PERSONAL_NOTE_MAX_LENGTH} rows={4} placeholder={placeholder} disabled={saving} autoFocus />
                <div className="flex gap-2">
                  <Button onClick={() => void save()} disabled={saving} style={{ backgroundColor: primaryColor }}>
                    {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save
                  </Button>
                  <Button variant="outline" disabled={saving} onClick={() => { setEditing(null); setError(null) }}>Cancel</Button>
                </div>
              </>
            ) : <p className="whitespace-pre-wrap break-words text-sm text-gray-700">{notes[key] || "Not provided"}</p>}
          </div>
        ))}
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        {saved && <p role="status" className="text-sm text-green-700">Notes saved.</p>}
      </CardContent>
    </Card>
  )
}
