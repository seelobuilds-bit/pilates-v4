import Link from "next/link"
import { SearchX } from "lucide-react"
import { Button } from "@/components/ui/button"
import { EmptyState } from "@/components/ui/empty-state"

/** Shown inside the dashboard frame when a page or record does not exist. */
export default function DashboardNotFound() {
  return (
    <div className="min-h-full flex min-h-[70vh] items-center justify-center px-4 py-10">
      <EmptyState
        variant="card"
        className="w-full max-w-md"
        icon={<SearchX />}
        title="We couldn't find that page"
        description="It may have been moved or deleted, or the link is out of date."
        action={
          <Button asChild>
            <Link href="/post-login">Back to dashboard</Link>
          </Button>
        }
      />
    </div>
  )
}
