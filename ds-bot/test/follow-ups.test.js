import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { test } from 'node:test'
import { createRuntime } from '../index.js'
import { fakeContext } from './fake-ctx.js'
import { CHECK_AFTER_MS, LIFE_MS } from '../src/host/follow-ups.js'
import { reminderEntries } from '../src/host/schedules.js'

function team() {
  return {
    version: 1,
    mainBotIds: ['a'],
    bots: {
      a: { id: 'a', name: 'Chief', role: 'Boss', sessionId: 'a', createdAt: 1 },
      b: { id: 'b', name: 'Writer', role: 'Write', sessionId: 'b', createdAt: 2 },
    },
    rooms: {},
    agents: {},
    exchanges: [],
    exchangeTurns: {},
    questions: {},
    prefs: {},
    revision: 0,
  }
}

async function start(seed) {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-follow-ups-'))
  writeFileSync(join(home, 'state.json'), JSON.stringify(seed))
  const ctx = fakeContext()
  const agents = new Map()
  const agentOf = (sessionId) => {
    if (!agents.has(sessionId)) {
      const calls = []
      const messages = []
      agents.set(sessionId, {
        session: { id: sessionId, requestHeader: () => undefined, deriveMessages: () => messages },
        id: sessionId,
        calls,
        status: 'idle',
        followup(message) { calls.push(['followup', message]) },
        steer(message) { calls.push(['steer', message]) },
        inject(message) { calls.push(['inject', message]) },
        cancel(cause) { calls.push(['cancel', cause]) },
        async whenIdle() {},
        async runMaintenance(fn) { return fn(AbortSignal.timeout(60_000)) },
        inbox: { nextStep: [], nextTurn: [], remove: () => false },
      })
    }
    return agents.get(sessionId)
  }
  Object.assign(ctx, {
    llm: { listProviders: () => [], listModels: async () => [], resolveModelInfo: async () => ({}) },
    workspaceRegistry: {
      get: () => undefined,
      resolveByPath: async () => undefined,
      create: async path => ({ id: 'w1', path }),
      archiveSession: async () => {},
    },
    sessionController: {
      create: async () => ({ sessionId: 's1' }),
      resolveAgent: async sessionId => ({ agent: agentOf(sessionId) }),
      selectModel: async () => {},
      page: async () => ({ records: [], hasMore: false }),
    },
    sessionTitle: { rename: async () => {} },
    sessions: { flush: async () => {}, messageProjections: [] },
  })
  const rt = createRuntime(ctx, { home, followUpSweepMs: 3_600_000 })
  let seq = 0
  const emit = (id, type, data) => {
    if (type === 'user/message') agentOf(id).session.deriveMessages().push({ role: 'user', content: data.content, source: data.source })
    for (const listener of ctx.listeners.get('session/event') ?? []) {
      if (listener.length >= 2) listener({ id }, { type, seq: ++seq, data })
    }
  }
  const tool = (name, args, sessionId) => rt.teamTools.find(d => d.name === name).execute(args, { agent: { id: sessionId } })
  const stop = async () => {
    await ctx.dispose()
    rmSync(home, { recursive: true, force: true, maxRetries: 5 })
  }
  await tool('list_bots', {}, 'a')
  return { rt, agents, emit, tool, stop }
}

const textBlock = text => [{ type: 'text', text }]
const textOf = content => content.map(block => block.text ?? '').join('\n')
const reminder = (id, at, prompt) => textBlock([
  '[SCHEDULE REMINDER]',
  'This message was sent by a scheduled task.',
  `schedule_id_json: ${JSON.stringify(id)}`,
  `occurrence_at: ${at}`,
  `reminder_prompt_json: ${JSON.stringify(prompt)}`,
].join('\n'))
const NIGHTLY = 'Ask Writer to run the nightly scan, check its report and post it to the group.'

// A scheduled turn in Chief's own chat; `during` runs inside it.
async function scheduledTurn(emit, turn, { id = 'sch-night', at = '2026-11-24T15:30:00.000Z', during = () => {}, reason = 'completed' } = {}) {
  emit('a', 'turn/start', { turn })
  emit('a', 'user/message', { content: reminder(id, at, NIGHTLY), source: { kind: 'schedule' } })
  await during()
  emit('a', 'turn/end', { turn, reason: { kind: reason } })
  await delay(10)
}
const wakes = agents => (agents.get('a')?.calls ?? []).filter(([, message]) => message.source?.role === 'followup')
const later = minutes => Date.now() + minutes * 60_000

