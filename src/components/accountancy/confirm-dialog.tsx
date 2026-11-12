"use client"

import { useCallback, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"

// "Are you sure?" as part of the page, for Accounting's delete and remove buttons.
//
// These used the browser's own pop-up (`window.confirm`). Some places never show that pop-up
// (in-app browsers, embedded web views): it silently answers "no", so the button looked dead
// (found 12 Nov 2026 deleting a receipt). A dialog on the page works everywhere.

type Request = { question: string; confirmLabel: string }

/**
 * How long the red button ignores presses after the box opens. On a phone the box slides up from
 * the bottom, so the second tap of a quick double-tap on a row's Delete could otherwise land on it.
 */
export const CONFIRM_ARMING_MS = 400

export function useConfirm() {
  // The last question stays in place while the box fades out, so its words don't flicker.
  const [request, setRequest] = useState<Request | null>(null)
  const [open, setOpen] = useState(false)
  const resolver = useRef<((confirmed: boolean) => void) | null>(null)
  const openedAt = useRef(0)

  const answer = useCallback((confirmed: boolean) => {
    resolver.current?.(confirmed)
    resolver.current = null
    setOpen(false)
  }, [])

  /** Ask the question; resolves true only when the owner presses the red button. */
  const confirm = useCallback(
    (question: string, confirmLabel = "Delete") =>
      new Promise<boolean>((resolve) => {
        // A second question before the first is answered cancels the first.
        resolver.current?.(false)
        resolver.current = resolve
        openedAt.current = Date.now()
        setRequest({ question, confirmLabel })
        setOpen(true)
      }),
    []
  )

  const confirmDialog = (
    <Dialog open={open} onOpenChange={(next) => !next && answer(false)}>
      <DialogContent className="max-w-md">
        <DialogHeader className="min-w-0">
          <DialogTitle>Are you sure?</DialogTitle>
          <DialogDescription className="min-w-0 whitespace-pre-line text-sm text-gray-600 [overflow-wrap:anywhere]">
            {request?.question}
          </DialogDescription>
        </DialogHeader>
        {/* Cancel comes first, so it (never the red button) has the focus when the box opens. */}
        <DialogFooter className="gap-2 sm:gap-2">
          <Button type="button" variant="outline" className="h-10" onClick={() => answer(false)}>
            Cancel
          </Button>
          <Button
            type="button"
            className="h-10 bg-red-600 text-white hover:bg-red-700"
            onClick={() => {
              if (Date.now() - openedAt.current < CONFIRM_ARMING_MS) return
              answer(true)
            }}
          >
            {request?.confirmLabel ?? "Delete"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )

  return { confirm, confirmDialog }
}
