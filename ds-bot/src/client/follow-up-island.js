import { createElement as h } from 'react'
import { ListCheckIcon } from './icons.js'
import { IslandPanel, IslandPod } from './ui/island.js'
import { t } from './i18n.js'

const REASONS = {
  checks: () => t('Checked twice without progress, so it is no longer checked on.'),
  next: () => t('The next run of its scheduled task started.'),
  day: () => t('Open for 24 hours without being marked done.'),
}

export const staleFollowUps = bot => (bot?.followUps ?? []).filter(item => item.status === 'stale' && item.seen !== true)

export function FollowUpIslandPod({ bot, stale, actions, open, onToggle }) {
  const item = stale[0]
  const label = t('Not finished: {title}', { title: item.title })
  const dismiss = () => void Promise.resolve(actions.seenFollowUp(bot.id, item.id)).catch(error => actions.reportError?.(error, 'follow-up'))
  return h(IslandPod, {
    icon: h(ListCheckIcon), label, count: stale.length, open, onClick: onToggle,
    panel: h(IslandPanel, {
      label,
      footer: h('button', { type: 'button', className: 'bt-soft bt-soft-sm', onClick: dismiss }, t('Got it')),
    }, (REASONS[item.reason] ?? REASONS.checks)()),
  })
}
