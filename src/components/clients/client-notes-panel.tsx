"use client"

import { useEffect, useMemo, useState } from "react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Loader2, MessageSquare, PencilLine, Save, X } from "lucide-react"
import { dateLocaleFor } from "@/lib/date-locale"

export type ClientNoteRecord = {
  id: string
  content: string
  authorName: string
  authorRole: string
  canEdit?: boolean
  createdAt: string
  updatedAt: string
  editedAt?: string | null
  editedByName?: string | null
}

export type ClientLegacyNoteRecord = {
  label: string
  content: string
  /** Client field this note lives in; set it to show an Edit button that saves through endpointBase. */
  editField?: "classNotes"
}

function formatNoteTimestamp(value: string) {
  const date = new Date(value)
  return new Intl.DateTimeFormat(dateLocaleFor(), {
    dateStyle: "medium",
    timeStyle: "short",
    hour12: true,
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
  legacyNotes = [],
  title = "Notes",
  placeholder = "Add a note for your studio team",
  idPrefix,
}: {
  endpointBase: string
  notes: ClientNoteRecord[]
  legacyNotes?: ClientLegacyNoteRecord[]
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
  // Saved edits to field-backed notes, shown until the page reloads the client.
  const [savedLegacy, setSavedLegacy] = useState<Record<string, string>>({})
  const [editingLegacyLabel, setEditingLegacyLabel] = useState<string | null>(null)
  const [legacyError, setLegacyError] = useState<string | null>(null)

  useEffect(() => {
    setItems(notes)
  }, [notes])

  // Pages rebuild legacyNotes on every render, so only drop saved edits when the contents change.
  const legacyNotesKey = legacyNotes.map((note) => `${note.label}\u0000${note.content}`).join("\u0001")
  useEffect(() => {
    setSavedLegacy({})
  }, [legacyNotesKey])

  const visibleLegacyNotes = useMemo(
    () =>
      legacyNotes
        .map((note) => (note.label in savedLegacy ? { ...note, content: savedLegacy[note.label] } : note))
        .filter((note) => note.content.trim().length > 0),
    [legacyNotes, savedLegacy]
  )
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

  async function handleSaveLegacy(note: ClientLegacyNoteRecord) {
    if (!note.editField) return
    // An empty note is allowed: it clears the field and the box goes away.
    const content = editingContent.trim()

    setSavingEdit(true)
    setLegacyError(null)
    try {
      const response = await fetch(endpointBase, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ [note.editField]: content }),
      })

      if (!response.ok) {
        throw new Error("Failed to update note")
      }

      setSavedLegacy((current) => ({ ...current, [note.label]: content }))
      setEditingLegacyLabel(null)
      setEditingContent("")
    } catch (error) {
      console.error("Failed to update note:", error)
      setLegacyError("The note didn't save. Please try again.")
    } finally {
      setSavingEdit(false)
    }
  }

  function startEditing(id: string | null, legacyLabel: string | null, content: string) {
    setEditingId(id)
    setEditingLegacyLabel(legacyLabel)
    setEditingContent(content)
    setLegacyError(null)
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
              className="bg-gray-900 hover:bg-gray-800"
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

        {visibleLegacyNotes.length > 0 && (
          <div className="space-y-3">
            {visibleLegacyNotes.map((note) => {
              const isEditing = editingLegacyLabel === note.label
              return (
                <div key={`${fieldId}-${note.label}`} className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Badge variant="secondary" className="bg-slate-200 text-slate-700">
                      {note.label}
                    </Badge>
                    {note.editField && !isEditing ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="text-gray-500 hover:text-gray-900"
                        onClick={() => startEditing(null, note.label, note.content)}
                      >
                        <PencilLine className="mr-2 h-4 w-4" />
                        Edit
                      </Button>
                    ) : null}
                  </div>
                  {isEditing ? (
                    <div className="mt-3 space-y-2">
                      <Textarea
                        aria-label={note.label}
                        value={editingContent}
                        onChange={(event) => setEditingContent(event.target.value)}
                        rows={4}
                      />
                      {legacyError && <p className="text-sm text-red-600">{legacyError}</p>}
                      <div className="flex justify-end gap-2">
                        <Button type="button" variant="outline" size="sm" onClick={() => startEditing(null, null, "")}>
                          <X className="mr-2 h-4 w-4" />
                          Cancel
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          className="bg-gray-900 hover:bg-gray-800"
                          disabled={savingEdit}
                          onClick={() => void handleSaveLegacy(note)}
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
                    </div>
                  ) : (
                    <p className="mt-3 whitespace-pre-wrap text-sm text-slate-800">{note.content}</p>
                  )}
                </div>
              )
            })}
          </div>
        )}

        {items.length > 0 ? (
          <div className="space-y-3">
            {items.map((note) => {
              const isEditing = editingId === note.id
              const canEdit = note.canEdit !== false
              return (
                <div key={note.id} className="rounded-xl border border-gray-200 bg-white p-4">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-medium text-gray-900">{note.authorName}</p>
                        <Badge variant="secondary" className="bg-gray-100 text-gray-700">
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
                    {!isEditing && canEdit ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="self-start text-gray-500 hover:text-gray-900"
                        onClick={() => startEditing(note.id, null, note.content)}
                      >
                        <PencilLine className="mr-2 h-4 w-4" />
                        Edit
                      </Button>
                    ) : isEditing ? (
                      <div className="flex items-center gap-2 self-start">
                        <Button type="button" variant="outline" size="sm" onClick={() => startEditing(null, null, "")}>
                          <X className="mr-2 h-4 w-4" />
                          Cancel
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          className="bg-gray-900 hover:bg-gray-800"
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
                    ) : null}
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
          visibleLegacyNotes.length === 0 && (
            <div className="rounded-xl border border-dashed border-gray-200 bg-gray-50 p-6 text-center text-sm text-gray-500">
              No notes yet.
            </div>
          )
        )}
      </CardContent>
    </Card>
  )
}
