// The case board page. It reads a case from the host and lays it out so that the
// attack reads left to right: the steps under a time axis and its phases, the hosts,
// accounts and domains involved as icons above them, the evidence below. The user
// moves cards, reads one in full, settles its status, pins notes and says which Bots
// work on the case.
// Every text on a card came from a Bot that read attacker-controlled records, so the
// page writes text with textContent only and builds every node by hand.
'use strict'

const ZH = {
  'Case board': '案件板', 'Case': '案件', 'Chain only': '只看攻击链', 'Tidy up': '整理', 'Report': '报告', 'Pin a note': '钉一张便签',
  'Zoom in': '放大', 'Zoom out': '缩小', 'Fit the wall': '适应窗口',
  'lead': '线索', 'entity': '对象', 'event': '事件', 'evidence': '证据', 'hypothesis': '推断', 'gap': '疑点', 'injection': '注入', 'note': '便签',
  'open': '待查', 'confirmed': '已确认', 'refuted': '已排除',
  'then': '随后', 'supports': '支持', 'contradicts': '反驳', 'same': '同一对象', 'related': '相关',
  '{cards} cards · {strings} strings': '{cards} 张卡片 · {strings} 条线', 'Live': '实时', 'Updated {n}s ago': '{n} 秒前更新', 'Connection lost. Trying again…': '连接断开，正在重试…',
  'Nothing is pinned yet': '板上还没有东西', 'The Bots on the case pin what they find here: leads, the hosts and accounts involved, each step of the attack, and the records that show it. You can pin notes of your own.': '案件成员会把发现钉在这里：线索、涉及的主机和账号、攻击的每一步，以及能证明它的记录。你也可以钉自己的便签。',
  'No case is open': '还没有案件', 'Open a case. The Bots you or a Main Bot put on it pin to its board, and you follow the attack here.': '开一个案件。你或 Main Bot 分配到案件上的 Bot 会把发现钉到这块板上，你在这里看攻击的全貌。',
  'Title of the case': '案件名称', 'Open the board': '开案', 'New case…': '新案件…',
  'Close': '关闭', 'Time': '时间', 'Route': '路径', 'Technique': '技术', 'Tactic': '战术', 'Outcome': '结果', 'Confidence': '置信度', 'Basis': '依据', 'Type': '类型', 'Pinned by': '钉板者', 'Against': '反证', 'Missing': '缺口', 'Status': '状态',
  'attempted': '尝试', 'succeeded': '成功', 'failed': '失败', 'unknown': '未知', 'low': '低', 'medium': '中', 'high': '高', 'fact': '事实', 'inference': '推断',
  'Evidence': '证据', 'Strings': '连线', 'History': '历史', 'No record is named.': '没有列出记录。', '{n} records': '{n} 条记录', 'the user': '用户', 'you': '你',
  'Confirm': '确认', 'Refute': '排除', 'Reopen': '重新待查', 'Take off the board': '从板上取下', 'Take it off? Its strings go with it.': '取下这张卡片？连着的线也会一起取下。',
  'Kind': '种类', 'Title': '标题', 'What you noticed': '你注意到了什么', 'One line that says what this is': '一句话说清这是什么', 'Pin it': '钉上去', 'Cancel': '取消',
  'With record ids': '包含记录编号', 'Copy': '复制', 'Copied': '已复制', 'Report from the board': '由线索板生成的报告',
  'pin': '钉上', 'change': '修改', 'remove': '取下', 'tie': '连线', 'cut': '剪线', 'rename': '改名', 'archive': '归档', 'restore': '恢复',
}
Object.assign(ZH, {
  'Cork wall': '软木板', 'Bots': 'Bot', 'Bots on the case': '案件成员', 'Bots · {n}': 'Bot · {n}', 'Main Bot': '主 Bot',
  'The Bots you tick work on this case: they pin what they find to its board. A Main Bot can put Bots on a case too.': '勾选的 Bot 参与这个案件，把发现钉到这块板上。Main Bot 也可以分配成员。',
  'Entities': '对象', 'Attack chain': '攻击链', 'Evidence and hypotheses': '证据与推断', 'Leads and open questions': '线索与疑点',
  'No step has a time yet': '还没有带时间的攻击步骤', 'time unknown': '时间未知',
  '+{n}s': '+{n} 秒', '+{n} min': '+{n} 分钟', '+{n} h': '+{n} 小时', '+{n} d': '+{n} 天',
  'host': '主机', 'address': '地址', 'account': '账号', 'process': '进程', 'file': '文件', 'domain': '域名',
  'assign': '加入案件', 'unassign': '移出案件', 'Status': '状态',
  'reconnaissance': '侦察', 'resource development': '资源开发', 'initial access': '初始访问', 'execution': '执行', 'persistence': '持久化',
  'privilege escalation': '权限提升', 'defense evasion': '防御规避', 'credential access': '凭据访问', 'discovery': '发现',
  'lateral movement': '横向移动', 'collection': '收集', 'command and control': '命令与控制', 'exfiltration': '数据外传', 'impact': '影响',
})
const zh = (navigator.language || '').toLowerCase().startsWith('zh')
const t = (key, vars) => {
  let text = (zh && ZH[key]) || key
  for (const [name, value] of Object.entries(vars ?? {})) text = text.replace(`{${name}}`, String(value))
  return text
}

