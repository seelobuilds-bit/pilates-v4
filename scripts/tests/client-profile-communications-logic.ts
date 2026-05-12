import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const pagePath = join(
  process.cwd(),
  "src/app/(dashboard)/studio/clients/[clientId]/page.tsx",
)
const source = readFileSync(pagePath, "utf8")

assert.match(
  source,
  /const fetchMessages = useCallback\(async \(\) => \{[\s\S]*\/api\/studio\/messages\?clientId=/,
  "client profile should load the shared inbox thread through a dedicated message fetcher",
)

assert.match(
  source,
  /if \(activeTab !== "communications"\) return\s+void fetchMessages\(\)/,
  "client profile should fetch and mark messages opened only when the communications tab is active",
)

const fetchClientBlock = source.slice(
  source.indexOf("const fetchClient = useCallback"),
  source.indexOf("const fetchMessages = useCallback"),
)

assert.equal(
  fetchClientBlock.includes("/api/studio/messages"),
  false,
  "general client profile loading must not clear inbound unread state before the communications tab is opened",
)

assert.match(
  source,
  /setActiveTab\("communications"\)\s+await fetchMessages\(\)/,
  "sending from the profile should refresh the visible conversation thread",
)

console.log("client profile communications checks passed")
