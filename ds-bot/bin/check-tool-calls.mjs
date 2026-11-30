#!/usr/bin/env node
// Checks a tool call record (<home>/logs/tool-calls.jsonl): every line must carry the
// digest of the line before it. Exit 0 when the chain holds, 1 when it does not.
//   node bin/check-tool-calls.mjs /path/to/tool-calls.jsonl
import { readFileSync } from 'node:fs'
import { checkToolCalls } from '../src/host/tool-audit.js'

const file = process.argv[2]
if (!file) {
  console.error('usage: check-tool-calls.mjs <tool-calls.jsonl>')
  process.exit(2)
}
const result = checkToolCalls(readFileSync(file, 'utf8'))
if (result.ok) console.log(`ok: ${result.lines} calls, the chain holds`)
else console.log(`broken at line ${result.brokenAt}: a line was changed, removed or added out of order`)
process.exit(result.ok ? 0 : 1)