const KINDS = ['event', 'entity', 'evidence', 'hypothesis', 'lead', 'gap', 'injection', 'note']
const SWATCH = { event: 'var(--danger)', entity: '#3b82f6', evidence: '#c98a12', hypothesis: '#8b5cf6', lead: '#d4a017', gap: '#1a9fc7', injection: 'var(--danger)', note: 'var(--ink-3)' }
const WIDTH = { event: 248, entity: 120 }
const CARD_W = 216
const widthOf = kind => WIDTH[kind] ?? CARD_W
// The board in world units: the steps of the attack stand in columns, one lane each
// for what is involved, the chain itself, what backs it and what is still open.
const X0 = 150
const COL = 300
const LANES = [
  { id: 'entity', name: 'Entities', rows: 2, slot: 150, kinds: ['entity'] },
  { id: 'chain', name: 'Attack chain', rows: 1, slot: COL, kinds: ['event'] },
  { id: 'support', name: 'Evidence and hypotheses', rows: 2, slot: COL, kinds: ['evidence', 'hypothesis'] },
  { id: 'loose', name: 'Leads and open questions', rows: 2, slot: COL, kinds: ['lead', 'gap', 'injection', 'note'] },
]
// How tall one row of a lane is: paper on the cork wall is taller than a plain card.
const ROW_H = { clean: { entity: 114, chain: 158, support: 136, loose: 126 }, cork: { entity: 132, chain: 226, support: 190, loose: 184 } }
const LANE_HEAD = 30
const AXIS_H = 58
// ATT&CK tactics in kill-chain order, each with its colour on the axis and its cards.
const TACTICS = ['reconnaissance', 'resource development', 'initial access', 'execution', 'persistence', 'privilege escalation', 'defense evasion', 'credential access', 'discovery', 'lateral movement', 'collection', 'command and control', 'exfiltration', 'impact']
const PHASE_INK = ['#8e8e93', '#a2845e', '#e0554a', '#e8833a', '#c9960c', '#7f9c12', '#34a853', '#1fa58f', '#1a9fc7', '#3b82f6', '#6366f1', '#8b5cf6', '#c44fd0', '#d6457f']
const PINS = ['#cf352a', '#2b6cb0', '#2f8a55', '#d99a12', '#7a4fb0', '#d8d2c4', '#c2557e', '#1f8f96']
const USER_PIN = '#b8862a'
const POLL_MS = 2000
const SVG = 'http://www.w3.org/2000/svg'
// One stroke weight for every drawn mark on the page.
const ICONS = {
  plus: 'M8 3v10M3 8h10', check: 'M3.5 8.5l3 3l6-7', minus: 'M3 8h10', close: 'M4 4l8 8M12 4l-8 8',
  host: 'M8 10h32v22H8zM18 40h12M24 32v8', address: 'M24 6a18 18 0 1 0 0 36a18 18 0 0 0 0-36zM6 24h36M24 6c-6 5-6 31 0 36M24 6c6 5 6 31 0 36',
  account: 'M24 24a8 8 0 1 0 0-16a8 8 0 0 0 0 16zM8 42c1-9 7-13 16-13s15 4 16 13', process: 'M7 9h34v30H7zM14 20l6 5l-6 5M24 31h10',
  file: 'M13 5h15l9 9v29H13zM28 5v9h9M19 24h12M19 31h12', domain: 'M24 6a18 18 0 1 0 0 36a18 18 0 0 0 0-36zM9 17h30M9 31h30M24 6v36',
}
const entityIcon = (type) => {
  const text = String(type ?? '').toLowerCase()
  if (/host|server|device|machine|主机|设备|服务器/.test(text)) return 'host'
  if (/account|user|账号|用户/.test(text)) return 'account'
  if (/process|command|进程|命令/.test(text)) return 'process'
  if (/file|hash|文件/.test(text)) return 'file'
  if (/domain|url|dns|域名/.test(text)) return 'domain'
  return 'address'
}

