import assert from "node:assert/strict"
import { groupHomeCards } from "../../src/lib/home-layout"
import { existsSync, readFileSync } from "node:fs"
import {
  navLinkPath,
  resolveMenuAlias,
  studioLinkGroups,
  studioMenuFooterLinks,
  studioMenuGroups,
} from "../../src/components/layout/nav-config"
import { getStudioFeatureDefinition } from "../../src/lib/studio-features/registry"
import { defaultStudioFeatureValues } from "../../src/lib/studio-features/values"

// The new owner menu and home page (balance push, 29 Nov 2026) sit behind one switch, off by
// default. With it off nothing changes for any studio; with it on no page is lost from the menu.

// --- The switch ---------------------------------------------------------------------------------
const feature = getStudioFeatureDefinition("dashboard.simpleMenu")
assert.ok(feature, "the switch is registered")
assert.equal(feature.type, "boolean")
assert.equal(feature.default, false, "off unless CURRENT switches it on for a studio")
assert.equal(defaultStudioFeatureValues()["dashboard.simpleMenu"], false)

// --- Today's menu is untouched ------------------------------------------------------------------
assert.deepEqual(
  studioLinkGroups.map((group) => [group.title, group.links.map((link) => `${link.label}|${link.href}`)]),
  [
    ["Overview", ["Dashboard|/studio", "Inbox|/studio/inbox", "Reports|/studio/reports", "Task Tracker|/studio/task-tracker"]],
    ["Operations", ["Schedule|/studio/schedule", "Classes|/studio/classes", "Class Flows|/studio/class-flows", "Locations|/studio/locations"]],
    ["People", ["Clients|/studio/clients", "Teachers|/studio/teachers", "Community|/studio/community"]],
    [
      "Commerce",
      [
        "Payments|/studio/payments",
        "Accounting|/studio/accounting",
        "Invoices|/studio/invoices",
        "Employees|/studio/employees",
        "Time Off|/studio/employees/time-off",
        "Store|/studio/store",
      ],
    ],
    // Ads only ever shows for a studio with the Ads switch on (off everywhere by default).
    ["Growth", ["Marketing|/studio/marketing", "Ads|/studio/marketing/ads", "Leaderboards|/studio/leaderboards"]],
    ["Content", ["The Vault|/studio/vault"]],
    ["Settings", ["Settings|/studio/settings"]],
  ],
  "the menu studios have today keeps its groups, labels, order and addresses"
)
assert.ok(studioLinkGroups.every((group) => !group.hint && !group.collapsedByDefault), "and no new-menu extras")

// --- The new menu loses nothing -----------------------------------------------------------------
const classicHrefs = studioLinkGroups.flatMap((group) => group.links.map((link) => link.href))
const newLinks = [...studioMenuGroups.flatMap((group) => group.links), ...studioMenuFooterLinks]
const newHrefs = newLinks.map((link) => link.href)
assert.equal(new Set(newHrefs).size, newHrefs.length, "no page appears twice in the new menu")
for (const href of classicHrefs) assert.ok(newHrefs.includes(href), `${href} is still in the new menu`)
assert.deepEqual(
  newHrefs.filter((href) => !classicHrefs.includes(href)).sort(),
  ["/studio/booking-flow", "/studio/offers", "/studio/products"],
  "the additions: Booking page, Offers & codes (its own section) and Memberships & packs (the products page)"
)
assert.deepEqual(
  studioMenuGroups.map((group) => group.title),
  ["Today", "Booking", "Memberships & offers", "Clients", "Marketing", "Money", "Team"],
  "grouped around a studio's day"
)
assert.deepEqual(studioMenuFooterLinks.map((link) => link.href), ["/studio/task-tracker", "/studio/settings"], "Settings never folds away")
assert.equal(new Set(newLinks.map((link) => link.label)).size, newLinks.length, "every label is different")

