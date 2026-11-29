"use client"

import { Clock, Users } from "lucide-react"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { eventShowsDescription, type ClassEventSettings } from "@/lib/class-event-settings"

export type ClassTypeBasics = {
  name: string
  description: string
  duration: string
  capacity: string
  price: string
}

// Name, description (with "Show the description on the booking page" for events), length,
// places and price: the top of the class type form (add and edit).
export function ClassTypeBasicsFields({
  value,
  onChange,
  currencySymbol,
  eventSettings,
  onEventSettingsChange,
}: {
  value: ClassTypeBasics
  onChange: (next: ClassTypeBasics) => void
  currencySymbol: string
  eventSettings: ClassEventSettings
  onEventSettingsChange: (next: ClassEventSettings) => void
}) {
  const isEvent = eventSettings.isEvent
  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor="name">{isEvent ? "Event name" : "Class name"}</Label>
        <Input
          id="name"
          value={value.name}
          onChange={(event) => onChange({ ...value, name: event.target.value })}
          placeholder={isEvent ? "e.g., Christmas Retreat, Reformer x Barre Pop-up" : "e.g., Mat Pilates, Reformer Class"}
          required
        />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="description">Description</Label>
        <Textarea
          id="description"
          value={value.description}
          onChange={(event) => onChange({ ...value, description: event.target.value })}
          placeholder={isEvent ? "What's included: e.g., Reformer Pilates, then a light lunch and a gift." : "Describe what this class involves..."}
          rows={3}
        />
        {isEvent ? (
          <label htmlFor="class-event-showDescription" className="flex cursor-pointer items-start gap-2 pt-1">
            <input
              id="class-event-showDescription"
              type="checkbox"
              className="mt-0.5 h-4 w-4 shrink-0 accent-violet-600"
              checked={eventShowsDescription(eventSettings)}
              onChange={(event) => onEventSettingsChange({ ...eventSettings, showDescription: event.target.checked })}
            />
            <span className="text-sm text-gray-700">
              Show the description on the booking page
              <span className="block text-xs text-gray-500">Customers see it when they open the event&apos;s booking link and in your events box.</span>
            </span>
          </label>
        ) : null}
      </div>

      <div className="grid grid-cols-3 gap-2 sm:gap-4">
        <div className="space-y-1.5">
          <Label htmlFor="duration">Length (min)</Label>
          <div className="relative">
            <Clock className="absolute left-2.5 top-1/2 hidden h-4 w-4 -translate-y-1/2 text-gray-400 sm:block" />
            <Input
              id="duration"
              type="number"
              value={value.duration}
              onChange={(event) => onChange({ ...value, duration: event.target.value })}
              className="sm:pl-9"
              min="15"
              required
            />
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="capacity">Places</Label>
          <div className="relative">
            <Users className="absolute left-2.5 top-1/2 hidden h-4 w-4 -translate-y-1/2 text-gray-400 sm:block" />
            <Input
              id="capacity"
              type="number"
              value={value.capacity}
              onChange={(event) => onChange({ ...value, capacity: event.target.value })}
              className="sm:pl-9"
              min="1"
              required
            />
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="price">{isEvent ? "Price per place" : "Price"}</Label>
          <div className="relative">
            <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-sm font-medium text-gray-400">{currencySymbol}</span>
            <Input
              id="price"
              type="number"
              step="0.01"
              value={value.price}
              onChange={(event) => onChange({ ...value, price: event.target.value })}
              className="pl-7 sm:pl-8"
              min="0"
              required
            />
          </div>
        </div>
      </div>
    </div>
  )
}
