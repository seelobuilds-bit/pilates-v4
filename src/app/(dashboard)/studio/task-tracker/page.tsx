import { redirect } from "next/navigation"
import { getSession } from "@/lib/session"
import { TaskTracker } from "@/components/issues/task-tracker"

export default async function TaskTrackerPage(){
  const session=await getSession()
  if(session?.user.role!=="OWNER" || !session.user.studioId) redirect("/login")
  return <TaskTracker/>
}