// Links only: every address is a page that exists today.
assert.equal(navLinkPath("/studio/marketing?tab=offers"), "/studio/marketing")
assert.equal(navLinkPath("/studio/classes"), "/studio/classes")
// The offers page is built by the offers session on its own branch (claude/balance-polish-offers,
// 29 Nov); until the two are merged this branch only has the link to it.
const BUILT_ON_ANOTHER_BRANCH = new Set(["/studio/offers"])
for (const href of newHrefs) {
  if (BUILT_ON_ANOTHER_BRANCH.has(navLinkPath(href)) && !existsSync("src/app/(dashboard)/studio/offers/page.tsx")) continue
  const path = navLinkPath(href).replace(/^\/studio\/?/, "")
  const file = `src/app/(dashboard)/studio/${path ? `${path}/` : ""}page.tsx`
  assert.ok(existsSync(file), `${href} opens an existing page (${file})`)
}
// Classes and ways of paying are told apart in the menu itself.
const classesGroup = studioMenuGroups.find((group) => group.title === "Booking")
const payGroup = studioMenuGroups.find((group) => group.title === "Memberships & offers")
assert.ok(classesGroup?.hint && payGroup?.hint, "both groups say in plain words what they are")
assert.ok(!payGroup?.links.some((link) => link.href.startsWith("/studio/classes")))
assert.ok(!classesGroup?.links.some((link) => link.href === "/studio/products"))
assert.equal(payGroup?.links.find((link) => link.label === "Memberships & packs")?.href, "/studio/products", "Memberships & packs opens the products page")
assert.equal(payGroup?.links.find((link) => link.label === "Offers & codes")?.href, "/studio/offers", "Offers & codes is its own section, not a Marketing tab")

// --- Who gets it --------------------------------------------------------------------------------
const shell = readFileSync("src/lib/studio-shell-context.ts", "utf8")
assert.match(
  shell,
  /role === "OWNER" && !isDemoSession\s*\? isStudioFeatureOn\(studioId, "dashboard\.simpleMenu"\)\.catch\(\(\) => false\)/,
  "owners only, never the demo, and off if the switch cannot be read"
)
assert.match(shell, /simpleMenuEnabled: false,/, "off by default")

