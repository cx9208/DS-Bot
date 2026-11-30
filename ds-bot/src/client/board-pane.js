// The case board in the conversation column. The board itself is the plugin's own
// page (assets/board), held in a frame: its cards carry text that Bots took from
// attacker-controlled records, and the page's strict content policy keeps that text
// from ever running here. The page reads this document's theme through the frame.
import { createElement as h, useEffect } from 'react'
import { useEscape } from './overlay-hooks.js'
import { BoardIcon } from './icons.js'
import { t } from './i18n.js'

export const BOARD_CLOSE_MESSAGE = 'ds-bot:board-close'
const boardUrl = () => new URL('api/bot/board?embed=1', document.baseURI).href

// The sidebar's entry: a row under the Main Bot, or a round button on the rail.
export function BoardEntry({ open, rail, actions }) {
  const toggle = () => (open ? actions.closeBoard?.() : actions.openBoard?.())
  if (rail) {
    return h('button', { type: 'button', className: 'bt-round bt-board-rail', 'aria-label': t('Case board'), title: t('Case board'), 'aria-current': open ? 'page' : undefined, onClick: toggle }, h(BoardIcon))
  }
  return h('button', { type: 'button', className: 'bt-row bt-board-row', 'aria-current': open ? 'page' : undefined, onClick: toggle },
    h('span', { className: 'bt-board-mark', 'aria-hidden': true }, h(BoardIcon)),
    h('span', { className: 'bt-row-body' },
      h('span', { className: 'bt-row-name' }, h('span', { className: 'bt-row-title' }, t('Case board'))),
      h('span', { className: 'bt-row-preview' }, t('Cases the team is investigating'))))
}

export function BoardPane({ paneLeft, actions }) {
  useEscape(() => actions.closeBoard?.())
  useEffect(() => {
    const onMessage = (event) => {
      if (event.origin === window.location.origin && event.data?.type === BOARD_CLOSE_MESSAGE) actions.closeBoard?.()
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [actions])
  return h('div', { className: 'bt-pane bt-board-pane', style: { left: paneLeft } },
    h('iframe', { className: 'bt-board-frame', src: boardUrl(), title: t('Case board') }))
}

export const BOARD_CSS = `
.bt-board-pane{z-index:44}
.bt-board-frame{flex:1;min-width:0;width:100%;height:100%;border:0;background:var(--bt-main)}
.bt-board-mark{flex:none;display:grid;place-items:center;width:36px;height:36px;border-radius:10px;background:var(--bt-hover);color:var(--bt-ink-2)}
.bt-board-mark svg{width:18px;height:18px}
.bt-board-row[aria-current=page] .bt-board-mark{background:var(--bt-accent);color:var(--bt-accent-ink)}
.bt-side-top .bt-board-rail[aria-current=page],.bt-rail .bt-board-rail[aria-current=page]{background:var(--bt-active);color:var(--bt-ink)}
`
