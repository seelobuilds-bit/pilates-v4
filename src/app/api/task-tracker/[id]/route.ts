import { NextResponse } from "next/server"
import { getSession } from "@/lib/session"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { trackerActor, trackerMutationOriginAllowed } from "@/lib/task-tracker"
import { TrackerError, updateTrackerTask } from "@/lib/task-tracker-store"

export async function PATCH(request: Request, context: {params:Promise<{id:string}>}) {
  if(!trackerMutationOriginAllowed(request)) return NextResponse.json({error:"Invalid request origin."},{status:403})
  const actor=trackerActor((await getSession())?.user)
  if(!actor) return NextResponse.json({error:"Studio administrator access required."},{status:403})
  if(actor.role==="OWNER"){const hidden=await requireStudioFeatureGate(actor.studioId!,"taskTrackerEnabled","Task Tracker");if(hidden) return hidden}
  const body=await request.json().catch(()=>null)
  if(!body || typeof body!=="object" || Array.isArray(body)) return NextResponse.json({error:"Invalid request."},{status:400})
  try {await updateTrackerTask(actor,(await context.params).id,body);return NextResponse.json({ok:true})}
  catch(error){return NextResponse.json({error:error instanceof TrackerError?error.message:"Could not save the issue."},{status:error instanceof TrackerError?error.status:500})}
}
