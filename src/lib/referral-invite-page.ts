import { NextResponse } from "next/server"

// What a friend sees when a refer a friend link is cut short or mistyped (for example "/r" on its
// own, or a code with a letter missing). A plain page that says what to do, instead of a bare
// "404" or a line of text.

const HEADERS = { "cache-control": "no-store", "x-robots-tag": "noindex, nofollow", "referrer-policy": "no-referrer" }

export function invalidReferralInvitePage() {
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Invite link not complete</title>
<style>
  body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; background: #f7f7f5; color: #111; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; }
  main { max-width: 420px; margin: 24px 16px; padding: 32px 28px; background: #fff; border-radius: 16px; box-shadow: 0 1px 3px rgba(0,0,0,.08); }
  h1 { font-size: 22px; margin: 0 0 12px; }
  p { font-size: 16px; line-height: 1.5; margin: 0 0 12px; color: #444; }
  code { font-family: inherit; font-weight: 600; color: #111; }
</style>
</head>
<body>
<main>
  <h1>This invite link isn't complete</h1>
  <p>Part of the link seems to be missing or mistyped.</p>
  <p>Please open the link exactly as your friend sent it, or ask them to send it again. It looks like <code>thecurrent.app/r/</code> followed by their name and a few letters or numbers.</p>
</main>
</body>
</html>`
  return new NextResponse(html, { status: 404, headers: { ...HEADERS, "content-type": "text/html; charset=utf-8" } })
}
