"""Refresh the original private HTML layout from the consolidated catalog."""
import json
import re
import sys
from pathlib import Path

root=Path(__file__).resolve().parents[1]
out=root/"artifacts/studio-audit-2026-09-14"
catalog=json.loads((out/"task-catalog.json").read_text())
html=Path(sys.argv[1]).read_text()
tasks=[];cases=[];task_guidance={};case_guidance={}
for item in catalog["items"]:
    ref=item["reference"]
    studio=item["studioKeys"][0] if len(item["studioKeys"])==1 else "shared"
    if item["kind"]=="case":
        cases.append({"id":ref,"studio":studio,"customer":item["title"],"date":item["source"],"issue":item["summary"],"state":"needs-check","stateLabel":item["auditStatus"],"dotStatus":"waiting","work":" · ".join(item["linkedWork"])+(f" · includes {', '.join(item['aliases'])}" if item.get("aliases") else "")})
        case_guidance[ref]={"why":item["summary"],"known":item["evidence"],"where":item["source"],"owner":"CURRENT and the studio","next":item["nextAction"],"done":item["doneWhen"]}
    else:
        tasks.append({"id":ref,"studio":studio,"applies":"Both studios" if studio=="shared" else studio.title(),"priority":"milestone" if item["kind"]=="milestone" else {"URGENT":"P0","HIGH":"P1","MEDIUM":"P2","LOW":"P3"}[item["priority"]],"title":("Milestone: " if item["kind"]=="milestone" else "")+item["title"],"summary":item["summary"],"status":"ready" if item["status"]=="WAITING_CUSTOMER" else "waiting","statusLabel":item["auditStatus"],"next":item["nextAction"]+(" Linked tasks: "+", ".join(item["children"]) if item.get("children") else "")+(" Dependencies: "+", ".join(item["dependencies"]) if item.get("dependencies") else ""),"done":item["doneWhen"]})
        task_guidance[ref]={"why":item["evidence"]+("\n\nScope: "+item["boundary"] if item.get("boundary") else ""),"owner":"CURRENT with each affected studio","where":item["source"]}

def encoded(value):return json.dumps(value,ensure_ascii=False).replace("<","\\u003c")
for name,value,next_name in [("customerCases",cases,"customerGuidance"),("customerGuidance",case_guidance,"tasks"),("tasks",tasks,"taskGuidance"),("taskGuidance",task_guidance,"priorityFilter")]:
    html=re.sub(r"    const "+name+r" = [\s\S]*?(?=    const "+next_name+r" =)",lambda _:"    const "+name+" = "+encoded(value)+"\n\n",html,count=1)
html=html.replace('Total jobs','Distinct tasks').replace('>34</span>','>47</span>').replace('All in one tracker','Plus 3 linked milestones').replace('Code already there','Ready for studio check').replace('>16</span>','>2</span>').replace('Ready to test or partly built','Configured or fix observed working').replace('>27</span>','>52</span>')
urgent=sum(t["priority"]=="P0" for t in tasks)
html=html.replace('>8</span>',f'>{urgent}</span>')
html=re.sub(r'  <div class="rrf-progress-wrap">[\s\S]*?(?=  <div class="card rrf-card-stack">)', '<div class="rrf-progress-wrap"><strong>14 September evidence snapshot</strong><span class="text-muted">47 tasks · 3 milestones · 52 case records. No issue is closed merely because someone said it was fixed.</span></div>\n\n',html,count=1)
start=html.index('  <div class="card rrf-card-stack">',html.index('How to use this page'))
end=html.index('  <section id="rrf-customer-cases"',start)
html=html[:start]+'''  <div class="card rrf-card-stack">
    <h2>All audit findings consolidated — 14 September</h2>
    <p class="text-muted">Reformed chats through 14 September; Riverflow chats through 28 August; the full 11 August call; deployed code and read-only live database checks.</p>
    <ul class="rrf-audit-list"><li>All 50 task references retained: 47 tasks and 3 linked milestones.</li><li>All 53 case references retained in 52 records. RE-CQ-002 is combined with RE-CQ-001.</li><li>Shared work appears once and is visible under both studio filters. Studio-specific exceptions stay scoped.</li><li>Unmatched batches are reports, not additional confirmed customers. Do not add their headcounts to named cases.</li><li>Fiona’s purchase is explained as a gift; Orla’s recovery payment and credits are verified. Older accusations are not carried forward as open defects.</li></ul>
  </div>
\n'''+html[end:]
html=html.replace('Show everything</option>','Show all tasks and milestones</option>',1)
html=html.replace('<option value="P0">Start here: money and trust</option>','<option value="all">Show all tasks and milestones</option><option value="milestone">Linked milestones</option><option value="P0">Start here: money and trust</option>')
html=html.replace('          <option value="all">Show all tasks and milestones</option>', '', 1)
html=re.sub(r'(<select id="rrf-priority-filter"[^>]*>)[\s\S]*?(</select>)',r'\1<option value="all">Show all tasks and milestones</option><option value="P0">Urgent tasks</option><option value="P1">High-priority tasks</option><option value="P2">Normal-priority tasks</option><option value="P3">Later ideas</option><option value="milestone">Linked milestones</option>\2',html,count=1)
html=html.replace('from the private chats. Contact details, passwords and payment identifiers are not copied here.','from the private audit. Includes named cases and unmatched batch reports; these are not a unique-customer count.')
html=html.replace('selectedWhy.textContent = guidance.why','selectedWhy.textContent = guidance.why')
# Standalone exports do not have the chat host actions. Keep filtering and details;
# show disabled action controls rather than silently doing nothing when clicked.
html=re.sub(r'    async function sendFollowUp[\s\S]*?(?=    root.querySelector\("#rrf-jump-customers"\))', '''    for (const id of ["rrf-work-next","rrf-add-note","rrf-work-customer","rrf-note-customer","rrf-add-request"]) {
      const button=root.querySelector("#"+id)
      button.disabled=true
      button.title="Read-only audit copy. Use the studio Task Tracker to add notes or requests."
    }

''',html,count=1)
html=html.replace("These can be reopened if they happen again. They have not been turned into duplicate jobs.","These are historical confirmations. Current findings above take precedence; new occurrences can be linked to the existing task.")
html=html.replace("Riverflow's public class numbers were hidden and the owner confirmed the result.","Riverflow uses low-only availability; Reformed uses exact availability. Both settings were verified in the audit.")
html=html.replace('<span class="text-small text-muted">How to use this page</span>','<span class="text-small text-muted">Private audit copy · notes and new requests are available in the admin Task Tracker</span>')
html=html.replace('>52</span>',f'>{len(cases)}</span>').replace('52 case records',f'{len(cases)} case records')
html=html.replace('All 53 case references retained in 52 records. RE-CQ-002 is combined with RE-CQ-001.',f'All 53 original case references retained; RE-CQ-002 is combined with RE-CQ-001. The membership appendix adds 33 new case records, giving {len(cases)} in total. All 38 plan exceptions and 8 recovery-link exceptions are attached once to the appropriate customer case.')
html=html.replace('<th>What happened</th>','<th>Original report or finding</th>')
html=html.replace('Named or clearly identified cases','Named cases and unmatched reports')
(out/"consolidated-tracker-fragment.html").write_text(html)
print(out/"consolidated-tracker-fragment.html")
