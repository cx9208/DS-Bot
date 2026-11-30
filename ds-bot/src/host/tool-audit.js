// A record of every tool call a Bot makes, one line each in <home>/logs/tool-calls.jsonl:
// who called which tool, a digest of what went in and what came back, how long it took
// and how it ended, refusals included. Each line holds the digest of the line before
// it, so a line that was removed or changed shows when the file is checked
// (bin/check-tool-calls.mjs). The result itself is never written: only its digest.
// Off unless `toolAudit: true` is set or DS Bot runs offline.
// Design: docs/plans/2026-11-30-threat-hunt.md
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { appendFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

export const ARGS_PREVIEW_MAX = 600
const START = '0'.repeat(64)
const sha = text => createHash('sha256').update(text).digest('hex')
const jsonOf = (value) => { try { return JSON.stringify(value) ?? '' } catch { return String(value) } }

// The digest of a line covers everything in it but the digest itself.
export const lineDigest = ({ hash: _hash, ...entry }) => sha(JSON.stringify(entry))

// → { ok, lines, brokenAt? }: brokenAt is the 1-based line where the chain stops holding.
export function checkToolCalls(text) {
  let prev = START
  let lines = 0
  for (const raw of String(text).split('\n')) {
    if (raw.trim() === '') continue
    lines += 1
    let entry
    try { entry = JSON.parse(raw) } catch { return { ok: false, lines, brokenAt: lines } }
    if (entry.prev !== prev || entry.seq !== lines || lineDigest(entry) !== entry.hash) return { ok: false, lines, brokenAt: lines }
    prev = entry.hash
  }
  return { ok: true, lines }
}

export function install(rt) {
  const { ctx, config, home } = rt
  if (config.toolAudit !== true && rt.offline !== true) return
  const filePath = typeof config.toolAuditFile === 'string' ? config.toolAuditFile : join(home, 'logs', 'tool-calls.jsonl')
  let seq = 0
  let prev = START
  try {
    mkdirSync(dirname(filePath), { recursive: true })
    if (existsSync(filePath)) {
      const kept = readFileSync(filePath, 'utf8').split('\n').filter(line => line.trim() !== '')
      const last = kept.length > 0 ? JSON.parse(kept[kept.length - 1]) : undefined
      if (last !== undefined) { seq = last.seq; prev = last.hash }
    }
  } catch (error) {
    // A file that cannot be continued is a break in the record: say so in it.
    rt.warn?.('ds-bot: the tool call record could not be continued: %s', error?.message ?? error)
    prev = sha(`unreadable:${Date.now()}`)
  }

  let writing = Promise.resolve()
  const write = (fields) => {
    seq += 1
    const entry = { seq, at: new Date().toISOString(), ...fields, prev }
    entry.hash = lineDigest(entry)
    prev = entry.hash
    writing = writing
      .then(() => appendFile(filePath, `${JSON.stringify(entry)}\n`, { mode: 0o600 }))
      .catch(error => rt.warn?.('ds-bot: a tool call was not recorded: %s', error?.message ?? error))
  }
  rt.toolAuditPath = filePath
  rt.toolAuditFlush = () => writing

  ctx.on('tools/execute', async function recordToolCall(exec, next) {
    const sessionId = exec.agent?.session?.id ?? exec.agent?.id
    const botId = rt.toolOwnerOf?.(exec.agent?.id) ?? rt.toolOwnerOf?.(sessionId)
    if (botId === undefined && rt.isTeamSession?.(sessionId) !== true) return next()
    const args = jsonOf(exec.arguments ?? {})
    const redact = typeof rt.redactSecrets === 'function' ? rt.redactSecrets : text => text
    const base = {
      bot: rt.botOf?.(botId)?.name ?? null,
      botId: botId ?? null,
      session: sessionId ?? null,
      tool: exec.name,
      call: exec.callId ?? null,
      args: String(redact(args)).slice(0, ARGS_PREVIEW_MAX),
      argsSha: sha(args),
    }
    const startedAt = Date.now()
    try {
      const result = await next()
      const body = jsonOf(result?.content ?? result ?? null)
      write({ ...base, ms: Date.now() - startedAt, ok: result?.isError !== true, resultSha: sha(body), resultBytes: Buffer.byteLength(body) })
      return result
    } catch (error) {
      write({ ...base, ms: Date.now() - startedAt, ok: false, error: String(error?.message ?? error).slice(0, 300) })
      throw error
    }
  })
  ctx.effect(() => () => writing, 'ds-bot: tool call record')
}
