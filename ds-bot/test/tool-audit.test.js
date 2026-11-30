import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { checkToolCalls, install } from '../src/host/tool-audit.js'
import { fakeContext } from './fake-ctx.js'

function start(config = { toolAudit: true }, extra = {}) {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-audit-'))
  const ctx = fakeContext()
  const rt = {
    ctx, config, home,
    toolOwnerOf: id => (id === 'hunter' ? 'hunter' : undefined),
    botOf: id => (id === 'hunter' ? { id, name: 'Hunter' } : undefined),
    redactSecrets: text => text.replaceAll('hunter2', '[secret]'),
    ...extra,
  }
  install(rt)
  const listener = ctx.listeners.get('tools/execute')?.[0]
  const agent = { id: 'hunter', session: { id: 'hunter' } }
  const stop = async () => { await ctx.dispose(); rmSync(home, { recursive: true, force: true }) }
  return { ctx, rt, listener, agent, home, stop }
}

test('nothing is recorded unless the record is on or DS Bot runs offline', async (t) => {
  const off = start({})
  t.after(off.stop)
  assert.equal(off.listener, undefined)
  const offline = start({}, { offline: true })
  t.after(offline.stop)
  assert.equal(typeof offline.listener, 'function')
})

test('every call of a Bot is recorded with digests, a refusal included, and the result is not', async (t) => {
  const { rt, listener, agent, stop } = start()
  t.after(stop)
  await listener({ name: 'read', arguments: { path: 'a.log', password: 'hunter2' }, agent, callId: 'c1' }, async () => ({ content: [{ type: 'text', text: 'RAW LOG LINE 10.0.0.5' }] }))
  await assert.rejects(listener({ name: 'bash', arguments: { command: 'id' }, agent, callId: 'c2' }, async () => { throw new Error('bash is not available') }), /not available/)
  // A Session that belongs to no Bot is not the team's to record.
  await listener({ name: 'read', arguments: {}, agent: { id: 'someone', session: { id: 'someone' } } }, async () => ({}))
  await rt.toolAuditFlush()
  const text = readFileSync(rt.toolAuditPath, 'utf8')
  const lines = text.trim().split('\n').map(line => JSON.parse(line))
  assert.equal(lines.length, 2)
  assert.deepEqual([lines[0].tool, lines[0].bot, lines[0].ok, lines[0].call], ['read', 'Hunter', true, 'c1'])
  assert.match(lines[0].args, /\[secret\]/)
  assert.equal(text.includes('hunter2'), false)
  assert.equal(text.includes('RAW LOG LINE'), false)
  assert.match(lines[0].resultSha, /^[0-9a-f]{64}$/)
  assert.deepEqual([lines[1].tool, lines[1].ok, lines[1].error], ['bash', false, 'bash is not available'])
  assert.equal(lines[1].prev, lines[0].hash)
  assert.deepEqual(checkToolCalls(text), { ok: true, lines: 2 })
})

test('a changed or removed line breaks the chain, and a restart continues it', async (t) => {
  const first = start()
  t.after(first.stop)
  for (const name of ['read', 'grep', 'board_pin']) await first.listener({ name, arguments: {}, agent: first.agent }, async () => ({ content: [] }))
  await first.rt.toolAuditFlush()
  const path = first.rt.toolAuditPath
  const again = start({ toolAudit: true, toolAuditFile: path })
  t.after(again.stop)
  await again.listener({ name: 'read', arguments: {}, agent: again.agent }, async () => ({ content: [] }))
  await again.rt.toolAuditFlush()
  const text = readFileSync(path, 'utf8')
  assert.deepEqual(checkToolCalls(text), { ok: true, lines: 4 })
  const rows = text.trim().split('\n')
  assert.deepEqual(checkToolCalls([rows[0], rows[2], rows[3]].join('\n')), { ok: false, lines: 2, brokenAt: 2 })
  const edited = rows.map((row, index) => (index === 1 ? row.replace('"grep"', '"bash"') : row)).join('\n')
  assert.deepEqual(checkToolCalls(edited), { ok: false, lines: 2, brokenAt: 2 })
  writeFileSync(path, text)
})
