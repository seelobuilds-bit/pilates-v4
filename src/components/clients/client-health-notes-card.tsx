"use client"

import { useEffect, useState } from "react"
import { AlertTriangle, Loader2, PencilLine, Save, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Textarea } from "@/components/ui/textarea"
import { cn } from "@/lib/utils"

export function ClientHealthNotesCard({
  value,
  onSave,
  saving,
  className,
  compact = false,
}: {
  value: string | null
  onSave: (value: string) => Promise<void> | void
  saving?: boolean
  className?: string
  compact?: boolean
}) {
  const currentValue = value?.trim() || ""
  const [isEditing, setIsEditing] = useState(false)
  const [draft, setDraft] = useState(currentValue)

  useEffect(() => {
    if (!isEditing) {
      setDraft(currentValue)
    }
  }, [currentValue, isEditing])

  async function handleSave() {
    await onSave(draft)
    setIsEditing(false)
  }

  const hasContent = currentValue.length > 0
  const hasChanges = draft.trim() !== currentValue

  return (
    <Card className={cn("border-0 shadow-sm", className)}>
      <CardHeader className={compact ? "pb-2" : "pb-3"}>
        <CardTitle className="flex items-center gap-2 text-sm">
          <AlertTriangle className="h-4 w-4 text-red-600" />
          Health Notes
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {!isEditing ? (
          <div className="rounded-2xl border border-red-100 bg-red-50/80 p-4">
            {hasContent ? (
              <p className="whitespace-pre-wrap text-sm leading-6 text-red-950">{currentValue}</p>
            ) : (
              <p className="text-sm text-red-700/80">
                No health notes recorded yet. Add injuries, pregnancy notes, allergies, or anything the teaching team
                needs to see quickly.
              </p>
            )}
          </div>
        ) : (
          <Textarea
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="Add injuries, pregnancy notes, allergies, or anything the teaching team needs to know."
            rows={compact ? 4 : 5}
          />
        )}

        <p className="text-xs leading-5 text-gray-500">
          Keep this for safety-critical notes that teachers should spot fast before class.
        </p>

        <div className="flex flex-wrap justify-end gap-2">
          {isEditing ? (
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setDraft(currentValue)
                  setIsEditing(false)
                }}
              >
                <X className="mr-2 h-4 w-4" />
                Cancel
              </Button>
              <Button
                type="button"
                size="sm"
                className="bg-gray-900 hover:bg-gray-800"
                disabled={saving || !hasChanges}
                onClick={() => void handleSave()}
              >
                {saving ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    Saving
                  </>
                ) : (
                  <>
                    <Save className="mr-2 h-4 w-4" />
                    Save Health Notes
                  </>
                )}
              </Button>
            </>
          ) : (
            <Button type="button" variant="outline" size="sm" onClick={() => setIsEditing(true)}>
              <PencilLine className="mr-2 h-4 w-4" />
              {hasContent ? "Edit Health Notes" : "Add Health Notes"}
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  )
}
