import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { PrismaClient } from '@prisma/client'
import { encode } from 'next-auth/jwt'

const staging=process.env.SUPABASE_STAGING_DATABASE_URL
if(!staging)throw new Error('Explicit staging database required')
const base=process.env.TRACKER_TEST_URL||'http://localhost:3018'
if(!['localhost','127.0.0.1'].includes(new URL(base).hostname) && !new URL(base).hostname.includes('task-tracker'))throw new Error('Use the isolated tracker test URL')
const db=new PrismaClient({datasources:{db:{url:staging}}})
const secret=process.env.NEXTAUTH_SECRET
const created=[]
const checks=[]
let demoCookie
try{
  const studios=await db.studio.findMany({select:{id:true,subdomain:true,ownerId:true}})
  const studio=studios.find(s=>s.subdomain==='current-demo-admin')
  assert.ok(studio)
  const other=studios.find(s=>s.id!==studio.id)
  assert.ok(other)
  async function cookie(s,role='OWNER'){
    const token=await encode({secret,token:{id:s.ownerId,role,studioId:s.id,firstName:'Staging',lastName:'QA'},maxAge:3600})
    return `${base.startsWith('https')?'__Secure-':''}next-auth.session-token=${token}`
  }
  demoCookie=await cookie(studio)
  const otherCookie=await cookie(other)
  async function api(path='',method='GET',body,auth=demoCookie){
    const response=await fetch(base+'/api/task-tracker'+path,{method,headers:{'Content-Type':'application/json',...(auth?{cookie:auth}:{})},...(body?{body:JSON.stringify(body)}:{})})
    const data=await response.json();return {status:response.status,data}
  }
  assert.equal((await api('','GET',null,'')).status,403);checks.push('Unauthenticated access denied')
  assert.equal((await api('','GET',null,await cookie(studio,'TEACHER'))).status,403);checks.push('Teacher access denied')
  const list=await api();assert.equal(list.status,200);assert.ok(list.data.tasks.length>=7)
  assert.ok(list.data.tasks.every(t=>t.studioId===studio.id));checks.push('Demo studio sees only its own seeded tasks')
  const spoofList=await api('?studioId='+other.id);assert.ok(spoofList.data.tasks.every(t=>t.studioId===studio.id));checks.push('Query cannot override owner tenant')
  const title='Tracker QA '+Date.now()
  const create=await api('','POST',{title,description:'Fictional QA issue; safe to remove after testing.',studioId:other.id,priority:'MEDIUM'})
  assert.equal(create.status,201);created.push(create.data.id)
  let task=(await api()).data.tasks.find(t=>t.id===create.data.id)
  assert.equal(task.studioId,studio.id);checks.push('Create ignores foreign studio ID')
  assert.equal((await api('','POST',{title:title.toUpperCase()+'!',description:'Duplicate check'})).status,409);checks.push('Normalised duplicate title rejected')
  assert.equal((await api('/'+task.id,'PATCH',{status:'RESOLVED',updatedAt:task.updatedAt})).status,403);checks.push('Owner cannot prematurely complete work')
  assert.equal((await api('/'+task.id,'PATCH',{priority:'URGENT',updatedAt:task.updatedAt},otherCookie)).status,404);checks.push('Cross-studio write denied')
  const version=task.updatedAt
  assert.equal((await api('/'+task.id,'PATCH',{priority:'URGENT',note:'QA note <b>stays plain text</b>',updatedAt:version})).status,200)
  assert.equal((await api('/'+task.id,'PATCH',{priority:'LOW',updatedAt:version})).status,409);checks.push('Stale edit rejected without overwriting newer work')
  task=(await api()).data.tasks.find(t=>t.id===task.id)
  assert.equal(task.priority,'URGENT');assert.ok(task.notes.some(n=>n.content==='QA note <b>stays plain text</b>'));checks.push('Priority and note persisted after reload')
  const hidden=await api('','GET',null,otherCookie);assert.ok(!hidden.data.tasks.some(t=>t.id===task.id));checks.push('Private note/issue absent from other studio response')
  // The HQ actor here is an existing staging HQ admin, never an invented account.
  const hq=await db.user.findFirst({where:{role:'HQ_ADMIN'},select:{id:true}})
  assert.ok(hq)
  const hqCookie=await cookie({ownerId:hq.id,id:studio.id},'HQ_ADMIN')
  assert.equal((await api('/'+task.id,'PATCH',{status:'WAITING_CUSTOMER',updatedAt:task.updatedAt},hqCookie)).status,200)
  task=(await api()).data.tasks.find(t=>t.id===task.id)
  assert.equal((await api('/'+task.id,'PATCH',{status:'RESOLVED',updatedAt:task.updatedAt})).status,200)
  task=(await api()).data.tasks.find(t=>t.id===task.id);assert.equal(task.status,'RESOLVED')
  assert.equal((await api('/'+task.id,'PATCH',{status:'OPEN',updatedAt:task.updatedAt})).status,200);checks.push('HQ review, owner confirmation and reopening persist')
  writeFileSync('artifacts/studio-audit-2026-09-14/tracker-staging-api-qa.json',JSON.stringify({base,checks,passed:checks.length},null,2))
  // This private cookie file is only for opening the verified staging owner view.
  writeFileSync('.env.task-tracker-browser',JSON.stringify({base,cookie:demoCookie}),{mode:0o600})
  console.log(JSON.stringify({passed:checks.length,checks},null,2))
}finally{
  // Remove only records created by this run; the seven requested samples remain.
  if(created.length)await db.supportConversation.deleteMany({where:{id:{in:created},subject:{startsWith:'Tracker QA '},tags:{has:'task-tracker-v1'}}})
  await db.$disconnect()
}
