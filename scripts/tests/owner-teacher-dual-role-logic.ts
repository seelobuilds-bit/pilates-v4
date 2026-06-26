import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const repoRoot = process.cwd()

function read(relativePath: string) {
  return readFileSync(join(repoRoot, relativePath), "utf8")
}

function run() {
  const auth = read("src/lib/auth.ts")
  assert.match(auth, /user\.role === "OWNER"/)
  assert.doesNotMatch(auth, /user\.teacher\?\.studioId === studioId \? user\.teacher\.id : null/)

  const teacherLayout = read("src/app/(dashboard)/teacher/layout.tsx")
  assert.match(teacherLayout, /session\.user\.role !== "TEACHER"/)
  assert.doesNotMatch(teacherLayout, /session\.user\.role === "OWNER" && session\.user\.teacherId/)

  const teacherInvite = read("src/app/api/studio/teachers/route.ts")
  assert.match(teacherInvite, /where: \{ email \}/)
  assert.match(teacherInvite, /ownedStudio/)
  assert.match(teacherInvite, /teacher:/)
  assert.match(teacherInvite, /existingUser\?\.role === "OWNER" && existingUser\.ownedStudio\?\.id === auth\.studioId/)
  assert.match(teacherInvite, /needsInviteEmail = false/)
  assert.match(teacherInvite, /existingUser\.teacher && existingUser\.teacher\.studioId !== auth\.studioId/)
  assert.match(teacherInvite, /This owner account belongs to a different studio/)

  const mobileLogin = read("src/app/api/mobile/auth/login/route.ts")
  assert.match(mobileLogin, /const role = isOwnerForStudio \? "OWNER" : "TEACHER"/)
  assert.match(mobileLogin, /const teacherId = role === "TEACHER" \? user\.teacher\?\.id \|\| null : null/)

  const mobileMe = read("src/app/api/mobile/auth/me/route.ts")
  assert.match(mobileMe, /teacherId: decoded\.role === "TEACHER" \? user\.teacher\?\.id \|\| null : null/)

  console.log("Owner teacher dual role logic passed")
}

run()
