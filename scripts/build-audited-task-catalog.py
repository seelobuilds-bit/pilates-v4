"""Prepare private, deduplicated tracker data. Never connects to a database."""
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "artifacts/studio-audit-2026-09-14"
source = json.loads((OUT / "audit-data.json").read_text())

MILESTONES = {
    "RRF-015": ["RRF-026", "RRF-036", "RRF-037"],
    "RRF-028": ["RRF-003", "RRF-005", "RRF-013", "RRF-020", "RRF-021", "RRF-022", "RRF-023", "RRF-024", "RRF-025", "RRF-030", "RRF-031", "RRF-032", "RRF-035", "RRF-038", "RRF-043"],
    "RRF-034": ["RRF-019", "RRF-042"],
}
SPECIFIC = {
    "RRF-040": "riverflow", "RRF-041": "reformed", "RRF-046": "riverflow",
    "RRF-033": "reformed", "RRF-043": "reformed",
}
DEPENDENCIES = {"RRF-008": ["RRF-005", "RRF-006", "RRF-007", "RRF-037"], "RRF-039": ["RRF-002"], "RRF-009": ["RRF-007"]}
EXCLUSIONS = {
    "RRF-018": "Core payment-to-credit settlement safeguards. Individual recovery cases belong to their case records; provider setup is RRF-002 and recurring recovery is RRF-019/RRF-039.",
    "RRF-020": "Credit allocation and history. Package selection is RRF-030; cash-versus-credit cancellation wording is RRF-032; late-cancellation policy is RRF-035.",
    "RRF-027": "Meta/Google advertising attribution. Email conversion is RRF-009; social enquiries and direct messages are RRF-044.",
    "RRF-037": "Automation test-send and draft/activation behaviour. Preview-text editing is RRF-036; end-to-end email acceptance is milestone RRF-015.",
    "RRF-042": "Inbox behaviour, response performance and ownership. Customer outcomes remain case records under RRF-034.",
    "RRF-033": "The Reformed incident and regression evidence. General additional-seat purchasing remains RRF-025.",
}
DONE = {
    "RRF-035": "Each studio's configured cancellation window is enforced; the studio confirms a representative cancellation and credit history.",
    "RRF-036": "Automation preview text can be edited, saved, reopened and appears in a test email.",
    "RRF-037": "An automation can send a preview to an authorised test inbox; saving a draft does not activate it; activation requires an explicit action.",
    "RRF-038": "The studio and accountant approve a reconciled monthly export, with refunds, currencies and agreed tax fields clearly represented.",
    "RRF-039": "Each stale renewal has a verified billing and entitlement outcome, without a duplicate charge or credit grant.",
    "RRF-040": "Each affected purchase is reconciled against its actual product and payment; classification, entitlement and history agree.",
    "RRF-041": "The studio confirms the outstanding leave decisions and instructor access; each request has an outcome.",
    "RRF-042": "Messages, replies and ownership persist correctly and the studio confirms the response workflow.",
    "RRF-043": "The studio approves its purchase-only and credit-booking entry paths; both pass the agreed journey checks.",
    "RRF-044": "The integration scope is agreed and supported enquiries can be attributed to the correct studio with verified examples.",
    "RRF-045": "The promised statistics access is either delivered with verified permissions or explicitly withdrawn by agreement.",
    "RRF-046": "Pack expiry and unlimited membership wording match the studio's approved product rules and actual entitlement behaviour.",
    "RRF-047": "Website wording accurately describes location eligibility and a test purchase/booking follows that promise.",
    "RRF-048": "Recovery links agree with payment, expiry and recurring-setup state; stale or completed links cannot create duplicate work.",
    "RRF-049": "Each launch, training and commercial commitment has a named owner and recorded delivery or an agreed deferral.",
    "RRF-050": "Stale expectations are corrected to the approved studio policy and the affected regression checks pass.",
}

