"use client"

import * as React from "react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"

/**
 * A proper "Are you sure?" box that replaces the browser's grey confirm().
 *
 *   if (!(await confirmAction({ title: "Delete this class?", destructive: true }))) return
 *
 * A <ConfirmHost /> in the layout draws it. If no host is on the page it falls back to
 * the browser confirm(), so the question is always asked before anything happens.
 */

export type ConfirmOptions = {
  title: string
  description?: string
  confirmLabel?: string
  cancelLabel?: string
  /** Red confirm button for deleting, cancelling or refunding. */
  destructive?: boolean
}

type Pending = ConfirmOptions & { resolve: (answer: boolean) => void }

let openDialog: ((pending: Pending) => void) | null = null

export function confirmAction(options: ConfirmOptions | string): Promise<boolean> {
  const normalized: ConfirmOptions = typeof options === "string" ? { title: options } : options
  if (typeof window === "undefined") return Promise.resolve(false)
  if (!openDialog) {
    const text = [normalized.title, normalized.description].filter(Boolean).join("\n\n")
    return Promise.resolve(window.confirm(text))
  }
  return new Promise<boolean>((resolve) => {
    openDialog?.({ ...normalized, resolve })
  })
}

/** Mount once per layout. */
export function ConfirmHost() {
  const [pending, setPending] = React.useState<Pending | null>(null)
  const pendingRef = React.useRef<Pending | null>(null)

  React.useEffect(() => {
    const open = (next: Pending) => {
      // A second question while one is open: answer the first with "no".
      pendingRef.current?.resolve(false)
      pendingRef.current = next
      setPending(next)
    }
    openDialog = open
    return () => {
      if (openDialog === open) openDialog = null
      pendingRef.current?.resolve(false)
      pendingRef.current = null
    }
  }, [])

  const answer = (value: boolean) => {
    pendingRef.current?.resolve(value)
    pendingRef.current = null
    setPending(null)
  }

  return (
    <Dialog
      open={pending !== null}
      onOpenChange={(open) => {
        if (!open) answer(false)
      }}
    >
      {pending ? (
        <DialogContent className="max-w-md" role="alertdialog">
          <DialogHeader>
            <DialogTitle>{pending.title}</DialogTitle>
            {pending.description ? (
              <DialogDescription className="whitespace-pre-line">{pending.description}</DialogDescription>
            ) : (
              <DialogDescription className="sr-only">Please confirm to continue.</DialogDescription>
            )}
          </DialogHeader>
          <DialogFooter className="gap-2 sm:space-x-0">
            {/* For something that can't be undone, Enter must not confirm by accident: focus Cancel. */}
            <Button type="button" variant="outline" onClick={() => answer(false)} autoFocus={Boolean(pending.destructive)}>
              {pending.cancelLabel ?? "Cancel"}
            </Button>
            <Button
              type="button"
              variant={pending.destructive ? "destructive" : "default"}
              onClick={() => answer(true)}
              autoFocus={!pending.destructive}
            >
              {pending.confirmLabel ?? "Confirm"}
            </Button>
          </DialogFooter>
        </DialogContent>
      ) : null}
    </Dialog>
  )
}
