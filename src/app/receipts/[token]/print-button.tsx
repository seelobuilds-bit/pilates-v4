"use client"

import { Printer } from "lucide-react"

export function ReceiptPrintButton() {
  return (
    <button
      type="button"
      onClick={() => window.print()}
      className="inline-flex items-center gap-2 rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm font-medium text-stone-700 hover:bg-stone-50 print:hidden"
    >
      <Printer className="h-4 w-4" />
      Print or save as PDF
    </button>
  )
}
