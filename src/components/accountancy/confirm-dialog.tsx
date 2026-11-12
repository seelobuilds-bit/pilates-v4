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

export function useConfirm() {
  const [request, setRequest] = useState<Request | null>(null)
  const resolver = useRef<((confirmed: boolean) => void) | null>(null)

  const answer = useCallback((confirmed: boolean) => {
    resolver.current?.(confirmed)
    resolver.current = null
    setRequest(null)
  }, [])

  /** Ask the question; resolves true only when the owner presses the red button. */
  const confirm = useCallback(
    (question: string, confirmLabel = "Delete") =>
      new Promise<boolean>((resolve) => {
        // A second question before the first is answered cancels the first.
        resolver.current?.(false)
        resolver.current = resolve
        setRequest({ question, confirmLabel })
      }),
    []
  )

  const confirmDialog = (
    <Dialog open={request !== null} onOpenChange={(open) => !open && answer(false)}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Are you sure?</DialogTitle>
          <DialogDescription className="whitespace-pre-line break-words text-sm text-gray-600">{request?.question}</DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2 sm:gap-2">
          <Button type="button" variant="outline" className="h-10" onClick={() => answer(false)}>
            Cancel
          </Button>
          <Button type="button" className="h-10 bg-red-600 text-white hover:bg-red-700" onClick={() => answer(true)}>
            {request?.confirmLabel ?? "Delete"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )

  return { confirm, confirmDialog }
}