tasks = []
for original in source["tasks"]:
    t = dict(original)
    ref = t["id"]
    scope = SPECIFIC.get(ref, t["studioFilter"])
    if ref == "RRF-004":
        t["summary"] = "Use Riverflow's low-availability-only display and Reformed's exact availability display, while retaining accurate staff counts."
        t["done"] = "Each studio's public view matches its chosen setting and staff retain accurate capacity information."
    if ref == "RRF-022":
        t["summary"] = "Allow an eligible paused membership to restart early, with clear dates, credit and billing consequences."
        t["done"] = "The studio can safely resume an eligible pause once, with correct billing, entitlement dates and an audit trail."
    if ref == "RRF-018":
        t["done"] = "Successful settlement grants the intended entitlement exactly once; regression checks cover delayed, repeated and failed settlement events. Customer repairs stay in linked cases."
    tasks.append({
        "reference": ref, "title": t["title"], "kind": "milestone" if ref in MILESTONES else "task",
        "studioKeys": ["riverflow", "reformed"] if scope == "shared" else [scope],
        "shared": scope == "shared" and ref not in {"RRF-013", "RRF-049"},
        "priority": {"P0":"URGENT","P1":"HIGH","P2":"MEDIUM","P3":"LOW"}[t["priority"]],
        "status": "WAITING_CUSTOMER" if ref in {"RRF-004","RRF-035"} else "OPEN",
        "auditStatus": t["status"], "summary": t.get("summary") or t["title"],
        "evidence": t["evidence"], "nextAction": t["next"],
        "doneWhen": t.get("done") or DONE[ref], "source": t["refs"],
        "children": MILESTONES.get(ref, []), "dependencies": DEPENDENCIES.get(ref, []),
        "boundary": EXCLUSIONS.get(ref, ""), "asOf": "14 September 2026",
    })

cases=[]
for c in source["cases"]:
    if c["id"] == "RE-CQ-002":
        first=next(x for x in cases if x["reference"]=="RE-CQ-001")
        first["aliases"].append(c["id"])
        first["evidence"] += "\n\nEarlier report (RE-CQ-002): " + c["evidence"]
        first["summary"] += " Earlier loss of membership access is part of this same customer recovery case."
        first["linkedWork"] = sorted(set(first["linkedWork"] + ["RRF-020"]))
        continue
    # A short slash reference inherits the RRF prefix (RRF-018/019/020).
    refs=[]
    for match in re.finditer(r"RRF-(\d{3}(?:/\d{3})*)", c.get("work", "")):
        refs.extend("RRF-"+r for r in match.group(1).split("/"))
    cases.append({"reference":c["id"],"aliases":[],"title":c["customer"],"kind":"case",
        "studioKeys":[c.get("studio") or ("riverflow" if c["id"].startswith("RF-") else "reformed")],"shared":False,"priority":"HIGH","status":"OPEN",
        "auditStatus":c["status"],"summary":c.get("issue") or c["status"],"evidence":c["evidence"],
        "nextAction":c["next"],"doneWhen":"Record the evidence-backed outcome for this case and obtain studio confirmation where needed.",
        "source":c.get("date", "14 September audit"),"linkedWork":sorted(set(refs)),"asOf":"14 September 2026"})

catalog={"asOf":source["asOf"],"commit":source["commit"],"items":tasks+cases,
    "reconciliation":{"sourceTaskReferences":50,"actionableTasks":47,"milestones":3,"sourceCaseReferences":53,"caseRecords":52,
        "mergedCases":{"RE-CQ-002":"RE-CQ-001"},"note":"Unmatched batches are retained as reports, not counted as unique customers. Shared tasks have one reference with separate studio follow-through."}}
assert len({i["reference"] for i in catalog["items"]})==102
known={t["reference"] for t in tasks}
assert all(set(c["linkedWork"])<=known for c in cases)
(OUT/"task-catalog.json").write_text(json.dumps(catalog,ensure_ascii=False,indent=2)+"\n")
print(json.dumps(catalog["reconciliation"],indent=2))
