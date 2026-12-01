import assert from 'node:assert/strict'
import { test } from 'node:test'
import { install } from '../src/host/board/index.js'
import { boardReport, boardText, routesOf } from '../src/host/board/report.js'
import { ENTITY_TYPES, cardProblem, openBoardStore } from '../src/host/board/store.js'
import { fakeContext } from './fake-ctx.js'

test('a card that claims something must name its evidence', () => {
  assert.match(cardProblem({ kind: 'event', status: 'confirmed', time: '2026-12-06T01:00:00.000Z' }), /needs evidence/)
  assert.match(cardProblem({ kind: 'lead', status: 'open', basis: 'fact' }), /"fact" needs evidence/)
  assert.match(cardProblem({ kind: 'event', status: 'confirmed', evidence: ['r1'] }), /needs its time/)
  assert.match(cardProblem({ kind: 'event', status: 'open', outcome: 'succeeded' }), /evidence of the success/)
  assert.equal(cardProblem({ kind: 'event', status: 'confirmed', time: 'x', evidence: ['r1'] }), undefined)
  assert.equal(cardProblem({ kind: 'entity', status: 'confirmed' }), undefined)
  assert.equal(cardProblem({ kind: 'hypothesis', status: 'open', basis: 'inference' }), undefined)
})

test('cards, strings and history: pin, change, tie, cut, remove', (t) => {
  let clock = 1000
  const store = openBoardStore(':memory:', { now: () => (clock += 1) })
  t.after(() => store.close())
  assert.throws(() => store.pin({ kind: 'lead', title: 'x' }, 'Hunter'), /no case yet/)
  const { board, created } = store.openBoard('Case A', 'Chief')
  assert.equal(created, true)
  assert.equal(store.openBoard('case a', 'Chief').created, false)
  const seen = []
  store.onChange(id => seen.push(id))
  const a = store.pin({ kind: 'event', title: 'Phish opened', time: '2026-12-06T09:00:00+08:00', source: 'mail', target: 'ws-12', evidence: ['r1', 'r1', 'r2'] }, 'Hunter').card
  assert.deepEqual([a.ref, a.status, a.time, a.evidence, a.by], ['C1', 'open', '2026-12-06T01:00:00.000Z', ['r1', 'r2'], 'Hunter'])
  const b = store.pin({ kind: 'event', title: 'SMB logon', time: 1796522400 }, 'Hunter').card
  assert.throws(() => store.pin({ card: 'C2', status: 'confirmed' }, 'Hunter'), /needs evidence/)
  assert.throws(() => store.pin({ kind: 'event', title: 'bad', time: 'yesterday-ish' }, 'Hunter'), /is not a time/)
  assert.throws(() => store.pin({ kind: 'crime', title: 'bad' }, 'Hunter'), /kind is one of/)
  // A later pin changes only what it names.
  const changed = store.pin({ card: 'c2', status: 'confirmed', evidence: 'r7, r8' }, 'Reviewer').card
  assert.deepEqual([changed.title, changed.status, changed.evidence, changed.by], ['SMB logon', 'confirmed', ['r7', 'r8'], 'Hunter'])
  store.link({ from: 'C1', to: 'C2', kind: 'then', label: '20 minutes later' }, 'Hunter')
  assert.throws(() => store.link({ from: 'C1', to: 'C1' }, 'Hunter'), /two different cards/)
  assert.throws(() => store.link({ from: 'C1', to: 'C9' }, 'Hunter'), /no card "C9"/)
  assert.equal(store.view().links.length, 1)
  assert.equal(store.moveCard('C1', 40.6, 80.2), true)
  assert.deepEqual([store.getCard(1).x, store.getCard(1).y], [41, 80])
  store.tidy()
  assert.equal(store.getCard(1).x, null)
  const lead = store.pin({ kind: 'lead', title: 'Pinned twice' }, 'Hunter').card
  store.link({ from: lead.ref, to: 'C1', kind: 'supports' }, 'Hunter')
  store.removeCard(lead.ref, 'Hunter', 'duplicate')
  assert.equal(store.getCard(lead.id), undefined)
  assert.equal(store.view().links.length, 1)
  store.link({ from: 'C1', to: 'C2', kind: 'then', remove: true }, '')
  assert.equal(store.view().links.length, 0)
  const actions = store.history(board.id).map(row => `${row.by || 'user'} ${row.action} ${row.target}`).reverse()
  assert.deepEqual(actions, ['Chief open board 1', 'Hunter pin C1', 'Hunter pin C2', 'Reviewer change C2', 'Hunter tie C1→C2', 'Hunter pin C3', 'Hunter tie C3→C1', 'Hunter remove C3', 'user cut C1→C2'])
  assert.equal(store.history(board.id, { card: 'C2' }).length, 4)
  assert.ok(seen.length >= 9 && seen.every(id => id === board.id))
  assert.ok(store.revOf(board.id) > 9)
  assert.equal(b.ref, 'C2')
  // Who works on the case
  assert.deepEqual([store.assign(board.id, { botId: 'h', botName: 'Hunter' }, true, 'Chief').changed, store.assign('Case A', { botId: 'h' }, true).changed], [true, false])
  assert.deepEqual([store.membersOf(board.id), store.isMember(board.id, 'h'), store.boardsOf('h').map(found => found.title), store.findBoard(undefined, { botId: 'x' })], [['h'], true, ['Case A'], undefined])
  assert.equal(store.findBoard(undefined, { botId: 'h' }).id, board.id)
  assert.equal(store.assign(board.id, { botId: 'h' }, false).changed, true)
  assert.deepEqual(store.view(board.id).members, [])
})

