"use client"

import { Loader2, Power, PowerOff } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { describeAutomationStatus } from "@/lib/marketing/automation-status"

/** "On" / "Off" next to an automation, so a switch never has to speak for itself. */
export function AutomationStatusChip({ status }: { status: string }) {
  const described = describeAutomationStatus(status)
  return (
    <Badge
      variant="secondary"
      className={`border-0 text-xs ${described.on ? "bg-emerald-100 text-emerald-800" : "bg-gray-100 text-gray-600"}`}
      title={described.detail}
    >
      {described.label}
    </Badge>
  )
}

/** Banner at the top of the edit screen: whether customers receive this automation, with the one action that changes it. */
export function AutomationStatusBanner(props: {
  status: string
  busy?: boolean
  onSwitchOn: () => void
  onSwitchOff: () => void
}) {
  const described = describeAutomationStatus(props.status)
  return (
    <div
      className={`flex flex-col gap-3 rounded-xl border px-4 py-3 sm:flex-row sm:items-center sm:justify-between ${
        described.on ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-gray-200 bg-gray-100 text-gray-700"
      }`}
      data-testid="automation-status-banner"
    >
      <div className="flex items-center gap-3">
        <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${described.on ? "bg-emerald-500" : "bg-gray-400"}`} aria-hidden="true" />
        <p className="text-sm">
          <span className="text-base font-semibold">{described.label}</span>
          <span className="mx-1.5">·</span>
          {described.detail}
        </p>
      </div>
      {described.on ? (
        <Button type="button" variant="outline" onClick={props.onSwitchOff} disabled={props.busy} className="bg-white">
          {props.busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <PowerOff className="mr-2 h-4 w-4" />}
          Switch off
        </Button>
      ) : (
        <Button type="button" onClick={props.onSwitchOn} disabled={props.busy} className="bg-emerald-600 text-white hover:bg-emerald-700">
          {props.busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Power className="mr-2 h-4 w-4" />}
          Switch on…
        </Button>
      )}
    </div>
  )
}

/** Asked every time an automation is about to start sending, wherever it is switched on from. */
export function AutomationSwitchOnDialog(props: {
  open: boolean
  name: string
  audience: string
  busy?: boolean
  confirmLabel?: string
  onCancel: () => void
  onConfirm: () => void
}) {
  return (
    <Dialog open={props.open} onOpenChange={(open) => (!open ? props.onCancel() : undefined)}>
      <DialogContent className="bg-white" data-testid="automation-switch-on-dialog">
        <DialogHeader>
          <DialogTitle>Switch on {props.name ? `“${props.name}”` : "this automation"}?</DialogTitle>
          <DialogDescription className="pt-2 text-left text-gray-600">
            It starts sending to real customers. {props.audience}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" onClick={props.onCancel} disabled={props.busy}>
            Keep it off
          </Button>
          <Button type="button" onClick={props.onConfirm} disabled={props.busy} className="bg-emerald-600 text-white hover:bg-emerald-700">
            {props.busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            {props.confirmLabel || "Switch on"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
