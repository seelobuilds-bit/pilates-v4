import { randomUUID } from "node:crypto"
import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { TASK_META_PREFIX, TASK_PRIORITIES, TASK_STATUSES, TASK_TRACKER_TAG, mayChangeTaskStatus, parseTaskMeta, taskFingerprint, taskIsDone, taskText, trackerScope, type TaskMeta, type TaskPriority, type TaskStatus, type TrackerActor, type TrackerTask } from "./task-tracker"

export class TrackerError extends Error {
  constructor(message: string, public status = 400) { super(message) }
}
const includeMessages = { messages: { orderBy: [{createdAt:"asc" as const},{id:"asc" as const}] } }
type Row = Prisma.SupportConversationGetPayload<{include: typeof includeMessages}>
function serialize(row: Row, studioName: string): TrackerTask {
  const metaMessage = row.messages.find(m=>m.isSystemMessage && parseTaskMeta(m.content))
  const meta = metaMessage ? parseTaskMeta(metaMessage.content)! : {reference:row.id,kind:"task" as const,shared:false,summary:row.subject,evidence:"",nextAction:"CURRENT will review this request.",doneWhen:"The studio confirms the agreed result.",auditStatus:"Reported",asOf:""}
  const completedAt=taskIsDone(row.status)?(row.resolvedAt??row.updatedAt).toISOString():null
  return {id:row.id,title:row.subject,studioId:row.studioId!,studioName,status:row.status,priority:row.priority,updatedAt:row.updatedAt.toISOString(),completedAt,meta,
    notes:row.messages.filter(m=>m.id!==metaMessage?.id).map(m=>({id:m.id,content:m.content,author:m.senderName,createdAt:m.createdAt.toISOString(),system:m.isSystemMessage}))}
}
export async function listTrackerTasks(actor: TrackerActor, studioId?: string | null) {
  const rows=await db.supportConversation.findMany({where:trackerScope(actor,studioId),include:includeMessages,orderBy:{createdAt:"asc"}})
  const studioIds=[...new Set(rows.map(r=>r.studioId).filter((id):id is string=>Boolean(id)))]
  const studios=await db.studio.findMany({where:{id:{in:studioIds}},select:{id:true,name:true}})
  const names=new Map(studios.map(s=>[s.id,s.name]))
  return rows.map(row=>serialize(row,names.get(row.studioId!) || "Studio"))
}
function messageData(actor: TrackerActor, content: string, system=false) {
  return {content,senderType:actor.role==="HQ_ADMIN"?"hq":"user",senderId:actor.userId,senderName:actor.name,isSystemMessage:system,isRead:true,attachments:[]}
}
export async function createTrackerTask(actor: TrackerActor, body: Record<string,unknown>) {
  const studioId=actor.role==="OWNER"?actor.studioId:taskText(body.studioId,120)
  if (!studioId) throw new TrackerError("Choose a studio.")
  const title=taskText(body.title,160),description=taskText(body.description,5000)
  if (!title || !description) throw new TrackerError("Add a title and description.")
  const priority=body.priority || "LOW"
  if(!TASK_PRIORITIES.includes(priority as TaskPriority)) throw new TrackerError("Invalid priority.")
  if(!await db.studio.findUnique({where:{id:studioId},select:{id:true}})) throw new TrackerError("Studio not found.",404)
  const id=randomUUID()
  const meta:TaskMeta={reference:`TASK-${id.slice(0,8).toUpperCase()}`,kind:"task",shared:false,summary:description,evidence:"Reported by the studio; awaiting review.",nextAction:"CURRENT reviews the request and records the next action.",doneWhen:"Agree the expected result, verify it and obtain studio confirmation.",auditStatus:"New report",asOf:new Date().toISOString().slice(0,10)}
  // Serialise same-studio creates, including retries and simultaneous requests.
  await db.$transaction(async tx=>{
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`task-tracker:${studioId}`}))::text`
    const existing=await tx.supportConversation.findMany({where:{studioId,tags:{has:TASK_TRACKER_TAG}},select:{subject:true}})
    if(existing.some(t=>taskFingerprint(t.subject)===taskFingerprint(title))) throw new TrackerError("An issue with this title already exists. Add a note to that issue instead.",409)
    await tx.supportConversation.create({data:{id,subject:title,studioId,category:"task_tracker",priority:priority as TaskPriority,tags:[TASK_TRACKER_TAG],unreadByHQ:false,unreadByUser:false,messages:{create:messageData(actor,TASK_META_PREFIX+JSON.stringify(meta),true)}}})
  })
  return id
}
export async function updateTrackerTask(actor: TrackerActor, id: string, body: Record<string,unknown>) {
  const allowed=new Set(["priority","status","note","updatedAt","sharedUpdate"])
  if(Object.keys(body).some(k=>!allowed.has(k))) throw new TrackerError("Unsupported task change.")
  if(!body.updatedAt || typeof body.updatedAt!=="string") throw new TrackerError("Reload the issue before saving.",409)
  if(!Number.isFinite(Date.parse(body.updatedAt))) throw new TrackerError("Invalid issue version.",400)
  const priority=body.priority as TaskPriority|undefined,status=body.status as TaskStatus|undefined
  const note=taskText(body.note,5000),sharedUpdate=taskText(body.sharedUpdate,5000)
  if(priority && !TASK_PRIORITIES.includes(priority)) throw new TrackerError("Invalid priority.")
  if(status && !TASK_STATUSES.includes(status)) throw new TrackerError("Invalid status.")
  if(sharedUpdate && actor.role!=="HQ_ADMIN") throw new TrackerError("Only CURRENT can publish a shared update.",403)
  if(!priority && !status && !note && !sharedUpdate) throw new TrackerError("Nothing to save.")
  await db.$transaction(async tx=>{
    const row=await tx.supportConversation.findFirst({where:{id,...trackerScope(actor)},include:includeMessages})
    if(!row) throw new TrackerError("Issue not found.",404)
    if(status && !mayChangeTaskStatus(actor.role,row.status,status)) throw new TrackerError("This status change is not available. Confirm a ready fix or reopen an issue.",403)
    const now=new Date(Math.max(Date.now(),row.updatedAt.getTime()+1))
    // resolvedAt is the date shown in the Completed list; it is kept only while the item is done.
    const statusData=status && status!==row.status?{status,resolvedAt:taskIsDone(status)?now:null,resolvedById:taskIsDone(status)?actor.userId:null}:{}
    const result=await tx.supportConversation.updateMany({where:{id,updatedAt:new Date(body.updatedAt as string),...trackerScope(actor)},data:{updatedAt:now,...(priority?{priority}:{}),...statusData}})
    if(result.count!==1) throw new TrackerError("This issue changed since you opened it. Refresh and try again.",409)
    if(note) await tx.supportMessage.create({data:{conversationId:id,...messageData(actor,note)}})
    if(priority && priority!==row.priority) await tx.supportMessage.create({data:{conversationId:id,...messageData(actor,`Priority changed from ${row.priority} to ${priority}.`,true)}})
    if(status && status!==row.status) await tx.supportMessage.create({data:{conversationId:id,...messageData(actor,`Status changed from ${row.status} to ${status}.`,true)}})
    if(sharedUpdate){
      const meta=row.messages.filter(m=>m.isSystemMessage).map(m=>parseTaskMeta(m.content)).find(Boolean)
      if(!meta?.shared) throw new TrackerError("This is not a shared task.")
      const linked=await tx.supportConversation.findMany({where:{tags:{hasEvery:[TASK_TRACKER_TAG,`shared:${meta.reference}`]}},select:{id:true}})
      for(const target of linked){
        await tx.supportMessage.create({data:{conversationId:target.id,...messageData(actor,sharedUpdate)}})
        if(target.id!==id) await tx.supportConversation.update({where:{id:target.id},data:{updatedAt:now}})
      }
    }
  })
}
