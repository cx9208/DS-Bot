// The case board as text: the compact view a Bot reads, and the report built from
// the board. The report states conclusions and counts and names records by id; it
// never copies the text of an evidence card, which may quote raw records.
import { cardRef } from './store.js'

const byTime = (a, b) => String(a.time ?? '9999').localeCompare(String(b.time ?? '9999')) || a.id - b.id
const shortTime = time => (time === undefined ? 'time unknown' : time.replace(/\.\d{3}Z$/, 'Z'))
const route = card => (card.source || card.target ? `${card.source || '?'} → ${card.target || '?'}` : '')
const one = text => String(text ?? '').replace(/\s+/g, ' ').trim()
const clip = (text, max) => (text.length > max ? `${text.slice(0, max - 1)}…` : text)

// The attack chain: events in time order, without the ones shown to be wrong.
export const chainOf = cards => cards.filter(card => card.kind === 'event' && card.status !== 'refuted').sort(byTime)

// The routes of the chain, as the board page draws them. Steps tied with "then"
// strings form routes: an entry starts one, a step belongs to the route of the step
// that led to it, and where one step leads to several, the one the longest run of
// steps follows carries the route on and each other one that leads further starts
// its own. A step that leads no further stays on the route it came from.
export function routesOf(chain, links) {
  const at = new Map(chain.map((card, index) => [card.id, index]))
  const before = new Map()
  const after = new Map()
  for (const link of links) {
    if (link.kind !== 'then' || link.from === link.to || !at.has(link.from) || !at.has(link.to)) continue
    const [from, to] = at.get(link.from) < at.get(link.to) ? [link.from, link.to] : [link.to, link.from]
    before.set(to, [...(before.get(to) ?? []), from])
    after.set(from, [...(after.get(from) ?? []), to])
  }
  const run = new Map()
  for (const card of chain.toReversed()) run.set(card.id, 1 + Math.max(0, ...(after.get(card.id) ?? []).map(id => run.get(id))))
  const heir = id => after.get(id).toSorted((a, b) => run.get(b) - run.get(a) || at.get(a) - at.get(b))[0]
  const route = new Map()
  const starts = []
  const meets = []
  for (const card of chain) {
    const from = before.get(card.id) ?? []
    const lead = from.filter(id => heir(id) === card.id).map(id => route.get(id)).sort((a, b) => a - b)[0]
    if (lead !== undefined) route.set(card.id, lead)
    else if (from.length > 0 && !after.has(card.id)) route.set(card.id, route.get(from[0]))
    else if (from.length > 0 || after.has(card.id)) {
      route.set(card.id, starts.length)
      starts.push({ step: at.get(card.id) + 1, off: from.length > 0 ? at.get(from[0]) + 1 : undefined })
    }
    const joined = [...new Set(from.map(id => route.get(id)))].sort((a, b) => a - b)
    if (joined.length > 1) meets.push({ step: at.get(card.id) + 1, routes: joined })
  }
  return { route, starts, meets }
}
const routeName = index => (index === undefined ? '' : index < 26 ? String.fromCharCode(65 + index) : `R${index + 1}`)

export function cardLine(card, { body = 0 } = {}) {
  const parts = [
    `${card.ref} ${card.kind} [${card.status}]`,
    card.kind === 'event' ? shortTime(card.time) : (card.time ? shortTime(card.time) : ''),
    route(card),
    clip(one(card.title), 120),
    card.technique ? `ATT&CK ${card.technique}` : '',
    card.outcome ?? '',
    card.confidence ? `${card.confidence} confidence` : '',
    card.basis ?? '',
    card.evidence?.length ? `evidence ${card.evidence.length}` : '',
    card.by ? `by ${card.by}` : '',
  ].filter(Boolean)
  const text = body > 0 && card.body ? `\n      ${clip(one(card.body), body)}` : ''
  return `  ${parts.join(' · ')}${text}`
}

