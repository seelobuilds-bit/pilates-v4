import { Suspense } from "react"
import { Loader2 } from "lucide-react"
import { PaymentReturnClient } from "./payment-return-client"

export default async function PaymentReturnPage({
  params,
}: {
  params: Promise<{ subdomain: string }>
}) {
  const { subdomain } = await params

  return (
    <Suspense
      fallback={
        <main className="flex min-h-screen items-center justify-center bg-[#f8f5ef] px-4">
          <Loader2 className="h-8 w-8 animate-spin text-gray-500" />
        </main>
      }
    >
      <PaymentReturnClient subdomain={subdomain} />
    </Suspense>
  )
}
