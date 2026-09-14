"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { CheckCircle2, ClipboardList, Loader2, Plus, RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { TASK_PRIORITIES, TASK_STATUSES, taskFingerprint, mayChangeTaskStatus, type TrackerTask, type TaskStatus, type TaskPriority } from "@/lib/task-tracker"

const statusLabels = { OPEN:"Needs review", IN_PROGRESS:"In progress", WAITING_CUSTOMER:"Ready to check", RESOLVED:"Confirmed", CLOSED:"Archived" }
const priorityLabels = { URGENT:"Urgent", HIGH:"High", MEDIUM:"Normal", LOW:"Low" }
const selectClass="h-10 max-w-full rounded-lg border border-gray-200 bg-white px-3 text-sm text-gray-900 disabled:opacity-50"
const labelClass="grid gap-2 text-sm font-medium text-gray-700"
const terminal = (t:TrackerTask) => ["RESOLVED","CLOSED"].includes(t.status)
function Status({task}:{task:TrackerTask}){
  const color=terminal(task)?"bg-green-100 text-green-800":task.status==="WAITING_CUSTOMER"?"bg-purple-100 text-purple-800":task.status==="IN_PROGRESS"?"bg-blue-100 text-blue-800":"bg-gray-100 text-gray-700"
  return <span className={`inline-block rounded-md px-2 py-1 text-xs font-medium ${color}`}>{statusLabels[task.status]}</span>
}