test('reminderEntries reads one reminder and a batch', () => {
  assert.deepEqual(reminderEntries(textOf(reminder('sch-1', '2026-11-24T15:30:00.000Z', 'run it'))), [{ scheduleId: 'sch-1', occurrenceAt: '2026-11-24T15:30:00.000Z', prompt: 'run it' }])
  const batch = `[SCHEDULE REMINDER BATCH]\nframing\nreminders_json: ${JSON.stringify([{ schedule_id: 'x', occurrence_at: 't1', reminder_prompt: 'one' }, { schedule_id: 'y', occurrence_at: 't2', reminder_prompt: '' }])}`
  assert.deepEqual(reminderEntries(batch), [{ scheduleId: 'x', occurrenceAt: 't1', prompt: 'one' }])
  assert.deepEqual(reminderEntries('reminder_prompt_json: {broken'), [])
})

test('a scheduled task whose turn hands nothing on is done when the turn ends', async (t) => {
  const { rt, agents, emit, stop } = await start(team())
  t.after(stop)
  await scheduledTurn(emit, 1)
  const [followUp] = rt.state.bots.a.followUps
  assert.equal(followUp.status, 'done')
  assert.equal(followUp.goal, NIGHTLY)
  assert.equal(followUp.scheduleId, 'sch-night')
  await rt.followUpSweep(later(30))
  assert.equal(wakes(agents).length, 0)
})

test('a scheduled task left waiting is checked once nothing runs, and twice without progress tells the user', async (t) => {
  const { rt, agents, emit, tool, stop } = await start(team())
  t.after(stop)
  const told = []
  rt.imFollowUpStale = (botId, values) => told.push([botId, values])
  await scheduledTurn(emit, 1, { during: () => emit('a', 'job/registered', { jobId: 'bash-1' }) })
  const [followUp] = rt.state.bots.a.followUps
  assert.equal(followUp.status, 'open', 'a job it started keeps the task open')

  // While the job runs, nothing wakes Chief.
  await rt.followUpSweep(later(30))
  assert.equal(wakes(agents).length, 0)

  // The job ends without bringing Chief back (its turn went nowhere): Chief is woken.
  emit('a', 'job/settled', { jobId: 'bash-1' })
  await rt.followUpSweep(later(30))
  assert.equal(wakes(agents).length, 1)
  const [, message] = wakes(agents)[0]
  const text = textOf(message.content)
  assert.match(text, /^\[Follow-up check from DS Bot\]\n/)
  assert.match(text, new RegExp(`${followUp.id} · `))
  assert.match(text, /What it is for: Ask Writer to run the nightly scan/)
  assert.match(text, /follow_up done/)
  assert.equal(followUp.checks, 1)

  // Not again before another wait has passed.
  await rt.followUpSweep(later(35))
  assert.equal(wakes(agents).length, 1)

  // The check turn hands nothing on: no progress. A second check, then the wakes stop.
  emit('a', 'turn/start', { turn: 2 })
  emit('a', 'user/message', { content: message.content, source: message.source })
  emit('a', 'turn/end', { turn: 2, reason: { kind: 'completed' } })
  await rt.followUpSweep(later(60))
  assert.equal(wakes(agents).length, 2)
  assert.match(textOf(wakes(agents)[1][1].content), /checked 1 time before/)
  emit('a', 'turn/start', { turn: 3 })
  emit('a', 'turn/end', { turn: 3, reason: { kind: 'completed' } })
  await rt.followUpSweep(later(90))
  assert.equal(wakes(agents).length, 2)
  assert.equal(followUp.status, 'stale')
  assert.equal(followUp.reason, 'checks')
  assert.deepEqual(told, [['a', { bot: 'Chief', title: followUp.title, reason: 'checks' }]])
  await rt.followUpSweep(later(200))
  assert.equal(wakes(agents).length, 2)
  assert.match(await tool('follow_up', { action: 'list' }, 'a'), /Nothing open\.\n\nEnded lately:\n- fu-\w+ · .* \[stale\]/)
})

test('a check that hands work on is progress and starts the count again', async (t) => {
  const { rt, agents, emit, tool, stop } = await start(team())
  t.after(stop)
  await scheduledTurn(emit, 1, { during: () => emit('a', 'job/registered', { jobId: 'bash-1' }) })
  emit('a', 'job/settled', { jobId: 'bash-1' })
  const [followUp] = rt.state.bots.a.followUps
  await rt.followUpSweep(later(30))
  assert.equal(followUp.checks, 1)

  // The check asks Writer again: while that work is out, no wake; the count starts over.
  emit('a', 'turn/start', { turn: 2 })
  await tool('message_bot', { to: 'Writer', message: 'where is the nightly report?' }, 'a')
  emit('a', 'turn/end', { turn: 2, reason: { kind: 'completed' } })
  await delay(10)
  assert.equal(followUp.checks, 0)
  await rt.followUpSweep(later(60))
  assert.equal(wakes(agents).length, 1)

  // Chief marks it done; nothing is checked any more.
  assert.match(await tool('follow_up', { action: 'done', note: 'report posted' }, 'a'), /is done\.$/)
  assert.equal(followUp.status, 'done')
  assert.equal(followUp.note, 'report posted')
})

