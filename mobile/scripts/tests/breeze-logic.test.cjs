// Breeze in the owner app: the plain logic (answer text, streaming lines, cards, notification taps). Run: pnpm test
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
const bz = loadTs('src/components/staff/breeze-logic.ts')
const launch = loadTs('src/lib/breeze-launch.ts')

const answer = (extra = {}) => ({ id: 'a', role: 'breeze', text: '', files: [], cards: [], pending: true, ...extra })
const change = (extra = {}) => ({
  id: 'c1', kind: 'studio_action', title: 'Cancel class', summary: 'Cancel Tuesday 9am', risk: 'normal', page: '/studio/schedule',
  steps: [{ label: 'Cancel the class', name: 'cancel', risk: 'normal', details: ['Tue 9:00'] }], ...extra,
})
const campaign = (extra = {}) => ({
  id: 'k1', kind: 'campaign_draft', groupName: 'Lapsed', rules: ['No visit in 21 days'], match: 'all', matching: 1234, canEmail: 1,
  campaignName: 'Come back', subject: 'We miss you', body: 'Hello', ...extra,
})

test('answer text: headings, lists, tables, bold, code and safe links only', () => {
  const blocks = bz.parseBreezeMarkdown([
    '## This week',
    'You had **42** bookings and `3` no-shows.',
    '',
    '- Monday was busiest',
    '- Friday was quiet',
    '',
    '1. First',
    '2. Second',
    '',
    '| Class | Booked |',
    '|---|---|',
    '| Reformer | 12 |',
    '| Mat | 8 |',
    '',
    'See [the timetable](/studio/schedule) or [this](https://evil.example) or [talk to us](/studio/talk-to-current).',
  ].join('\n'))
  assert.deepEqual(blocks.map((block) => block.type), ['heading', 'paragraph', 'list', 'list', 'table', 'paragraph'])
  assert.deepEqual(blocks[1].inlines.map((part) => part.type), ['text', 'bold', 'text', 'code', 'text'])
  assert.equal(blocks[2].ordered, false)
  assert.equal(blocks[3].ordered, true)
  assert.equal(blocks[4].rows.length, 2)
  assert.equal(blocks[4].head[1][0].text, 'Booked')
  const links = blocks[5].inlines.filter((part) => part.type === 'link')
  assert.deepEqual(links.map((link) => link.href), ['/studio/schedule', '/studio/talk-to-current'])
  assert.ok(blocks[5].inlines.some((part) => part.type === 'text' && part.text === 'this'))
})

test('links: the team link becomes the pill, others open the website page', () => {
  assert.deepEqual(bz.breezeLinkTarget('/studio/talk-to-current', 'https://staging.thecurrent.app/'), { kind: 'team', url: 'https://staging.thecurrent.app/studio/talk-to-current' })
  assert.deepEqual(bz.breezeLinkTarget('/studio/clients?tab=lapsed', 'https://x.app'), { kind: 'page', url: 'https://x.app/studio/clients?tab=lapsed' })
  assert.equal(bz.breezeLinkTarget('//evil.example/studio', 'https://x.app'), null)
  assert.equal(bz.breezeLinkTarget('/api/mobile/bootstrap', 'https://x.app'), null)
})

test('stream lines: split across chunks, blank lines skipped, the rest kept for later', () => {
  const lines = bz.createLineSplitter()
  assert.deepEqual(lines.push('{"t":"run","id":"r1"}\n{"t":"sta'), ['{"t":"run","id":"r1"}'])
  assert.deepEqual(lines.push('tus","text":"Looking"}\n\n'), ['{"t":"status","text":"Looking"}'])
  assert.deepEqual(lines.push('{"t":"done"}'), [])
  assert.deepEqual(lines.end(), ['{"t":"done"}'])
  assert.equal(bz.parseStreamLine('not json'), null)
  assert.equal(bz.parseStreamLine('{"x":1}'), null)
})

test('utf-8: a letter split between two chunks waits for its other half', () => {
  const decode = bz.createUtf8Decoder()
  const bytes = Buffer.from('Café € 🎉 ok', 'utf8')
  let out = ''
  for (const byte of bytes) out += decode(Uint8Array.of(byte))
  assert.equal(out, 'Café € 🎉 ok')
})

test('stream events build the answer: run id, status, text, files, cards, done and error', () => {
  let state = { message: answer(), status: '' }
  const step = (event) => { const next = bz.applyStreamEvent(state.message, state.status, event); state = next; return next }
  step({ t: 'run', id: 'run_1' })
  assert.equal(state.message.runId, 'run_1')
  step({ t: 'status', text: 'Looking at your bookings…' })
  assert.equal(state.status, 'Looking at your bookings…')
  step({ t: 'delta', text: 'Hello ' })
  step({ t: 'delta', text: 'there' })
  assert.equal(state.message.text, 'Hello there')
  assert.equal(state.status, '')
  step({ t: 'file', file: { title: 'Report', subtitle: 'Nov', url: '/api/mobile/breeze/reports/abc123' } })
  step({ t: 'file', file: { title: 'Bad', subtitle: '', url: 'https://evil.example/x.pdf' } })
  assert.equal(state.message.files.length, 1)
  step({ t: 'action', action: campaign() })
  step({ t: 'action', action: campaign({ id: 'k2' }) })
  step({ t: 'action', action: change() })
  step({ t: 'action', action: { id: 'x', kind: 'mystery' } })
  assert.deepEqual(state.message.cards.map((card) => card.id), ['k2', 'c1'])
  const done = step({ t: 'done', status: 'DONE' })
  assert.equal(done.ended, true)
  assert.equal(state.message.pending, false)
  const failed = bz.applyStreamEvent(answer({ text: 'Part' }), '', { t: 'error', text: 'Out of time' })
  assert.equal(failed.ended, true)
  assert.equal(failed.message.failed, true)
  assert.equal(failed.message.text, 'Part\n\nOut of time')
})

