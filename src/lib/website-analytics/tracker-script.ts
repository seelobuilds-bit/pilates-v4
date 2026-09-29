// The tracking script studios paste into their own website
// (<script src="https://www.thecurrent.app/api/analytics/script/<trackingId>" async></script>).
//
// What it counts, and how it stays accurate:
// - One page view per page load, plus page changes on single-page sites (pushState, popstate and
//   "#/route" hashes). Switching tabs and in-page "#section" jumps are not page views.
// - A visit (session) ends after 30 minutes without activity, across tabs, like Google Analytics.
// - Bots, headless browsers, prerendered pages that are never shown and local copies are skipped.
// - Links to the studio's CURRENT booking page carry the visitor id (cv_vid) and the booking box
//   (iframe) is told the visitor id, so a booking made after a website visit is credited to it.
// - No cookies and no IP address: one random id in the site's own local storage.
//
// Written as plain ES5 so it runs on any site builder, and settings are injected as JSON so no
// value (for example an env var with a stray newline) can break the script.

import {
  WEBSITE_VISITOR_MESSAGE,
  WEBSITE_VISITOR_PARAM,
  WEBSITE_VISITOR_READY_MESSAGE,
} from "./visitor-link"

export type WebsiteTrackerSettings = {
  trackingId: string
  endpoint: string
  bookingOrigin: string
  studioSubdomain: string
  allowLocalHosts: boolean
  trackPageViews: boolean
  trackClicks: boolean
  trackForms: boolean
  trackScrollDepth: boolean
  trackOutboundLinks: boolean
}

export const WEBSITE_SESSION_TIMEOUT_MS = 30 * 60 * 1000

function toScriptJson(value: unknown) {
  return JSON.stringify(value).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029")
}