const sidebar = readFileSync("src/components/layout/sidebar.tsx", "utf8")
assert.match(sidebar, /const useNewMenu = role === "OWNER" && moduleAccess\.simpleMenuEnabled === true/, "the sidebar needs an explicit yes")
assert.match(sidebar, /filterStudioLinkGroupsByModules\(useNewMenu \? studioMenuGroups : studioLinkGroups, moduleAccess\)/, "otherwise today's groups")
assert.match(sidebar, /simpleMenuEnabled: data\?\.simpleMenuEnabled === true/, "off unless the server says on")
assert.match(sidebar, /\{isStudioOwner && !useNewMenu && !isCompact && \(/, "Full / Working View stays for studios on today's menu")
assert.match(sidebar, /if \(link\.href === "\/studio\/offers"\) return moduleAccess\.marketingEnabled/, "Offers & codes hides with Marketing")
// Icons in one colour: grey, and the studio's colour for the page you are on.
assert.match(sidebar, /<Icon className=\{cn\("h-5 w-5 shrink-0", isActive \? "text-violet-600" : "text-gray-400"\)\} \/>/)

// Ads and Events & pop-ups follow their own switches, in both menus.
assert.match(sidebar, /if \(link\.href === "\/studio\/marketing\/ads"\) return moduleAccess\.adsEnabled === true && moduleAccess\.marketingEnabled/, "Ads needs its switch and Marketing")
// Third look (29 Nov): one menu item for classes and events, not two: the page has its own switch.
assert.ok(!newHrefs.some((href) => href.includes("view=events")), "no second menu item for events")
assert.equal(classesGroup?.links.filter((link) => link.href.startsWith("/studio/classes")).length, 1, "one link to the Classes page")
assert.equal(classesGroup?.links[0].labelWithEvents, "Classes & events")
assert.match(sidebar, /link\.labelWithEvents && moduleAccess\.eventsTabEnabled === true \? \{ \.\.\.link, label: link\.labelWithEvents \} : link/, "named Classes & events only where the page lists events too")
assert.ok(studioLinkGroups.every((group) => group.links.every((link) => !link.labelWithEvents)), "today's menu keeps saying Classes")
assert.match(sidebar, /adsEnabled: data\?\.adsEnabled === true/, "off unless the server says on")
assert.match(shell, /ownerOnly \? isAdsOn\(studioId\)\.catch\(\(\) => false\) : Promise\.resolve\(false\)/, "Ads link: owners only, never the demo")
assert.match(shell, /const adsEnabled = adsOn && modules\.marketingEnabled/)
assert.match(shell, /adsEnabled: false,/, "off by default")

const demo = readFileSync("src/app/demo/layout-client.tsx", "utf8")
assert.doesNotMatch(demo, /studioMenuGroups/, "the public demo keeps today's menu")
assert.match(demo, /\.filter\(\(link\) => link\.href !== "\/studio\/marketing\/ads"\)/, "and has no Ads link")

// Pages that sit under Settings by address light up the menu link they belong to (new menu only).
assert.equal(resolveMenuAlias("/studio/settings/emails"), "/studio/marketing")
assert.equal(resolveMenuAlias("/studio/settings/email"), "/studio/marketing")
assert.equal(resolveMenuAlias("/studio/settings/forms"), "/studio/clients")
assert.equal(resolveMenuAlias("/studio/settings/payment-providers"), "/studio/payments")
assert.equal(resolveMenuAlias("/studio/settings"), "/studio/settings", "Settings itself is not sent anywhere")
assert.equal(resolveMenuAlias("/studio/clients/abc"), "/studio/clients/abc")
assert.match(sidebar, /const menuPathname = useNewMenu \? resolveMenuAlias\(pathname\) : classicPathname/, "today's menu highlights as it always has")
assert.match(sidebar, /const classicPathname = pathname === "\/studio\/offers" \|\| pathname\.startsWith\("\/studio\/offers\/"\) \? "\/studio\/marketing" : pathname/, "except that the new Offers section lights up Marketing")
// The four figures at the top of Marketing: one colour on the new look, as they were on today's.
const marketing = readFileSync("src/app/(dashboard)/studio/marketing/page.tsx", "utf8")
assert.match(marketing, /const oneColour = useDashboardLook\(\) === "simple"/)
for (const legacy of ["bg-violet-50", "bg-blue-50", "bg-amber-50", "bg-teal-50"]) assert.ok(marketing.includes(`tileClass("${legacy}")`), `${legacy} tile keeps its colour on today's look`)
assert.match(marketing, /oneColour \? "bg-studio-tint" : legacy/)
assert.match(marketing, /oneColour \? "text-studio-deep" : legacy/)

const home = readFileSync("src/app/(dashboard)/studio/page.tsx", "utf8")
assert.match(home, /isStudioFeatureOn\(studioId, "dashboard\.simpleMenu"\)\.catch\(\(\) => false\)/)
assert.match(home, /if \(simpleHome\) \{\s*return <DashboardHome data=\{dashboardData\} linkPrefix="\/studio" \/>/, "the new home only with the switch on")
assert.match(home, /return <DashboardView data=\{dashboardData\} linkPrefix="\/studio" \/>/, "today's home otherwise")

// --- One colour ---------------------------------------------------------------------------------
// On the new home page colour is for meaning only (red for a cancelled booking); section icons are
// all the studio's own colour, which the dashboard's brand styles swap in for the violet classes.
const newHome = readFileSync("src/components/studio/DashboardHome.tsx", "utf8")
assert.doesNotMatch(newHome, /\b(?:bg|text|border|from|to)-(?:emerald|green|blue|sky|teal|amber|yellow|orange|purple|pink|indigo)-\d/, "no rainbow icons")
const iconTile = readFileSync("src/components/ui/icon-tile.tsx", "utf8")
assert.match(iconTile, /bg-studio-tint text-studio-deep/, "one tile colour, set in one place")
// The two looks keep their own saved layouts, so switching a studio over (or back) loses nothing.
assert.match(newHome, /storageKeyPrefix: "studio-home-layout-v2"/)
// Polish round 2: the figures sit straight under the Today bar.
assert.match(newHome, /"overview",\n  "stats",\n  "todaySchedule",/, "Today, then how the studio is doing, then the lists")
assert.match(readFileSync("src/components/studio/use-dashboard-controls.ts", "utf8"), /const STORAGE_KEY_PREFIX = "studio-dashboard-layout-v1"/)

console.log(`PASS: new menu behind dashboard.simpleMenu (off by default); ${newHrefs.length} links, none lost, every address exists; home icons one colour`)

// --- Pop-up titles ------------------------------------------------------------------------------
// Pop-ups render outside the dashboard frame; on the new look their titles get the dashboard's
// heading font. The rule only applies under the mark the new look sets, never for today's look.
const layout = readFileSync("src/app/(dashboard)/layout.tsx", "utf8")
assert.match(layout, /<DashboardLookFlag look=\{studioShellContext\?\.simpleMenuEnabled \? "simple" : null\}>\{children\}<\/DashboardLookFlag>/)
const css = readFileSync("src/app/globals.css", "utf8")
assert.match(css, /html\[data-dash-look="simple"\] :is\(\[role="dialog"\], \[role="alertdialog"\]\) :is\(h1, h2, h3, h4, h5, h6\) \{\s*font-family: var\(--font-body\), sans-serif;/)
assert.equal((css.match(/data-dash-look/g) ?? []).length, 1, "nothing else in the styles keys off the new look")
console.log("PASS: pop-up titles use the dashboard font on the new look only")

// --- Before go-live (29 Nov): groups start folded, and a dock-style hover -------------------------
// Folded unless the group holds the page on screen; a person's own choice is remembered; nothing is
// read from the browser's memory during the first draw, so server and browser match.
assert.match(sidebar, /if \(holdsCurrentPage\(group\)\) return foldedCurrentGroup !== group\.title\n\s+return groupsOpen\[group\.title\] \?\? false/, "only the current page's group starts open")
assert.match(sidebar, /const SIDEBAR_GROUPS_OPEN_KEY = "sidebar-menu-groups-open-v2"/)
assert.match(sidebar, /useState<Record<string, boolean>>\(\{\}\)/, "starts empty on server and browser alike")
assert.match(sidebar, /open \|\| isCompact \? "visible grid-rows-\[1fr\]" : "invisible grid-rows-\[0fr\]"/, "opens smoothly; folded links are hidden from the keyboard")
assert.match(sidebar, /useNewMenu && "dash-dock-item"/, "the hover effect is on the new menu only")
const dock = css.slice(css.indexOf("@media (hover: hover) and (prefers-reduced-motion: no-preference)"))
assert.ok(dock.includes(".dash-dock-item:hover > *"), "only what is inside the item grows: the click area stays the same")
assert.match(dock, /transform: scale\(1\.07\)/, "the hovered item grows about 7%")
assert.match(dock, /transform: scale\(1\.03\)/, "its neighbours a touch")
assert.ok(!/\.dash-dock-item[^{]*\{[^}]*will-change/.test(css), "no will-change: text stays sharp")

// --- Home page: the right-hand cards sit close together (30 Nov) ----------------------------------
// Wide and narrow cards go in two columns that each pack their own cards, so a long list on the
// left no longer leaves a gap on the right. Full-width cards break the run.
{
  const width = (id: string) => (id === "overview" || id === "stats" ? "full" : id === "todaySchedule" || id === "recentActivity" ? "wide" : "narrow")
  assert.deepEqual(
    groupHomeCards(["overview", "stats", "todaySchedule", "atRisk", "comingUp", "recentActivity", "studioStats"], width),
    [
      { kind: "full", card: "overview" },
      { kind: "full", card: "stats" },
      { kind: "columns", wide: ["todaySchedule", "recentActivity"], narrow: ["atRisk", "comingUp", "studioStats"], order: ["todaySchedule", "atRisk", "comingUp", "recentActivity", "studioStats"] },
    ],
    "the usual home page: two full cards, then two packed columns"
  )
  // Any set of cards works: some hidden, a full card moved into the middle, only one kind left.
  assert.deepEqual(groupHomeCards(["atRisk", "stats", "comingUp"], width).map((row) => row.kind), ["columns", "full", "columns"])
  assert.deepEqual(groupHomeCards(["todaySchedule"], width), [{ kind: "columns", wide: ["todaySchedule"], narrow: [], order: ["todaySchedule"] }])
  assert.deepEqual(groupHomeCards([], width), [])
  assert.match(newHome, /className="contents lg:col-span-2 lg:flex lg:min-w-0 lg:flex-col lg:gap-6"/, "one column on a phone, in the person's own order")
  assert.doesNotMatch(newHome, /lg:row-span-2/, "no shared rows, so no gap")
}
