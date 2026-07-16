import { NextResponse } from "next/server"

export const PRIVATE_NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store, max-age=0, must-revalidate",
  Pragma: "no-cache",
  Vary: "Authorization, Cookie",
} as const

export function privateJson<T>(body: T, init: ResponseInit = {}) {
  const headers = new Headers(init.headers)
  for (const [name, value] of Object.entries(PRIVATE_NO_STORE_HEADERS)) {
    headers.set(name, value)
  }
  return NextResponse.json(body, { ...init, headers })
}