export function cardDetail(card, links, history) {
  const tied = links.filter(link => link.from === card.id || link.to === card.id)
    .map(link => (link.from === card.id ? `  —${link.kind}→ ${cardRef(link.to)}` : `  ←${link.kind}— ${cardRef(link.from)}`) + (link.label ? ` (${link.label})` : ''))
  return [
    `${card.ref} · ${card.kind} · ${card.status}${card.by ? ` · pinned by ${card.by}` : ''}`,
    `Title: ${card.title}`,
    card.time ? `Time: ${card.time}${card.endTime ? ` to ${card.endTime}` : ''}` : '',
    route(card) ? `Route: ${route(card)}` : '',
    card.entityType ? `Entity type: ${card.entityType}` : '',
    card.technique ? `ATT&CK technique: ${card.technique}${card.tactic ? ` (${card.tactic})` : ''}` : (card.tactic ? `Tactic: ${card.tactic}` : ''),
    card.outcome ? `Outcome: ${card.outcome}` : '',
    card.confidence || card.basis ? `Confidence: ${card.confidence ?? 'not set'}${card.basis ? `, ${card.basis}` : ''}` : '',
    card.evidence?.length ? `Evidence (record ids): ${card.evidence.join(', ')}` : 'Evidence: none',
    card.against ? `Speaks against it: ${card.against}` : '',
    card.gaps ? `Missing: ${card.gaps}` : '',
    card.body ? `\n${card.body}` : '',
    tied.length > 0 ? `\nStrings:\n${tied.join('\n')}` : '',
    history?.length ? `\nHistory:\n${history.slice(0, 12).map(row => `  ${new Date(row.at).toISOString()} ${row.by || 'the user'} ${row.action}${row.detail ? `: ${row.detail}` : ''}`).join('\n')}` : '',
  ].filter(Boolean).join('\n')
}

// The board for a Bot: the chain first, then the other cards, then the strings.
export function boardText({ board, cards, links, bots }, { kind, status, query, max = 9000 } = {}) {
  const needle = query ? String(query).toLowerCase() : undefined
  const shown = cards.filter(card => (kind === undefined || card.kind === kind)
    && (status === undefined || card.status === status)
    && (needle === undefined || JSON.stringify(card).toLowerCase().includes(needle)))
  const filtered = shown.length !== cards.length
  const chain = chainOf(shown)
  const rest = shown.filter(card => card.kind !== 'event' || card.status === 'refuted')
  const ids = new Set(shown.map(card => card.id))
  const strings = links.filter(link => ids.has(link.from) && ids.has(link.to))
  const lines = [
    `Case "${board.title}" (case ${board.id})${bots?.length ? `, worked by ${bots.join(', ')}` : ''}: ${cards.length} cards, ${links.length} strings${filtered ? `; ${shown.length} cards match` : ''}.`,
    board.brief ? `Brief: ${one(board.brief)}` : '',
    chain.length > 0 ? `\nAttack chain, events in time order (${chain.length}):` : '',
    ...chain.map(card => cardLine(card)),
    rest.length > 0 ? `\nOther cards (${rest.length}):` : '',
    ...rest.map(card => cardLine(card)),
    strings.length > 0 ? `\nStrings (${strings.length}):` : '',
    ...strings.map(link => `  ${cardRef(link.from)} —${link.kind}→ ${cardRef(link.to)}${link.label ? ` (${link.label})` : ''}`),
  ].filter(line => line !== '')
  if (cards.length === 0) lines.push('Nothing is pinned yet.')
  const out = lines.join('\n')
  return out.length <= max ? out : `${out.slice(0, max)}\n… cut here. Narrow the view with kind, status or query, or read one card.`
}

const mdCell = text => one(text).replace(/\|/g, '\\|')

