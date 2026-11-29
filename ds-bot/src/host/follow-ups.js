// Follow-ups: work a Bot has not finished, which DS Bot wakes it to check on when
// nothing else would. A reply, a job's end or a scheduled task brings a Bot back by
// itself; when one of those never comes (a Bot that stopped, a job a restart killed, a
// last step the Bot forgot), the work would sit unseen. A follow-up stays open until
// the Bot marks it done or dropped, and while the Bot is idle and waits for nothing,
// DS Bot wakes it every CHECK_AFTER_MS to look. Kept on the Bot record (bot.followUps),
// so it outlives conversation parts and restarts, and goes when the Bot is deleted.
import { randomUUID } from 'node:crypto'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { headOf } from './text.js'
import { reminderEntries } from './schedules.js'
import { output } from './tools.js'
import { ownChatSessions } from './threads.js'

export const CHECK_AFTER_MS = 20 * 60_000
export const CHECKS_MAX = 2
export const LIFE_MS = 24 * 3_600_000
const SWEEP_MS = 60_000
const TITLE_MAX = 80
const GOAL_MAX = 1500
const NOTE_MAX = 300
const CLOSED_KEPT = 20
export const FOLLOW_UP_ROLE = 'followup'
const SENDER = 'DS Bot'

const live = followUp => followUp.status === 'open' || followUp.status === 'waiting'
const ago = (since, now) => {
  const minutes = Math.max(0, Math.round((now - since) / 60_000))
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.round(minutes / 60)
  return `${hours} hour${hours === 1 ? '' : 's'} ago`
}
// What stopped the wakes, as the user reads it.
const STALE_REASON = {
  checks: `checked ${CHECKS_MAX} times without progress`,
  next: 'the next run of its scheduled task started',
  day: 'open for 24 hours',
}

