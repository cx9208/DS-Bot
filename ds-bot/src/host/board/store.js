// The case board's store: cases (boards), the Bots on each, the cards pinned to them, the strings between
// cards, and a history of every change. One SQLite file, no DSH service: the same
// module can back a board outside DS Bot.
// Design: docs/plans/2026-11-30-threat-hunt.md
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export const CARD_KINDS = ['lead', 'entity', 'event', 'evidence', 'hypothesis', 'gap', 'injection', 'note']
export const CARD_STATUSES = ['open', 'confirmed', 'refuted']
export const LINK_KINDS = ['then', 'supports', 'contradicts', 'same', 'related']
export const OUTCOMES = ['attempted', 'succeeded', 'failed', 'unknown']
export const CONFIDENCES = ['low', 'medium', 'high']
export const BASES = ['fact', 'inference']
// What a Bot is asked to choose an entity's type from. The type stays free text, so a
// Bot can still name what none of these fits; the page then draws a plain mark.
export const ENTITY_TYPES = ['attacker', 'host', 'server', 'database', 'network', 'firewall', 'application', 'container', 'cloud', 'address', 'domain', 'account', 'email', 'process', 'file', 'malware']
export const TITLE_MAX = 160
export const BODY_MAX = 4000
export const BRIEF_MAX = 1500
export const FIELD_MAX = 400
export const EVIDENCE_MAX = 40
export const BOARD_CARDS_MAX = 2000

const SCHEMA = `
CREATE TABLE IF NOT EXISTS boards (
  id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, rev INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, archived INTEGER NOT NULL DEFAULT 0,
  brief TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS cards (
  id INTEGER PRIMARY KEY AUTOINCREMENT, board_id INTEGER NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'open', fields TEXT NOT NULL DEFAULT '{}',
  x REAL, y REAL, by TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  removed INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS cards_board ON cards (board_id, removed);
CREATE TABLE IF NOT EXISTS links (
  id INTEGER PRIMARY KEY AUTOINCREMENT, board_id INTEGER NOT NULL, from_id INTEGER NOT NULL, to_id INTEGER NOT NULL,
  kind TEXT NOT NULL, label TEXT NOT NULL DEFAULT '', by TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL,
  UNIQUE (from_id, to_id, kind));
CREATE INDEX IF NOT EXISTS links_board ON links (board_id);
CREATE TABLE IF NOT EXISTS history (
  seq INTEGER PRIMARY KEY AUTOINCREMENT, board_id INTEGER NOT NULL, at INTEGER NOT NULL, by TEXT NOT NULL,
  action TEXT NOT NULL, target TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS history_board ON history (board_id, seq);
CREATE TABLE IF NOT EXISTS members (
  board_id INTEGER NOT NULL, bot_id TEXT NOT NULL, at INTEGER NOT NULL,
  PRIMARY KEY (board_id, bot_id)
);
`

export const cardRef = id => `C${id}`
// "C12", "c12", "#12" or 12 → 12
export const cardIdOf = (value) => {
  const match = /^\s*[Cc#]?(\d{1,9})\s*$/.exec(String(value ?? ''))
  return match ? Number(match[1]) : undefined
}

const refuse = (message) => { throw Object.assign(new Error(message), { refused: true }) }
const text = (value, max) => String(value ?? '').replace(/\r\n?/g, '\n').trim().slice(0, max)
const oneOf = (value, list, what) => {
  if (value === undefined || value === null || value === '') return undefined
  const clean = String(value).trim().toLowerCase()
  if (!list.includes(clean)) refuse(`${what} is one of: ${list.join(', ')}`)
  return clean
}
// A time as the data gives it; kept as ISO text when it parses, so cards sort.
const cleanTime = (value) => {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value === 'number' && Number.isFinite(value)) return new Date(value < 1e11 ? value * 1000 : value).toISOString()
  const raw = String(value).trim().slice(0, 40)
  const ms = Date.parse(raw)
  if (Number.isNaN(ms)) refuse(`${JSON.stringify(raw)} is not a time. Use ISO 8601, such as 2026-12-06T09:15:02+08:00`)
  return new Date(ms).toISOString()
}
const cleanEvidence = (value) => {
  if (value === undefined || value === null) return undefined
  const list = (Array.isArray(value) ? value : String(value).split(/[\s,]+/)).map(item => text(item, 120)).filter(Boolean)
  return [...new Set(list)].slice(0, EVIDENCE_MAX)
}

