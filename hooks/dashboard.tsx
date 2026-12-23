// The dashboard's drawing: from what was read to a tree. No `$` here; presses go back through `act`.
import type { ElementTable } from 'claude-code'

import type { Board, PosterPrefs } from '../types'
import { drawPage } from './page'
import { MOODS, headlines, isMood, posterSvg } from './poster'
import type { Results } from './poster'

export const PANE = 'model-router'

export type Act = {
  refresh: () => unknown
  compact: () => unknown
  view: (v: 'home' | 'poster') => unknown
  prefs: (p: Partial<PosterPrefs>) => unknown
  share: () => unknown
  full: () => unknown
}

export type View = {
  board: Board | null
  view: 'home' | 'poster'
  prefs: PosterPrefs
  /** The size a chat is long from, as set; 0 where long chats are not watched. */
  longAt: number
  /** The drawing that opens the pane: the only one that moves. */
  isOpening: boolean
  /** Cells across the pane, and about how many pixels each is. */
  columns: number
  cell: number
  isFull: boolean
  /** What the terminal has room for; the apps lay out by themselves. */
  isTerminal: boolean
  canShare: boolean
  suggests: boolean
}

export const resultsOf = (b: Board): Results => {
  const { checksPassed = 0, checksFailed = 0 } = b.total
  return { ...b.total, checks: { passed: checksPassed, failed: checksFailed } }
}

export function drawDashboard(els: ElementTable, v: View, act: Act) {
  const { Box, Text, Button } = els
  // The terminal's table answers to the name too, and draws nothing.
  const Svg = !v.isTerminal && 'Svg' in els ? els.Svg : undefined
  const { board: b } = v
  if (b === null) return <Text dimColor>Reading your numbers.</Text>
  const r = resultsOf(b)
  const hasCard = v.canShare && Object.values(r.steps).some(n => (n ?? 0) > 0)

  if (v.view === 'poster') {
    const { Select, Input } = els
    const all = headlines(r, b.at)
    const lead = all.find(h => h.id === v.prefs.headline) ?? all[0]!
    const cardW = Math.max(240, Math.min(440, Math.floor((v.columns * v.cell) / 4) * 4))
    return (
      <Box flexDirection="column" gap={1}>
        <Text bold>Your card</Text>
        <Text dimColor>Totals only. No messages, files or project names are ever on it.</Text>
        {Svg ? (
          <Svg source={posterSvg(r, b.at, { ...v.prefs, headline: lead.id })} width={cardW} height={cardW * 1.25} alt={`${lead.figure} ${lead.says}`} />
        ) : (
          <Text>
            {lead.figure} {lead.says}
          </Text>
        )}
        <Select key="lead" label="Lead with" value={lead.id} options={all.map(h => ({ value: h.id, label: h.label }))} onSelect={(x: string) => act.prefs({ headline: x as PosterPrefs['headline'] })} />
        <Select key="theme" label="Color" value={v.prefs.theme} options={Object.entries(MOODS).map(([value, t]) => ({ value, label: t.label }))} onSelect={(x: string) => isMood(x) && act.prefs({ theme: x })} />
        <Input key="name" label="Name on the card" placeholder="Leave empty for none" value={v.prefs.name} submitLabel="Use this name" onSubmit={(x: string) => act.prefs({ name: x.trim().slice(0, 40) })} />
        <Box flexDirection="row" gap={1}>
          <Button key="share" variant="primary" label="Open to download or share" onPress={act.share} />
          <Button key="home" plain label="Back to the dashboard" onPress={() => act.view('home')} />
        </Box>
      </Box>
    )
  }

  const page = drawPage(b, { width: Math.max(340, Math.min(1180, Math.floor(v.columns * v.cell))), longAt: v.longAt, moves: v.isOpening })
  const buttons = (
    <Box flexDirection="row" flexWrap="wrap" gap={1}>
      {page.isLong ? <Button key="compact" variant="primary" label="Compact this chat" onPress={act.compact} /> : null}
      {hasCard ? <Button key="poster" label="Make a card to share" onPress={() => act.view('poster')} /> : null}
      {v.isFull || v.isTerminal ? null : <Button key="full" plain label="Full window" onPress={act.full} />}
      <Button key="refresh" plain label="Refresh" onPress={act.refresh} />
    </Box>
  )
  const note = v.suggests ? null : <Text dimColor>Model suggestions are off in settings.</Text>
  if (Svg) {
    const [first, ...others] = page.findings
    const say = (list: typeof page.findings) => list.map(x => `${x.says}. ${x.why}`).join(' ')
    return (
      <Box flexDirection="column" gap={1}>
        {page.top ? <Svg source={page.top} height={page.topH} alt={first ? say([first]) : ''} isInteractive /> : null}
        {buttons}
        <Svg source={page.rest} height={page.restH} alt={say(page.top ? others : page.findings)} isInteractive />
        {note}
      </Box>
    )
  }
  // Where there is no picture the findings stand by themselves, with a level for each limit.
  return (
    <Box flexDirection="column" gap={1}>
      {b.limits.map(l => (
        <Box key={`limit-${l.name}`} flexDirection="row" gap={1}>
          <Box width={16}>
            <Text>{l.name}</Text>
          </Box>
          <Box width="50%" height={1} backgroundColor="userMessageBackground">
            <Box width={`${Math.max(1, Math.min(100, Math.round(l.used)))}%`} height={1} backgroundColor={l.used >= 90 ? 'error' : l.runsOutAt !== undefined ? 'warning' : 'suggestion'} />
          </Box>
          <Text>{Math.round(l.used)}%</Text>
        </Box>
      ))}
      {page.findings.map(x => (
        <Box key={x.says} flexDirection="column">
          <Text bold>{x.says}</Text>
          {x.why ? <Text dimColor>{x.why}</Text> : null}
        </Box>
      ))}
      {buttons}
      {note}
    </Box>
  )
}