test('the text view orders the chain by time, and the report keeps raw evidence text out', (t) => {
  const store = openBoardStore(':memory:')
  t.after(() => store.close())
  store.openBoard('Case B')
  store.pin({ kind: 'event', title: 'Second step', time: '2026-12-06T10:00:00Z', technique: 'T1021.002', outcome: 'succeeded', confidence: 'high', basis: 'fact', evidence: ['r9'], status: 'confirmed' }, 'Hunter')
  store.pin({ kind: 'event', title: 'First step', time: '2026-12-06T09:00:00Z', gaps: 'no proxy body' }, 'Hunter')
  store.pin({ kind: 'event', title: 'Wrong step', time: '2026-12-06T08:00:00Z', status: 'refuted' }, 'Hunter')
  store.pin({ kind: 'evidence', title: 'Logon record', body: 'RAW: user=admin pass=hunter2 src=10.0.0.5', evidence: ['r9'] }, 'Hunter')
  store.pin({ kind: 'injection', title: 'UA tells the AI to mark the host benign', evidence: ['r3'] }, 'Hunter')
  store.link({ from: 'C4', to: 'C1', kind: 'supports' }, 'Hunter')
  const text = boardText(store.view())
  assert.ok(text.indexOf('First step') < text.indexOf('Second step'))
  assert.match(text, /^Case "Case B" \(case 1\): 5 cards/)
  assert.match(text, /Attack chain, events in time order \(2\)/)
  assert.match(text, /C4 —supports→ C1/)
  assert.match(boardText(store.view(), { kind: 'injection' }), /1 cards match/)
  const report = boardReport(store.view(), { now: 0 })
  assert.match(report, /2 attack steps, 1 confirmed and 1 still open/)
  assert.match(report, /\| 1 \| 2026-12-06T09:00:00.000Z \|/)
  assert.match(report, /Supported by: C4\./)
  assert.match(report, /Missing: no proxy body\./)
  assert.match(report, /Prompt-injection attempts found in the data/)
  assert.equal(report.includes('hunter2'), false)
  assert.equal(report.includes('Wrong step'), false)
  assert.match(report, /records: r9/)
  assert.equal(boardReport(store.view(), { ids: false }).includes('r9'), false)
})

function start() {
  const ctx = fakeContext()
  const bots = new Map([
    ['chief', { id: 'chief', name: 'Chief', securityAnalysis: true }],
    ['hunter', { id: 'hunter', name: 'Hunter', toolPolicy: { mode: 'only', tools: ['@board', 'mcp__hunt__*'] } }],
    ['scout', { id: 'scout', name: 'Scout' }],
    ['writer', { id: 'writer', name: 'Writer' }],
  ])
  const told = []
  const rt = {
    ctx, home: '/nowhere', config: { boardFile: ':memory:' }, teamTools: [], state: { bots: Object.fromEntries(bots) },
    load: async () => {}, selfOf: id => (bots.has(id) ? id : undefined), botOf: id => bots.get(id),
    isMain: id => id === 'chief', findBot: name => [...bots.values()].find(bot => bot.name.toLowerCase() === String(name).toLowerCase()),
    updateBot: async (id, patch, actor, session, { quiet = false } = {}) => { Object.assign(bots.get(id), patch); told.push(`${actor ?? 'user'} set ${id} ${JSON.stringify(patch)}${quiet ? ' quietly' : ''}`) },
    deliver: async ({ toId, text }) => { told.push(`${toId}: ${text}`) },
    toolOffered: name => name !== 'never',
  }
  install(rt)
  const tool = (name, args, botId) => rt.teamTools.find(def => def.name === name).execute(args, { agent: { id: botId } })
  return { ctx, rt, tool, told, bots }
}

