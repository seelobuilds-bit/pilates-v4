#!/usr/bin/env node
import fs from "node:fs"
import path from "node:path"

const repoRoot = process.cwd()

function read(relativePath) {
  return fs.readFileSync(path.join(repoRoot, relativePath), "utf8")
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(message)
  }
}

const demoAccessRoute = read("src/app/demo/access/route.ts")
const demoPage = read("src/app/demo/page.tsx")
const demoStudio = read("src/lib/demo-studio.ts")
const studioLayout = read("src/app/(dashboard)/studio/layout.tsx")
const postLoginPage = read("src/app/post-login/page.tsx")
const marketingPage = read("src/components/marketing/home-page.tsx")

assert(demoAccessRoute.includes('return "/demo"'), "Demo access must default to /demo")
assert(
  demoAccessRoute.includes('rawNext === "/studio"') && demoAccessRoute.includes('rawNext.replace(/^\\/studio/, "/demo")'),
  "Demo access must remap /studio targets to /demo targets"
)
assert(!demoPage.includes('redirect("/demo/access?next=/studio")'), "Demo root must not redirect into /studio")
assert(demoPage.includes("demoStats"), "Demo root should render demo-only data")
assert(demoStudio.includes("findDemoStudioBySubdomain"), "Demo data source must be anchored by configured demo subdomain")
assert(!demoStudio.includes("findDemoStudioByOwnerEmail"), "Demo data source must not fall back to arbitrary owner email")
assert(
  demoStudio.includes("studio.owner.email.trim().toLowerCase() !== DEMO_STUDIO_OWNER_EMAIL.toLowerCase()"),
  "Demo data source must verify configured demo owner email"
)
assert(studioLayout.includes("session.user.isDemoSession") && studioLayout.includes('redirect("/demo")'), "Demo sessions must be kept out of /studio")
assert(postLoginPage.includes("session.user.isDemoSession") && postLoginPage.includes('redirect("/demo")'), "Demo login sessions must land on /demo")
assert(!marketingPage.includes("/demo/access?next=/studio"), "Marketing demo links must not target /studio")

console.log("Demo access isolation logic passed")
