import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getSession } from "@/lib/session"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { trackerActor, trackerMutationOriginAllowed } from "@/lib/task-tracker"
import { TrackerError, createTrackerTask, listTrackerTasks } from "@/lib/task-tracker-store"

export async function GET(request: Request) {
  const actor=trackerActor((await getSession())?.user)
  if(!actor) return NextResponse.json({error:"Studio administrator access required."},{status:403})
  if(actor.role==="OWNER"){const hidden=await requireStudioFeatureGate(actor.studioId!,"taskTrackerEnabled","Task Tracker");if(hidden) return hidden}
  try {
    const tasks=await listTrackerTasks(actor,new URL(request.url).searchParams.get("studioId"))
    // CURRENT chooses the studio for a new request by name, including studios with no items yet.
    const studios=actor.role==="HQ_ADMIN"?await db.studio.findMany({select:{id:true,name:true},orderBy:{name:"asc"}}):undefined
    return NextResponse.json({tasks,role:actor.role,...(studios?{studios}:{})},{headers:{"Cache-Control":"private, no-store"}})
  }
  catch { return NextResponse.json({error:"Could not load the tracker."},{status:500}) }
}
export async function POST(request: Request) {
  if(!trackerMutationOriginAllowed(request)) return NextResponse.json({error:"Invalid request origin."},{status:403})
  const actor=trackerActor((await getSession())?.user)
  if(!actor) return NextResponse.json({error:"Studio administrator access required."},{status:403})
  if(actor.role==="OWNER"){const hidden=await requireStudioFeatureGate(actor.studioId!,"taskTrackerEnabled","Task Tracker");if(hidden) return hidden}
  const body=await request.json().catch(()=>null)
  if(!body || typeof body!=="object" || Array.isArray(body)) return NextResponse.json({error:"Invalid request."},{status:400})
  try { return NextResponse.json({id:await createTrackerTask(actor,body)},{status:201}) }
  catch(error){return NextResponse.json({error:error instanceof TrackerError?error.message:"Could not create the issue."},{status:error instanceof TrackerError?error.status:500})}
}