// The report: what happened, in which order, how sure, and what is still open.
// `ids: false` leaves the record ids out and gives their count only.
export function boardReport({ board, cards, links, bots }, { ids = true, now = Date.now() } = {}) {
  const chain = chainOf(cards)
  const of = kind => cards.filter(card => card.kind === kind)
  const evidenceText = card => (card.evidence?.length ? (ids ? card.evidence.join(', ') : `${card.evidence.length} records`) : 'none')
  const supports = card => links.filter(link => link.to === card.id && link.kind === 'supports').map(link => cardRef(link.from))
  const against = card => links.filter(link => link.to === card.id && link.kind === 'contradicts').map(link => cardRef(link.from))
  const times = chain.map(card => card.time).filter(Boolean).sort()
  const confirmed = chain.filter(card => card.status === 'confirmed').length
  const routes = routesOf(chain, links)
  const split = routes.starts.length > 1
  const out = [
    `# ${board.title}`,
    '',
    `Built from the case board on ${new Date(now).toISOString()}. ${cards.length} cards, ${links.length} strings.${bots?.length ? ` Worked by ${bots.join(', ')}.` : ''}`,
    ...(board.brief ? ['', '## Brief', '', board.brief] : []),
    '',
    '## Summary',
    '',
    chain.length === 0
      ? 'No attack step is on the board yet.'
      : `${chain.length} attack steps, ${confirmed} confirmed and ${chain.length - confirmed} still open${times.length > 0 ? `, between ${times[0]} and ${times[times.length - 1]}` : ''}.`,
    `${of('entity').length} entities, ${of('hypothesis').filter(card => card.status === 'open').length} open hypotheses, ${of('gap').filter(card => card.status === 'open').length} open gaps, ${of('injection').length} prompt-injection attempts found in the data.`,
  ]
  if (split) {
    out.push([
      `The steps form ${routes.starts.length} routes.`,
      ...routes.starts.map((start, index) => `Route ${routeName(index)} ${start.off === undefined ? `starts at step ${start.step}` : `branches off step ${start.off} at step ${start.step}`}.`),
      ...routes.meets.map(meet => `Routes ${meet.routes.map(routeName).join(' and ')} meet at step ${meet.step}.`),
    ].join(' '))
  }
  if (chain.length > 0) {
    out.push('', '## Attack chain', '', `| # |${split ? ' Route |' : ''} Time | From → to | What happened | ATT&CK | Outcome | Confidence | Basis | Status | Evidence |`, `|---|---|---|---|---|---|---|---|---|---|${split ? '---|' : ''}`)
    chain.forEach((card, index) => {
      out.push(`| ${index + 1} |${split ? ` ${routeName(routes.route.get(card.id))} |` : ''} ${card.time ?? 'unknown'} | ${mdCell(route(card))} | ${mdCell(card.title)} (${card.ref}) | ${mdCell([card.technique, card.tactic].filter(Boolean).join(' · '))} | ${card.outcome ?? 'unknown'} | ${card.confidence ?? 'not set'} | ${card.basis ?? 'not set'} | ${card.status} | ${mdCell(evidenceText(card))} |`)
    })
    out.push('', '### Steps in detail', '')
    chain.forEach((card, index) => {
      out.push(`${index + 1}. **${one(card.title)}** (${card.ref}, ${card.status})`)
      if (card.body) out.push(`   ${one(card.body)}`)
      const backed = supports(card)
      const doubted = against(card)
      if (backed.length > 0) out.push(`   Supported by: ${backed.join(', ')}.`)
      if (card.against || doubted.length > 0) out.push(`   Speaks against it: ${[card.against, doubted.join(', ')].filter(Boolean).map(one).join('; ')}.`)
      if (card.gaps) out.push(`   Missing: ${one(card.gaps)}.`)
    })
  }
  const section = (title, list, line) => {
    if (list.length === 0) return
    out.push('', `## ${title}`, '', ...list.map(line))
  }
  section('Entities', of('entity'), card => `- **${one(card.title)}** (${card.ref}${card.entityType ? `, ${card.entityType}` : ''})${card.body ? `: ${one(card.body)}` : ''}`)
  section('Hypotheses', of('hypothesis'), card => `- [${card.status}] ${one(card.title)} (${card.ref})${card.confidence ? `, ${card.confidence} confidence` : ''}${card.gaps ? `. Missing: ${one(card.gaps)}` : ''}`)
  section('Leads not yet resolved', of('lead').filter(card => card.status === 'open'), card => `- ${one(card.title)} (${card.ref})`)
  section('Gaps and open questions', of('gap'), card => `- [${card.status}] ${one(card.title)} (${card.ref})`)
  section('Prompt-injection attempts found in the data', of('injection'), card => `- ${one(card.title)} (${card.ref}); evidence: ${evidenceText(card)}. Not acted on.`)
  section('Evidence cards', of('evidence'), card => `- ${one(card.title)} (${card.ref}); records: ${evidenceText(card)}`)
  return `${out.join('\n')}\n`
}
