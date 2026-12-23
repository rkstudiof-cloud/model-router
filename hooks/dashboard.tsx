// The dashboard's tree: the drawings, and the app's own buttons around them. No `$` here; presses go back through `act`.
import type { ElementTable, RenderNode } from 'claude-code'

import type { Board, DashboardView, PosterPrefs } from '../types'
import { drawDetail, drawHome, drawUsageHead, findings, offers } from './page'
import type { Detail, Drawn } from './page'
import { MOODS, headlines, isMood, posterSvg } from './poster'
import type { Results } from './poster'

export const PANE = 'model-router'

export type Act = {
  compact: () => unknown
  view: (v: DashboardView) => unknown
  prefs: (p: Partial<PosterPrefs>) => unknown
  share: () => unknown
}

export type View = {
  board: Board | null
  view: DashboardView
  prefs: PosterPrefs
  /** The size a chat is long from, as set; 0 where long chats are not watched. */
  longAt: number
  /** Cells across the pane, and about how many pixels each is. */
  columns: number
  cell: number
  /** Where it is drawn. A `widget` is the small form of a minimized pane: a glance, no clicks. */
  surface: 'terminal' | 'desktop' | 'vscode' | 'mobile' | 'widget'
  canShare: boolean
  suggests: boolean
}

export const resultsOf = (b: Board): Results => {
  const { checksPassed = 0, checksFailed = 0 } = b.total
  return { ...b.total, checks: { passed: checksPassed, failed: checksFailed } }
}

/** The page is read, not filled: past this many pixels it stays as wide and moves to the middle. */
const WIDEST = 860
/** The app's line height and the height of its buttons, in pixels: what a place on a drawing is counted in. */
const ROW = 20, CONTROL = 30

const SHARE = `<svg xmlns="http://www.w3.org/2000/svg" width="36" height="32" viewBox="0 0 36 32"><style>path{stroke:#F7F7F5}@media(prefers-color-scheme:light){path{stroke:#1A1A18}}</style><path transform="translate(9.5 6.5)" d="M8.5 12V1.5M5 4.7 8.5 1.2 12 4.7M4.5 8H2.6C2 8 1.5 8.5 1.5 9.1v7.3c0 .6.5 1.1 1.1 1.1h11.8c.6 0 1.1-.5 1.1-1.1V9.1c0-.6-.5-1.1-1.1-1.1h-1.9" fill="none" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`

const spoken = (x: { says: string; why: string }): string => (x.why ? `${x.says}. ${x.why}` : x.says)

