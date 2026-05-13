import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"

const repoRoot = process.cwd()

function readSource(file: string) {
  const absolutePath = path.join(repoRoot, file)
  assert.equal(existsSync(absolutePath), true, `Expected ${file} to exist`)
  return readFileSync(absolutePath, "utf8")
}

const schema = readSource("prisma/schema.prisma")
const noteHelper = readSource("src/lib/client-notes.ts")
const ownerNotesRoute = readSource("src/app/api/studio/clients/[clientId]/notes/route.ts")
const ownerNoteRoute = readSource("src/app/api/studio/clients/[clientId]/notes/[noteId]/route.ts")
const teacherNotesRoute = readSource("src/app/api/teacher/clients/[clientId]/notes/route.ts")
const teacherNoteRoute = readSource("src/app/api/teacher/clients/[clientId]/notes/[noteId]/route.ts")
const notesPanel = readSource("src/components/clients/client-notes-panel.tsx")

assert.match(schema, /model ClientNote \{[\s\S]*authorUserId\s+String[\s\S]*authorName\s+String[\s\S]*authorRole\s+String/, "ClientNote should store author id, name, and role")
assert.match(schema, /model ClientNote \{[\s\S]*editedAt\s+DateTime\?[\s\S]*editedByUserId\s+String\?[\s\S]*editedByName\s+String\?/, "ClientNote should store edit metadata")
assert.match(schema, /model Client \{[\s\S]*staffNotes\s+String\?\s+@db\.Text/, "Legacy staffNotes should remain available during migration")

assert.match(noteHelper, /displayName \|\| session\.user\.email \|\| "Studio team"/, "Client note helper should avoid blank author names")
assert.match(noteHelper, /role: session\.user\.role \|\| "TEAM"/, "Client note helper should avoid blank author roles")
assert.match(noteHelper, /normalizeClientNoteContent[\s\S]*value\.trim\(\)/, "Client note content should be trimmed")

assert.match(ownerNotesRoute, /requireOwnerStudioAccess/, "Owner note list/create route should require owner studio access")
assert.match(ownerNotesRoute, /studioId: auth\.studioId/, "Owner note list/create route should scope notes to owner studio")
assert.match(ownerNotesRoute, /legacyStaffNotes: client\.staffNotes/, "Owner note list should return legacy staff notes")
assert.match(ownerNotesRoute, /authorUserId: author\.userId[\s\S]*authorName: author\.name[\s\S]*authorRole: author\.role/, "Owner note create should persist author metadata")

assert.match(ownerNoteRoute, /requireOwnerStudioAccess/, "Owner note edit route should require owner studio access")
assert.match(ownerNoteRoute, /id: noteId,[\s\S]*clientId,[\s\S]*studioId: auth\.studioId/, "Owner note edit should scope note to client and studio")
assert.match(ownerNoteRoute, /editedAt: new Date\(\)[\s\S]*editedByUserId: editor\.userId[\s\S]*editedByName: editor\.name/, "Owner note edit should persist edit metadata")

assert.match(teacherNotesRoute, /verifyTeacherClientAccess/, "Teacher notes should verify client access")
assert.match(teacherNotesRoute, /classSession:\s*\{\s*teacherId,/, "Teacher access should be based on teacher class bookings")
assert.match(teacherNotesRoute, /canEdit: note\.authorUserId === session\.user\.id/, "Teacher note list should expose edit permission per note")
assert.match(teacherNotesRoute, /legacyStaffNotes: client\.staffNotes/, "Teacher note list should return legacy staff notes")
assert.match(teacherNotesRoute, /authorRole: author\.role/, "Teacher note create should persist author role")

assert.match(teacherNoteRoute, /note\.authorUserId !== userId/, "Teacher note edit should block notes authored by others")
assert.match(teacherNoteRoute, /You can only edit notes that you created/, "Teacher note edit should return a clear author-permission error")
assert.match(teacherNoteRoute, /editedAt: new Date\(\)[\s\S]*editedByUserId: editor\.userId[\s\S]*editedByName: editor\.name/, "Teacher note edit should persist edit metadata")

assert.match(notesPanel, /formatNoteTimestamp\(note\.createdAt\)/, "Client notes panel should show created timestamp")
assert.match(notesPanel, /formatRoleLabel\(note\.authorRole\)/, "Client notes panel should show author role")
assert.match(notesPanel, /Edited \{formatNoteTimestamp\(note\.editedAt\)\}/, "Client notes panel should show edit timestamp")
assert.match(notesPanel, /const canEdit = note\.canEdit !== false/, "Client notes panel should hide edit controls when canEdit is false")

console.log("Client notes logic passed")
