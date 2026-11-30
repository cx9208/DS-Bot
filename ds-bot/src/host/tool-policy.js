// Which tools a Bot may use. The user or a Main Bot gives a Bot a list; the tools
// outside it are left out of what its model is offered, and a call that arrives
// anyway is refused before it runs. Work the Bot starts elsewhere (a background
// task, a group Session, a subagent) counts as the Bot's own.
// Design: docs/plans/2026-11-30-threat-hunt.md

// Names a list may hold in place of single tools, written as "@group".
export const TOOL_GROUPS = {
  shell: ['bash', 'pwsh', 'terminal_*', 'job_*', 'run_code'],
  read: ['read', 'read_image', 'glob', 'grep', 'read_document', 'office_render'],
  write: ['write', 'edit', 'apply_patch', 'str_replace_editor', 'office_convert', 'office_recalculate'],
  web: ['web_search', 'web_fetch'],
  browser: ['browser_*', 'read_browser', 'cua'],
  connectors: ['feishu_*', 'mail_*', 'mcp__*'],
  team: ['delegate_work', 'note_bot', 'post_to_group', 'task_*', 'group_*', 'subagent', 'follow_up', 'schedule_*'],
  memory: ['bot_remember', 'bot_recall', 'bot_forget'],
  board: ['board_*'],
}

// A Bot limited to a list still answers the user and the Bot that gave it work,
// and still reads the conversation it is in.
export const CORE_TOOLS = new Set([
  'ask_user', 'ask_user_question', 'ask_back', 'answer_work', 'cancel_work', 'todo_write',
  'read_own_chat', 'read_group_chat', 'list_bots', 'show_view', 'skill', 'group_relay',
])

// Tools whose only use is to reach the public internet or an outside service.
export const OFFLINE_DENIED = ['@web', '@browser', 'feishu_*', 'mail_*']

export const TOOL_LIST_MAX = 64
const NAME = /^(?:@[a-z]+|[A-Za-z0-9_.-]{1,96}\*?)$/

// → { mode: 'only' | 'except', tools: string[] }, or null for no limit.
export function cleanToolPolicy(input) {
  if (input === null || input === undefined) return null
  if (typeof input !== 'object') throw new Error('A tool limit is { mode, tools }')
  const mode = String(input.mode ?? '').trim().toLowerCase()
  if (mode === '' || mode === 'all') return null
  if (mode !== 'only' && mode !== 'except') throw new Error('The tool mode is "all", "only" or "except"')
  const raw = Array.isArray(input.tools) ? input.tools : typeof input.tools === 'string' ? input.tools.split(/[\s,]+/) : []
  const tools = []
  for (const item of raw) {
    const name = String(item ?? '').trim()
    if (name === '') continue
    if (!NAME.test(name)) throw new Error(`${JSON.stringify(name)} is not a tool name, a name ending in * or an @group`)
    if (name.startsWith('@') && TOOL_GROUPS[name.slice(1)] === undefined) {
      throw new Error(`There is no tool group ${name}. The groups are ${Object.keys(TOOL_GROUPS).map(key => `@${key}`).join(', ')}`)
    }
    if (!tools.includes(name)) tools.push(name)
  }
  if (tools.length > TOOL_LIST_MAX) throw new Error(`A tool list holds at most ${TOOL_LIST_MAX} entries`)
  if (mode === 'except' && tools.length === 0) return null
  return { mode, tools }
}

const matchesOne = (pattern, name) => (pattern.endsWith('*') ? name.startsWith(pattern.slice(0, -1)) : pattern === name)
export function matchesTool(list, name) {
  for (const entry of list) {
    if (entry.startsWith('@')) {
      if ((TOOL_GROUPS[entry.slice(1)] ?? []).some(pattern => matchesOne(pattern, name))) return true
    } else if (matchesOne(entry, name)) return true
  }
  return false
}

export function policyAllows(policy, name) {
  if (policy === null || policy === undefined) return true
  if (policy.mode === 'except') return !matchesTool(policy.tools, name)
  return CORE_TOOLS.has(name) || matchesTool(policy.tools, name)
}