export function drawDashboard(els: ElementTable, v: View, act: Act) {
  const { Box, Text, Button } = els
  // The terminal's table answers to the name too, and draws nothing.
  const Svg = v.surface !== 'terminal' && 'Svg' in els ? els.Svg : undefined
  const { board: b } = v
  if (b === null) return <Text dimColor>Reading your numbers.</Text>
  const r = resultsOf(b)
  const hasCard = v.canShare && Object.values(r.steps).some(n => (n ?? 0) > 0)
  const cells = Math.max(1, Math.min(v.columns, Math.ceil(WIDEST / v.cell)))
  const width = Math.max(300, Math.floor(cells * v.cell))
  const page = (...children: RenderNode[]) => (
    <Box flexDirection="column" alignItems="center">
      <Box flexDirection="column" gap={1} width={cells}>
        {children}
      </Box>
    </Box>
  )
  const back = <Button key="home" plain label="‹ Summary" onPress={() => act.view('home')} />
  const compact = <Button key="compact" variant="primary" label="Compact" onPress={act.compact} />

  if (v.view === 'poster' && v.surface !== 'widget') {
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
          {back}
        </Box>
      </Box>
    )
  }

  const o = { width, longAt: v.longAt }
  const note = v.suggests ? null : <Text dimColor>Model suggestions are off in settings.</Text>
  if (Svg === undefined) {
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
            <Text>{Math.floor(l.used)}%</Text>
          </Box>
        ))}
        {findings(b, v.longAt).map(x => (
          <Box key={x.says} flexDirection="column">
            <Text bold>{x.says}</Text>
            {x.why ? <Text dimColor>{x.why}</Text> : null}
          </Box>
        ))}
        <Box flexDirection="row" flexWrap="wrap" gap={1}>
          {offers(b, v.longAt) ? <Button key="compact" variant="primary" label="Compact this chat" onPress={act.compact} /> : null}
          {hasCard ? <Button key="poster" label="Make a card to share" onPress={() => act.view('poster')} /> : null}
        </Box>
        {note}
      </Box>
    )
  }

  /** A drawing without parts to point at is a picture; a chart reads its bars out under the pointer. */
  const picture = (x: Drawn, w = width) => <Svg source={x.svg} width={w} height={x.h} alt={spoken(x)} />
  const chart = (x: Drawn) => <Svg source={x.svg} height={x.h} alt={spoken(x)} isInteractive />

  if (v.surface === 'widget') return picture(drawHome(b, o).hero)

  if (v.view !== 'home' && v.view !== 'poster') {
    const top = (
      <Box flexDirection="row" justifyContent="space-between" alignItems="center">
        {back}
        {v.view === 'chat' && offers(b, v.longAt) ? compact : null}
      </Box>
    )
    const detail = chart(drawDetail(b, v.view, o))
    if (v.view !== 'week' && v.view !== 'month') return page(top, detail)
    return page(
      top,
      picture(drawUsageHead(b, o)),
      <Box flexDirection="row" gap={1}>
        {(['week', 'month'] as const).map(x => (
          <Button key={x} label={x === 'week' ? 'Week' : 'Month'} {...(x === v.view ? {} : { plain: true as const })} onPress={() => act.view(x)} />
        ))}
      </Box>,
      detail,
    )
  }

  const home = drawHome(b, o)
  const isDesktop = v.surface === 'desktop'
  /** The desktop app makes a button of the drawing itself. The others draw a button's words alone, so there it goes underneath. */
  const card = (to: Detail, x: Drawn, more: string, w = width) =>
    isDesktop ? (
      <Button key={to} plain label={spoken(x)} onPress={() => act.view(to)}>
        {picture(x, w)}
      </Button>
    ) : (
      <Box flexDirection="column">
        {picture(x, w)}
        <Button key={to} plain label={more} onPress={() => act.view(to)} />
      </Box>
    )
  const { hero, chat, models, usage, half } = home
  const pair = [card('models', models, 'More about models', half), ...(usage ? [card('week', usage, 'More about usage', half)] : [])]
  return page(
    <Box flexDirection="row" justifyContent="space-between" alignItems="center">
      <Text size="title" weight="bold">
        Summary
      </Text>
      {!hasCard ? null : isDesktop ? (
        <Button key="poster" plain label="Make a card to share" onPress={() => act.view('poster')}>
          <Svg source={SHARE} width={36} height={32} alt="Share" />
        </Button>
      ) : (
        <Button key="poster" plain label="Share" onPress={() => act.view('poster')} />
      )}
    </Box>,
    card(hero.to, hero, hero.to === 'limit' ? 'More about this limit' : 'More about usage'),
    chat.offerH > 0 && isDesktop ? (
      <Box flexDirection="column">
        {card('chat', chat, '')}
        <Box position="absolute" right={2.2} bottom={(chat.offerH - CONTROL) / 2 / ROW}>
          {compact}
        </Box>
      </Box>
    ) : (
      card('chat', chat, 'More about this chat')
    ),
    ...(chat.offerH > 0 && !isDesktop ? [compact] : []),
    half < width ? (
      <Box flexDirection="row" gap={1}>
        {pair}
      </Box>
    ) : (
      <Box flexDirection="column" gap={1}>
        {pair}
      </Box>
    ),
    ...(note ? [note] : []),
  )
}
