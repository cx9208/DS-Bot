import { createElement as h, useId } from 'react'
import { t } from './i18n.js'

// A follow-up DS Bot stopped checking on (host follow-ups.js): the Bot did not finish
// it, so the user is told above the composer until they dismiss it.
const REASONS = {
  checks: () => t('Checked twice without progress, so it is no longer checked on.'),
  next: () => t('The next run of its scheduled task started.'),
  day: () => t('Open for 24 hours without being marked done.'),
}

export const staleFollowUps = bot => (bot?.followUps ?? []).filter(item => item.status === 'stale' && item.seen !== true)

export function FollowUpDock({ sessionId, useRoster, actions }) {
  const bot = useRoster(value => value.byId?.[sessionId] ?? Object.values(value.byId ?? {}).find(entry => entry?.sessionId === sessionId))
  const titleId = useId()
  const stale = staleFollowUps(bot)
  if (stale.length === 0 || actions.seenFollowUp === undefined) return null
  const item = stale[0]
  return h('div', { className: 'bt-q-dock' },
    h('section', { className: 'bt-q bt-q-raised', role: 'group', 'aria-labelledby': titleId },
      h('div', { className: 'bt-q-head' },
        h('div', { className: 'bt-q-text' },
          h('p', { className: 'bt-q-title', id: titleId }, t('Not finished: {title}', { title: item.title })),
          h('div', { className: 'bt-q-detail' }, (REASONS[item.reason] ?? REASONS.checks)()))),
      h('div', { className: 'bt-q-foot' },
        h('button', { type: 'button', className: 'bt-q-submit', onClick: () => void Promise.resolve(actions.seenFollowUp(bot.id, item.id)).catch(error => actions.reportError?.(error, 'follow-up')) }, t('Got it')))))
}
