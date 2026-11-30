import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CORE_TOOLS, cleanToolPolicy, describeToolPolicy, install, matchesTool, policyAllows } from '../src/host/tool-policy.js'
import { fakeContext } from './fake-ctx.js'

test('a tool limit is cleaned: modes, names, wildcards and groups', () => {
  assert.equal(cleanToolPolicy(null), null)
  assert.equal(cleanToolPolicy({ mode: 'all', tools: ['bash'] }), null)
  assert.equal(cleanToolPolicy({ mode: 'except', tools: [] }), null)
  assert.deepEqual(cleanToolPolicy({ mode: 'Only', tools: ['read', '@board', 'mcp__hunt__*', 'read'] }), { mode: 'only', tools: ['read', '@board', 'mcp__hunt__*'] })
  assert.deepEqual(cleanToolPolicy({ mode: 'except', tools: '@shell, @web' }), { mode: 'except', tools: ['@shell', '@web'] })
  assert.throws(() => cleanToolPolicy({ mode: 'some', tools: [] }), /"all", "only" or "except"/)
  assert.throws(() => cleanToolPolicy({ mode: 'only', tools: ['@nope'] }), /no tool group @nope/)
  assert.throws(() => cleanToolPolicy({ mode: 'only', tools: ['rm -rf'] }), /not a tool name/)
})

test('names, wildcards and groups match, and a limited Bot keeps the tools it needs to answer', () => {
  assert.equal(matchesTool(['@shell'], 'bash'), true)
  assert.equal(matchesTool(['@shell'], 'terminal_open'), true)
  assert.equal(matchesTool(['mcp__hunt__*'], 'mcp__hunt__search_events'), true)
  assert.equal(matchesTool(['mcp__hunt__*'], 'mcp__mail__send'), false)
  const only = { mode: 'only', tools: ['@read', 'board_*'] }
  assert.equal(policyAllows(only, 'read'), true)
  assert.equal(policyAllows(only, 'board_pin'), true)
  assert.equal(policyAllows(only, 'bash'), false)
  assert.equal(policyAllows(only, 'web_fetch'), false)
  for (const name of CORE_TOOLS) assert.equal(policyAllows(only, name), true)
  const except = { mode: 'except', tools: ['@shell', '@web'] }
  assert.equal(policyAllows(except, 'bash'), false)
  assert.equal(policyAllows(except, 'read'), true)
  assert.equal(policyAllows(null, 'bash'), true)
  assert.match(describeToolPolicy(only), /^only @read, board_\*$/)
  assert.equal(describeToolPolicy(null), 'every tool')
})

function start({ offline = false } = {}) {
  const ctx = fakeContext()
  const streamed = []
  ctx.llm.stream = (options) => { streamed.push(options); return 'restreamed' }
  const bots = new Map([
    ['chief', { id: 'chief', name: 'Chief' }],
    ['hunter', { id: 'hunter', name: 'Hunter', toolPolicy: { mode: 'only', tools: ['@read', 'board_*'] } }],
  ])
  const rt = {
    ctx, offline,
    selfOf: id => (id === 'hunter-task' ? 'hunter' : bots.has(id) ? id : undefined),
    botOf: id => bots.get(id),
    resolveAgent: async id => ({ session: { id, header: { parentSession: id === 'grandchild' ? 'child' : id === 'child' ? 'hunter' : undefined } } }),
  }
  install(rt)
  const stream = ctx.listeners.get('llm/stream')[0]
  const execute = ctx.listeners.get('tools/execute')[0]
  const tools = ['read', 'bash', 'web_search', 'board_pin', 'ask_user'].map(name => ({ name }))
  const offered = (sessionId) => {
    streamed.length = 0
    const result = stream({ sessionId, tools }, () => 'untouched')
    return result === 'untouched' ? tools.map(tool => tool.name) : streamed[0].tools.map(tool => tool.name)
  }
  const run = async (name, agent) => {
    let ran = false
    try {
      await execute({ name, arguments: {}, agent }, async () => { ran = true })
      return { ran }
    } catch (error) {
      return { ran, error: error.message }
    }
  }
  return { ctx, rt, offered, run }
}

test('a limited Bot is offered only its tools, in every Session it owns; others are untouched', (t) => {
  const { ctx, offered } = start()
  t.after(() => ctx.dispose())
  assert.deepEqual(offered('chief'), ['read', 'bash', 'web_search', 'board_pin', 'ask_user'])
  assert.deepEqual(offered('hunter'), ['read', 'board_pin', 'ask_user'])
  assert.deepEqual(offered('hunter-task'), ['read', 'board_pin', 'ask_user'])
  assert.deepEqual(offered('a-plain-dsh-session'), ['read', 'bash', 'web_search', 'board_pin', 'ask_user'])
})

test('a call outside the limit is refused before it runs, also from a subagent', async (t) => {
  const { ctx, run } = start()
  t.after(() => ctx.dispose())
  assert.deepEqual(await run('bash', { id: 'chief', session: { id: 'chief' } }), { ran: true })
  assert.deepEqual(await run('read', { id: 'hunter', session: { id: 'hunter' } }), { ran: true })
  const refused = await run('bash', { id: 'hunter', session: { id: 'hunter' } })
  assert.equal(refused.ran, false)
  assert.match(refused.error, /bash is not available: Hunter may use only @read, board_\*/)
  // A subagent the limited Bot started, and one that subagent started.
  const child = await run('bash', { id: 'child', session: { id: 'child', header: { parentSession: 'hunter' } } })
  assert.equal(child.ran, false)
  const grandchild = await run('web_search', { id: 'grandchild', session: { id: 'grandchild', header: { parentSession: 'child' } } })
  assert.equal(grandchild.ran, false)
})

test('a subagent of a limited Bot is offered the limited list once its parent is known', (t) => {
  const { ctx, offered } = start()
  t.after(() => ctx.dispose())
  ctx.emit('agent/created', { agent: { session: { id: 'kid', header: { parentSession: 'hunter' } }, ctx: { effect: () => {} } } })
  assert.deepEqual(offered('kid'), ['read', 'board_pin', 'ask_user'])
})

test('offline, no Bot keeps a tool that exists to reach the internet', async (t) => {
  const { ctx, offered, run } = start({ offline: true })
  t.after(() => ctx.dispose())
  assert.deepEqual(offered('chief'), ['read', 'bash', 'board_pin', 'ask_user'])
  const refused = await run('web_fetch', { id: 'chief', session: { id: 'chief' } })
  assert.equal(refused.ran, false)
  assert.match(refused.error, /runs offline/)
  assert.deepEqual(await run('browser_open', { id: 'chief', session: { id: 'chief' } }).then(r => r.ran), false)
  assert.deepEqual(await run('bash', { id: 'chief', session: { id: 'chief' } }), { ran: true })
})
