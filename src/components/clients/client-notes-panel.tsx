"use client"

import { useEffect, useMemo, useState } from "react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Loader2, MessageSquare, PencilLine, Save, X } from "lucide-react"

export type ClientNoteRecord = {
  id: string
  content: string
  authorName: string
  authorRole: string
  createdAt: string
  updatedAt: string
  editedAt?: string | null
  editedByName?: string | null
}

function formatNoteTimestamp(value: string) {
  const date = new Date(value)
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date)
}

function formatRoleLabel(role: string) {
  return role
    .toLowerCase()
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ")
}

export function ClientNotesPanel({
  endpointBase,
  notes,
  legacyStaffNotes,
  title = "Internal Team Notes",
  placeholder = "Add an internal note for your team",
  idPrefix,
}: {
  endpointBase: string
  notes: ClientNoteRecord[]
  legacyStaffNotes?: string | null
  title?: string
  placeholder?: string
  idPrefix?: string
}) {
  const [items, setItems] = useState<ClientNoteRecord[]>(notes)
  const [newNote, setNewNote] = useState("")
  const [submitting, setSubmitting] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editingContent, setEditingContent] = useState("")
  const [savingEdit, setSavingEdit] = useState(false)

  useEffect(() => {
    setItems(notes)
  }, [notes])

  const hasLegacyNote = useMemo(() => Boolean(legacyStaffNotes?.trim()), [legacyStaffNotes])
  const fieldId = useMemo(
    () => (idPrefix || endpointBase).replace(/[^a-zA-Z0-9_-]/g, "-"),
    [endpointBase, idPrefix]
  )

  async function handleCreateNote() {
    const content = newNote.trim()
    if (!content) return

    setSubmitting(true)
    try {
      const response = await fetch(`${endpointBase}/notes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content }),
      })

      if (!response.ok) {
        throw new Error("Failed to save note")
      }

      const note = (await response.json()) as ClientNoteRecord
      setItems((current) => [note, ...current])
      setNewNote("")
    } catch (error) {
      console.error("Failed to create note:", error)
    } finally {
      setSubmitting(false)
    }
  }

  async function handleSaveEdit() {
    if (!editingId) return
    const content = editingContent.trim()
    if (!content) return

    setSavingEdit(true)
    try {
      const response = await fetch(`${endpointBase}/notes/${editingId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content }),
      })

      if (!response.ok) {
        throw new Error("Failed to update note")
      }

      const updatedNote = (await response.json()) as ClientNoteRecord
      setItems((current) => current.map((note) => (note.id === updatedNote.id ? updatedNote : note)))
      setEditingId(null)
      setEditingContent("")
    } catch (error) {
      console.error("Failed to update note:", error)
    } finally {
      setSavingEdit(false)
    }
  }

  return (
    <Card className="border-0 shadow-sm">
      <CardHeader className="pb-3">
        <CardTitle className="text-sm flex items-center gap-2">
          <MessageSquare className="h-4 w-4" />
          {title}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor={`${fieldId}-new-note`} className="text-xs text-gray-500">
            Add note
          </Label>
          <Textarea
            id={`${fieldId}-new-note`}
            value={newNote}
            onChange={(event) => setNewNote(event.target.value)}
            placeholder={placeholder}
            rows={3}
          />
          <div className="flex justify-end">
            <Button
              size="sm"
              className="bg-violet-600 hover:bg-violet-700"
              onClick={() => void handleCreateNote()}
              disabled={submitting || newNote.trim().length === 0}
            >
              {submitting ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Saving
                </>
              ) : (
                "Add Note"
              )}
            </Button>
          </div>
        </div>

        {hasLegacyNote && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-4">
            <div className="flex items-center gap-2">
              <Badge variant="secondary" className="bg-amber-100 text-amber-700">
                Legacy note
              </Badge>
            </div>
            <p className="mt-3 whitespace-pre-wrap text-sm text-amber-900">{legacyStaffNotes}</p>
          </div>
        )}

        {items.length > 0 ? (
          <div className="space-y-3">
            {items.map((note) => {
              const isEditing = editingId === note.id
              return (
                <div key={note.id} className="rounded-xl border border-gray-200 bg-white p-4">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-medium text-gray-900">{note.authorName}</p>
                        <Badge variant="secondary" className="bg-violet-50 text-violet-700">
                          {formatRoleLabel(note.authorRole)}
                        </Badge>
                      </div>
                      <p className="mt-1 text-xs text-gray-500">{formatNoteTimestamp(note.createdAt)}</p>
                      {note.editedAt && (
                        <p className="mt-1 text-xs text-gray-400">
                          Edited {formatNoteTimestamp(note.editedAt)}{note.editedByName ? ` by ${note.editedByName}` : ""}
                        </p>
                      )}
                    </div>
                    {!isEditing ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="self-start text-gray-500 hover:text-gray-900"
                        onClick={() => {
                          setEditingId(note.id)
                          setEditingContent(note.content)
                        }}
                      >
                        <PencilLine className="mr-2 h-4 w-4" />
                        Edit
                      </Button>
                    ) : (
                      <div className="flex items-center gap-2 self-start">
                        <Button type="button" variant="outline" size="sm" onClick={() => {
                          setEditingId(null)
                          setEditingContent("")
                        }}>
                          <X className="mr-2 h-4 w-4" />
                          Cancel
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          className="bg-violet-600 hover:bg-violet-700"
                          disabled={savingEdit || editingContent.trim().length === 0}
                          onClick={() => void handleSaveEdit()}
                        >
                          {savingEdit ? (
                            <>
                              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                              Saving
                            </>
                          ) : (
                            <>
                              <Save className="mr-2 h-4 w-4" />
                              Save
                            </>
                          )}
                        </Button>
                      </div>
                    )}
                  </div>

                  <div className="mt-3">
                    {isEditing ? (
                      <Textarea
                        value={editingContent}
                        onChange={(event) => setEditingContent(event.target.value)}
                        rows={4}
                      />
                    ) : (
                      <p className="whitespace-pre-wrap text-sm text-gray-700">{note.content}</p>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        ) : (
          !hasLegacyNote && (
            <div className="rounded-xl border border-dashed border-gray-200 bg-gray-50 p-6 text-center text-sm text-gray-500">
              No internal notes yet.
            </div>
          )
        )}
      </CardContent>
    </Card>
  )
}
