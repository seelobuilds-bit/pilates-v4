"use client"

import { Clock, Users } from "lucide-react"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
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
          <div className="flex items-start justify-between gap-4 pt-1">
            <label htmlFor="class-event-showDescription" className="min-w-0 cursor-pointer">
              <span className="block text-sm font-medium text-gray-900">Show the description on the booking page</span>
              <span className="block text-xs text-gray-500">On its booking link and in your events box.</span>
            </label>
            <Switch
              id="class-event-showDescription"
              checked={eventShowsDescription(eventSettings)}
              onCheckedChange={(checked) => onEventSettingsChange({ ...eventSettings, showDescription: checked })}
              className="mt-0.5"
            />
          </div>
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
