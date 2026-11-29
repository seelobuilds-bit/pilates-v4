"use client"

import { Check, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { cn } from "@/lib/utils"
import { CATEGORY_COLOR_CHOICES, CATEGORY_ICON_CHOICES, ClassFlowCategoryIcon, safeCategoryColor } from "./category-icon"

export type CategoryFormValues = {
  name: string
  description: string
  icon: string
  color: string
}

export function ClassFlowCategoryDialog({
  open,
  onClose,
  values,
  onChange,
  onSubmit,
  saving,
  message,
}: {
  open: boolean
  onClose: () => void
  values: CategoryFormValues
  onChange: (values: CategoryFormValues) => void
  onSubmit: () => void
  saving: boolean
  message?: string | null
}) {
  const colorIsCustom = !CATEGORY_COLOR_CHOICES.includes(values.color.toLowerCase())

  return (
    <Dialog open={open} onOpenChange={(next) => (!next ? onClose() : null)}>
      <DialogContent className="app-ui-scope sm:max-w-md">
        <DialogHeader>
          <DialogTitle>New category</DialogTitle>
          <DialogDescription>Categories are the folders your class flows sit in.</DialogDescription>
        </DialogHeader>

        <div className="space-y-5">
          <div className="flex items-center gap-3 rounded-xl border border-gray-200 bg-gray-50/60 p-3">
            <ClassFlowCategoryIcon icon={values.icon} color={values.color} size="lg" />
            <div className="min-w-0">
              <p className="truncate font-medium text-gray-900">{values.name || "Category name"}</p>
              <p className="truncate text-xs text-gray-500">{values.description || "How it will look in the library"}</p>
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="class-flow-category-name">Name</Label>
            <Input
              id="class-flow-category-name"
              value={values.name}
              onChange={(event) => onChange({ ...values, name: event.target.value })}
              placeholder="e.g. Reformer basics"
              autoFocus
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="class-flow-category-description">Description</Label>
            <Textarea
              id="class-flow-category-description"
              value={values.description}
              onChange={(event) => onChange({ ...values, description: event.target.value })}
              placeholder="A line about what's inside (optional)"
              rows={2}
            />
          </div>

          <div className="space-y-2">
            <Label>Icon</Label>
            <div className="grid grid-cols-6 gap-2">
              {CATEGORY_ICON_CHOICES.map(({ value, label, Icon }) => {
                const selected = values.icon === value
                return (
                  <button
                    key={value}
                    type="button"
                    title={label}
                    aria-label={label}
                    aria-pressed={selected}
                    onClick={() => onChange({ ...values, icon: value })}
                    className={cn(
                      "flex aspect-square items-center justify-center rounded-lg border transition",
                      selected
                        ? "border-gray-900 bg-gray-900 text-white"
                        : "border-gray-200 bg-white text-gray-600 hover:border-gray-300 hover:text-gray-900"
                    )}
                  >
                    <Icon className="h-[18px] w-[18px]" strokeWidth={1.75} />
                  </button>
                )
              })}
            </div>
          </div>

          <div className="space-y-2">
            <Label>Colour</Label>
            <div className="flex flex-wrap items-center gap-2">
              {CATEGORY_COLOR_CHOICES.map((color) => {
                const selected = values.color.toLowerCase() === color
                return (
                  <button
                    key={color}
                    type="button"
                    aria-label={`Colour ${color}`}
                    aria-pressed={selected}
                    onClick={() => onChange({ ...values, color })}
                    style={{ backgroundColor: color }}
                    className={cn(
                      "flex h-8 w-8 items-center justify-center rounded-full text-white ring-offset-2 transition",
                      selected ? "ring-2 ring-gray-900" : "hover:scale-105"
                    )}
                  >
                    {selected ? <Check className="h-4 w-4" /> : null}
                  </button>
                )
              })}
              <label
                className={cn(
                  "relative flex h-8 cursor-pointer items-center gap-2 rounded-full border border-gray-200 bg-white pl-1 pr-3 text-xs font-medium text-gray-600 ring-offset-2",
                  colorIsCustom && "ring-2 ring-gray-900"
                )}
              >
                <span
                  className="h-6 w-6 rounded-full border border-black/10"
                  style={{ backgroundColor: safeCategoryColor(values.color) ?? "#ffffff" }}
                />
                Other
                <input
                  type="color"
                  value={safeCategoryColor(values.color) ?? "#e3120b"}
                  onChange={(event) => onChange({ ...values, color: event.target.value })}
                  className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                  aria-label="Pick another colour"
                />
              </label>
            </div>
          </div>

          {message ? <p className="text-sm text-gray-600">{message}</p> : null}
        </div>

        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="outline" onClick={onClose} className="w-full sm:w-auto">
            Cancel
          </Button>
          <Button
            onClick={onSubmit}
            disabled={saving || !values.name}
            className="w-full bg-violet-600 hover:bg-violet-700 sm:w-auto"
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : "Create category"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
