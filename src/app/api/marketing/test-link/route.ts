import { NextRequest, NextResponse } from "next/server"

// Links inside a test email (opt-out, form, review, refer a friend) point here, so
// a test can never opt out, sign a form for, or review as a real customer.
const MESSAGES: Record<string, string> = {
  "opt-out": "In the real email, this link lets the customer opt out of marketing messages.",
  form: "In the real email, this link opens the customer's own form to fill in.",
  review: "In the real email, this link opens a page where the customer reviews their teacher.",
  referral:
    "In the real email, this is the person's own refer a friend link to pass on. When a friend uses it, they earn the reward.",
}

export async function GET(request: NextRequest) {
  const kind = request.nextUrl.searchParams.get("for") || ""
  const message = MESSAGES[kind] || "This link came from a test email."

  return new NextResponse(
    `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Test email link</title>
    <style>
      body { margin: 0; font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #f8fafc; color: #111827; }
      main { min-height: 100vh; display: grid; place-items: center; padding: 24px; }
      section { width: 100%; max-width: 520px; border: 1px solid #e5e7eb; border-radius: 8px; background: white; padding: 28px; box-shadow: 0 12px 30px rgba(15, 23, 42, 0.08); }
      h1 { margin: 0 0 10px; font-size: 24px; line-height: 1.2; }
      p { margin: 0; color: #4b5563; line-height: 1.6; }
    </style>
  </head>
  <body>
    <main><section><h1>This came from a test email</h1><p>${message} Nothing has been changed.</p></section></main>
  </body>
</html>`,
    {
      status: 200,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        "x-robots-tag": "noindex, nofollow",
      },
    }
  )
}
