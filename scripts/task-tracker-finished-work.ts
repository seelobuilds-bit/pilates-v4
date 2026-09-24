import { readFileSync } from "node:fs"
import { PrismaClient } from "@prisma/client"
import { completeTrackerItems, importTrackerCatalog, type TrackerImportItem } from "../src/lib/task-tracker-import"
import { taskIsDone, type TrackerCompletion } from "../src/lib/task-tracker"

// Adds already-finished work to one studio's tracker and marks listed open items completed.
// Dry run by default; --apply writes tracker records only (no customer messages, bookings or payments).
// Usage: ts-node scripts/task-tracker-finished-work.ts --target local|staging|production --studio <subdomain> --file <list.json> [--apply]
type FinishedWorkList = {studio:string;add:TrackerImportItem[];complete:TrackerCompletion[]}
const targets={local:"DATABASE_URL",staging:"SUPABASE_STAGING_DATABASE_URL",production:"SUPABASE_PROD_DATABASE_URL"} as const

function option(name:string){
  const index=process.argv.indexOf(name)
  return index>0?process.argv[index+1]:undefined
}
async function main(){
  const target=option("--target") as keyof typeof targets|undefined
  const subdomain=option("--studio"),file=option("--file"),apply=process.argv.includes("--apply")
  if(!target || !targets[target] || !subdomain || !file)throw new Error("Usage: --target local|staging|production --studio <subdomain> --file <list.json> [--apply]")
  const url=process.env[targets[target]]
  if(!url)throw new Error(`${targets[target]} is not set; there is no default database.`)
  if(target==="local" && !["localhost","127.0.0.1"].includes(new URL(url).hostname))throw new Error("The local target must be a database on this machine.")
  const list=JSON.parse(readFileSync(file,"utf8")) as FinishedWorkList
  if(list.studio!==subdomain)throw new Error(`This list is for ${list.studio}, not ${subdomain}.`)
  // Customer issues carry private evidence and belong to the reviewed catalog import, not this list.
  for(const item of list.add){
    if(item.kind==="case")throw new Error(`Customer issues cannot be added from this list: ${item.reference}`)
    if(!taskIsDone(item.status) || !item.completedAt)throw new Error(`Only finished work with a completion date can be added: ${item.reference}`)
    if(item.studioKeys.length!==1 || item.studioKeys[0]!==subdomain)throw new Error(`Item must belong to ${subdomain} only: ${item.reference}`)
  }
  const client=new PrismaClient({datasources:{db:{url}}})
  try{
    const studio=await client.studio.findUnique({where:{subdomain},select:{id:true,name:true}})
    if(!studio)throw new Error(`Studio ${subdomain} was not found.`)
    const added=await importTrackerCatalog(client,list.add,{[subdomain]:studio.id},apply)
    const completed=await completeTrackerItems(client,studio.id,list.complete,apply)
    console.log(JSON.stringify({target,studio:studio.name,mode:apply?"applied":"dry run",added,completed},null,2))
  }finally{await client.$disconnect()}
}
main().catch(e=>{console.error(e instanceof Error?e.message:"Finished-work import failed");process.exitCode=1})
