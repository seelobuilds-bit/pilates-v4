// The new team look's plain logic (switch, tabs, Today and Schedule sums, roster, figures). Run: pnpm test
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const Module = require('node:module')
const ts = require('typescript')
const mobile = path.resolve(__dirname, '../..')
function loadTs(relative) {
  const file = path.resolve(mobile, relative)
  const mod = new Module(file, module)
  mod.require = (id) => require(id)
  mod._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, file)
  return mod.exports
}
const logic = loadTs('src/components/staff/staff-logic.ts')

const at = (hh, mm = 0) => new Date(2026, 11, 1, hh, mm).toISOString()
const cls = (id, start, end, extra = {}) => ({ id, startTime: start, endTime: end, capacity: 10, bookedCount: 5, ...extra })

test('switch: off unless the server says so; the development override wins', () => {
  assert.deepEqual(logic.resolveStaffAppSettings(null), { newLook: false, photos: [] })
  assert.deepEqual(logic.resolveStaffAppSettings({ staffApp: { newLook: false, photos: [] } }), { newLook: false, photos: [] })
  assert.deepEqual(logic.resolveStaffAppSettings({ staffApp: { newLook: true, photos: ['https://a'] } }), { newLook: true, photos: ['https://a'] })
  assert.deepEqual(logic.resolveStaffAppSettings(null, { newLook: '1', photos: ' https://x , ,https://y' }), { newLook: true, photos: ['https://x', 'https://y'] })
  assert.deepEqual(logic.resolveStaffAppSettings({ staffApp: { newLook: true, photos: [] } }, { newLook: null, photos: null }), { newLook: true, photos: [] })
  assert.equal(logic.isStaffRole('OWNER'), true)
  assert.equal(logic.isStaffRole('TEACHER'), true)
  assert.equal(logic.isStaffRole('CLIENT'), false)
})

test('tabs follow the studio switches and never pass five', () => {
  const names = (role, features) => logic.staffTabs(role, features).map((tab) => tab.label)
  assert.deepEqual(names('OWNER', null), ['Today', 'Schedule', 'Inbox', 'Figures', 'Studio'])
  assert.deepEqual(names('OWNER', { inboxEnabled: false, reportsEnabled: false }), ['Today', 'Schedule', 'Studio'])
  assert.deepEqual(names('TEACHER', { teacherInboxEnabled: true, classFlowsEnabled: true, teacherReportsEnabled: true }), ['Today', 'Schedule', 'Inbox', 'Flows', 'Studio'])
  assert.deepEqual(names('TEACHER', { teacherInboxEnabled: false, classFlowsEnabled: false }), ['Today', 'Schedule', 'Studio'])
  const tabs = logic.staffTabs('OWNER', null)
  assert.equal(logic.staffTabFor('schedule/[sessionId]', tabs), 'schedule')
  assert.equal(logic.staffTabFor('reports/[metricId]', tabs), 'reports')
  assert.equal(logic.staffTabFor('people/[clientId]', tabs), 'workspace')
  assert.equal(logic.staffTabFor('profile', tabs), 'workspace')
  assert.equal(logic.staffTabFor('index', tabs), 'index')
})

test('Studio grid: no tabs, no Home/Schedule/Settings; teacher Figures lives here', () => {
  const ws = [
    { id: 'teacher-dashboard', label: 'Dashboard', description: '', icon: 'speedometer-outline', target: 'native', nativeRoute: '/(app)' },
    { id: 'teacher-reports', label: 'Reports', description: '', icon: 'bar-chart-outline', target: 'native', nativeRoute: '/(app)/reports' },
    { id: 'teacher-schedule', label: 'My Schedule', description: '', icon: 'calendar-outline', target: 'native', nativeRoute: '/(app)/schedule' },
    { id: 'teacher-class-flows', label: 'Class Flows', description: '', icon: 'play-circle-outline', target: 'native', nativeRoute: '/(app)/class-flows' },
    { id: 'teacher-clients', label: 'Clients', description: '', icon: 'people-outline', target: 'native', nativeRoute: '/(app)/people' },
    { id: 'teacher-inbox', label: 'Inbox', description: '', icon: 'mail-open-outline', target: 'native', nativeRoute: '/(app)/inbox' },
    { id: 'teacher-social', label: 'Social Media', description: '', icon: 'images-outline', target: 'native', nativeRoute: '/(app)/social' },
    { id: 'teacher-settings', label: 'Settings', description: '', icon: 'settings-outline', target: 'native', nativeRoute: '/(app)/profile' },
  ]
  const tiles = logic.staffStudioTiles('TEACHER', ws, null)
  assert.deepEqual(tiles.map((tile) => tile.title), ['Figures', 'Clients', 'Growth'])
  assert.equal(tiles[1].icon, 'people')
  // Inbox off: it is not a tab, so (if the list had it) it would show as a tile.
  const noInbox = logic.staffStudioTiles('TEACHER', ws, { teacherInboxEnabled: false, classFlowsEnabled: false })
  assert.ok(noInbox.some((tile) => tile.route === '/(app)/class-flows'))
})

