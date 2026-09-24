import { createHash } from "node:crypto"
import type { PrismaClient, Prisma } from "@prisma/client"
import { TASK_META_PREFIX, TASK_TRACKER_TAG, taskIsDone, taskReference, validateTrackerCompletions, type TaskMeta, type TaskPriority, type TaskStatus, type TrackerCompletion } from "./task-tracker"

type StudioTaskCopy = Partial<Pick<TaskMeta,"summary"|"evidence"|"nextAction"|"doneWhen"|"source"|"auditStatus"|"boundary"> & {title:string}>
// completedAt dates work that is imported already finished; it becomes the date in the Completed list.
export type TrackerImportItem = TaskMeta & {title:string;studioKeys:string[];priority:TaskPriority;status:TaskStatus;completedAt?:string;studioOverrides?:Record<string,StudioTaskCopy>}
export const taskImportId=(studioId:string,reference:string)=>"tracker_"+createHash("sha256").update(`${studioId}:${reference}`).digest("hex").slice(0,32)
export function projectTrackerItem(item:TrackerImportItem,studioKey:string):TrackerImportItem {
  if(!item.studioKeys.includes(studioKey))throw new Error("Task does not belong to this studio")
  const {studioOverrides,...base}=item
  const copy=studioOverrides?.[studioKey]
  if(!item.shared && item.studioKeys.length>1 && !copy)throw new Error(`Studio-specific evidence is required for ${item.reference}/${studioKey}`)
  const allowed=new Set(["title","summary","evidence","nextAction","doneWhen","source","auditStatus","boundary"])
  if(copy && Object.keys(copy).some(key=>!allowed.has(key)))throw new Error("Unsupported studio-specific field")
  return {...base,...copy,studioKeys:[studioKey]}
}
export function studioTaskMeta(item:TrackerImportItem):TaskMeta {
  if(!item.shared && item.studioKeys.length>1)throw new Error("Project private evidence to one studio before serializing")
  const {title,studioKeys,priority,status,completedAt,studioOverrides,...meta}=item
  void title;void studioKeys;void priority;void status;void completedAt;void studioOverrides
  if(meta.shared && meta.reference.startsWith("RRF-")){
    // Cross-studio product records must not carry another studio's customer evidence.
    // The full audit remains in the private catalog; named cases are tenant scoped.
    meta.evidence=`Shared product assessment: ${meta.auditStatus}. Customer-specific evidence and repairs are recorded in each studio's private linked cases.`
    meta.source="Studio audit, 14 September 2026"
    if(meta.reference==="RRF-018")meta.nextAction="Verify payment-to-credit settlement and duplicate-event safeguards. Reconcile affected customers through their separate private case records before making any adjustment."
    if(meta.reference==="RRF-026")meta.nextAction="Verify automatic receipt availability and resend across supported payment journeys; follow up on individual receipt requests through the studio's private cases."
  }
  return meta
}
export function validateTrackerCatalog(items:TrackerImportItem[]) {
  const seen=new Set<string>()
  for(const item of items){
    if(!item.reference || !item.title || !Array.isArray(item.studioKeys) || !item.studioKeys.length)throw new Error("Invalid tracker item")
    if(seen.has(item.reference))throw new Error(`Duplicate reference: ${item.reference}`)
    if(item.completedAt!==undefined && (!taskIsDone(item.status) || !Number.isFinite(Date.parse(item.completedAt))))throw new Error(`Completion date needs a finished item and a valid date: ${item.reference}`)
    seen.add(item.reference)
  }
  for(const item of items)for(const ref of [...(item.children||[]),...(item.dependencies||[]),...(item.linkedWork||[])])if(!seen.has(ref))throw new Error(`Unresolved link: ${item.reference} -> ${ref}`)
}
export async function importTrackerCatalog(client:PrismaClient,items:TrackerImportItem[],studioMap:Record<string,string>,apply=false){
  validateTrackerCatalog(items)
  const report={created:0,updatedEvidence:0,existing:0,planned:0}
  // A transaction and studio lock make imports repeatable across simultaneous runs.
  await client.$transaction(async(tx:Prisma.TransactionClient)=>{
    for(const studioId of Object.values(studioMap).sort())await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`task-tracker:${studioId}`}))::text`
    for(const item of items)for(const key of item.studioKeys){
      const studioId=studioMap[key]
      if(!studioId)throw new Error(`Studio mapping missing: ${key}`)
      const projected=projectTrackerItem(item,key)
      if(item.aliases?.length){
        const alias=await tx.supportConversation.findFirst({where:{studioId,tags:{hasSome:item.aliases}},select:{id:true}})
        if(alias)throw new Error(`An older merged reference needs review before importing ${key}/${item.reference}`)
      }
      const matches=await tx.supportConversation.findMany({where:{studioId,OR:[{id:taskImportId(studioId,item.reference)},{tags:{has:item.reference}}]},select:{id:true,tags:true}})
      if(matches.length>1)throw new Error(`Existing duplicate needs review: ${key}/${item.reference}`)
      const existing=matches[0],id=existing?.id||taskImportId(studioId,item.reference)
      if(existing)report.existing++
      else report.planned++
      if(!apply)continue
      const {title,priority,status}=projected
      const meta=studioTaskMeta(projected)
      const tags=[...new Set([...(existing?.tags||[]),TASK_TRACKER_TAG,item.reference,...(item.shared?[`shared:${item.reference}`]:[])])]
      if(existing)await tx.supportConversation.update({where:{id},data:{subject:title,tags}})
      else{
        const resolvedAt=taskIsDone(status)?new Date(projected.completedAt??Date.now()):null
        await tx.supportConversation.create({data:{id,studioId,subject:title,tags,priority,status,resolvedAt,category:"task_tracker",unreadByHQ:false,unreadByUser:false}})
        report.created++
      }
      // Refresh only the source evidence. Never overwrite studio notes, priority or verification.
      const metadataId=taskImportId(studioId,item.reference)+"_meta"
      const content=TASK_META_PREFIX+JSON.stringify(meta)
      await tx.supportMessage.upsert({where:{id:metadataId},create:{id:metadataId,conversationId:id,content,senderType:"hq",senderId:"task-tracker-import",senderName:"CURRENT audit",isSystemMessage:true,isRead:true,attachments:[]},update:{content}})
      report.updatedEvidence++
    }
  },{timeout:120000,maxWait:10000})
  return report
}
// Marks existing open items completed for CURRENT, as the HQ button would, with a note saying what was done.
// Items already finished or changed meanwhile are left alone and reported.
export async function completeTrackerItems(client:PrismaClient,studioId:string,completions:TrackerCompletion[],apply=false){
  validateTrackerCompletions(completions)
  const report={completed:[] as string[],alreadyDone:[] as string[],notFound:[] as string[],changed:[] as string[]}
  await client.$transaction(async(tx:Prisma.TransactionClient)=>{
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`task-tracker:${studioId}`}))::text`
    // Match on the reference the board shows, so a studio's own requests (no reference tag) are found too.
    const rows=await tx.supportConversation.findMany({where:{studioId,tags:{has:TASK_TRACKER_TAG}},select:{id:true,status:true,updatedAt:true,messages:{where:{isSystemMessage:true},orderBy:[{createdAt:"asc"},{id:"asc"}],select:{content:true,isSystemMessage:true}}}})
    const byReference=new Map<string,typeof rows>()
    for(const row of rows){const reference=taskReference(row.id,row.messages);byReference.set(reference,[...(byReference.get(reference)||[]),row])}
    for(const item of completions){
      const matches=byReference.get(item.reference)||[]
      if(matches.length>1)throw new Error(`Existing duplicate needs review: ${item.reference}`)
      const row=matches[0]
      if(!row){report.notFound.push(item.reference);continue}
      if(taskIsDone(row.status)){report.alreadyDone.push(item.reference);continue}
      if(!apply){report.completed.push(item.reference);continue}
      const now=new Date(Math.max(Date.now(),row.updatedAt.getTime()+1))
      const result=await tx.supportConversation.updateMany({where:{id:row.id,status:row.status,updatedAt:row.updatedAt},data:{status:"RESOLVED",resolvedAt:item.completedAt?new Date(item.completedAt):now,resolvedById:null,updatedAt:now}})
      if(result.count!==1){report.changed.push(item.reference);continue}
      const author={senderType:"hq",senderId:"task-tracker-import",senderName:"CURRENT",isRead:true,attachments:[]}
      await tx.supportMessage.create({data:{conversationId:row.id,content:item.note.trim(),isSystemMessage:false,createdAt:now,...author}})
      await tx.supportMessage.create({data:{conversationId:row.id,content:`Status changed from ${row.status} to RESOLVED.`,isSystemMessage:true,createdAt:new Date(now.getTime()+1),...author}})
      report.completed.push(item.reference)
    }
  },{timeout:120000,maxWait:10000})
  return report
}
