// Microsoft Clarity records page addresses (and page content, unless masking catches it). Some
// addresses work like a password: whoever has the link can see or do what it's for. Clarity is
// never loaded on those pages.

// Signed links in the path: receipts, client forms, review requests, membership payment links, and
// the reset password pages (their link token is in the query, but the whole page is private).
export const CLARITY_SKIP_PATH =
  /^\/(?:receipts|forms|review|membership\/arrangement)\/|^\/(?:[^\/?#]+\/)?reset-password(?:[\/?#]|$)|^\/[^\/?#]+\/gift\/claim(?:[\/?#]|$)/

// Links carried in the query: a special offer, any ?token= link (gift claims, invites, resets), and
// password pages whose returnTo leads back to an offer or a gift claim.
export const CLARITY_SKIP_QUERY =
  /[?&](?:offer|token)=|[?&]returnTo=[^&]*(?:%2F|\/)(?:offer|gift(?:%2F|\/)claim)/i

export function shouldSkipClarity(pathname: string, search: string) {
  return CLARITY_SKIP_PATH.test(pathname) || CLARITY_SKIP_QUERY.test(search)
}

/** The inline loader for the root layout: the same rules, checked in the browser before loading. */
export function clarityLoaderScript(projectId: string) {
  return `if(!${CLARITY_SKIP_PATH}.test(window.location.pathname)&&!${CLARITY_SKIP_QUERY}.test(window.location.search)){(function(c,l,a,r,i,t,y){c[a]=c[a]||function(){(c[a].q=c[a].q||[]).push(arguments)};t=l.createElement(r);t.async=1;t.src="https://www.clarity.ms/tag/"+i;y=l.getElementsByTagName(r)[0];y.parentNode.insertBefore(t,y);})(window, document, "clarity", "script", ${JSON.stringify(projectId)});}`
}
