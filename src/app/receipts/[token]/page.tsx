import { ReceiptText } from "lucide-react"
import { loadPaymentReceiptView } from "@/lib/payment-receipts/receipt-data"
import { readPaymentReceiptToken } from "@/lib/payment-receipts/receipt-link"
import { ReceiptPrintButton } from "./print-button"

export const metadata = {
  title: "Payment receipt",
  robots: { index: false, follow: false },
  referrer: "no-referrer" as const,
}

export const dynamic = "force-dynamic"

function Unavailable() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-stone-50 p-6">
      <div className="max-w-md rounded-2xl border bg-white p-8 text-center shadow-sm">
        <ReceiptText className="mx-auto mb-4 h-9 w-9 text-stone-400" />
        <h1 className="text-xl font-semibold">Receipt not available</h1>
        <p className="mt-2 text-sm text-stone-600">
          This receipt link isn&apos;t valid, or the payment didn&apos;t go through. Ask the studio to send the receipt again.
        </p>
      </div>
    </main>
  )
}

export default async function PaymentReceiptPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const paymentId = readPaymentReceiptToken(token)
  const receipt = paymentId ? await loadPaymentReceiptView(paymentId) : null
  if (!receipt) return <Unavailable />

  const customerName = `${receipt.customer.firstName} ${receipt.customer.lastName}`.trim()
  return (
    <main className="min-h-screen bg-stone-50 px-4 py-8 sm:py-14 print:bg-white print:p-0">
      <div className="mx-auto max-w-xl space-y-4">
        <div className="flex justify-end">
          <ReceiptPrintButton />
        </div>
        <article className="rounded-3xl border border-stone-200 bg-white p-6 shadow-sm sm:p-8 print:rounded-none print:border-0 print:shadow-none">
          <header className="flex items-start justify-between gap-4 border-b border-stone-200 pb-5">
            <div className="flex items-center gap-3">
              {receipt.studio.logoUrl ? (
                <img src={receipt.studio.logoUrl} alt="" className="h-11 w-11 rounded-xl object-contain" />
              ) : null}
              <div>
                <p className="font-semibold text-stone-950">{receipt.studio.name}</p>
                {receipt.locationName ? <p className="text-sm text-stone-500">{receipt.locationName}</p> : null}
              </div>
            </div>
            <div className="text-right">
              <h1 className="text-2xl font-semibold tracking-tight text-stone-950">Receipt</h1>
              <p className="font-mono text-xs text-stone-500">{receipt.receiptNumber}</p>
            </div>
          </header>

          <dl className="grid gap-3 border-b border-stone-200 py-5 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-xs uppercase tracking-wide text-stone-400">Paid</dt>
              <dd className="mt-0.5 text-stone-900">{receipt.paidAtLabel}</dd>
            </div>
            <div>
              <dt className="text-xs uppercase tracking-wide text-stone-400">Billed to</dt>
              <dd className="mt-0.5 text-stone-900">
                {customerName || "Customer"}
                {receipt.customer.email ? <span className="block text-stone-500">{receipt.customer.email}</span> : null}
              </dd>
            </div>
          </dl>

          <section className="space-y-3 border-b border-stone-200 py-5">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="font-medium text-stone-950">{receipt.description}</p>
                {receipt.details.map((detail) => (
                  <p key={detail} className="mt-0.5 text-sm text-stone-600">
                    {detail}
                  </p>
                ))}
              </div>
              <p className="whitespace-nowrap font-medium tabular-nums text-stone-950">{receipt.amountLabel}</p>
            </div>
            <p className="text-sm text-stone-500">Paid by {receipt.methodLabel}</p>
          </section>

          {receipt.refunds.length > 0 ? (
            <section className="space-y-1 border-b border-stone-200 py-5 text-sm">
              {receipt.refunds.map((refund, index) => (
                <div key={`${refund.dateLabel}-${index}`} className="flex justify-between gap-4 text-stone-700">
                  <span>Refunded{refund.dateLabel ? ` on ${refund.dateLabel}` : ""}</span>
                  <span className="tabular-nums">−{refund.amountLabel}</span>
                </div>
              ))}
            </section>
          ) : null}

          <footer className="flex items-end justify-between gap-4 pt-5">
            <span className="text-sm text-stone-600">
              {receipt.state === "refunded" ? "Total after refund" : receipt.netLabel ? "Total after refund" : "Total paid"}
            </span>
            <strong className="text-2xl tabular-nums text-stone-950">{receipt.netLabel || receipt.amountLabel}</strong>
          </footer>
        </article>
        <p className="text-center text-xs text-stone-400 print:hidden">
          Keep this link private: anyone with it can see this receipt.
        </p>
      </div>
    </main>
  )
}