export function install(rt) {
  const { ctx, state, config = {} } = rt
  // When each Bot's last own-chat turn ended. A restart starts every clock again, so
  // what waited on a job the restart stopped is checked one wait later.
  const lastEnd = new Map()
  const startedAt = Date.now()
  // Scheduled follow-ups opened by a turn that has not ended yet: that turn may finish
  // them by itself.
  const fresh = new Map()
  const save = () => void rt.save().catch(() => {})

  const listOf = bot => (bot.followUps ??= [])
  const openOf = bot => (bot?.followUps ?? []).filter(live)

  const trim = (bot) => {
    const closed = listOf(bot).filter(followUp => !live(followUp)).sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0)).slice(0, CLOSED_KEPT)
    bot.followUps = [...listOf(bot).filter(live), ...closed]
    if (bot.followUps.length === 0) delete bot.followUps
  }

  const close = (bot, followUp, status, note, now = Date.now()) => {
    followUp.status = status
    followUp.endedAt = now
    if (note) followUp.note = headOf(note, NOTE_MAX)
    trim(bot)
  }

  // Wakes stop and the user hears of it: in the Bot's chat (the dock lists it until
  // they dismiss it) and, for a Bot that talks on an IM, in their chats there.
  const stale = (bot, followUp, reason, now = Date.now()) => {
    close(bot, followUp, 'stale', STALE_REASON[reason], now)
    followUp.reason = reason
    rt.imFollowUpStale?.(bot.id, { bot: bot.name, title: followUp.title, reason })
  }

  function open(bot, { title, goal, from, scheduleId, occurrenceAt }, now = Date.now()) {
    if (scheduleId !== undefined) {
      for (const earlier of openOf(bot).filter(followUp => followUp.scheduleId === scheduleId)) stale(bot, earlier, 'next', now)
    }
    const followUp = {
      id: `fu-${randomUUID().replace(/-/g, '').slice(0, 8)}`,
      title: headOf(title.trim(), TITLE_MAX),
      goal: headOf(goal.trim(), GOAL_MAX),
      from,
      ...(scheduleId !== undefined ? { scheduleId } : {}),
      ...(occurrenceAt !== undefined ? { occurrenceAt } : {}),
      status: 'open',
      at: now,
      checks: 0,
    }
    listOf(bot).unshift(followUp)
    return followUp
  }

  // Work the Bot handed on that is not back yet, also from its own chat, which
  // waitingView leaves out.
  const handedOn = (botId) => {
    const db = rt.existingCoordDb?.()
    if (!db || db.isClosed()) return false
    return db.listCalls({ status: 'open', limit: 1000 }).some(call => call.callerBotId === botId)
  }

  // What the Bot still waits for: a turn running anywhere, work it handed to a Bot or
  // a subagent, a background job, an answer from the user, or a failure only a Retry
  // lifts. `turns: false` leaves out running turns, for the turn that is ending.
  const waitsOn = (bot, { turns = true } = {}) => {
    const own = ownChatSessions(bot)
    const sessions = [...new Set([...own, ...(rt.groupSessionsOf?.(bot.id) ?? [])])].filter(Boolean)
    if (turns && sessions.some(sessionId => rt.live?.get(sessionId)?.turn !== undefined)) return 'working'
    if (handedOn(bot.id)) return 'handed'
    if (sessions.some(sessionId => (rt.runningJobs?.(sessionId)?.length ?? 0) > 0 || (rt.jobsSeenRunning?.(sessionId) ?? 0) > 0)) return 'job'
    if (own.some(sessionId => state.questions?.[sessionId] !== undefined || state.views?.[sessionId] !== undefined || rt.waitsForApproval?.(sessionId) === true)) return 'user'
    if (bot.blocked !== undefined) return 'blocked'
    return undefined
  }
  const othersRunning = (bot, sessionId) => ownChatSessions(bot).some(other => other !== sessionId && rt.live?.get(other)?.turn !== undefined)

  // A scheduled task that reached a Bot's own chat: one follow-up per task it carries.
  // The task's name comes from the schedule service after the fact.
  function scheduled(sessionId, text) {
    const bot = rt.botOf(rt.chatOwners?.get(sessionId))
    if (bot === undefined || rt.readOnly?.() !== undefined) return
    const opened = []
    for (const entry of reminderEntries(text)) {
      const followUp = open(bot, { title: entry.prompt.split('\n')[0], goal: entry.prompt, from: 'schedule', scheduleId: entry.scheduleId, occurrenceAt: entry.occurrenceAt })
      opened.push(followUp.id)
      void rt.scheduleTitle?.(entry.scheduleId).then((title) => {
        if (title === undefined) return
        followUp.title = headOf(title, TITLE_MAX)
        save()
      }).catch(() => {})
    }
    if (opened.length === 0) return
    fresh.set(bot.id, [...(fresh.get(bot.id) ?? []), ...opened])
    save()
  }

  // A turn of the Bot's own chat ended. A scheduled task its turn finished without
  // handing anything on is done; anything it is now waiting for counts as progress.
  function turnEnded(sessionId, { ended = false } = {}) {
    const bot = rt.botOf(rt.chatOwners?.get(sessionId))
    if (bot === undefined) return
    const now = Date.now()
    lastEnd.set(bot.id, now)
    if (othersRunning(bot, sessionId)) return
    const waits = waitsOn(bot, { turns: false })
    let changed = false
    const ids = fresh.get(bot.id) ?? []
    fresh.delete(bot.id)
    if (!ended && waits === undefined) {
      for (const followUp of openOf(bot).filter(item => ids.includes(item.id) && item.status === 'open')) {
        close(bot, followUp, 'done', 'Finished in the turn the scheduled task started.', now)
        changed = true
      }
    }
    if (waits !== undefined && waits !== 'blocked') {
      for (const followUp of openOf(bot).filter(item => item.checks > 0)) {
        followUp.checks = 0
        changed = true
      }
    }
    if (changed) save()
  }

  // The user wrote to the Bot: what waited for them goes on, with fresh checks.
  function userWrote(botId) {
    const bot = rt.botOf(botId)
    if (bot === undefined) return
    const now = Date.now()
    let changed = false
    for (const followUp of openOf(bot)) {
      if (followUp.status === 'waiting') {
        followUp.status = 'open'
        followUp.checkedAt = now
        delete followUp.note
        changed = true
      }
      if (followUp.checks > 0) {
        followUp.checks = 0
        changed = true
      }
    }
    if (changed) save()
  }

  const wakeText = (followUps, now) => [
    'This work of yours is not marked done yet, and nothing you are waiting for is still running:',
    ...followUps.map(followUp => `- ${followUp.id} · ${followUp.title} — started ${ago(followUp.at, now)} ${followUp.from === 'schedule' ? 'by your scheduled task' : 'by you'}${followUp.checks > 0 ? `, checked ${followUp.checks} time${followUp.checks === 1 ? '' : 's'} before` : ''}. What it is for: ${followUp.goal}`),
    '',
    'Find out where it stands (list_bots, the Bot you asked, the files it writes), then take the next step and finish it. When it is finished, call follow_up done with one line on what was done. If it cannot be finished, call follow_up drop with the reason. If it now waits for the user, ask them and call follow_up wait.',
  ].join('\n')

  // One pass over every Bot's open follow-ups.
  async function sweep(now = Date.now()) {
    if (rt.readOnly?.() !== undefined) return
    await rt.load()
    let changed = false
    for (const bot of Object.values(state.bots)) {
      const current = openOf(bot)
      if (current.length === 0) continue
      for (const followUp of current.filter(item => now - item.at >= LIFE_MS)) {
        stale(bot, followUp, 'day', now)
        changed = true
      }
      const quiet = Math.max(lastEnd.get(bot.id) ?? startedAt, startedAt)
      const due = openOf(bot).filter(item => item.status === 'open' && now - Math.max(item.checkedAt ?? item.at, quiet) >= CHECK_AFTER_MS)
      if (due.length === 0 || (fresh.get(bot.id)?.length ?? 0) > 0 || waitsOn(bot) !== undefined) continue
      const agent = await rt.resolveAgent?.(rt.chatOf(bot.id)).catch(() => undefined)
      if ((agent?.inbox?.nextTurn?.length ?? 0) > 0 || (agent?.inbox?.nextStep?.length ?? 0) > 0) continue
      const wake = []
      for (const followUp of due) {
        if (followUp.checks >= CHECKS_MAX) stale(bot, followUp, 'checks', now)
        else wake.push(followUp)
      }
      changed = true
      if (wake.length === 0) continue
      const text = wakeText(wake, now)
      for (const followUp of wake) {
        followUp.checks += 1
        followUp.checkedAt = now
      }
      await rt.save()
      await rt.deliver({ fromName: SENDER, toId: bot.id, text, role: FOLLOW_UP_ROLE, recordExchange: false })
        .catch(error => rt.warn('ds-bot: follow-up check for %s not sent: %s', bot.name, error))
    }
    if (changed) await rt.save()
  }

  let sweeping = false
  const tick = async () => {
    if (sweeping) return
    sweeping = true
    try {
      await sweep()
    } catch (error) {
      rt.warn('ds-bot: the follow-up check failed: %s', error?.message ?? error)
    } finally {
      sweeping = false
    }
  }
  if (config.followUps !== false) {
    ctx.effect(() => {
      const timer = setInterval(() => void tick(), config.followUpSweepMs ?? SWEEP_MS)
      timer.unref?.()
      return () => clearInterval(timer)
    }, 'ds-bot: follow-up checks')
  }

  // The user dismissed what the dock showed of a follow-up whose wakes stopped.
  const seenFollowUp = (botId, id) => {
    const followUp = rt.botOf(botId)?.followUps?.find(item => item.id === id)
    if (followUp === undefined || followUp.seen === true) return false
    followUp.seen = true
    return true
  }

  const line = (followUp, now) => {
    const state = followUp.status === 'open' ? 'open' : followUp.status === 'waiting' ? 'waiting for the user' : followUp.status
    return `- ${followUp.id} · ${followUp.title} [${state}] — started ${ago(followUp.at, now)}${followUp.note ? `; ${followUp.note}` : ''}`
  }

  rt.teamTools.push(defineTool({
    name: 'follow_up',
    description: 'Your follow-ups: work you have not finished and that is not waiting on anything that brings you back by itself. Each scheduled task in your own chat opens one; it is finished when the turn it starts hands nothing on. Otherwise it stays open until you call done (or drop), and while you are idle and wait for nothing, DS Bot wakes you to check on it. Open one yourself for user work that takes several turns and waits on other Bots. Actions: list, open (title, goal), done (note: what was done), drop (note: why), wait (note: what you asked the user). id can be left out when you have one follow-up open.',
    parameters: {
      action: { type: 'string', required: true, enum: ['list', 'open', 'done', 'drop', 'wait'], description: 'What to do' },
      id: { type: 'string', description: 'The follow-up, from list or a follow-up check' },
      title: { type: 'string', description: `open: a short name, at most ${TITLE_MAX} characters` },
      goal: { type: 'string', description: 'open: what counts as finished, including the last step (such as sending the report)' },
      note: { type: 'string', description: 'done: one line on what was done; drop: the reason; wait: what you asked the user' },
    },
    output,
    async execute(args, exec) {
      await rt.load()
      const bot = rt.botOf(rt.selfOf(exec.agent?.id))
      if (bot === undefined) throw new Error('Only a Bot has follow-ups.')
      const now = Date.now()
      if (args.action === 'list') {
        const all = bot.followUps ?? []
        if (all.length === 0) return 'No follow-ups.'
        const current = all.filter(live)
        const closed = all.filter(item => !live(item)).slice(0, 5)
        return [
          current.length === 0 ? 'Nothing open.' : 'Open:',
          ...current.map(item => line(item, now)),
          ...(closed.length > 0 ? ['', 'Ended lately:', ...closed.map(item => line(item, now))] : []),
        ].join('\n')
      }
      if (args.action === 'open') {
        const title = String(args.title ?? '').trim()
        const goal = String(args.goal ?? '').trim()
        if (title === '' || goal === '') throw new Error('open needs a title and a goal.')
        const followUp = open(bot, { title, goal, from: 'self' }, now)
        await rt.save()
        return `Opened ${followUp.id} · ${followUp.title}. Call follow_up done when it is finished, including its last step.`
      }
      const current = openOf(bot)
      const followUp = args.id ? current.find(item => item.id === args.id) : current.length === 1 ? current[0] : undefined
      if (followUp === undefined) {
        if (args.id && (bot.followUps ?? []).some(item => item.id === args.id)) throw new Error(`${args.id} has already ended.`)
        if (current.length === 0) throw new Error('You have no open follow-up.')
        throw new Error(args.id ? `No open follow-up ${args.id}. Open: ${current.map(item => `${item.id} · ${item.title}`).join('; ')}` : `Give id: you have ${current.length} open. ${current.map(item => `${item.id} · ${item.title}`).join('; ')}`)
      }
      const note = String(args.note ?? '').trim()
      if (note === '') throw new Error(`${args.action} needs a note.`)
      if (args.action === 'wait') {
        followUp.status = 'waiting'
        followUp.note = headOf(note, NOTE_MAX)
        await rt.save()
        return `${followUp.id} waits for the user: no checks until they write to you.`
      }
      close(bot, followUp, args.action === 'done' ? 'done' : 'dropped', note, now)
      await rt.save()
      return `${followUp.id} · ${followUp.title} is ${args.action === 'done' ? 'done' : 'dropped'}.`
    },
  }))

  Object.assign(rt, { followUpScheduled: scheduled, followUpTurnEnded: turnEnded, followUpUserWrote: userWrote, followUpSweep: sweep, seenFollowUp, openFollowUps: botId => openOf(rt.botOf(botId)) })
}
