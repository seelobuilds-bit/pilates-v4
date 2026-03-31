"use client"

type SocialOauthFeedbackProps = {
  state: string | null
  message: string | null
  debug: string | null
  successFallback?: string
}

function buildFriendlyOauthError(message: string | null) {
  const normalized = String(message || "").trim()
  const lowered = normalized.toLowerCase()

  if (lowered.includes("instagram profile fetch failed")) {
    return {
      title: "We couldn't connect this Instagram account yet.",
      body:
        "Instagram accepted the login, but this account did not return the profile data needed to complete the connection. This is usually an account-specific Instagram or Meta setup issue rather than a problem with your login.",
      guidance:
        "Please try a different professional Instagram account, or review the account's Instagram/Meta setup and try again. If it keeps failing, support can use the technical details below to investigate.",
    }
  }

  if (lowered.includes("redirect_uri")) {
    return {
      title: "We couldn't finish Instagram sign-in.",
      body:
        "Instagram rejected the callback used to finish the login. This is usually a deployment or Meta app configuration mismatch.",
      guidance:
        "Please try again in a moment. If the problem continues, support will need to review the app's callback URL settings.",
    }
  }

  if (lowered.includes("token exchange failed")) {
    return {
      title: "We couldn't finish Instagram sign-in.",
      body:
        "Instagram approved the login, but did not complete the access-token handoff needed to connect the account.",
      guidance:
        "Please try again. If it keeps failing, support can use the technical details below to inspect the Meta app setup.",
    }
  }

  return {
    title: "We couldn't connect this social account.",
    body:
      normalized || "The provider did not complete the connection successfully.",
    guidance:
      "Please try again. If the problem continues, support can use the technical details below to investigate.",
  }
}

export function SocialOauthFeedback({
  state,
  message,
  debug,
  successFallback = "Social account connected successfully.",
}: SocialOauthFeedbackProps) {
  if (state === "connected") {
    return (
      <div className="mb-6 rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">
        {message || successFallback}
      </div>
    )
  }

  if (state !== "error") {
    return null
  }

  const friendly = buildFriendlyOauthError(message)

  return (
    <div className="mb-6 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-900">
      <p className="font-semibold">{friendly.title}</p>
      <p className="mt-1 text-red-800">{friendly.body}</p>
      <p className="mt-2 text-red-700">{friendly.guidance}</p>
      {debug && (
        <details className="mt-3 rounded-md border border-red-200 bg-white/70 p-3">
          <summary className="cursor-pointer text-xs font-medium text-red-900">
            Technical details
          </summary>
          <pre className="mt-3 overflow-x-auto whitespace-pre-wrap text-xs text-red-900">
            {debug}
          </pre>
        </details>
      )}
    </div>
  )
}