// The fields of a card beyond its title and text. Only what was given is returned,
// so a later pin changes those fields alone.
export function cleanFields(input = {}) {
  const fields = {}
  const set = (key, value) => { if (value !== undefined) fields[key] = value }
  set('time', cleanTime(input.time))
  set('endTime', cleanTime(input.endTime ?? input.end_time))
  for (const key of ['source', 'target', 'technique', 'tactic', 'against', 'gaps', 'entityType']) {
    const raw = input[key] ?? input[key === 'entityType' ? 'entity_type' : key]
    if (raw !== undefined && raw !== null) set(key, text(raw, FIELD_MAX))
  }
  set('outcome', oneOf(input.outcome, OUTCOMES, 'outcome'))
  set('confidence', oneOf(input.confidence, CONFIDENCES, 'confidence'))
  set('basis', oneOf(input.basis, BASES, 'basis'))
  set('evidence', cleanEvidence(input.evidence))
  return fields
}

const rowToCard = row => ({
  id: row.id, ref: cardRef(row.id), boardId: row.board_id, kind: row.kind, title: row.title, body: row.body, status: row.status,
  ...JSON.parse(row.fields), x: row.x, y: row.y, by: row.by, createdAt: row.created_at, updatedAt: row.updated_at,
})
const rowToLink = row => ({ id: row.id, from: row.from_id, to: row.to_id, kind: row.kind, label: row.label, by: row.by, createdAt: row.created_at })
const rowToBoard = row => ({ id: row.id, title: row.title, brief: row.brief ?? '', rev: row.rev, createdAt: row.created_at, updatedAt: row.updated_at, archived: row.archived === 1 })

// What a card must carry before it may claim something. Checked by the program, not
// left to the Bot's care: a confirmed step without records is a guess with a label.
export function cardProblem(card) {
  const evidence = card.evidence ?? []
  if (card.status === 'confirmed' && card.kind !== 'entity' && card.kind !== 'note' && evidence.length === 0) {
    return 'A confirmed card needs evidence: the ids of the records that show it'
  }
  if (card.basis === 'fact' && evidence.length === 0) return 'A card whose basis is "fact" needs evidence: the ids of the records that show it'
  if (card.kind === 'event' && card.status === 'confirmed' && card.time === undefined) return 'A confirmed event needs its time'
  if (card.kind === 'event' && card.outcome === 'succeeded' && evidence.length === 0) return 'An event that succeeded needs evidence of the success, not only of the attempt'
  return undefined
}