test('Today hero picks the class on now, else next, else the last one', () => {
  const items = [cls('a', at(9), at(10)), cls('b', at(12), at(13)), cls('c', at(18), at(19))]
  assert.deepEqual(logic.heroClass(items, new Date(2026, 11, 1, 9, 30).getTime()), { item: items[0], phase: 'live' })
  assert.deepEqual(logic.heroClass(items, new Date(2026, 11, 1, 10, 30).getTime()), { item: items[1], phase: 'next' })
  assert.deepEqual(logic.heroClass(items, new Date(2026, 11, 1, 20).getTime()), { item: items[2], phase: 'done' })
  assert.equal(logic.heroClass([], Date.now()), null)
  const now = new Date(2026, 11, 1, 11, 35).getTime()
  assert.equal(logic.startsIn(at(12), now), 'in 25 min')
  assert.equal(logic.startsIn(at(12, 40), now), 'in 1 h 5 min')
  assert.equal(logic.startsIn(at(18), now, () => '18:00'), 'at 18:00')
})

test('day sums, and unknown check-ins stay unknown', () => {
  const day = logic.daySummary([
    cls('a', at(9), at(10), { bookedCount: 8, capacity: 10, checkedInCount: 6, waitlistCount: 0 }),
    cls('b', at(12), at(13), { bookedCount: 10, capacity: 10, checkedInCount: 0, waitlistCount: 3 }),
  ])
  assert.deepEqual(day, { classes: 2, booked: 18, capacity: 20, fullPercent: 90, checkedIn: 6, waitlist: 3, classesWithWaitlist: 1 })
  assert.equal(logic.daySummaryLine(day), '2 classes · 18 booked · 90% full')
  const old = logic.daySummary([cls('a', at(9), at(10))])
  assert.equal(old.checkedIn, null)
  assert.equal(old.waitlist, null)
  assert.equal(logic.daySummaryLine(logic.daySummary([])), 'No classes')
  assert.equal(logic.fillRatio({ capacity: 0, bookedCount: 3 }), 0)
  assert.equal(logic.isFull({ capacity: 10, bookedCount: 10 }), true)
})

test('roster: one tap checks in, again undoes; only attendance statuses change', () => {
  assert.equal(logic.nextCheckStatus('CONFIRMED'), 'COMPLETED')
  assert.equal(logic.nextCheckStatus('NO_SHOW'), 'COMPLETED')
  assert.equal(logic.nextCheckStatus('COMPLETED'), 'CONFIRMED')
  assert.equal(logic.nextCheckStatus('PENDING'), null)
  assert.equal(logic.nextCheckStatus('CANCELLED'), null)
  assert.equal(logic.rosterStatusLabel('COMPLETED'), 'Here')
  assert.equal(logic.rosterStatusLabel('NO_SHOW'), 'No-show')
  assert.equal(logic.rosterMatches('COMPLETED', 'waiting'), false)
  assert.equal(logic.rosterMatches('NO_SHOW', 'waiting'), true)
  assert.equal(logic.rosterMatches('COMPLETED', 'here'), true)
  assert.equal(logic.initials('aoife', 'brennan'), 'AB')
  assert.equal(logic.initials('', ''), '?')
})

test('figures: change words, bars and date ranges', () => {
  assert.equal(logic.changeTone(12), 'up')
  assert.equal(logic.changeTone(-3), 'down')
  assert.equal(logic.changeTone(0), 'flat')
  assert.equal(logic.changeLabel(12), '+12% vs before')
  assert.equal(logic.changeLabel(-3), '-3% vs before')
  assert.equal(logic.changeLabel(0), 'Same as before')
  const series = [{ metrics: { revenue: 50 } }, { metrics: { revenue: 100 } }, { metrics: {} }]
  assert.deepEqual(logic.seriesBars(series, 'revenue'), [0.5, 1, 0])
  assert.deepEqual(logic.seriesBars([{ metrics: { revenue: 0 } }], 'revenue'), [0])
  assert.deepEqual(logic.lastDaysRange(7, new Date(2026, 11, 1, 15)), { startDate: '2026-11-25', endDate: '2026-12-01' })
  assert.deepEqual(logic.lastDaysRange(1, new Date(2026, 11, 1, 15)), { startDate: '2026-12-01', endDate: '2026-12-01' })
})

test('figures: picked dates are what the server is asked for, and picking new dates reloads', () => {
  // December 2026: on iPhone the picked dates never reached the server (the screen kept the
  // 7-day numbers). Android must keep asking for exactly the picked days and reload on a change.
  const screen = fs.readFileSync(path.resolve(mobile, 'src/components/staff/staff-figures.tsx'), 'utf8')
  assert.match(screen, /days === "custom"\s*\?\s*\{ startDate: dayKey\(custom\.start\), endDate: dayKey\(custom\.end\) \}/)
  assert.match(screen, /\}, \[custom, days, token\]\)/, 'the loader depends on the picked dates, so picking reloads')
  assert.match(screen, /onApply=\{\(next\) => \{ setCustom\(next\); setDays\("custom"\)/)
  const api = fs.readFileSync(path.resolve(mobile, 'src/lib/api.ts'), 'utf8')
  const reports = api.slice(api.indexOf('reports(token: string'), api.indexOf('schedule(token: string'))
  assert.match(reports, /startDate: params\?\.startDate/)
  assert.match(reports, /endDate: params\?\.endDate/)
})
