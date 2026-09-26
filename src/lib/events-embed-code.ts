// The "Events box" code a studio's web team pastes onto its own events page. Same transparent,
// auto-resizing iframe as the booking box (it listens for "sf-booking-embed-resize").

// The box starts at this height until it reports its own, then fits its content (a short list or
// a single event is much shorter than the checkout).
const EVENTS_BOX_START_HEIGHT = 720
const EVENTS_BOX_FLOOR_HEIGHT = 160

export function buildEventsEmbedUrl(input: {
  baseUrl: string
  subdomain: string
  fontKey?: string | null
  classSessionId?: string | null
  classTypeId?: string | null
}) {
  const params = new URLSearchParams()
  if (input.classSessionId) params.set("classSessionId", input.classSessionId)
  if (input.classTypeId) params.set("classTypeId", input.classTypeId)
  if (input.fontKey && input.fontKey !== "inter") params.set("font", input.fontKey)
  const query = params.toString()
  return `${input.baseUrl}/${input.subdomain}/embed/events${query ? `?${query}` : ""}`
}

export function buildEventsEmbedCode(input: {
  baseUrl: string
  subdomain: string
  fontKey?: string | null
  classSessionId?: string | null
  classTypeId?: string | null
}) {
  const suffix = input.classSessionId ? `-${input.classSessionId.slice(-8)}` : ""
  const iframeId = `sf-events-embed-${input.subdomain}${suffix}`
  const startHeight = EVENTS_BOX_START_HEIGHT
  return `<iframe id="${iframeId}" src="${buildEventsEmbedUrl(input)}" width="100%" style="display:block;width:100%;height:${startHeight}px;border:0 !important;outline:0 !important;box-shadow:none !important;border-radius:0 !important;background:transparent !important;overflow:hidden;" frameborder="0" scrolling="no" loading="eager" fetchpriority="high" allow="payment" allowtransparency="true"></iframe>
<script>
(function () {
  var iframe = document.getElementById("${iframeId}");
  if (!iframe) return;
  function setFrameHeight(height) {
    iframe.style.setProperty("height", height + "px", "important");
  }
  setFrameHeight(${startHeight});
  window.addEventListener("message", function (event) {
    var data = event.data;
    if (!data || data.type !== "sf-booking-embed-resize" || event.source !== iframe.contentWindow) return;
    var height = Number(data.height) || 0;
    if (height > 0) setFrameHeight(Math.max(${EVENTS_BOX_FLOOR_HEIGHT}, Math.ceil(height)));
  });
})();
</script>`
}