test('the next run of a scheduled task ends the earlier one that is still open', async (t) => {
  const { rt, emit, stop } = await start(team())
  t.after(stop)
  const told = []
  rt.imFollowUpStale = (botId, values) => told.push(values.reason)
  await scheduledTurn(emit, 1, { during: () => emit('a', 'job/registered', { jobId: 'bash-1' }) })
  emit('a', 'job/settled', { jobId: 'bash-1' })
  await scheduledTurn(emit, 2, { at: '2026-11-25T15:30:00.000Z' })
  const [next, earlier] = rt.state.bots.a.followUps
  assert.equal(earlier.status, 'stale')
  assert.equal(earlier.reason, 'next')
  assert.equal(next.status, 'done')
  assert.deepEqual(told, ['next'])
})

test('a follow-up open for a day is no longer checked', async (t) => {
  const { rt, agents, emit, stop } = await start(team())
  t.after(stop)
  rt.imFollowUpStale = () => {}
  await scheduledTurn(emit, 1, { during: () => emit('a', 'job/registered', { jobId: 'bash-1' }) })
  emit('a', 'job/settled', { jobId: 'bash-1' })
  await rt.followUpSweep(Date.now() + LIFE_MS)
  assert.equal(rt.state.bots.a.followUps[0].status, 'stale')
  assert.equal(rt.state.bots.a.followUps[0].reason, 'day')
  assert.equal(wakes(agents).length, 0)
})

test('follow_up opens, waits for the user and needs a note to close', async (t) => {
  const { rt, agents, emit, tool, stop } = await start(team())
  t.after(stop)
  await assert.rejects(tool('follow_up', { action: 'done', note: 'x' }, 'a'), /no open follow-up/)
  const opened = await tool('follow_up', { action: 'open', title: 'Quarterly review', goal: 'Writer drafts it, I check it and send it to the user' }, 'a')
  const id = /^Opened (fu-\w+)/.exec(opened)[1]
  await assert.rejects(tool('follow_up', { action: 'open', title: 'x' }, 'a'), /needs a title and a goal/)
  await assert.rejects(tool('follow_up', { action: 'done' }, 'a'), /done needs a note/)
  assert.match(await tool('follow_up', { action: 'wait', note: 'asked which quarter' }, 'a'), /waits for the user/)
  await rt.followUpSweep(Date.now() + CHECK_AFTER_MS * 2)
  assert.equal(wakes(agents).length, 0, 'no checks while it waits for the user')

  // The user answers: the follow-up is open again, and checked one wait later.
  emit('a', 'turn/start', { turn: 1 })
  emit('a', 'user/message', { content: textBlock('Q3'), source: { kind: 'user' } })
  emit('a', 'turn/end', { turn: 1, reason: { kind: 'completed' } })
  await delay(10)
  const followUp = rt.state.bots.a.followUps.find(item => item.id === id)
  assert.equal(followUp.status, 'open')
  await rt.followUpSweep(later(30))
  assert.equal(wakes(agents).length, 1)
  await assert.rejects(tool('follow_up', { action: 'drop', id: 'fu-nope', note: 'x' }, 'a'), /No open follow-up fu-nope/)
  assert.match(await tool('follow_up', { action: 'drop', id, note: 'the user called it off' }, 'a'), /is dropped\.$/)
  await assert.rejects(tool('follow_up', { action: 'done', id, note: 'x' }, 'a'), /has already ended/)
  // list_bots shows another Bot's open follow-ups to the team.
  await tool('follow_up', { action: 'open', title: 'Ship the fix', goal: 'merged and deployed' }, 'b')
  assert.match(await tool('list_bots', {}, 'a'), /- Writer [^\n]*\n {2}now: [^\n]*\n {2}follow-ups open: Ship the fix/)
})

test('the follow-up-seen endpoint hides a stale follow-up from the dock', async (t) => {
  const { rt, emit, stop } = await start(team())
  t.after(stop)
  rt.imFollowUpStale = () => {}
  await scheduledTurn(emit, 1, { during: () => emit('a', 'job/registered', { jobId: 'bash-1' }) })
  await rt.followUpSweep(Date.now() + LIFE_MS)
  const [followUp] = rt.state.bots.a.followUps
  assert.equal(rt.seenFollowUp('a', followUp.id), true)
  assert.equal(followUp.seen, true)
  assert.equal(rt.seenFollowUp('a', followUp.id), false)
})
