"use client"

import { useEffect } from "react"
import Link from "next/link"
import { RotateCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ErrorState } from "@/components/ui/empty-state"

/**
 * Shown inside the dashboard frame (sidebar stays) when a page crashes while rendering.
 * Before this file existed people got the framework's bare "Application error" screen.
 */
export default function DashboardError({
  error,
  retry,
}: {
  error: Error & { digest?: string }
  retry: () => void
}) {
  useEffect(() => {
    console.error(error)
  }, [error])

  return (
    <div className="min-h-full flex min-h-[70vh] items-center justify-center px-4 py-10">
      <ErrorState
        className="w-full max-w-md"
        title="This page didn't load"
        description="Something went wrong on our side. Your data is safe. Try again, and if it keeps happening use the support button in the corner."
        action={
          <>
            <Button type="button" onClick={() => retry()}>
              <RotateCw className="mr-2 h-4 w-4" aria-hidden="true" />
              Try again
            </Button>
            <Button asChild variant="outline">
              <Link href="/post-login">Back to dashboard</Link>
            </Button>
          </>
        }
      />
    </div>
  )
}
