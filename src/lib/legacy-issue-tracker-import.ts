export type LegacyIssueImportItem = {
  reference: string
  studioKey: "riverflow" | "reformed"
  subject: string
  message: string
  priority: "LOW" | "MEDIUM" | "HIGH" | "URGENT"
  status: "OPEN" | "IN_PROGRESS" | "WAITING_CUSTOMER" | "RESOLVED" | "CLOSED"
  category: string
  tags: string[]
}

type MarkdownRow = string[]

const RIVERFLOW_ONLY_WORK = new Set(["RRF-001", "RRF-002", "RRF-008", "RRF-012", "RRF-017"])
const REFORMED_ONLY_WORK = new Set(["RRF-019", "RRF-028"])

function cleanMarkdown(value: string) {
  return value
    .replace(/\*\*/g, "")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/&pound;/g, "£")
    .replace(/&euro;/g, "€")
    .trim()
}

function parseTable(markdown: string, startHeading: string, endHeading: string): MarkdownRow[] {
  const start = markdown.indexOf(startHeading)
  if (start < 0) return []
  const end = markdown.indexOf(endHeading, start + startHeading.length)
  const section = markdown.slice(start, end < 0 ? undefined : end)

  return section
    .split(/\r?\n/)
    .filter((line) => /^\|\s*(RRF|RF-CQ|RE-CQ)-\d{3}\s*\|/.test(line))
    .map((line) => line.slice(1, -1).split("|").map(cleanMarkdown))
}

function supportPriority(priority: string): LegacyIssueImportItem["priority"] {
  if (priority === "P0") return "URGENT"
  if (priority === "P1") return "HIGH"
  if (priority === "P3") return "LOW"
  return "MEDIUM"
}

function supportStatus(status: string): LegacyIssueImportItem["status"] {
  const normalized = status.toLowerCase()
  if (normalized.includes("waiting")) return "WAITING_CUSTOMER"
  if (normalized.includes("not started")) return "OPEN"
  if (normalized.includes("resolved")) return "RESOLVED"
  return "IN_PROGRESS"
}

function issueCategory(value: string) {
  const normalized = value.toLowerCase()
  if (/payment|payout|credit|receipt|provider|voucher/.test(normalized)) return "payments"
  if (/membership|pause|renewal/.test(normalized)) return "memberships"
  if (/booking|waitlist|intro|class number|occupancy/.test(normalized)) return "bookings"
  if (/schedule|repeating class|instructor/.test(normalized)) return "schedule"
  if (/email|campaign|marketing|segment|consent|meta|google/.test(normalized)) return "marketing"
  if (/password|login|account access/.test(normalized)) return "account_access"
  if (/app|domain|website|link/.test(normalized)) return "website_app"
  if (/customer|client|entitlement/.test(normalized)) return "customers"
  return "other"
}

function studioKeysForWork(reference: string): Array<LegacyIssueImportItem["studioKey"]> {
  if (RIVERFLOW_ONLY_WORK.has(reference)) return ["riverflow"]
  if (REFORMED_ONLY_WORK.has(reference)) return ["reformed"]
  return ["riverflow", "reformed"]
}

function customerStatus(evidence: string, type: string): LegacyIssueImportItem["status"] {
  const normalized = `${evidence} ${type}`.toLowerCase()
  if (normalized.includes("appears resolved")) return "RESOLVED"
  if (normalized.includes("needs confirmation") || normalized.includes("partly built")) return "IN_PROGRESS"
  return "OPEN"
}

function customerPriority(issue: string, evidence: string): LegacyIssueImportItem["priority"] {
  const normalized = `${issue} ${evidence}`.toLowerCase()
  if (normalized.includes("p0") || /£|€|paid|charged|credits|payment/.test(normalized)) return "URGENT"
  if (/password|receipt|paused|unpause/.test(normalized)) return "HIGH"
  return "MEDIUM"
}

export function parseLegacyIssueTracker(markdown: string): LegacyIssueImportItem[] {
  const workRows = parseTable(markdown, "## Master tracker", "### Where to go by type of work")
  const caseRows = parseTable(markdown, "## Customer case register", "### Customer case handling guide")
  const guidanceRows = parseTable(markdown, "### Customer case handling guide", "## 30-day customer and issue audit")
  const guidanceByReference = new Map(guidanceRows.map((row) => [row[0], row]))
  const items: LegacyIssueImportItem[] = []

  for (const row of workRows) {
    const [reference, priority, area, objective, currentState, nextAction] = row
    if (!reference || !objective) continue

    for (const studioKey of studioKeysForWork(reference)) {
      items.push({
        reference,
        studioKey,
        subject: objective,
        message: [
          "What this issue is",
          objective,
          "",
          "Current state",
          `${currentState} · ${area}`,
          "",
          "Next safe action",
          nextAction,
          "",
          "Source",
          "Riverflow/Reformed improvement tracker prepared from the August 2026 call and WhatsApp evidence audit.",
        ].join("\n"),
        priority: supportPriority(priority),
        status: supportStatus(currentState),
        category: issueCategory(`${objective} ${area}`),
        tags: ["issue-tracker", "legacy-import", "riverflow-reformed-2026-08", reference],
      })
    }
  }

  for (const row of caseRows) {
    const [reference, customerAndDate, studio, issue, type, linkedWork, evidence, nextAction] = row
    if (!reference || !issue) continue
    const guidance = guidanceByReference.get(reference)
    const why = guidance?.[1] || issue
    const where = guidance?.[2] || "Open the affected customer and review the relevant activity safely."
    const owner = guidance?.[3] || "CURRENT support with the studio"
    const done = guidance?.[4] || "The studio and CURRENT agree the evidence-backed outcome."

    items.push({
      reference,
      studioKey: studio.toLowerCase().includes("riverflow") ? "riverflow" : "reformed",
      subject: `${customerAndDate}: ${issue}`.slice(0, 160),
      message: [
        "What happened",
        issue,
        "",
        "Why this matters",
        why,
        "",
        "What we know",
        evidence,
        "",
        "Where to check",
        where,
        "",
        "Who acts",
        owner,
        "",
        "Next safe action",
        nextAction,
        "",
        "Finished when",
        done,
        "",
        "Linked work",
        linkedWork,
      ].join("\n"),
      priority: customerPriority(issue, evidence),
      status: customerStatus(evidence, type),
      category: issueCategory(`${issue} ${type}`),
      tags: ["issue-tracker", "customer-case", "legacy-import", "riverflow-reformed-2026-08", reference],
    })
  }

  return items
}