test('the report names the routes of a chain that has two ways in, a fork and a join', () => {
  const at = minute => `2026-12-06T09:${String(minute).padStart(2, '0')}:00Z`
  const card = (id, minute) => ({ id, ref: `C${id}`, kind: 'event', status: 'open', title: `Step ${id}`, time: at(minute) })
  // Phishing 1 → 3 → 4 → 6 → 10, a web attack 2 → 5 that joins at 6, and 4 also
  // leads on to 7 → 8 and jumps to 9, which leads no further. Nobody tied 11.
  const cards = Array.from({ length: 11 }, (_, index) => card(index + 1, index + 1))
  const then = (from, to) => ({ from, to, kind: 'then' })
  const links = [then(1, 3), then(3, 4), then(2, 5), then(4, 6), then(5, 6), then(6, 10), then(4, 7), then(7, 8), then(4, 9), { from: 11, to: 1, kind: 'related' }]
  const { route, starts, meets } = routesOf(cards, links)
  assert.deepEqual(cards.map(step => route.get(step.id)), [0, 1, 0, 0, 1, 0, 2, 2, 0, 0, undefined])
  assert.deepEqual(starts, [{ step: 1, off: undefined }, { step: 2, off: undefined }, { step: 7, off: 4 }])
  assert.deepEqual(meets, [{ step: 6, routes: [0, 1] }])
  const report = boardReport({ board: { id: 1, title: 'Two ways in' }, cards, links })
  assert.match(report, /The steps form 3 routes\. Route A starts at step 1\. Route B starts at step 2\. Route C branches off step 4 at step 7\. Routes A and B meet at step 6\./)
  assert.match(report, /\| # \| Route \| Time \|[^\n]*\n\|(---\|){11}\n\| 1 \| A \|/)
  assert.match(report, /\| 8 \| C \|[^\n]*\n\| 9 \| A \|[^\n]*\n\| 10 \| A \|[^\n]*\n\| 11 \|  \|/)
  // One route, or steps nobody tied: the report stays as it was.
  assert.doesNotMatch(boardReport({ board: { id: 1, title: 'One way in' }, cards, links: [then(1, 2), then(2, 3)] }), /Route/)
})

test('the board tools go to security analysis Bots and to a list that names them', (t) => {
  const { ctx, rt } = start()
  t.after(() => ctx.dispose())
  // An entity's type is chosen from a list that has the attacker and the usual assets.
  const types = JSON.stringify(rt.teamTools.find(def => def.name === 'board_pin'))
  for (const type of ['attacker', 'host', 'server', 'database', 'network', 'firewall', 'application', 'container', 'account', 'malware']) assert.ok(ENTITY_TYPES.includes(type) && types.includes(type), type)
  assert.equal(rt.toolOffered('board_pin', 'chief'), true)
  assert.equal(rt.toolOffered('board_read', 'hunter'), true)
  assert.equal(rt.toolOffered('board_pin', 'writer'), false)
  assert.equal(rt.toolOffered('list_bots', 'writer'), true)
  assert.equal(rt.toolOffered('never', 'chief'), false)
  assert.equal(rt.boardShown(), true)
})

test('a Main Bot opens a case and puts Bots on it; a Bot pins only to its own case', async (t) => {
  const { ctx, rt, tool, told, bots } = start()
  t.after(() => ctx.dispose())
  assert.match(await tool('board_pin', { kind: 'lead', title: 'x' }, 'writer'), /Not done: The case board is for security analysis Bots, and Writer is not one/)
  assert.match(await tool('board_open', {}, 'chief'), /No case is open\. Call board_open with a title and the Bots/)
  assert.match(await tool('board_open', { title: 'Platform 12-06' }, 'hunter'), /Not done: Only a Main Bot or the user opens a case/)
  assert.match(await tool('board_pin', { kind: 'lead', title: 'x' }, 'hunter'), /Not done: You are not on a case yet/)
  assert.match(await tool('board_open', { title: 'Platform 12-06', bots: ['Hunter'] }, 'chief'), /Not done: A new case needs a brief: what happened or is suspected/)
  assert.match(await tool('board_open', {}, 'chief'), /No case is open/)
  const opened = await tool('board_open', { title: 'Platform 12-06', brief: 'Alerts on the data platform since 12-06 08:00.\nLogs are in /data/logs.', bots: ['Hunter', 'scout', 'Nobody'] }, 'chief')
  assert.match(opened, /Opened the case "Platform 12-06" \(case 1\)/)
  assert.match(opened, /Hunter is on the case; Scout is on the case; no Bot named Nobody\. On the case now: Hunter, Scout\. Nobody was started: hand each Bot its part with delegate_work/)
  // Being put on a case makes a Bot a security analysis Bot and starts no turn: the
  // case and its brief are in the Bot's instructions for the work that reaches it.
  assert.equal(bots.get('scout').securityAnalysis, true)
  assert.equal(rt.toolOffered('board_pin', 'scout'), true)
  assert.ok(told.includes('chief set scout {"securityAnalysis":true} quietly'))
  assert.equal(told.some(line => /^(scout|hunter): /.test(line)), false)
  assert.deepEqual(rt.casesOf('scout').map(board => [board.id, board.title, board.brief]), [[1, 'Platform 12-06', 'Alerts on the data platform since 12-06 08:00.\nLogs are in /data/logs.']])
  assert.deepEqual(rt.casesOf('writer'), [])
  assert.match(await tool('board_read', {}, 'scout'), /^Case "Platform 12-06" \(case 1\), worked by Hunter, Scout: 0 cards, 0 strings\.\nBrief: Alerts on the data platform since 12-06 08:00\. Logs are in \/data\/logs\./)
  // The same title with a new brief changes it; with nothing new it changes nothing.
  assert.match(await tool('board_open', { title: 'Platform 12-06', brief: 'Alerts since 12-06 08:00; logs in /data/logs. Find the way in.' }, 'chief'), /"Platform 12-06" is open \(case 1\)\. On the case now: Hunter, Scout\.$/)
  assert.equal(rt.casesOf('hunter')[0].brief, 'Alerts since 12-06 08:00; logs in /data/logs. Find the way in.')
  assert.match(await tool('board_open', { title: 'Platform 12-06' }, 'hunter'), /is open \(case 1\)\. Brief: Alerts since 12-06 08:00; logs in \/data\/logs\. Find the way in\. You are on it/)
  assert.match(await tool('board_open', {}, 'scout'), /case 1: "Platform 12-06" · Bots: Hunter, Scout · you are on it/)

  assert.match(await tool('board_pin', { kind: 'entity', title: 'ws-12', entity_type: 'host' }, 'hunter'), /Pinned C1 \(entity, open\) on "Platform 12-06": ws-12/)
  assert.match(await tool('board_pin', { kind: 'event', title: 'Logon', status: 'confirmed' }, 'hunter'), /Not done: A confirmed card needs evidence/)
  const pinned = await tool('board_pin', { kind: 'event', title: 'Logon', time: '2026-12-06T09:00:00Z', tactic: 'Lateral Movement', links: [{ to: 'C1', kind: 'related', from: true }, { to: 'C9' }] }, 'scout')
  assert.match(pinned, /Pinned C2 \(event, open\) on "Platform 12-06": Logon\. Strings: ← C1, string to C9 not tied/)
  assert.match(await tool('board_link', { from: 'C1', to: 'C2', kind: 'same' }, 'chief'), /Tied C1 —same→ C2/)

  // A second case: Hunter is not on it, so it reads it but does not pin to it.
  assert.match(await tool('board_open', { title: 'Mail gateway', brief: 'Odd senders on the mail gateway.', bots: ['Scout'] }, 'chief'), /Opened the case "Mail gateway" \(case 2\)/)
  assert.match(await tool('board_pin', { board: 'Mail gateway', kind: 'lead', title: 'Odd sender' }, 'hunter'), /Not done: Hunter is not on the case "Mail gateway"/)
  assert.match(await tool('board_pin', { board: '2', kind: 'lead', title: 'Odd sender' }, 'scout'), /Pinned C3 \(lead, open\) on "Mail gateway"/)
  assert.match(await tool('board_pin', { card: 'C3', status: 'refuted' }, 'hunter'), /Not done: Hunter is not on the case "Mail gateway"/)
  assert.match(await tool('board_link', { from: 'C3', to: 'C3' }, 'hunter'), /Not done: Hunter is not on the case/)
  assert.match(await tool('board_read', { board: 'Mail gateway' }, 'hunter'), /Case "Mail gateway" \(case 2\), worked by Scout: 1 cards/)
  // Without a name, a Bot's calls mean the case it is on.
  assert.match(await tool('board_read', {}, 'hunter'), /Case "Platform 12-06" \(case 1\), worked by Hunter, Scout: 2 cards, 2 strings/)
  assert.match(await tool('board_read', { card: 'C2' }, 'chief'), /C2 · event · open · pinned by Scout[\s\S]*History:/)
  assert.match(await tool('board_read', { board: '1', report: true }, 'chief'), /^# Platform 12-06[\s\S]*Worked by Hunter, Scout\.\n\n## Brief\n\nAlerts since 12-06 08:00; logs in \/data\/logs\. Find the way in\.\n\n## Summary/)
  assert.match(await tool('board_open', { title: 'Mail gateway', remove_bots: ['Scout'] }, 'chief'), /Scout is off the case\. No Bot is on it yet/)
  assert.deepEqual(rt.casesOf('scout').map(board => board.id), [1])
  assert.match(await tool('board_pin', { card: 'C3', remove: true, reason: 'done' }, 'chief'), /Took C3 off the board/)
})

test('the board keeps container entities and their free-text types for the page', async (t) => {
  const { ctx, rt, tool } = start()
  t.after(() => ctx.dispose())
  const { board } = await rt.boardEndpoint('open', { title: 'Container inventory' })
  assert.match(await tool('board_pin', { kind: 'entity', title: 'Checkout', entity_type: 'container' }, 'chief'), /^Pinned C1/)
  assert.match(await tool('board_pin', { kind: 'entity', title: 'Worker', entity_type: 'Kubernetes Pod' }, 'chief'), /^Pinned C2/)
  const { cards } = await rt.boardEndpoint('view', { board: String(board.id) })
  assert.deepEqual(cards.map(({ title, entityType }) => [title, entityType]), [['Checkout', 'container'], ['Worker', 'Kubernetes Pod']])
})

test('the page works on the same cases as the user: view, assign, pin, report', async (t) => {
  const { ctx, rt, tool, told, bots } = start()
  t.after(() => ctx.dispose())
  const { board } = await rt.boardEndpoint('open', { title: 'Platform 12-06', brief: 'Alerts on the data platform.' })
  assert.equal(board.brief, 'Alerts on the data platform.')
  assert.equal((await rt.boardEndpoint('update', { board: String(board.id), brief: 'Alerts on the data platform since 08:00.' })).board.brief, 'Alerts on the data platform since 08:00.')
  const listed = await rt.boardEndpoint('list')
  assert.deepEqual([listed.boards.length, listed.bots.map(bot => `${bot.name}${bot.main ? '*' : ''}`).join(' ')], [1, 'Chief* Hunter Scout Writer'])
  assert.deepEqual((await rt.boardEndpoint('assign', { board: String(board.id), bot: 'writer' })).members, ['writer'])
  assert.equal(bots.get('writer').securityAnalysis, true)
  assert.equal(told.some(line => line.startsWith('writer: ')), false)
  assert.match(await tool('board_pin', { kind: 'event', title: 'Logon', time: '2026-12-06T09:00:00Z' }, 'writer'), /Pinned C1/)
  const view = await rt.boardEndpoint('view', {})
  assert.deepEqual([view.cards.length, view.links.length, view.members], [1, 0, ['writer']])
  assert.deepEqual(await rt.boardEndpoint('view', { board: String(view.board.id), rev: view.board.rev }), { unchanged: true, rev: view.board.rev })
  // The user's hand on the page: no author name, same rules.
  await assert.rejects(rt.boardEndpoint('pin', { card: 'C1', status: 'confirmed' }), error => error.refused === true && /needs evidence/.test(error.message))
  const note = await rt.boardEndpoint('pin', { kind: 'note', title: 'Check the proxy' })
  assert.equal(note.card.by, '')
  assert.deepEqual((await rt.boardEndpoint('assign', { board: String(board.id), bot: 'writer', on: false })).members, [])
  assert.match(await tool('board_pin', { card: 'C1', status: 'refuted' }, 'writer'), /Not done: Writer is not on the case/)
  assert.match((await rt.boardEndpoint('report', { ids: false })).markdown, /1 attack steps/)
  await assert.rejects(rt.boardEndpoint('assign', { board: '9', bot: 'writer' }), /no such case/)
  await assert.rejects(rt.boardEndpoint('nope'), /Unknown board request/)
})