export function describeToolPolicy(policy) {
  if (policy === null || policy === undefined) return 'every tool'
  const list = policy.tools.join(', ')
  return policy.mode === 'only' ? `only ${list === '' ? 'the tools every Bot keeps' : list}` : `every tool except ${list}`
}

export function install(rt) {
  const { ctx } = rt
  // Sessions a Bot started that are not its own (a subagent): child → Bot id.
  const owners = new Map()
  const OWNERS_MAX = 2000

  const ownerOf = (sessionId) => {
    if (sessionId === undefined) return undefined
    return rt.selfOf?.(sessionId) ?? owners.get(sessionId)
  }
  const remember = (sessionId, botId) => {
    if (sessionId === undefined || botId === undefined || rt.selfOf?.(sessionId) !== undefined) return
    if (owners.size >= OWNERS_MAX) owners.delete(owners.keys().next().value)
    owners.set(sessionId, botId)
  }
  const ownerOfExec = async (exec) => {
    const own = ownerOf(exec.agent?.id) ?? ownerOf(exec.agent?.session?.id)
    if (own !== undefined) return own
    let parent = exec.agent?.session?.header?.parentSession
    const seen = new Set()
    while (parent !== undefined && !seen.has(parent)) {
      seen.add(parent)
      const owner = ownerOf(parent)
      if (owner !== undefined) {
        remember(exec.agent?.session?.id ?? exec.agent?.id, owner)
        return owner
      }
      const agent = await rt.resolveAgent?.(parent).catch(() => undefined)
      parent = agent?.session?.header?.parentSession
    }
    return undefined
  }

  const policyOf = botId => rt.botOf?.(botId)?.toolPolicy ?? null
  const allowed = (botId, name) => {
    if (botId === undefined || rt.botOf?.(botId) === undefined) return true
    if (rt.offline === true && matchesTool(OFFLINE_DENIED, name)) return false
    return policyAllows(policyOf(botId), name)
  }
  const limited = botId => rt.offline === true || policyOf(botId) !== null

  Object.assign(rt, {
    cleanToolPolicy,
    toolPolicyOf: policyOf,
    toolAllowed: allowed,
    toolOwnerOf: ownerOf,
  })

  ctx.on('agent/created', ({ agent }) => {
    const id = agent?.session?.id
    const owner = ownerOf(agent?.session?.header?.parentSession)
    if (owner !== undefined) remember(id, owner)
    agent?.ctx?.effect?.(() => () => owners.delete(id))
  })

  // What the model is offered. Bots without a limit pass untouched, so their
  // requests stay byte-identical.
  ctx.on('llm/stream', function filterLimitedTools(options, next) {
    if (rt.isCacheAffinityRewritten?.(options) || !Array.isArray(options.tools) || options.tools.length === 0) return next()
    const botId = ownerOf(options.sessionId)
    if (botId === undefined || !limited(botId)) return next()
    if (options.tools.every(tool => allowed(botId, tool?.name))) return next()
    return ctx.llm.stream({ ...options, tools: options.tools.filter(tool => allowed(botId, tool?.name)) })
  })

  // What runs. The list above can be stale or bypassed (a tool named from memory,
  // a subagent whose parent was not known yet), so the call itself is checked.
  ctx.on('tools/execute', async function refuseLimitedTool(exec, next) {
    const botId = await ownerOfExec(exec)
    if (botId === undefined || !limited(botId) || allowed(botId, exec.name)) return next()
    const bot = rt.botOf(botId)
    const why = rt.offline === true && matchesTool(OFFLINE_DENIED, exec.name)
      ? 'DS Bot runs offline here, so tools that reach outside services are off'
      : `${bot.name} may use ${describeToolPolicy(policyOf(botId))}`
    throw new Error(`${exec.name} is not available: ${why}. Do not look for another way to do the same thing; if the work cannot go on without it, say so in your reply.`)
  })

  ctx.effect(() => () => owners.clear(), 'ds-bot: tool limits')
}