export function TaskTracker({previewTasks,defaultPriority="LOW"}:{previewTasks?:TrackerTask[];defaultPriority?:TaskPriority}){
  const preview=previewTasks!==undefined
  const [tasks,setTasks]=useState<TrackerTask[]>(previewTasks??[])
  const [hq,setHq]=useState(false)
  const [loading,setLoading]=useState(!preview)
  const [saving,setSaving]=useState(false)
  const [error,setError]=useState("")
  const [notice,setNotice]=useState("")
  const [selectedId,setSelectedId]=useState<string|null>(null)
  const [kind,setKind]=useState("task")
  const [query,setQuery]=useState("")
  const [stage,setStage]=useState("all")
  const [studio,setStudio]=useState("all")
  const [note,setNote]=useState("")
  const [sharedNote,setSharedNote]=useState("")
  const [showNew,setShowNew]=useState(false)
  const [draft,setDraft]=useState({title:"",description:"",priority:defaultPriority as string,studioId:""})
  const load=useCallback(async()=>{
    if(preview){setLoading(false);return true}
    try{
      const response=await fetch("/api/task-tracker",{cache:"no-store"})
      const data=await response.json()
      if(!response.ok) throw new Error(data.error || "Could not load the tracker.")
      setTasks(data.tasks);setHq(data.role==="HQ_ADMIN")
      return true
    }catch(e){setError(e instanceof Error?e.message:"Could not load the tracker.");return false}
    finally{setLoading(false)}
  },[preview])
  useEffect(()=>{void load()},[load])
  useEffect(()=>{if(selectedId)document.getElementById("task-tracker-selected")?.scrollIntoView({block:"start"})},[selectedId])
  const studios=useMemo(()=>Array.from(new Map(tasks.map(t=>[t.studioId,t.studioName])).entries()),[tasks])
  const scoped=tasks.filter(t=>studio==="all"||t.studioId===studio)
  const selected=tasks.find(t=>t.id===selectedId)
  const work=scoped.filter(t=>t.meta.kind==="task")
  const confirmed=work.filter(t=>t.status==="RESOLVED").length
  const progress=work.length?Math.round(100*confirmed/work.length):0
  const visible=scoped.filter(t=>t.meta.kind===kind && (stage==="all" || (stage==="active"?!terminal(t):t.status===stage)) && [t.title,t.meta.reference,t.meta.summary,...(t.meta.aliases||[])].join(" ").toLowerCase().includes(query.toLowerCase())).sort((a,b)=>TASK_PRIORITIES.indexOf(a.priority)-TASK_PRIORITIES.indexOf(b.priority)||a.meta.reference.localeCompare(b.meta.reference))
  const duplicates=scoped.filter(t=>taskFingerprint(t.title)===taskFingerprint(draft.title))
  function choose(t:TrackerTask){setSelectedId(t.id);setNote("");setSharedNote("");setError("")}
  async function save(change:Record<string,unknown>,target:TrackerTask|undefined=selected){
    if(!target || saving)return
    setSaving(true);setError("");setNotice("")
    try{
      if(preview){
        const now=new Date().toISOString()
        const status=change.status as TaskStatus|undefined
        const priority=change.priority as TaskPriority|undefined
        if(status&&!mayChangeTaskStatus("OWNER",target.status,status))throw new Error("This task is not ready for studio confirmation.")
        if(priority&&!TASK_PRIORITIES.includes(priority))throw new Error("Choose a valid priority.")
        const content=typeof change.note==="string"?change.note.trim():status?`Progress changed to ${statusLabels[status]}.`:priority?`Priority changed to ${priorityLabels[priority]}.`:""
        setTasks(current=>current.map(t=>t.id===target.id?{...t,status:status??t.status,priority:priority??t.priority,updatedAt:now,notes:content?[...t.notes,{id:crypto.randomUUID(),content,author:"Reformed team · preview",createdAt:now,system:!change.note}]:t.notes}:t))
        if(change.note)setNote("")
        setNotice("Saved in this preview only.")
        return
      }
      const response=await fetch(`/api/task-tracker/${target.id}`,{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({...change,updatedAt:target.updatedAt})})
      const data=await response.json()
      if(!response.ok)throw new Error(data.error||"Could not save.")
      if(change.note)setNote("")
      if(change.sharedUpdate)setSharedNote("")
      const refreshed=await load();setNotice(refreshed?`${target.meta.reference} saved to the tracker.`:"Saved. Refresh to see the latest list.")
    }catch(e){setError(e instanceof Error?e.message:"Could not save.")}
    finally{setSaving(false)}
  }
  async function create(){
    if(saving)return
    setSaving(true);setError("");setNotice("")
    try{
      if(preview){
        if(!draft.title.trim()||!draft.description.trim()||duplicates.length)throw new Error("Add a title and description, and check for an existing issue first.")
        const now=new Date().toISOString(),id=crypto.randomUUID()
        const item:TrackerTask={id,title:draft.title.trim(),studioId:tasks[0]?.studioId??"reformed-preview",studioName:"Reformed",priority:draft.priority as TaskPriority,status:"OPEN",updatedAt:now,notes:[],meta:{reference:`NEW-${id.slice(0,8).toUpperCase()}`,kind:"task",shared:false,summary:draft.description.trim(),evidence:"New request from your studio.",nextAction:"CURRENT to review and agree the next step.",doneWhen:"Agree the outcome after reviewing this request.",auditStatus:"New request",asOf:now.slice(0,10)}}
        setTasks(current=>[...current,item]);setSelectedId(id);setKind("task");setStage("all");setQuery("");setShowNew(false);setDraft({title:"",description:"",priority:defaultPriority,studioId:""});setNote("");setNotice("New issue added in this preview only.")
        return
      }
      const response=await fetch("/api/task-tracker",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(draft)})
      const data=await response.json()
      if(!response.ok)throw new Error(data.error||"Could not add the issue.")
      await load();setSelectedId(data.id);setKind("task");setStage("all");setQuery("");setShowNew(false);setDraft({title:"",description:"",priority:defaultPriority,studioId:""});setNote("");setNotice("New issue added.")
    }catch(e){setError(e instanceof Error?e.message:"Could not add the issue.")}
    finally{setSaving(false)}
  }
  function linked(ref:string){const task=tasks.find(t=>t.meta.reference===ref && t.studioId===selected?.studioId);return task?<button key={ref} className="text-left text-sm text-violet-700 underline underline-offset-4" onClick={()=>choose(task)}>{ref} — {task.title}</button>:<span key={ref} className="text-sm text-gray-500">{ref}</span>}
  if(loading)return <div className="flex items-center gap-3 p-8 text-gray-600"><Loader2 className="h-5 w-5 animate-spin"/>Loading Task Tracker…</div>
  return <div className="mx-auto max-w-7xl space-y-6 p-4 text-gray-900 md:p-8">
    <div className="flex flex-wrap items-start justify-between gap-4"><div><h1 className="text-2xl font-semibold tracking-tight">Task Tracker</h1><p className="mt-1 text-sm text-gray-500">Choose what matters most, tell us what happened and follow the fixes.</p></div><div className="flex gap-2"><Button variant="outline" disabled={saving} onClick={()=>{setError("");void load()}} aria-label="Refresh tracker"><RefreshCw className="h-4 w-4"/></Button><Button onClick={()=>setShowNew(!showNew)}><Plus className="mr-2 h-4 w-4"/>Add a new request</Button></div></div>
    {error&&<div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</div>}
    <div role="status" aria-live="polite" className="text-sm text-green-700">{notice}</div>
    {hq&&<label className={labelClass}>Studio<select className={selectClass} value={studio} onChange={e=>{setStudio(e.target.value);setSelectedId(null)}}><option value="all">All studios</option>{studios.map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>}
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{[["Tasks",work.length,"Improvements to how CURRENT works"],["Ready to check",work.filter(t=>t.status==="WAITING_CUSTOMER").length,"Waiting for your confirmation"],["Do first",work.filter(t=>t.priority==="URGENT"&&!terminal(t)).length,"Your studio’s urgent tasks"],["Customer issues",scoped.filter(t=>t.meta.kind==="case").length,"Help for individual customers"]].map(([label,value,detail])=><Card key={label}><CardContent className="p-4"><p className="text-sm text-gray-500">{label}</p><p className="mt-1 text-2xl font-semibold">{value}</p><p className="mt-1 text-xs text-gray-500">{detail}</p></CardContent></Card>)}</div>
    <div className="space-y-2"><div className="flex flex-wrap justify-between gap-2 text-sm"><span className="font-medium">Confirmed fixes</span><span className="text-gray-500">{confirmed} of {work.length} tasks confirmed</span></div><div className="h-2 overflow-hidden rounded-full bg-gray-200" role="progressbar" aria-label="Confirmed tasks" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}><div className="h-full bg-violet-500" style={{width:`${progress}%`}}/></div></div>
    <p className="rounded-xl border border-gray-200 bg-white p-4 text-sm leading-relaxed text-gray-600">Set a priority beside any item to tell us what matters most. Open its title to see the next step or add a note. When a fix is ready, we’ll ask you to check it. Your list and notes are visible only to your studio and CURRENT.</p>
    {showNew&&<Card><CardHeader><CardTitle>Add a new request</CardTitle><CardDescription>Check for an existing item first, then tell us what needs attention.</CardDescription></CardHeader><CardContent className="space-y-4">
      {hq&&<label className={labelClass}>Studio ID<Input value={draft.studioId} onChange={e=>setDraft({...draft,studioId:e.target.value})} placeholder="Studio ID"/></label>}
      <label className={labelClass}>Short title<Input maxLength={160} value={draft.title} onChange={e=>setDraft({...draft,title:e.target.value})}/></label>
      {duplicates.length>0&&<p className="text-sm text-amber-800">This title is already on the list. Open the existing issue and add a note.</p>}
      <label className={labelClass}>What happened?<Textarea maxLength={5000} value={draft.description} onChange={e=>setDraft({...draft,description:e.target.value})} placeholder="What were you trying to do? What did you expect, and what happened?"/></label>
      <label className={labelClass}>Priority<select className={selectClass} value={draft.priority} onChange={e=>setDraft({...draft,priority:e.target.value})}>{TASK_PRIORITIES.map(p=><option key={p} value={p}>{priorityLabels[p]}</option>)}</select></label>
      <div className="flex gap-2"><Button disabled={saving||!draft.title.trim()||!draft.description.trim()||duplicates.length>0} onClick={()=>void create()}>Add request</Button><Button variant="outline" onClick={()=>setShowNew(false)}>Cancel</Button></div>
    </CardContent></Card>}
    <div className="flex flex-wrap gap-2" aria-label="Tracker sections">{[["task","Tasks"],["case","Customer issues"],["milestone","Checklists"]].map(([value,label])=><Button key={value} variant={kind===value?"default":"outline"} aria-pressed={kind===value} onClick={()=>{setKind(value);setSelectedId(null)}}>{label} ({scoped.filter(t=>t.meta.kind===value).length})</Button>)}</div>
    <div className="grid gap-4 sm:grid-cols-2"><label className={labelClass}>Find an item<Input type="search" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search by problem or customer name"/></label><label className={labelClass}>Stage<select className={selectClass} value={stage} onChange={e=>setStage(e.target.value)}><option value="all">Show everything</option><option value="active">Open work</option>{TASK_STATUSES.map(s=><option value={s} key={s}>{statusLabels[s]}</option>)}</select></label></div>
    {selected?<Card id="task-tracker-selected" className="scroll-mt-20 border-violet-200"><CardHeader><div className="flex flex-wrap items-center justify-between gap-3"><p className="text-xs uppercase tracking-wide text-gray-500">{selected.meta.kind==="case"?"Customer issue":selected.meta.kind==="milestone"?"Checklist":"Improvement"} · {selected.meta.reference}</p><Button variant="ghost" size="sm" onClick={()=>setSelectedId(null)}>Close details</Button></div><CardTitle>{selected.title}</CardTitle><CardDescription className="whitespace-pre-wrap">{selected.meta.summary}</CardDescription></CardHeader><CardContent className="space-y-5">
      <div className="flex flex-wrap items-end gap-5"><label className={labelClass}>Your priority<select className={selectClass} disabled={saving} value={selected.priority} onChange={e=>void save({priority:e.target.value})}>{TASK_PRIORITIES.map(p=><option key={p} value={p}>{priorityLabels[p]}</option>)}</select></label><div className="space-y-2"><p className="text-sm font-medium text-gray-700">Progress</p><Status task={selected}/></div>{hq&&<label className={labelClass}>Update delivery status<select className={selectClass} disabled={saving} value={selected.status} onChange={e=>void save({status:e.target.value})}>{TASK_STATUSES.map(s=><option key={s} value={s}>{statusLabels[s]}</option>)}</select></label>}</div>
      <div className="max-w-3xl space-y-5">
        <div><h3 className="mb-1 font-semibold">What we know so far</h3><p className="whitespace-pre-wrap text-sm leading-relaxed text-gray-600">{selected.meta.evidence}</p>{selected.meta.asOf&&<p className="mt-2 text-xs text-gray-500">Last checked: {selected.meta.asOf}</p>}</div>
        <div><h3 className="mb-1 font-semibold">What CURRENT will do</h3><p className="whitespace-pre-wrap text-sm leading-relaxed text-gray-600">{selected.meta.nextAction}</p></div>
        {selected.meta.studioAction&&<div className="rounded-lg bg-violet-50 p-4"><h3 className="mb-1 font-semibold">What we need from you</h3><p className="whitespace-pre-wrap text-sm leading-relaxed text-gray-700">{selected.meta.studioAction}</p></div>}
        <div><h3 className="mb-1 font-semibold">How we’ll know it’s finished</h3><p className="whitespace-pre-wrap text-sm leading-relaxed text-gray-600">{selected.meta.doneWhen}</p></div>
      </div>
      {([['Related work',selected.meta.linkedWork],['Items on this checklist',selected.meta.children],['Needs these items first',selected.meta.dependencies]] as const).map(([label,refs])=>refs?.length?<div key={label} className="grid gap-2"><h3 className="text-sm font-semibold">{label}</h3>{refs.map(linked)}</div>:null)}
      <details key={selected.id} className="rounded-lg border border-gray-200 bg-gray-50 p-4">
        <summary className="cursor-pointer text-sm font-medium">Detailed checks and history</summary>
        <p className="mt-3 text-xs text-gray-500">Original review notes are kept here for reference. They describe what was known on the date shown; later updates appear in Notes & updates.</p>
        <div className="mt-4 grid gap-4">{(selected.meta.technicalDetails?[["Original title",selected.meta.technicalDetails.title],["Original description",selected.meta.technicalDetails.summary],["Checks and findings",selected.meta.technicalDetails.evidence],["Original next steps",selected.meta.technicalDetails.nextAction],["Original completion checks",selected.meta.technicalDetails.doneWhen],["Review status",selected.meta.technicalDetails.auditStatus],["Review date",selected.meta.technicalDetails.asOf],["Source",selected.meta.technicalDetails.source],["Scope notes",selected.meta.technicalDetails.boundary]]:[["Review status",selected.meta.auditStatus],["Source",selected.meta.source],["Scope notes",selected.meta.boundary]]).map(([label,value])=>value?<div key={label}><h4 className="text-xs font-semibold text-gray-700">{label}</h4><p className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-gray-600">{value}</p></div>:null)}</div>
        {selected.meta.aliases?.length?<p className="mt-4 text-xs text-gray-500">Earlier reports included in this item: {selected.meta.aliases.join(", ")}.</p>:null}
      </details>
      <div className="flex flex-wrap gap-2">{selected.status==="WAITING_CUSTOMER"&&<Button disabled={saving} onClick={()=>void save({status:"RESOLVED"})}><CheckCircle2 className="mr-2 h-4 w-4"/>Confirm fixed</Button>}{["WAITING_CUSTOMER","RESOLVED","CLOSED"].includes(selected.status)&&<Button variant="outline" disabled={saving} onClick={()=>void save({status:"OPEN"})}>Still an issue · reopen</Button>}</div>
      <div className="border-t pt-5"><h3 className="mb-3 font-semibold">Notes & updates</h3>{selected.notes.length===0?<p className="mb-4 text-sm text-gray-500">No notes yet. Add context for your studio and CURRENT.</p>:<div className="mb-4 grid gap-3">{selected.notes.map(n=><div key={n.id} className="rounded-lg bg-gray-50 p-3"><p className="text-xs text-gray-500">{n.author} · {new Date(n.createdAt).toLocaleString("en-GB")}</p><p className="mt-1 whitespace-pre-wrap break-words text-sm">{n.content}</p></div>)}</div>}<label className={labelClass}>Add a note<Textarea value={note} onChange={e=>setNote(e.target.value)} maxLength={5000} placeholder="Add context, a question or the result of your check…"/></label><Button className="mt-3" variant="outline" disabled={saving||!note.trim()} onClick={()=>void save({note})}>Save note</Button></div>
      {hq&&selected.meta.shared&&<div className="space-y-3 border-t pt-5"><label className={labelClass}>Shared delivery update<Textarea value={sharedNote} onChange={e=>setSharedNote(e.target.value)} maxLength={5000} placeholder="Product progress only. This update goes to every studio linked to this task."/></label><p className="text-xs text-gray-500">Studio notes, priorities and confirmations stay separate.</p><Button disabled={saving||!sharedNote.trim()} onClick={()=>void save({sharedUpdate:sharedNote})}>Publish shared update</Button></div>}
    </CardContent></Card>:<div className="flex items-center gap-3 rounded-xl border border-dashed border-gray-300 p-5 text-sm text-gray-500"><ClipboardList className="h-5 w-5"/>Open a title below to read the problem, the next step and anything we need from you.</div>}
    <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white"><table className="w-full text-left text-sm"><thead className="border-b bg-gray-50 text-xs text-gray-500"><tr><th className="p-4">What needs attention</th>{hq&&<th className="p-4">Studio</th>}<th className="p-4">Priority</th><th className="p-4">Status</th></tr></thead><tbody>{visible.map(t=><tr key={t.id} className={`border-b last:border-0 ${selectedId===t.id?"bg-violet-50":""}`}><td className="min-w-64 p-4"><button className="text-left font-semibold text-gray-900 underline-offset-4 hover:underline" onClick={()=>choose(t)} aria-label={`Open ${t.meta.reference}: ${t.title}`}>{t.title}</button><p className="mt-1 max-w-2xl text-sm leading-relaxed text-gray-600">{t.meta.summary}</p><p className="mt-2 text-xs text-gray-400">{t.meta.reference}</p></td>{hq&&<td className="p-4">{t.studioName}</td>}<td className="p-4"><select aria-label={`Priority for ${t.meta.reference}${hq?` · ${t.studioName}`:""}`} className={selectClass} disabled={saving} value={t.priority} onChange={e=>void save({priority:e.target.value},t)}>{TASK_PRIORITIES.map(p=><option key={p} value={p}>{priorityLabels[p]}</option>)}</select></td><td className="p-4"><Status task={t}/></td></tr>)}</tbody></table>{visible.length===0&&<p className="p-8 text-center text-sm text-gray-500">{tasks.length===0?"Your tracker is ready. Add your first request above.":"No items match these filters."}</p>}</div>
    <p className="text-xs text-gray-500">An item is only confirmed fixed after your studio checks it. Older findings are kept in its detailed history.</p>
  </div>
}