export function openBoardStore(filePath, { now = () => Date.now() } = {}) {
  if (filePath !== ':memory:') mkdirSync(dirname(filePath), { recursive: true })
  const db = new DatabaseSync(filePath)
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = OFF;')
  db.exec(SCHEMA)
  // A board file written before a case had a brief.
  if (!db.prepare('PRAGMA table_info(boards)').all().some(column => column.name === 'brief')) db.exec("ALTER TABLE boards ADD COLUMN brief TEXT NOT NULL DEFAULT ''")
  const one = (sql, ...args) => db.prepare(sql).get(...args)
  const all = (sql, ...args) => db.prepare(sql).all(...args)
  const run = (sql, ...args) => db.prepare(sql).run(...args)
  const listeners = new Set()
  const tx = (fn) => {
    db.exec('BEGIN IMMEDIATE')
    try {
      const value = fn()
      db.exec('COMMIT')
      return value
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
  const touch = (boardId, by, action, target, detail = '') => {
    const at = now()
    run('UPDATE boards SET rev = rev + 1, updated_at = ? WHERE id = ?', at, boardId)
    run('INSERT INTO history (board_id, at, by, action, target, detail) VALUES (?, ?, ?, ?, ?, ?)', boardId, at, by, action, target, text(detail, 600))
  }
  const changed = (boardId) => { for (const listener of listeners) { try { listener(boardId) } catch { /* a listener's own fault */ } } }

  const boards = ({ archived = false } = {}) => all(`SELECT * FROM boards ${archived ? '' : 'WHERE archived = 0'} ORDER BY updated_at DESC`).map(rowToBoard)
  const boardRow = id => one('SELECT * FROM boards WHERE id = ?', Number(id))
  // A case by its id or its exact title. With nothing named: the one changed last,
  // and for a Bot (`botId`) the one changed last among the cases it is on.
  const findBoard = (name, { botId } = {}) => {
    if (name === undefined || name === null || String(name).trim() === '') {
      const row = botId === undefined
        ? one('SELECT * FROM boards WHERE archived = 0 ORDER BY updated_at DESC LIMIT 1')
        : one('SELECT b.* FROM boards b JOIN members m ON m.board_id = b.id WHERE b.archived = 0 AND m.bot_id = ? ORDER BY b.updated_at DESC LIMIT 1', String(botId))
      return row ? rowToBoard(row) : undefined
    }
    const wanted = String(name).trim()
    const row = (/^\d+$/.test(wanted) ? boardRow(wanted) : undefined)
      ?? one('SELECT * FROM boards WHERE title = ? COLLATE NOCASE ORDER BY archived, updated_at DESC LIMIT 1', wanted)
    return row ? rowToBoard(row) : undefined
  }
  const needBoard = (name) => {
    const board = findBoard(name)
    if (board === undefined) refuse(name ? `There is no case named ${JSON.stringify(String(name))}` : 'There is no case yet: a Main Bot or the user opens one')
    return board
  }

  const openBoard = (title, by = '', { brief } = {}) => {
    const clean = text(title, 80)
    if (clean === '') refuse('A case needs a title')
    const existing = one('SELECT * FROM boards WHERE title = ? COLLATE NOCASE AND archived = 0', clean)
    if (existing) return { board: rowToBoard(existing), created: false }
    const board = tx(() => {
      const at = now()
      const id = Number(run('INSERT INTO boards (title, brief, created_at, updated_at) VALUES (?, ?, ?, ?)', clean, text(brief, BRIEF_MAX), at, at).lastInsertRowid)
      touch(id, by, 'open', `board ${id}`, clean)
      return rowToBoard(boardRow(id))
    })
    changed(board.id)
    return { board, created: true }
  }

  const updateBoard = (id, { title, archived, brief }, by = '') => {
    const board = needBoard(id)
    tx(() => {
      if (title !== undefined) {
        const clean = text(title, 80)
        if (clean === '') refuse('A case needs a title')
        run('UPDATE boards SET title = ? WHERE id = ?', clean, board.id)
        touch(board.id, by, 'rename', `board ${board.id}`, clean)
      }
      if (brief !== undefined && text(brief, BRIEF_MAX) !== board.brief) {
        run('UPDATE boards SET brief = ? WHERE id = ?', text(brief, BRIEF_MAX), board.id)
        touch(board.id, by, 'brief', `board ${board.id}`, text(brief, 200))
      }
      if (archived !== undefined) {
        run('UPDATE boards SET archived = ? WHERE id = ?', archived ? 1 : 0, board.id)
        touch(board.id, by, archived ? 'archive' : 'restore', `board ${board.id}`)
      }
    })
    changed(board.id)
    return rowToBoard(boardRow(board.id))
  }

  // The Bots on a case, by id: who a Main Bot or the user put there.
  const membersOf = boardId => all('SELECT bot_id FROM members WHERE board_id = ? ORDER BY at, bot_id', Number(boardId)).map(row => row.bot_id)
  const isMember = (boardId, botId) => one('SELECT 1 AS yes FROM members WHERE board_id = ? AND bot_id = ?', Number(boardId), String(botId)) !== undefined
  const boardsOf = botId => all('SELECT b.* FROM boards b JOIN members m ON m.board_id = b.id WHERE b.archived = 0 AND m.bot_id = ? ORDER BY b.updated_at DESC', String(botId)).map(rowToBoard)
  // Puts a Bot on a case or takes it off. Returns whether anything changed.
  const assign = (name, { botId, botName = '' }, on = true, by = '') => {
    const board = needBoard(name)
    const did = tx(() => {
      const there = isMember(board.id, botId)
      if (there === on) return false
      if (on) run('INSERT INTO members (board_id, bot_id, at) VALUES (?, ?, ?)', board.id, String(botId), now())
      else run('DELETE FROM members WHERE board_id = ? AND bot_id = ?', board.id, String(botId))
      touch(board.id, by, on ? 'assign' : 'unassign', `board ${board.id}`, botName || String(botId))
      return true
    })
    if (did) changed(board.id)
    return { board, changed: did }
  }

  const cardRow = id => one('SELECT * FROM cards WHERE id = ? AND removed = 0', Number(id))
  const getCard = (id) => {
    const row = cardRow(id)
    return row ? rowToCard(row) : undefined
  }

  // Pins a new card, or changes the one `card` names. Returns { card, created }.
  const pin = (input, by = '') => {
    const id = input.card === undefined || input.card === null || input.card === '' ? undefined : cardIdOf(input.card)
    if (input.card !== undefined && input.card !== null && input.card !== '' && id === undefined) refuse(`${JSON.stringify(String(input.card))} is not a card: cards are named C1, C2, …`)
    const fields = cleanFields(input)
    const result = tx(() => {
      const at = now()
      if (id === undefined) {
        const board = needBoard(input.board)
        const kind = oneOf(input.kind, CARD_KINDS, 'kind') ?? refuse(`A new card needs a kind: ${CARD_KINDS.join(', ')}`)
        const title = text(input.title, TITLE_MAX)
        if (title === '') refuse('A new card needs a title')
        if (one('SELECT COUNT(*) AS n FROM cards WHERE board_id = ? AND removed = 0', board.id).n >= BOARD_CARDS_MAX) refuse(`This case board is full (${BOARD_CARDS_MAX} cards). Merge cards that say the same thing, or open another case`)
        const next = { kind, title, body: text(input.body, BODY_MAX), status: oneOf(input.status, CARD_STATUSES, 'status') ?? 'open', ...fields }
        const problem = cardProblem(next)
        if (problem) refuse(problem)
        const cardId = Number(run('INSERT INTO cards (board_id, kind, title, body, status, fields, by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
          board.id, kind, title, next.body, next.status, JSON.stringify(fields), by, at, at).lastInsertRowid)
        touch(board.id, by, 'pin', cardRef(cardId), `${kind}: ${title}`)
        return { boardId: board.id, cardId, created: true }
      }
      const row = cardRow(id)
      if (!row) refuse(`There is no card ${cardRef(id)} on the board`)
      const before = rowToCard(row)
      const merged = { ...JSON.parse(row.fields), ...fields }
      const next = {
        kind: oneOf(input.kind, CARD_KINDS, 'kind') ?? before.kind,
        title: input.title === undefined ? before.title : (text(input.title, TITLE_MAX) || before.title),
        body: input.body === undefined ? before.body : text(input.body, BODY_MAX),
        status: oneOf(input.status, CARD_STATUSES, 'status') ?? before.status,
      }
      const problem = cardProblem({ ...next, ...merged })
      if (problem) refuse(problem)
      run('UPDATE cards SET kind = ?, title = ?, body = ?, status = ?, fields = ?, updated_at = ? WHERE id = ?', next.kind, next.title, next.body, next.status, JSON.stringify(merged), at, id)
      const what = [
        next.status !== before.status ? `${before.status} → ${next.status}` : '',
        next.title !== before.title ? `title: ${next.title}` : '',
        ...Object.keys(fields).map(key => `${key} set`),
        next.body !== before.body ? 'text changed' : '',
      ].filter(Boolean).join('; ')
      touch(row.board_id, by, 'change', cardRef(id), what)
      return { boardId: row.board_id, cardId: id, created: false }
    })
    changed(result.boardId)
    return { card: getCard(result.cardId), created: result.created, boardId: result.boardId }
  }

  const removeCard = (card, by = '', reason = '') => {
    const id = cardIdOf(card)
    const row = id === undefined ? undefined : cardRow(id)
    if (!row) refuse(`There is no card ${JSON.stringify(String(card))} on the board`)
    tx(() => {
      run('UPDATE cards SET removed = 1, updated_at = ? WHERE id = ?', now(), id)
      run('DELETE FROM links WHERE from_id = ? OR to_id = ?', id, id)
      touch(row.board_id, by, 'remove', cardRef(id), `${row.title}${reason ? ` (${text(reason, 200)})` : ''}`)
    })
    changed(row.board_id)
    return row.board_id
  }

  // Where the user dragged a card. Not a change of what the board says, so it
  // moves the revision but leaves no history line.
  const moveCard = (card, x, y) => {
    const id = cardIdOf(card)
    const row = id === undefined ? undefined : cardRow(id)
    if (!row || !Number.isFinite(x) || !Number.isFinite(y)) return false
    run('UPDATE cards SET x = ?, y = ? WHERE id = ?', Math.round(x), Math.round(y), id)
    run('UPDATE boards SET rev = rev + 1 WHERE id = ?', row.board_id)
    changed(row.board_id)
    return true
  }

  // Lets every card hang where the page's own layout puts it again.
  const tidy = (name) => {
    const board = needBoard(name)
    run('UPDATE cards SET x = NULL, y = NULL WHERE board_id = ?', board.id)
    run('UPDATE boards SET rev = rev + 1 WHERE id = ?', board.id)
    changed(board.id)
    return board.id
  }

  const link = ({ from, to, kind = 'related', label = '', remove = false }, by = '') => {
    const fromId = cardIdOf(from)
    const toId = cardIdOf(to)
    const a = fromId === undefined ? undefined : cardRow(fromId)
    const b = toId === undefined ? undefined : cardRow(toId)
    if (!a) refuse(`There is no card ${JSON.stringify(String(from))} on the board`)
    if (!b) refuse(`There is no card ${JSON.stringify(String(to))} on the board`)
    if (fromId === toId) refuse('A string runs between two different cards')
    if (a.board_id !== b.board_id) refuse(`${cardRef(fromId)} and ${cardRef(toId)} belong to different cases`)
    const cleanKind = oneOf(kind, LINK_KINDS, 'kind') ?? 'related'
    tx(() => {
      if (remove) {
        const gone = run('DELETE FROM links WHERE from_id = ? AND to_id = ? AND kind = ?', fromId, toId, cleanKind).changes
        if (gone === 0) refuse(`No ${cleanKind} string runs from ${cardRef(fromId)} to ${cardRef(toId)}`)
        touch(a.board_id, by, 'cut', `${cardRef(fromId)}→${cardRef(toId)}`, cleanKind)
        return
      }
      run('INSERT INTO links (board_id, from_id, to_id, kind, label, by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (from_id, to_id, kind) DO UPDATE SET label = excluded.label',
        a.board_id, fromId, toId, cleanKind, text(label, 80), by, now())
      touch(a.board_id, by, 'tie', `${cardRef(fromId)}→${cardRef(toId)}`, `${cleanKind}${label ? `: ${text(label, 80)}` : ''}`)
    })
    changed(a.board_id)
    return a.board_id
  }

  const view = (name) => {
    const board = needBoard(name)
    return {
      board,
      members: membersOf(board.id),
      cards: all('SELECT * FROM cards WHERE board_id = ? AND removed = 0 ORDER BY id', board.id).map(rowToCard),
      links: all('SELECT * FROM links WHERE board_id = ? ORDER BY id', board.id).map(rowToLink),
    }
  }
  const history = (name, { limit = 200, card } = {}) => {
    const board = needBoard(name)
    const target = card === undefined ? undefined : cardRef(cardIdOf(card))
    const rows = target === undefined
      ? all('SELECT * FROM history WHERE board_id = ? ORDER BY seq DESC LIMIT ?', board.id, Math.min(Math.max(1, Number(limit) || 200), 1000))
      : all('SELECT * FROM history WHERE board_id = ? AND (target = ? OR target LIKE ? OR target LIKE ?) ORDER BY seq DESC LIMIT 200', board.id, target, `${target}→%`, `%→${target}`)
    return rows.map(row => ({ seq: row.seq, at: row.at, by: row.by, action: row.action, target: row.target, detail: row.detail }))
  }

  return {
    boards, findBoard, openBoard, updateBoard, membersOf, isMember, boardsOf, assign, getCard, pin, removeCard, moveCard, tidy, link, view, history,
    revOf: id => boardRow(id)?.rev,
    onChange: (listener) => { listeners.add(listener); return () => listeners.delete(listener) },
    close: () => { listeners.clear(); try { db.close() } catch { /* already closed */ } },
  }
}
