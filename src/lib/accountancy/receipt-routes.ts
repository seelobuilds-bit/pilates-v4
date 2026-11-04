import { NextResponse } from "next/server"
import { ACCOUNTANCY_NO_STORE } from "./access"
import { ReceiptError } from "./receipts-service"

/** JSON reply for the Receipts routes: plain words for problems the owner can fix, a generic line otherwise. */
export function receiptErrorResponse(error: unknown) {
  if (error instanceof ReceiptError) {
    return NextResponse.json({ error: error.message }, { status: error.status, headers: ACCOUNTANCY_NO_STORE })
  }
  console.error("[accountancy] receipts:", error instanceof Error ? error.message : "unknown error")
  return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500, headers: ACCOUNTANCY_NO_STORE })
}

export function receiptJson(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: ACCOUNTANCY_NO_STORE })
}
