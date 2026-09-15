import { readFileSync } from "node:fs"
import { PrismaClient } from "@prisma/client"
import { importTrackerCatalog, type TrackerImportItem } from "../src/lib/task-tracker-import"

async function main(){
  const staging=process.env.SUPABASE_STAGING_DATABASE_URL
  const production=process.env.SUPABASE_PROD_DATABASE_URL
  if(!staging)throw new Error("Explicit SUPABASE_STAGING_DATABASE_URL required; there is no default database.")
  const parsed=new URL(staging)
  if(production && parsed.username===new URL(production).username)throw new Error("Staging and production identities match; refusing.")
  if(!parsed.username.startsWith("postgres."))throw new Error("Expected the identified staging pooler connection.")
  const client=new PrismaClient({datasources:{db:{url:staging}}})
  try{
    const studio=await client.studio.findUnique({where:{subdomain:"current-demo-admin"},select:{id:true,name:true,subdomain:true}})
    if(!studio)throw new Error("The existing current-demo-admin staging studio was not found.")
    const items=JSON.parse(readFileSync("scripts/fixtures/task-tracker-staging.json","utf8")) as TrackerImportItem[]
    if(items.some(i=>!i.reference.startsWith("SAMPLE-")||i.studioKeys.some(k=>k!=="sample")))throw new Error("Only fictional sample items are allowed by this staging seed.")
    console.log(JSON.stringify({studio:studio.subdomain,...await importTrackerCatalog(client,items,{sample:studio.id},process.argv.includes("--apply"))},null,2))
  }finally{await client.$disconnect()}
}
main().catch(e=>{console.error(e instanceof Error?e.message:"Staging seed failed");process.exitCode=1})