test('saved chats: turns become question + answer, running ones stay pending, report files filtered', () => {
  const messages = bz.messagesFromTurns([
    { id: 't1', question: 'How was the week?', answer: 'Good', status: 'DONE', files: [{ title: 'R', subtitle: '', url: '/api/mobile/breeze/reports/churn-retention?days=30' }], actions: [change({ state: 'done' })] },
    { id: 't2', question: 'And now?', answer: '', status: 'RUNNING' },
    { id: 't3', question: 'Broken', answer: '', status: 'FAILED' },
  ])
  assert.equal(messages.length, 6)
  assert.equal(messages[1].runId, 't1')
  assert.equal(messages[1].files.length, 1)
  assert.equal(messages[1].cards[0].state, 'done')
  assert.equal(messages[3].pending, true)
  assert.ok(bz.chatIsRunning({ messages, streaming: false, status: '', loaded: true }))
  assert.equal(messages[5].failed, true)
  assert.match(messages[5].text, /didn't finish/)
  assert.equal(bz.canReportAnswer(messages[1]), true)
  assert.equal(bz.canReportAnswer(messages[3]), false)
})

test('approve cards: money needs the tick, decided cards have no buttons, replies update the card', () => {
  assert.equal(bz.canApproveChange(change(), false), true)
  assert.equal(bz.canApproveChange(change({ risk: 'money' }), false), false)
  assert.equal(bz.canApproveChange(change({ risk: 'money' }), true), true)
  assert.equal(bz.canApproveChange(change({ state: 'done' }), true), false)
  assert.equal(bz.approveLabel(change({ steps: [{}, {}, {}] })), 'Approve all 3')
  const done = bz.decidedChangeCard(change(), 'approve', { state: 'partly', outcomes: [{ label: 'x', ok: false, status: 400, message: 'No' }] })
  assert.equal(done.state, 'partly')
  assert.equal(done.outcomes.length, 1)
  assert.equal(bz.changeCardBadge(done), 'Partly done')
  assert.equal(bz.decidedChangeCard(change(), 'dismiss', {}).state, 'dismissed')
  const approved = bz.decidedCampaignCard(campaign(), 'approve', { url: '/studio/marketing/abc' })
  assert.equal(approved.state, 'approved')
  assert.equal(approved.url, '/studio/marketing/abc')
  assert.equal(bz.matchLine(campaign()), '1,234 clients match, 1 can get emails')
  const swapped = bz.replaceCard([answer({ cards: [change()] })], change({ state: 'dismissed' }))
  assert.equal(swapped[0].cards[0].state, 'dismissed')
})

test('ids, consent key, report body and the orb drawing', () => {
  const id = bz.newConversationId()
  assert.ok(bz.isConversationId(id))
  assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  assert.equal(bz.breezeConsentKey('balance', 'user 1/x'), 'breeze_ai_ok_balance_user_1_x')
  assert.match(bz.breezeConsentKey('', null), /^[A-Za-z0-9._-]+$/)
  assert.deepEqual(bz.reportBody('r1', 'wrong', '  '), { runId: 'r1', reason: 'wrong' })
  assert.deepEqual(bz.reportBody('r1', 'other', ' too long ').note, 'too long')
  assert.deepEqual(bz.BREEZE_REPORT_REASONS.map((reason) => reason.value), ['wrong', 'offensive', 'unsafe', 'other'])
  assert.equal(bz.asciiToBase64('<svg/>'), Buffer.from('<svg/>').toString('base64'))
  assert.equal(bz.asciiToBase64('ab'), Buffer.from('ab').toString('base64'))
  const svg = Buffer.from(bz.orbDataUri('#2F6B4F').split(',')[1], 'base64').toString('utf8')
  assert.match(svg, /stop-color="#2f6b4f"/)
  assert.match(svg, /M32 72c20 4 46-7 55-22/)
  assert.equal(bz.breezeTimeAgo(new Date(Date.now() - 5 * 60000).toISOString()), '5 min ago')
  assert.equal(bz.breezeGreeting('Kelly'), 'Hi Kelly, ask me anything about your studio')
  assert.equal(bz.reportFileName({ title: 'Churn & retention: Nov!', subtitle: '', url: '' }), 'Churn-retention-Nov.pdf')
})

test('a tapped "Breeze has finished" notification opens that chat, once', () => {
  assert.equal(launch.breezeConversationFromPush({ type: 'breeze_finished', conversationId: 'abcdef12-3456' }), 'abcdef12-3456')
  assert.equal(launch.breezeConversationFromPush({ type: 'breeze_finished', conversationId: 'bad id!' }), null)
  assert.equal(launch.breezeConversationFromPush({ type: 'mobile_inbox_message' }), null)
  const seen = []
  const stop = launch.onBreezeOpenRequest((id) => seen.push(id))
  launch.requestBreezeOpen('abcdef12-3456')
  assert.deepEqual(seen, ['abcdef12-3456'])
  assert.equal(launch.takeBreezeOpenRequest(), 'abcdef12-3456')
  assert.equal(launch.takeBreezeOpenRequest(), null)
  stop()
})