const $ = id => document.getElementById(id)
const el = (tag, props = {}, ...children) => {
  const node = document.createElement(tag)
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue
    if (key === 'class') node.className = value
    else if (key === 'text') node.textContent = value
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value)
    else if (key in node && key !== 'list' && key !== 'form') node[key] = value
    else node.setAttribute(key, value === true ? '' : value)
  }
  for (const child of children.flat(3)) if (child) node.append(child)
  return node
}
const svg = (tag, attrs = {}, ...children) => {
  const node = document.createElementNS(SVG, tag)
  for (const [key, value] of Object.entries(attrs)) if (value !== undefined) node.setAttribute(key, value)
  for (const child of children) if (child) node.append(child)
  return node
}
const icon = (name, box = 16) => svg('svg', { viewBox: `0 0 ${box} ${box}`, fill: 'none', stroke: 'currentColor', 'stroke-width': box === 16 ? 1.6 : 2.2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' }, svg('path', { d: ICONS[name] }))

const api = async (endpoint, payload) => {
  const response = await fetch('../bot', {
    method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ endpoint: `board-${endpoint}`, payload: payload ?? {} }),
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const result = await response.json()
  if (!result.ok) throw Object.assign(new Error(result.error?.message ?? 'Request failed'), { refused: result.error?.code === 'bot/refused' })
  return result.value
}

const state = {
  boards: [], boardId: undefined, rev: undefined, cards: new Map(), links: [],
  pos: new Map(), tx: 60, ty: 30, scale: 1, fitted: false,
  members: [], team: [], steps: new Map(), lanes: [], bottom: 0, look: 'clean',
  hidden: new Set(), chainOnly: false, openId: undefined, panel: undefined,
  lastOk: Date.now(), down: false, wantNew: false, drag: undefined, seen: new Set(), seenLinks: new Set(), first: true,
}
const wall = $('wall')
const world = $('world')
const cardsLayer = $('cards')
const stringsLayer = $('strings')
const file = $('file')
const axis = $('axis')
const laneNames = $('lane-names')
const nodes = new Map()

const hash = (text) => { let n = 0; for (const ch of String(text)) n = (n * 31 + ch.codePointAt(0)) >>> 0; return n }
const pinInk = by => (by ? PINS[hash(by) % PINS.length] : USER_PIN)
const tilt = id => (((id * 37) % 9) - 4) * 0.42
const pad = n => String(n).padStart(2, '0')
const clock = (iso) => {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? String(iso) : `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}
// A time in full, in the viewer's zone and with its offset, so it reads the same
// as the short one on the card.
const fullTime = (iso) => {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return String(iso)
  const off = -d.getTimezoneOffset()
  return `${d.getFullYear()}-${clock(iso)} UTC${off < 0 ? '−' : '+'}${pad(Math.floor(Math.abs(off) / 60))}:${pad(Math.abs(off) % 60)}`
}
const byTime = (a, b) => String(a.time ?? '9999').localeCompare(String(b.time ?? '9999')) || a.id - b.id
const who = by => by || t('the user')
const tacticKey = tactic => String(tactic ?? '').trim().toLowerCase().replace(/[-_]+/g, ' ')
const phaseInk = (tactic) => {
  const key = tacticKey(tactic)
  if (key === '') return undefined
  const at = TACTICS.indexOf(key)
  return PHASE_INK[at === -1 ? hash(key) % PHASE_INK.length : at]
}
const phaseName = tactic => (ZH[tacticKey(tactic)] && zh ? ZH[tacticKey(tactic)] : String(tactic).trim())
const elapsed = (from, to) => {
  const seconds = Math.round((new Date(to) - new Date(from)) / 1000)
  if (!Number.isFinite(seconds) || seconds <= 0) return ''
  if (seconds < 60) return t('+{n}s', { n: seconds })
  if (seconds < 3600) return t('+{n} min', { n: Math.round(seconds / 60) })
  if (seconds < 172800) return t('+{n} h', { n: Math.round(seconds / 360) / 10 })
  return t('+{n} d', { n: Math.round(seconds / 86400) })
}

// Where cards stand that the user has not placed. The steps of the attack take one
// column each, in time order. Every other card goes to the lane of its kind, in the
// column of the earliest step it is tied to (or of the step at its own time), and
// stacks there before it moves sideways. A lane is as tall as the rows in use, and a
// lane without cards takes no room.
function layout() {
  const cards = [...state.cards.values()]
  const events = cards.filter(card => card.kind === 'event').sort(byTime)
  const spot = new Map(events.map((card, index) => [card.id, { lane: 'chain', x: X0 + index * COL, row: 0 }]))
  state.steps = new Map(events.filter(card => card.status !== 'refuted').map((card, index) => [card.id, index + 1]))
  const tiedTo = id => state.links.filter(link => link.from === id || link.to === id).map(link => (link.from === id ? link.to : link.from))
  const stepAt = time => events.filter(event => event.time && event.time <= time).at(-1)
  const leftmost = spots => spots.filter(Boolean).sort((a, b) => a.x - b.x)[0]
  for (const lane of LANES.filter(lane => lane.id !== 'chain')) {
    const used = new Set()
    for (const card of cards.filter(card => lane.kinds.includes(card.kind)).sort((a, b) => a.id - b.id)) {
      const tied = tiedTo(card.id)
      const anchor = leftmost(tied.filter(id => state.cards.get(id)?.kind === 'event').map(id => spot.get(id)))
        ?? leftmost(tied.map(id => spot.get(id)))
        ?? (card.time ? spot.get(stepAt(card.time)?.id) : undefined)
      const start = anchor ? Math.max(0, Math.round((anchor.x - X0) / lane.slot)) : 0
      let place
      for (let step = 0; place === undefined; step += 1) {
        for (const slot of step === 0 ? [start] : [start + step, start - step]) {
          if (slot < 0) continue
          const row = Array.from({ length: lane.rows }, (_, index) => index).find(index => !used.has(`${slot}:${index}`))
          if (row !== undefined) { place = { slot, row }; break }
        }
      }
      used.add(`${place.slot}:${place.row}`)
      spot.set(card.id, { lane: lane.id, x: X0 + place.slot * lane.slot + (lane.slot === COL ? (WIDTH.event - widthOf(card.kind)) / 2 : 2), row: place.row })
    }
  }
  const rowHeight = ROW_H[state.look] ?? ROW_H.clean
  const pos = new Map()
  let top = 12
  state.lanes = []
  for (const lane of LANES) {
    const here = [...spot].filter(([, at]) => at.lane === lane.id)
    if (here.length === 0) continue
    const height = LANE_HEAD + (Math.max(...here.map(([, at]) => at.row)) + 1) * rowHeight[lane.id]
    for (const [id, at] of here) pos.set(id, { x: at.x, y: top + LANE_HEAD + at.row * rowHeight[lane.id] })
    state.lanes.push({ id: lane.id, name: lane.name, top, height })
    top += height
  }
  state.bottom = top
  for (const card of cards) if (Number.isFinite(card.x) && Number.isFinite(card.y)) pos.set(card.id, { x: card.x, y: card.y })
  state.pos = pos
}
const pinPoint = (id) => {
  const card = state.cards.get(id)
  const pos = state.pos.get(id)
  return card && pos ? { x: pos.x + widthOf(card.kind) / 2, y: pos.y + 7 } : undefined
}
// The box a string may touch: the card, or for an entity its icon alone.
const boxOf = (id) => {
  const card = state.cards.get(id)
  const pos = state.pos.get(id)
  if (!card || !pos) return undefined
  if (card.kind === 'entity') return { x: pos.x + (WIDTH.entity - 52) / 2, y: pos.y, w: 52, h: 52 }
  return { x: pos.x, y: pos.y, w: widthOf(card.kind), h: nodes.get(id)?.offsetHeight || 150 }
}

function cardNode(card) {
  const node = el('article', { class: `card card-${card.kind}`, tabIndex: 0, role: 'button' })
  node.dataset.id = card.id
  node.addEventListener('pointerdown', event => startCardDrag(event, card.id))
  node.addEventListener('keydown', (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openCard(card.id) } })
  return node
}
function fillCard(node, card) {
  node.className = `card card-${card.kind}${node.classList.contains('is-dragging') ? ' is-dragging' : ''}`
  node.dataset.status = card.status
  node.style.setProperty('--tilt', `${tilt(card.id)}deg`)
  node.setAttribute('aria-label', `${card.ref}, ${t(card.kind)}, ${t(card.status)}: ${card.title}`)
  const pin = el('span', { class: 'pin' })
  pin.style.setProperty('--pin', pinInk(card.by))
  if (card.kind === 'entity') {
    const type = entityIcon(card.entityType)
    node.replaceChildren(pin,
      el('div', { class: 'glyph', 'data-type': type }, icon(type, 48)),
      el('h2', { class: 'card-title', text: card.title }),
      el('p', { class: 'card-meta', text: `${card.ref} · ${t(type)}` }))
    return
  }
  const step = state.steps.get(card.id)
  const ink = card.kind === 'event' ? phaseInk(card.tactic) : undefined
  if (ink) node.style.setProperty('--phase', ink)
  else node.style.removeProperty('--phase')
  const head = el('header', { class: 'card-head' },
    step ? el('span', { class: 'step', text: String(step) }) : null,
    el('span', { class: 'card-kind', text: t(card.kind) }),
    el('span', { class: 'card-ref', text: card.ref }),
    card.status === 'open' ? null : el('span', { class: 'badge', 'data-status': card.status, text: t(card.status) }),
    card.time ? el('time', { class: 'card-time', text: clock(card.time).slice(6), dateTime: card.time, title: fullTime(card.time) }) : null)
  const route = card.source || card.target ? el('p', { class: 'card-route', text: `${card.source || '?'} → ${card.target || '?'}` }) : null
  const conf = card.confidence
    ? el('span', { class: 'conf', title: `${t('Confidence')}: ${t(card.confidence)}` }, [0, 1, 2].map(i => el('i', { class: i <= ['low', 'medium', 'high'].indexOf(card.confidence) ? 'on' : '' })))
    : null
  const foot = el('footer', { class: 'card-foot' },
    card.outcome ? el('span', { class: 'outcome', 'data-outcome': card.outcome, text: t(card.outcome) }) : null,
    conf,
    card.evidence?.length ? el('span', { text: t('{n} records', { n: card.evidence.length }) }) : null,
    el('span', { class: 'card-by', text: who(card.by) }))
  node.replaceChildren(...[
    pin,
    head,
    el('h2', { class: 'card-title', text: card.title }),
    route,
    card.technique ? el('p', { class: 'card-tech', text: card.technique }) : null,
    foot,
  ].filter(Boolean))
}

function placeCards() {
  for (const [id, node] of nodes) {
    const pos = state.pos.get(id)
    if (!pos || state.drag?.id === id) continue
    node.style.left = `${pos.x}px`
    node.style.top = `${pos.y}px`
  }
}
// A string's line. On the plain board a "then" string leaves a step on its right and
// enters the next on its left, and every other string runs between the facing edges
// of its two cards; on the cork wall every string sags from pin to pin.
function stringPath(link) {
  if (state.look === 'cork') {
    const a = pinPoint(link.from)
    const b = pinPoint(link.to)
    if (!a || !b) return undefined
    const sag = Math.min(70, Math.hypot(b.x - a.x, b.y - a.y) * 0.13)
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 + sag }
    return { d: `M${a.x} ${a.y} Q${mid.x} ${mid.y} ${b.x} ${b.y}`, end: b, angle: Math.atan2(b.y - mid.y, b.x - mid.x) * 180 / Math.PI, back: 9, at: { x: a.x * 0.25 + mid.x * 0.5 + b.x * 0.25, y: a.y * 0.25 + mid.y * 0.5 + b.y * 0.25 } }
  }
  const a = boxOf(link.from)
  const b = boxOf(link.to)
  if (!a || !b) return undefined
  let p; let q; let c1; let c2; let angle
  const side = box => box.y + Math.min(box.h / 2, 64)
  if (link.kind === 'then' && b.x >= a.x + a.w - 12) {
    p = { x: a.x + a.w, y: side(a) }; q = { x: b.x, y: side(b) }
    const reach = Math.max(26, (q.x - p.x) / 2)
    c1 = { x: p.x + reach, y: p.y }; c2 = { x: q.x - reach, y: q.y }; angle = 0
    // Its label stands over the gap between the two steps, clear of both cards.
    return { d: `M${p.x} ${p.y} C${c1.x} ${c1.y} ${c2.x} ${c2.y} ${q.x} ${q.y}`, end: q, angle, back: 0, at: { x: (p.x + q.x) / 2, y: Math.min(a.y, b.y) - 14 } }
  } else if (b.y >= a.y + a.h || a.y >= b.y + b.h) {
    const down = b.y >= a.y + a.h
    p = { x: a.x + a.w / 2, y: down ? a.y + a.h : a.y }; q = { x: b.x + b.w / 2, y: down ? b.y : b.y + b.h }
    const reach = Math.max(22, Math.abs(q.y - p.y) / 2) * (down ? 1 : -1)
    c1 = { x: p.x, y: p.y + reach }; c2 = { x: q.x, y: q.y - reach }; angle = down ? 90 : -90
  } else {
    // Side by side in one lane: over the top, so the line crosses no card between them.
    p = { x: a.x + a.w / 2, y: a.y }; q = { x: b.x + b.w / 2, y: b.y }
    const lift = Math.min(90, 30 + Math.abs(q.x - p.x) * 0.12)
    c1 = { x: p.x, y: p.y - lift }; c2 = { x: q.x, y: q.y - lift }; angle = 90
  }
  return { d: `M${p.x} ${p.y} C${c1.x} ${c1.y} ${c2.x} ${c2.y} ${q.x} ${q.y}`, end: q, angle, back: 0, at: { x: (p.x + 3 * c1.x + 3 * c2.x + q.x) / 8, y: (p.y + 3 * c1.y + 3 * c2.y + q.y) / 8 } }
}
function drawStrings() {
  const fresh = []
  const groups = []
  for (const link of state.links) {
    const line = stringPath(link)
    if (!line) continue
    const path = svg('path', { class: 'string', 'data-kind': link.kind, d: line.d })
    const group = svg('g', { class: 'string-group', 'data-kind': link.kind, 'data-from': link.from, 'data-to': link.to }, path)
    if (link.kind === 'then') {
      // The direction of the chain: a head where the string reaches the next step.
      const turn = line.angle * Math.PI / 180
      group.append(svg('path', { class: 'string-head', d: 'M-11 -5L0 0L-11 5z', transform: `translate(${line.end.x - Math.cos(turn) * line.back} ${line.end.y - Math.sin(turn) * line.back}) rotate(${line.angle})` }))
    }
    if (link.label) {
      const width = Math.min(170, 14 + [...link.label].reduce((sum, ch) => sum + (ch.codePointAt(0) > 0x2e7f ? 11.5 : 6.3), 0))
      group.append(svg('g', { class: 'string-tag', transform: `translate(${line.at.x} ${line.at.y})` },
        svg('rect', { x: -width / 2, y: -9, width, height: 18, rx: state.look === 'cork' ? 1.5 : 9 }),
        Object.assign(svg('text', {}), { textContent: link.label.length > 26 ? `${link.label.slice(0, 25)}…` : link.label })))
    }
    const key = `${link.from}>${link.to}>${link.kind}`
    if (!state.first && !state.seenLinks.has(key)) fresh.push(path)
    state.seenLinks.add(key)
    groups.push(group)
  }
  stringsLayer.replaceChildren(...groups)
  for (const path of fresh) {
    path.style.setProperty('--len', String(Math.ceil(path.getTotalLength())))
    path.classList.add('is-new')
  }
  markFocus()
}

// The time axis over the board: one tick with its time above every step, the time
// that passed between two steps, and above them the phases of the attack, each
// spanning the steps that share an ATT&CK tactic.
function renderAxis() {
  const events = [...state.cards.values()].filter(card => card.kind === 'event' && card.status !== 'refuted' && !state.hidden.has('event') && state.pos.has(card.id))
    .sort((a, b) => state.pos.get(a.id).x - state.pos.get(b.id).x)
  const parts = []
  let run
  let lastDay
  events.forEach((card, index) => {
    const x = state.pos.get(card.id).x
    const key = tacticKey(card.tactic)
    if (key !== '' && run?.key === key) run.to = x + WIDTH.event
    else {
      run = key === '' ? undefined : { key, from: x, to: x + WIDTH.event, tactic: card.tactic }
      if (run) parts.push(run)
    }
    const day = card.time ? clock(card.time).slice(0, 5) : undefined
    const tick = el('span', { class: 'axis-tick' },
      day && day !== lastDay ? el('span', { class: 'axis-date', text: day }) : null,
      document.createTextNode(card.time ? clock(card.time).slice(6) : t('time unknown')))
    tick.dataset.x = String(x + WIDTH.event / 2)
    parts.push(tick)
    lastDay = day ?? lastDay
    const next = events[index + 1]
    const gap = next && card.time && next.time ? elapsed(card.time, next.time) : ''
    if (gap) {
      const between = el('span', { class: 'axis-gap', text: gap })
      between.dataset.x = String((x + WIDTH.event + state.pos.get(next.id).x) / 2)
      parts.push(between)
    }
  })
  const nodes = parts.map((part) => {
    if (part instanceof Node) return part
    const phase = el('span', { class: 'axis-phase', text: phaseName(part.tactic) })
    phase.style.setProperty('--phase', phaseInk(part.tactic))
    phase.dataset.x = String(part.from)
    phase.dataset.w = String(part.to - part.from)
    return phase
  })
  axis.replaceChildren(...(events.length === 0 && state.boardId !== undefined && state.cards.size > 0 ? [el('span', { class: 'axis-empty', text: t('No step has a time yet') })] : nodes))
  placeAxis()
}
function placeAxis() {
  for (const node of axis.children) {
    if (node.dataset.x === undefined) continue
    node.style.left = `${Number(node.dataset.x) * state.scale + state.tx}px`
    if (node.dataset.w !== undefined) node.style.width = `${Number(node.dataset.w) * state.scale}px`
  }
  axis.classList.toggle('is-tight', state.scale < 0.62)
  axis.classList.toggle('is-tiny', state.scale < 0.3)
  for (const node of laneNames.children) node.style.top = `${state.ty + Number(node.dataset.y) * state.scale + 5 - AXIS_H}px`
}
function renderLanes() {
  const lanes = state.boardId !== undefined && state.cards.size > 0 ? state.lanes : []
  $('lanes').replaceChildren(...lanes.map((lane) => {
    const band = el('div', { class: 'lane', 'data-lane': lane.id })
    band.style.top = `${lane.top}px`
    band.style.height = `${lane.height}px`
    return band
  }))
  laneNames.replaceChildren(...lanes.map((lane) => {
    const name = el('span', { class: 'lane-name', text: t(lane.name) })
    name.dataset.y = String(lane.top)
    return name
  }))
}

function markFocus() {
  const open = state.openId
  const near = new Set()
  if (open !== undefined) for (const link of state.links) { if (link.from === open) near.add(link.to); if (link.to === open) near.add(link.from) }
  world.classList.toggle('has-open', open !== undefined && state.cards.has(open))
  world.classList.toggle('chain-only', state.chainOnly)
  for (const [id, node] of nodes) {
    node.classList.toggle('is-open', id === open)
    node.classList.toggle('is-near', near.has(id))
    node.classList.toggle('is-filtered', state.hidden.has(state.cards.get(id)?.kind))
  }
  for (const group of stringsLayer.children) {
    const from = Number(group.dataset.from)
    const to = Number(group.dataset.to)
    group.classList.toggle('is-near', from === open || to === open)
    group.classList.toggle('is-filtered', state.hidden.has(state.cards.get(from)?.kind) || state.hidden.has(state.cards.get(to)?.kind))
  }
}

function applyView() {
  world.style.transform = `translate(${state.tx}px, ${state.ty}px) scale(${state.scale})`
  wall.style.backgroundPosition = `${state.tx}px ${state.ty}px, ${state.tx}px ${state.ty}px`
  wall.style.backgroundSize = `${260 * state.scale}px`
  placeAxis()
  $('zoom-fit').textContent = `${Math.round(state.scale * 100)}%`
}
const clampScale = scale => Math.min(2.2, Math.max(0.2, scale))
function zoomAt(factor, cx = wall.clientWidth / 2, cy = wall.clientHeight / 2) {
  const next = clampScale(state.scale * factor)
  const ratio = next / state.scale
  state.tx = cx - (cx - state.tx) * ratio
  state.ty = cy - (cy - state.ty) * ratio
  state.scale = next
  applyView()
}
// The view a case opens in. A case that fits is shown whole. A longer one opens on
// the start of the chain at a size where the cards can be read; the axis above still
// names every phase in reach, and `whole` (the zoom button) shows all of it.
function fit({ whole = false } = {}) {
  if (state.cards.size === 0) { state.tx = 60; state.ty = AXIS_H + 20; state.scale = 1; applyView(); return }
  let minX = Infinity; let maxX = -Infinity
  let minY = state.lanes[0]?.top ?? 0; let maxY = state.bottom ?? 0
  for (const [id, pos] of state.pos) {
    const card = state.cards.get(id)
    if (!card) continue
    minX = Math.min(minX, pos.x); maxX = Math.max(maxX, pos.x + widthOf(card.kind))
    minY = Math.min(minY, pos.y - LANE_HEAD); maxY = Math.max(maxY, pos.y + 100)
  }
  minX -= 110; maxX += 30
  const room = { w: wall.clientWidth - (file.hidden || window.innerWidth <= 900 ? 0 : file.offsetWidth), h: wall.clientHeight - AXIS_H - 60 }
  const tall = room.h / (maxY - minY)
  const all = Math.min(1, room.w / (maxX - minX), tall)
  state.scale = clampScale(whole || all >= 0.72 ? all : Math.max(0.72, Math.min(1, tall)))
  state.tx = Math.max(0, (room.w - (maxX - minX) * state.scale) / 2) - minX * state.scale
  state.ty = AXIS_H - minY * state.scale
  applyView()
}

function renderBar() {
  const select = $('boards')
  const options = state.boards.map(board => el('option', { value: String(board.id), text: board.title, selected: board.id === state.boardId }))
  select.replaceChildren(...options, el('option', { value: 'new', text: t('New case…') }))
  if (state.boardId === undefined) select.value = 'new'
  const counts = {}
  for (const card of state.cards.values()) counts[card.kind] = (counts[card.kind] ?? 0) + 1
  $('counts').textContent = state.boardId === undefined ? '' : t('{cards} cards · {strings} strings', { cards: state.cards.size, strings: state.links.length })
  $('filters').replaceChildren(...KINDS.filter(kind => counts[kind]).map((kind) => {
    const chip = el('button', { type: 'button', class: 'chip', 'aria-pressed': String(!state.hidden.has(kind)), onclick: () => { state.hidden.has(kind) ? state.hidden.delete(kind) : state.hidden.add(kind); renderBar(); markFocus(); renderAxis() } },
      document.createTextNode(`${t(kind)} `), el('b', { text: String(counts[kind]) }))
    chip.style.setProperty('--swatch', SWATCH[kind])
    return chip
  }))
  for (const id of ['chain', 'tidy', 'report', 'add', 'bots']) $(id).disabled = state.boardId === undefined
  $('chain').setAttribute('aria-pressed', String(state.chainOnly))
  $('look').setAttribute('aria-pressed', String(state.look === 'cork'))
  const on = state.members.filter(id => state.team.some(bot => bot.id === id)).length
  $('bots').textContent = state.boardId === undefined ? t('Bots') : t('Bots · {n}', { n: on })
}
function renderLive() {
  const live = $('live')
  const age = Math.round((Date.now() - state.lastOk) / 1000)
  live.dataset.state = state.down ? 'down' : age > 6 ? 'stale' : 'ok'
  live.textContent = state.down ? t('Connection lost. Trying again…') : age > 6 ? t('Updated {n}s ago', { n: age }) : t('Live')
}

function renderBlank() {
  wall.querySelector('.blank')?.remove()
  if (state.boardId !== undefined && state.cards.size > 0) return
  const noCase = state.boardId === undefined
  const input = el('input', { type: 'text', maxLength: 80, placeholder: t('Title of the case'), 'aria-label': t('Title of the case') })
  const blank = el('section', { class: 'blank' },
    el('h2', { text: noCase ? t('No case is open') : t('Nothing is pinned yet') }),
    el('p', { text: noCase ? t('Open a case. The Bots you or a Main Bot put on it pin to its board, and you follow the attack here.') : t('The Bots on the case pin what they find here: leads, the hosts and accounts involved, each step of the attack, and the records that show it. You can pin notes of your own.') }),
    noCase ? el('form', { onsubmit: (event) => { event.preventDefault(); openBoard(input.value) } }, input, el('button', { type: 'submit', class: 'act act-main', text: t('Open the board') })) : null)
  blank.addEventListener('pointerdown', event => event.stopPropagation())
  wall.append(blank)
}

function render() {
  layout()
  for (const [id, node] of nodes) if (!state.cards.has(id)) { node.remove(); nodes.delete(id) }
  for (const card of state.cards.values()) {
    let node = nodes.get(card.id)
    if (!node) {
      node = cardNode(card)
      nodes.set(card.id, node)
      cardsLayer.append(node)
      if (!state.first && !state.seen.has(card.id)) {
        node.classList.add('is-new')
        node.addEventListener('animationend', () => node.classList.remove('is-new'), { once: true })
      }
      state.seen.add(card.id)
    }
    fillCard(node, card)
  }
  placeCards()
  renderLanes()
  drawStrings()
  renderAxis()
  renderBar()
  renderBlank()
  if (!state.fitted && state.cards.size > 0) { fit(); state.fitted = true }
  if (state.panel === 'card') state.cards.has(state.openId) ? showCard(state.openId, { keepHistory: true }) : closeFile()
  if (state.panel === 'bots') showBots()
  state.first = false
}

function showError(message) {
  const box = $('error')
  box.textContent = message
  box.hidden = false
  clearTimeout(showError.timer)
  showError.timer = setTimeout(() => { box.hidden = true }, 6000)
}
const attempt = async (work) => {
  try { return await work() } catch (error) { showError(error.message); return undefined }
}

async function loadBoards() {
  const { boards, bots } = await api('list')
  state.boards = boards
  state.team = bots ?? []
  if (state.wantNew) return
  if (state.boardId === undefined || !boards.some(board => board.id === state.boardId)) {
    const wanted = Number(new URLSearchParams(location.search).get('board'))
    state.boardId = (boards.find(board => board.id === wanted) ?? boards[0])?.id
    resetBoard()
  }
}
function resetBoard() {
  state.rev = undefined; state.cards = new Map(); state.links = []; state.members = []; state.fitted = false; state.first = true
  state.seen = new Set(); state.seenLinks = new Set(); state.openId = undefined
  for (const node of nodes.values()) node.remove()
  nodes.clear()
  closeFile()
}
async function refresh({ force = false } = {}) {
  if (state.boardId === undefined) { await loadBoards(); if (state.boardId === undefined) { render(); return } }
  const view = await api('view', { board: String(state.boardId), ...(force ? {} : { rev: state.rev }) })
  if (view.unchanged) return
  if (view.board === null) { state.boardId = undefined; await loadBoards(); render(); return }
  state.rev = view.board.rev
  state.cards = new Map(view.cards.map(card => [card.id, card]))
  state.links = view.links
  state.members = view.members ?? []
  render()
}
let polling = false
async function tick() {
  if (polling || document.hidden) return
  polling = true
  try {
    await refresh()
    state.lastOk = Date.now()
    state.down = false
  } catch { state.down = true }
  polling = false
  renderLive()
}
async function openBoard(title) {
  const result = await attempt(() => api('open', { title }))
  if (!result) return
  state.wantNew = false
  await loadBoards()
  state.boardId = result.board.id
  resetBoard()
  await attempt(() => refresh({ force: true }))
  renderBar()
}

// The case file
function closeFile() {
  file.hidden = true
  file.replaceChildren()
  state.panel = undefined
  state.openId = undefined
  markFocus()
}
function fileShell(title, body, actions) {
  const close = el('button', { type: 'button', class: 'btn btn-icon', 'aria-label': t('Close'), title: t('Close'), onclick: closeFile }, icon('close'))
  file.replaceChildren(...[
    el('div', { class: 'file-tab' }, el('h2', { text: title }), close),
    el('div', { class: 'file-body' }, body),
    actions ? el('div', { class: 'file-actions' }, actions) : null,
  ].filter(Boolean))
  file.hidden = false
}
const fact = (label, value, mono) => (value ? [el('dt', { text: t(label) }), el('dd', { class: mono ? 'mono' : '', text: value })] : [])
let historyFor
let historyRows = []
function showCard(id, { keepHistory = false } = {}) {
  const card = state.cards.get(id)
  if (!card) return
  state.panel = 'card'
  state.openId = id
  const scroll = file.querySelector('.file-body')?.scrollTop ?? 0
  const errorBox = el('p', { class: 'file-error', role: 'alert', hidden: true })
  const settle = async (payload) => {
    try {
      errorBox.hidden = true
      await api('pin', { card: card.ref, ...payload })
      await refresh({ force: true })
    } catch (error) {
      errorBox.textContent = error.message
      errorBox.hidden = false
    }
  }
  const ties = state.links.filter(link => link.from === id || link.to === id).map((link) => {
    const other = state.cards.get(link.from === id ? link.to : link.from)
    if (!other) return null
    return el('li', {}, el('button', { type: 'button', onclick: () => openCard(other.id, { center: true }) },
      el('span', { class: 'tie-kind', text: `${link.from === id ? '→' : '←'} ${t(link.kind)}` }),
      el('span', { text: `${other.ref} ${other.title}${link.label ? ` (${link.label})` : ''}` })))
  })
  const past = el('ul', { class: 'past' })
  const fillPast = () => past.replaceChildren(...historyRows.map(row => el('li', {},
    el('time', { text: `${clock(new Date(row.at).toISOString())} · ${who(row.by)}` }),
    document.createTextNode(`${t(row.action)}${row.detail ? `: ${row.detail}` : ''}`))))
  if (keepHistory && historyFor === id) fillPast()
  historyFor = id
  api('history', { board: String(state.boardId), card: card.ref }).then(({ history }) => { if (historyFor === id) { historyRows = history; fillPast() } }).catch(() => {})
  const body = [
    errorBox,
    el('h2', { class: 'file-title', text: card.title }),
    el('dl', { class: 'file-facts' },
      fact('Status', t(card.status)),
      fact('Time', card.time ? `${fullTime(card.time)}${card.endTime ? ` – ${fullTime(card.endTime)}` : ''}` : '', true),
      fact('Route', card.source || card.target ? `${card.source || '?'} → ${card.target || '?'}` : '', true),
      fact('Type', card.entityType),
      fact('Technique', card.technique, true),
      fact('Tactic', card.tactic ? phaseName(card.tactic) : ''),
      fact('Outcome', card.outcome ? t(card.outcome) : ''),
      fact('Confidence', card.confidence ? t(card.confidence) : ''),
      fact('Basis', card.basis ? t(card.basis) : ''),
      fact('Against', card.against),
      fact('Missing', card.gaps),
      fact('Pinned by', who(card.by))),
    card.body ? el('p', { class: 'file-text', text: card.body }) : null,
    el('h3', { text: t('Evidence') }),
    card.evidence?.length ? el('ul', { class: 'ids' }, card.evidence.map(ref => el('li', { text: ref }))) : el('p', { class: 'file-text', text: t('No record is named.') }),
    ties.some(Boolean) ? [el('h3', { text: t('Strings') }), el('ul', { class: 'ties' }, ties)] : null,
    el('h3', { text: t('History') }),
    past,
  ]
  const remove = el('button', { type: 'button', class: 'act act-no', text: t('Take off the board') })
  remove.addEventListener('click', async () => {
    if (remove.dataset.armed !== '1') { remove.dataset.armed = '1'; remove.textContent = t('Take it off? Its strings go with it.'); return }
    await attempt(() => api('remove', { card: card.ref }))
    closeFile()
    await attempt(() => refresh({ force: true }))
  })
  fileShell(`${card.ref} · ${t(card.kind)}`, body, [
    card.status === 'confirmed' ? null : el('button', { type: 'button', class: 'act act-ok', text: t('Confirm'), onclick: () => settle({ status: 'confirmed' }) }),
    card.status === 'refuted' ? null : el('button', { type: 'button', class: 'act', text: t('Refute'), onclick: () => settle({ status: 'refuted' }) }),
    card.status === 'open' ? null : el('button', { type: 'button', class: 'act', text: t('Reopen'), onclick: () => settle({ status: 'open' }) }),
    remove,
  ])
  file.querySelector('.file-body').scrollTop = scroll
  markFocus()
}
function openCard(id, { center = false } = {}) {
  showCard(id)
  if (!center) return
  const point = pinPoint(id)
  if (!point) return
  const room = wall.clientWidth - (window.innerWidth <= 900 ? 0 : file.offsetWidth)
  state.tx = room / 2 - point.x * state.scale
  state.ty = wall.clientHeight / 3 - point.y * state.scale
  applyView()
}
// Who works on the case. The user ticks Bots here; a Main Bot does the same with
// board_open. A Bot put on a case is told, and becomes a security analysis Bot.
function showBots() {
  state.panel = 'bots'
  state.openId = undefined
  const errorBox = el('p', { class: 'file-error', role: 'alert', hidden: true })
  const rows = state.team.map((bot) => {
    const box = el('input', { type: 'checkbox', checked: state.members.includes(bot.id) })
    box.addEventListener('change', async () => {
      box.disabled = true
      try {
        errorBox.hidden = true
        const { members } = await api('assign', { board: String(state.boardId), bot: bot.id, on: box.checked })
        state.members = members
        await loadBoards()
        renderBar()
      } catch (error) {
        box.checked = !box.checked
        errorBox.textContent = error.message
        errorBox.hidden = false
      }
      box.disabled = false
    })
    return el('li', {}, el('label', {}, box, el('span', { text: bot.name }), bot.main ? el('small', { text: t('Main Bot') }) : null))
  })
  const scroll = file.querySelector('.file-body')?.scrollTop ?? 0
  fileShell(t('Bots on the case'), [
    errorBox,
    el('p', { class: 'file-text', text: t('The Bots you tick work on this case: they pin what they find to its board. A Main Bot can put Bots on a case too.') }),
    el('ul', { class: 'team' }, rows),
  ])
  file.querySelector('.file-body').scrollTop = scroll
  markFocus()
}
function showNoteForm() {
  state.panel = 'form'
  state.openId = undefined
  const kind = el('select', {}, ['note', 'hypothesis', 'lead', 'gap'].map(value => el('option', { value, text: t(value) })))
  const title = el('input', { type: 'text', maxLength: 160, required: true, placeholder: t('One line that says what this is') })
  const text = el('textarea', { maxLength: 4000 })
  const errorBox = el('p', { class: 'file-error', role: 'alert', hidden: true })
  const form = el('form', { class: 'form', id: 'note-form' }, errorBox,
    el('label', {}, t('Kind'), kind), el('label', {}, t('Title'), title), el('label', {}, t('What you noticed'), text))
  form.addEventListener('submit', async (event) => {
    event.preventDefault()
    try {
      const pinned = await api('pin', { board: String(state.boardId), kind: kind.value, title: title.value, body: text.value })
      await refresh({ force: true })
      openCard(pinned.card.id, { center: true })
    } catch (error) {
      errorBox.textContent = error.message
      errorBox.hidden = false
    }
  })
  fileShell(t('Pin a note'), form, [
    el('button', { type: 'submit', class: 'act act-main', text: t('Pin it'), form: 'note-form' }),
    el('button', { type: 'button', class: 'act', text: t('Cancel'), onclick: closeFile }),
  ])
  markFocus()
  title.focus()
}
async function showReport(ids = true) {
  state.panel = 'report'
  state.openId = undefined
  const result = await attempt(() => api('report', { board: String(state.boardId), ids }))
  if (!result) return
  const toggle = el('input', { type: 'checkbox', checked: ids, onchange: () => showReport(toggle.checked) })
  const copy = el('button', { type: 'button', class: 'act act-main', text: t('Copy') })
  copy.addEventListener('click', async () => {
    await attempt(() => navigator.clipboard.writeText(result.markdown))
    copy.textContent = t('Copied')
    setTimeout(() => { copy.textContent = t('Copy') }, 1600)
  })
  fileShell(t('Report from the board'), el('pre', { class: 'report', text: result.markdown, tabIndex: 0 }), [copy, el('label', { class: 'check' }, toggle, t('With record ids'))])
  markFocus()
}

// Moving: the wall under the pointer, or one card.
const pointers = new Map()
let pinch
wall.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || event.target.closest('.card, .blank, .legend')) return
  wall.setPointerCapture(event.pointerId)
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
  wall.classList.add('is-panning')
  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()]
    pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y) }
  }
})
wall.addEventListener('pointermove', (event) => {
  const last = pointers.get(event.pointerId)
  if (!last) return
  const now = { x: event.clientX, y: event.clientY }
  pointers.set(event.pointerId, now)
  if (pointers.size === 2 && pinch) {
    const [a, b] = [...pointers.values()]
    const dist = Math.hypot(a.x - b.x, a.y - b.y)
    const box = wall.getBoundingClientRect()
    zoomAt(dist / pinch.dist, (a.x + b.x) / 2 - box.left, (a.y + b.y) / 2 - box.top)
    pinch.dist = dist
    return
  }
  state.tx += now.x - last.x
  state.ty += now.y - last.y
  applyView()
})
const endPan = (event) => {
  pointers.delete(event.pointerId)
  if (pointers.size < 2) pinch = undefined
  if (pointers.size === 0) wall.classList.remove('is-panning')
}
wall.addEventListener('pointerup', endPan)
wall.addEventListener('pointercancel', endPan)
wall.addEventListener('wheel', (event) => {
  event.preventDefault()
  const box = wall.getBoundingClientRect()
  // A pinch arrives as a wheel with ctrlKey; two fingers on a trackpad send small
  // pixel steps and pan; a mouse wheel sends large steps and zooms.
  if (event.ctrlKey || event.metaKey) {
    zoomAt(Math.exp(-event.deltaY * 0.01), event.clientX - box.left, event.clientY - box.top)
  } else if (event.deltaMode === 0 && (event.deltaX !== 0 || Math.abs(event.deltaY) < 40)) {
    state.tx -= event.deltaX
    state.ty -= event.deltaY
    applyView()
  } else {
    zoomAt(Math.exp(-Math.sign(event.deltaY) * 0.12), event.clientX - box.left, event.clientY - box.top)
  }
}, { passive: false })

function startCardDrag(event, id) {
  if (event.button !== 0) return
  event.stopPropagation()
  const node = nodes.get(id)
  const start = { x: event.clientX, y: event.clientY }
  const origin = { ...state.pos.get(id) }
  let moved = false
  node.setPointerCapture(event.pointerId)
  const move = (ev) => {
    const dx = ev.clientX - start.x
    const dy = ev.clientY - start.y
    if (!moved && Math.hypot(dx, dy) < 5) return
    if (!moved) { moved = true; state.drag = { id }; node.classList.add('is-dragging') }
    const pos = { x: origin.x + dx / state.scale, y: origin.y + dy / state.scale }
    state.pos.set(id, pos)
    node.style.left = `${pos.x}px`
    node.style.top = `${pos.y}px`
    drawStrings()
  }
  const up = () => {
    node.removeEventListener('pointermove', move)
    node.removeEventListener('pointerup', up)
    node.removeEventListener('pointercancel', up)
    if (!moved) { openCard(id); return }
    node.classList.remove('is-dragging')
    state.drag = undefined
    const pos = state.pos.get(id)
    const card = state.cards.get(id)
    if (card) { card.x = Math.round(pos.x); card.y = Math.round(pos.y) }
    attempt(() => api('move', { card: `C${id}`, x: pos.x, y: pos.y }))
  }
  node.addEventListener('pointermove', move)
  node.addEventListener('pointerup', up)
  node.addEventListener('pointercancel', up)
}

wall.addEventListener('keydown', (event) => {
  if (event.target !== wall) return
  if (event.key === 'Escape' && file.hidden) { leave(); return }
  const step = event.shiftKey ? 240 : 80
  const moves = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }
  if (moves[event.key]) { state.tx += moves[event.key][0]; state.ty += moves[event.key][1]; applyView(); event.preventDefault() }
  else if (event.key === '+' || event.key === '=') zoomAt(1.2)
  else if (event.key === '-') zoomAt(1 / 1.2)
  else if (event.key === '0' || event.key === 'f') fit({ whole: true })
})
// Inside the DS Bot window the page follows that window's theme, and closing it is
// the window's to do.
const host = (() => {
  try { return window.parent !== window && window.parent.document.body ? window.parent : undefined } catch { return undefined }
})()
const leave = () => { if (host) host.postMessage({ type: 'ds-bot:board-close' }, window.location.origin) }
const THEME = { main: '--bt-main', card: '--bt-card', ink: '--bt-ink', 'ink-2': '--bt-ink-2', 'ink-3': '--bt-ink-3', line: '--bt-line', 'line-2': '--bt-line-2', hover: '--bt-hover', accent: '--bt-accent', 'accent-ink': '--bt-accent-ink', danger: '--bt-danger', green: '--bt-green', warn: '--bt-warn', sans: '--bt-font', mono: '--bt-mono' }
function followTheme() {
  const from = host.getComputedStyle(host.document.body)
  for (const [name, source] of Object.entries(THEME)) {
    const value = from.getPropertyValue(source).trim()
    if (value) document.documentElement.style.setProperty(`--${name}`, value)
  }
  document.documentElement.dataset.theme = host.document.body.hasAttribute('data-ds-dark-theme') ? 'dark' : 'light'
}
function setLook(look) {
  state.look = look === 'cork' ? 'cork' : 'clean'
  document.documentElement.dataset.look = state.look
  try { localStorage.setItem('ds-bot-board-look', state.look) } catch { /* private mode keeps no choice */ }
}
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return
  if (!file.hidden) closeFile()
  else if (event.target === document.body) leave()
})

if (host) {
  document.documentElement.dataset.embedded = ''
  followTheme()
  const watch = new MutationObserver(followTheme)
  watch.observe(host.document.body, { attributes: true })
  watch.observe(host.document.documentElement, { attributes: true })
  $('close').hidden = false
  $('close').append(icon('close'))
  $('close').setAttribute('aria-label', t('Close'))
  $('close').title = t('Close')
  $('close').addEventListener('click', leave)
}
try { setLook(localStorage.getItem('ds-bot-board-look')) } catch { setLook('clean') }
$('look').addEventListener('click', () => { setLook(state.look === 'cork' ? 'clean' : 'cork'); render(); fit() })
$('bots').addEventListener('click', () => (state.panel === 'bots' ? closeFile() : showBots()))
$('zoom-in').append(icon('plus'))
$('zoom-out').append(icon('minus'))
for (const [id, label] of [['zoom-in', 'Zoom in'], ['zoom-out', 'Zoom out'], ['zoom-fit', 'Fit the wall']]) { $(id).setAttribute('aria-label', t(label)); $(id).title = t(label) }
$('zoom-in').addEventListener('click', () => zoomAt(1.2))
$('zoom-out').addEventListener('click', () => zoomAt(1 / 1.2))
$('zoom-fit').addEventListener('click', () => fit({ whole: true }))
$('chain').addEventListener('click', () => { state.chainOnly = !state.chainOnly; renderBar(); markFocus() })
$('report').addEventListener('click', () => showReport(true))
$('add').addEventListener('click', showNoteForm)
$('tidy').addEventListener('click', async () => {
  await attempt(() => api('tidy', { board: String(state.boardId) }))
  await attempt(() => refresh({ force: true }))
  fit()
})
$('boards').addEventListener('change', async (event) => {
  if (event.target.value === 'new') { state.wantNew = true; state.boardId = undefined; resetBoard(); render(); return }
  state.wantNew = false
  state.boardId = Number(event.target.value)
  resetBoard()
  await attempt(() => refresh({ force: true }))
  render()
})
for (const node of document.querySelectorAll('[data-t]')) node.textContent = t(node.dataset.t)
document.title = t('Case board')
document.documentElement.lang = zh ? 'zh-CN' : 'en'
$('filters').setAttribute('aria-label', t('Kind'))

applyView()
tick()
setInterval(tick, POLL_MS)
setInterval(renderLive, 1000)
document.addEventListener('visibilitychange', tick)
