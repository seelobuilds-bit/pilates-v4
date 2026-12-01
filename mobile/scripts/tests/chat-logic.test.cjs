// The new-look conversation's plain logic (day lines, "New" line, runs, Home dot). Run: pnpm test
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
const chat = loadTs('src/components/member/chat-logic.ts')

const at = (day, hh, mm = 0) => new Date(2026, 11, day, hh, mm)
const msg = (id, direction, when, extra = {}) => ({ id, channel: 'CHAT', direction, body: `Body ${id}`, fromName: direction === 'OUTBOUND' ? 'Kelly' : 'Ann B', createdAt: when.toISOString(), ...extra })
const bubbles = (rows) => rows.filter((row) => row.kind === 'message').map((row) => row.bubble)

test('day labels read like a chat app', () => {
  const now = at(9, 18)
  assert.equal(chat.chatDayLabel(at(9, 8), now), 'Today')
  assert.equal(chat.chatDayLabel(at(8, 23), now), 'Yesterday')
  assert.equal(chat.chatDayLabel(at(4, 12), now), 'Friday')
  assert.equal(chat.chatDayLabel(at(1, 12), now), 'Tue 1 Dec')
  assert.equal(chat.chatDayLabel(new Date(2025, 10, 3, 9), now), 'Mon 3 Nov 2025')
  assert.equal(chat.chatTime(at(9, 9, 5)), '09:05')
})

test('member view: own messages on the right, runs, day lines and "Sent" on the newest', () => {
  const now = at(9, 18)
  const rows = chat.chatRows({
    messages: [
      msg('a', 'OUTBOUND', at(7, 9)),
      msg('b', 'INBOUND', at(9, 9)),
      msg('c', 'INBOUND', at(9, 9, 3)),
      msg('d', 'OUTBOUND', at(9, 10), { channel: 'EMAIL', subject: ' Your plan ' }),
      msg('e', 'INBOUND', at(9, 11)),
    ],
    isClientView: true,
    studioName: 'balance',
    now,
  })
  assert.deepEqual(rows.filter((row) => row.kind === 'day').map((row) => row.label), ['Monday', 'Today'])
  const list = bubbles(rows)
  assert.deepEqual(list.map((bubble) => bubble.isMine), [false, true, true, false, true])
  assert.equal(list[0].sender, 'Kelly')
  assert.equal(list[1].sender, null)
  assert.deepEqual([list[1].firstInRun, list[1].lastInRun, list[2].firstInRun, list[2].lastInRun], [true, false, false, true])
  assert.equal(list[3].channelNote, 'By email')
  assert.equal(list[3].subject, 'Your plan')
  assert.deepEqual(list.filter((bubble) => bubble.showsSent).map((bubble) => bubble.id), ['e'])
})

test('the "New" line sits once, before the first studio message after the last look', () => {
  const rows = chat.chatRows({
    messages: [msg('a', 'OUTBOUND', at(9, 9)), msg('b', 'INBOUND', at(9, 9, 30)), msg('c', 'OUTBOUND', at(9, 10)), msg('d', 'OUTBOUND', at(9, 10, 1))],
    isClientView: true,
    unreadAfter: at(9, 9, 45).getTime(),
    now: at(9, 12),
  })
  const keys = rows.map((row) => row.key)
  assert.equal(keys.filter((key) => key === 'new-messages').length, 1)
  assert.equal(keys.indexOf('new-messages') + 1, keys.indexOf('c'))
})

test('messages on their way: sending and failed ones show last and never say "Sent"', () => {
  const rows = chat.chatRows({
    messages: [msg('a', 'OUTBOUND', at(9, 9))],
    pending: [{ id: 'p1', body: 'Hi', channel: 'CHAT', createdAt: at(9, 9, 1).toISOString(), state: 'failed' }],
    isClientView: true,
    now: at(9, 12),
  })
  const last = bubbles(rows).at(-1)
  assert.equal(last.id, 'p1')
  assert.equal(last.isMine, true)
  assert.equal(last.pending.state, 'failed')
  assert.equal(bubbles(rows).some((bubble) => bubble.showsSent), false)
})

test('team view: the team is on the right and each colleague is named; you are not', () => {
  const rows = chat.chatRows({
    messages: [msg('a', 'OUTBOUND', at(9, 9), { fromName: 'Kelly Doyle' }), msg('b', 'OUTBOUND', at(9, 9, 1), { fromName: 'Aoife Byrne' }), msg('c', 'INBOUND', at(9, 9, 2))],
    isClientView: false,
    currentUserName: 'Aoife Byrne',
    now: at(9, 12),
  })
  const list = bubbles(rows)
  assert.deepEqual(list.map((bubble) => bubble.isMine), [true, true, false])
  assert.deepEqual(list.map((bubble) => bubble.sender), ['Kelly Doyle', null, null])
})

test('Home dot only when the studio wrote after the last look', () => {
  const messages = [msg('a', 'INBOUND', at(9, 9)), msg('b', 'OUTBOUND', at(9, 10))]
  const latest = chat.latestStudioMessageAt(messages)
  assert.equal(latest, at(9, 10).getTime())
  assert.equal(chat.latestStudioMessageAt([msg('a', 'INBOUND', at(9, 9))]), null)
  assert.equal(chat.hasUnreadFromStudio(null, null), false)
  assert.equal(chat.hasUnreadFromStudio(latest, null), true)
  assert.equal(chat.hasUnreadFromStudio(latest, latest), false)
  assert.equal(chat.hasUnreadFromStudio(latest, latest - 1000), true)
})