export function buildWebsiteTrackerScript(settings: WebsiteTrackerSettings) {
  const injected = toScriptJson({
    t: settings.trackingId,
    e: settings.endpoint,
    o: settings.bookingOrigin,
    p: settings.studioSubdomain.toLowerCase(),
    l: settings.allowLocalHosts,
    c: {
      pv: settings.trackPageViews,
      cl: settings.trackClicks,
      fo: settings.trackForms,
      sc: settings.trackScrollDepth,
      ol: settings.trackOutboundLinks,
    },
    vp: WEBSITE_VISITOR_PARAM,
    vm: WEBSITE_VISITOR_MESSAGE,
    rm: WEBSITE_VISITOR_READY_MESSAGE,
    st: WEBSITE_SESSION_TIMEOUT_MS,
  })

  return `/* CURRENT website analytics */
(function () {
  'use strict';
  var S = ${injected};
  var w = window, d = document, n = navigator;
  if (w.__currentAnalytics) return;
  var api = w.__currentAnalytics = { version: 2 };

  var ua = n.userAgent || '';
  if (n.webdriver || /bot\\b|bot\\/|crawl|spider|slurp|headless|lighthouse|pagespeed|prerender|preview/i.test(ua)) return;
  var host = (location.hostname || '').toLowerCase();
  if (!S.l && (/^(localhost|127\\.|0\\.0\\.0\\.0|\\[::1\\])/.test(host) || /\\.(local|localhost|test|internal)$/.test(host))) return;
  if (location.protocol !== 'https:' && location.protocol !== 'http:') return;

  var store = null;
  try { store = w.localStorage; store.setItem('__cv', '1'); store.removeItem('__cv'); } catch (err) { store = null; }
  var memory = {};
  function get(key) {
    if (store) { try { return store.getItem(key); } catch (err) {} }
    return Object.prototype.hasOwnProperty.call(memory, key) ? memory[key] : null;
  }
  function put(key, value) {
    memory[key] = value;
    if (store) { try { store.setItem(key, value); } catch (err) {} }
  }
  function drop(key) {
    delete memory[key];
    if (store) { try { store.removeItem(key); } catch (err) {} }
  }
  function randomId() {
    try {
      if (w.crypto && w.crypto.getRandomValues) {
        var parts = new Uint32Array(4); w.crypto.getRandomValues(parts);
        var out = ''; for (var i = 0; i < parts.length; i++) out += parts[i].toString(36);
        return out;
      }
    } catch (err) {}
    return Math.random().toString(36).slice(2) + Date.now().toString(36);
  }

  var OPT_OUT = 'current_analytics_opt_out';
  api.optOut = function () { put(OPT_OUT, '1'); };
  api.optIn = function () { drop(OPT_OUT); };
  function optedOut() { return get(OPT_OUT) === '1'; }

  var visitorId = get('sf_vid');
  if (!visitorId || !/^[A-Za-z0-9_-]{6,64}$/.test(visitorId)) { visitorId = 'v_' + randomId(); put('sf_vid', visitorId); }
  api.visitorId = visitorId;

  // Visit state is "<id>.<last activity, base36>.<1 once a page view was sent>".
  function visit(isPageView) {
    var now = Date.now();
    var parts = (get('sf_visit') || '').split('.');
    var id = parts[0], last = parseInt(parts[1] || '0', 36) || 0, viewed = parts[2] === '1';
    if (!/^s_[a-z0-9]{6,40}$/.test(id || '') || now - last > S.st || now < last) { id = 's_' + randomId(); viewed = false; }
    var first = isPageView && !viewed;
    put('sf_visit', id + '.' + now.toString(36) + '.' + (viewed || isPageView ? '1' : '0'));
    return { id: id, first: first };
  }

  function send(type, extra, isPageView) {
    if (optedOut()) return;
    var v = visit(isPageView);
    var payload = { t: S.t, v: visitorId, s: v.id, type: type, u: location.href, ti: (d.title || '').slice(0, 300), tp: n.maxTouchPoints || 0 };
    if (v.first) payload.ns = 1;
    if (extra) { for (var key in extra) { if (Object.prototype.hasOwnProperty.call(extra, key)) payload[key] = extra[key]; } }
    var body = JSON.stringify(payload);
    // sendBeacon survives the page closing (a click that leaves the site); plain text needs no
    // CORS preflight.
    try { if (n.sendBeacon && n.sendBeacon(S.e, body)) return; } catch (err) {}
    try {
      if (w.fetch) w.fetch(S.e, { method: 'POST', body: body, keepalive: true, mode: 'no-cors', credentials: 'omit', headers: { 'Content-Type': 'text/plain' } })['catch'](function () {});
    } catch (err) {}
  }

  function routeOf() {
    var hash = location.hash || '';
    return location.pathname + (/^#!?\\//.test(hash) ? hash : '');
  }
  var lastRoute = null, lastUrl = null, deepest = 0;
  function pageView(referrer) {
    var route = routeOf();
    if (route === lastRoute) return;
    lastRoute = route;
    var from = referrer !== undefined ? referrer : d.referrer;
    lastUrl = location.href;
    deepest = 0;
    if (S.c.pv) send('PAGE_VIEW', { r: from || '' }, true);
  }

  function isBookingUrl(url) {
    try {
      var target = new URL(url, location.href);
      var ours = /(^|\\.)thecurrent\\.app$/i.test(target.hostname) || target.origin === S.o;
      var path = target.pathname.toLowerCase();
      return ours && (path === '/' + S.p || path.indexOf('/' + S.p + '/') === 0);
    } catch (err) { return false; }
  }
  function withVisitor(url) {
    try {
      var target = new URL(url, location.href);
      target.searchParams.set(S.vp, visitorId);
      return target.toString();
    } catch (err) { return url; }
  }
  function elementFor(node) {
    while (node && node !== d && node.nodeType === 1) {
      var tag = node.tagName;
      if (tag === 'A' || tag === 'BUTTON' || (node.hasAttribute && node.hasAttribute('data-current-track'))) return node;
      if (tag === 'INPUT' && /^(submit|button)$/i.test(node.type || '')) return node;
      node = node.parentNode;
    }
    return null;
  }
  function label(el) {
    return ((el.getAttribute && (el.getAttribute('data-current-track') || el.getAttribute('aria-label'))) || el.innerText || el.value || '').replace(/\\s+/g, ' ').trim().slice(0, 100);
  }
  function cleanHref(href) {
    try { var target = new URL(href, location.href); return (target.origin + target.pathname).slice(0, 500); } catch (err) { return ''; }
  }
  function prepareLink(event) {
    var el = elementFor(event.target);
    if (el && el.tagName === 'A' && el.href && isBookingUrl(el.href)) el.href = withVisitor(el.href);
  }

  function onClick(event) {
    var el = elementFor(event.target);
    if (!el) return;
    var common = { ei: attr(el, 'id').slice(0, 100), ec: attr(el, 'class').slice(0, 200), et: label(el) };
    if (el.tagName === 'A' && el.getAttribute('href')) {
      var href = el.href || '';
      if (/^mailto:/i.test(href)) { if (S.c.cl) send('CLICK', merge(common, { en: 'email_link' })); return; }
      if (/^tel:/i.test(href)) { if (S.c.cl) send('CLICK', merge(common, { en: 'phone_link' })); return; }
      if (isBookingUrl(href)) {
        el.href = withVisitor(href);
        send('OUTBOUND_LINK', merge(common, { en: 'booking_link', ed: { href: cleanHref(href) } }));
        return;
      }
      var external = false;
      try { var target = new URL(href, location.href); external = /^https?:$/.test(target.protocol) && target.hostname.replace(/^www\\./, '') !== host.replace(/^www\\./, ''); } catch (err) {}
      if (external) { if (S.c.ol) send('OUTBOUND_LINK', merge(common, { en: 'outbound', ed: { href: cleanHref(href) } })); return; }
    }
    if (S.c.cl) send('CLICK', common);
  }
  // form.id and form.name can be a field called "id" or "name" (Mailchimp forms have one).
  function attr(el, name) { var value = el.getAttribute ? el.getAttribute(name) : null; return typeof value === 'string' ? value : ''; }
  function merge(a, b) { var out = {}, key; for (key in a) out[key] = a[key]; for (key in b) out[key] = b[key]; return out; }

  function onSubmit(event) {
    var form = event.target;
    if (!form || form.tagName !== 'FORM' || !S.c.fo) return;
    var action = '';
    try { action = new URL(attr(form, 'action') || location.href, location.href).pathname; } catch (err) {}
    send('FORM_SUBMIT', { ei: attr(form, 'id').slice(0, 100), ec: attr(form, 'class').slice(0, 200), en: attr(form, 'name').slice(0, 100), ed: { action: action.slice(0, 200) } });
  }

  var scrollTimer = null;
  function onScroll() {
    if (!S.c.sc || scrollTimer) return;
    scrollTimer = setTimeout(function () {
      scrollTimer = null;
      var el = d.documentElement, body = d.body;
      var height = Math.max(el.scrollHeight, body ? body.scrollHeight : 0) - (w.innerHeight || el.clientHeight);
      var percent = height > 0 ? Math.min(100, Math.round(((w.pageYOffset || el.scrollTop) / height) * 100)) : 100;
      var marks = [25, 50, 75, 100];
      for (var i = 0; i < marks.length; i++) {
        if (percent >= marks[i] && deepest < marks[i]) { deepest = marks[i]; send('SCROLL_DEPTH', { sd: marks[i] }); }
      }
    }, 250);
  }

  function tell(target, origin) {
    try { target.postMessage({ type: S.vm, trackingId: S.t, visitorId: visitorId }, origin); } catch (err) {}
  }
  function tellFrames() {
    var frames = d.getElementsByTagName('iframe');
    for (var i = 0; i < frames.length; i++) {
      var frame = frames[i], src = frame.src || frame.getAttribute('src') || '';
      if (!isBookingUrl(src)) continue;
      var origin = new URL(src, location.href).origin;
      if (frame.contentWindow) tell(frame.contentWindow, origin);
      if (!frame.__currentAnalytics) {
        frame.__currentAnalytics = true;
        frame.addEventListener('load', (function (f, o) { return function () { if (f.contentWindow) tell(f.contentWindow, o); }; })(frame, origin));
      }
    }
  }
  function onMessage(event) {
    var data = event.data;
    if (!data || data.type !== S.rm || !event.source) return;
    if (!isBookingUrl(event.origin + '/' + S.p)) return;
    tell(event.source, event.origin);
  }

  function wrapHistory(name) {
    var original = w.history && w.history[name];
    if (typeof original !== 'function') return;
    w.history[name] = function () {
      var before = location.href;
      var result = original.apply(this, arguments);
      setTimeout(function () { pageView(before); }, 0);
      return result;
    };
  }

  api.track = function (name, data) { send('CUSTOM', { en: String(name || '').slice(0, 100), ed: data || null }); };
  api.conversion = function (name, data) { send('CONVERSION', { en: String(name || '').slice(0, 100), ed: data || null }); };
  if (!w.SF) w.SF = { trackEvent: api.track, trackConversion: api.conversion };

  function start() {
    pageView();
    d.addEventListener('mousedown', prepareLink, true);
    d.addEventListener('touchstart', prepareLink, { capture: true, passive: true });
    d.addEventListener('keydown', function (event) { if (event.key === 'Enter') prepareLink(event); }, true);
    d.addEventListener('click', onClick, true);
    d.addEventListener('submit', onSubmit, true);
    w.addEventListener('scroll', onScroll, { passive: true });
    w.addEventListener('message', onMessage);
    w.addEventListener('popstate', function () { pageView(lastUrl); });
    w.addEventListener('hashchange', function () { pageView(lastUrl); });
    w.addEventListener('pageshow', function (event) { if (event.persisted) { lastRoute = null; pageView(d.referrer); } });
    wrapHistory('pushState');
    wrapHistory('replaceState');
    tellFrames();
    if (d.readyState !== 'complete') w.addEventListener('load', tellFrames);
  }

  if (d.prerendering) d.addEventListener('prerenderingchange', start, { once: true });
  else start();
})();
`
}
