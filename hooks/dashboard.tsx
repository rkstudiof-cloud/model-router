// The dashboard's drawing: from what was read to a tree. No `$` here; presses go back through `act`.
import type { ElementTable } from 'claude-code'

import type { Board, ModelTier, PosterPrefs } from '../types'
import { inTime } from './limits'
import { MOODS, isMood } from './art'
import { chatCard, daysCard, limitsCard, mastheadCard, modelsCard, setupCard, welcomeCard } from './cards'
import { headlines, posterSvg, short } from './poster'
import type { Results } from './poster'
import { LABEL, MIN_JUDGED, chatCost, kTokens, money } from './route'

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
  chat: { tokens: number; model: string | null; limit: number }
  /** Cells across the pane. */
  columns: number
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
  const level = (percent: number, color?: string) => (
    <Box width="100%" height={v.isTerminal ? 1 : 0.4} backgroundColor={v.isTerminal ? 'userMessageBackground' : 'promptBorder'}>
      <Box width={`${Math.max(1, Math.min(100, Math.round(percent)))}%`} height={v.isTerminal ? 1 : 0.4} backgroundColor={color ?? 'suggestion'} />
    </Box>
  )

  if (v.view === 'poster') {
    const { Select, Input } = els
    const all = headlines(r, b.at)
    const lead = all.find(h => h.id === v.prefs.headline) ?? all[0]!
    return (
      <Box flexDirection="column" gap={1}>
        <Text bold>Your card</Text>
        <Text dimColor>Totals only. No messages, files or project names are ever on it.</Text>
        {Svg ? (
          <Svg source={posterSvg(r, b.at, { ...v.prefs, headline: lead.id }, true).replace(/ width="1080" height="1350"/, '')} isInteractive alt={`${lead.figure} ${lead.says}`} />
        ) : (
          <Text>
            {lead.figure} {lead.says}
          </Text>
        )}
        <Select key="lead" label="Lead with" value={lead.id} options={all.map(h => ({ value: h.id, label: h.label }))} onSelect={(x: string) => act.prefs({ headline: x as PosterPrefs['headline'] })} />
        <Select key="theme" label="Mood" value={v.prefs.theme} options={Object.entries(MOODS).map(([value, t]) => ({ value, label: t.label }))} onSelect={(x: string) => isMood(x) && act.prefs({ theme: x })} />
        <Input key="name" label="Name on the card" placeholder="Leave empty for none" value={v.prefs.name} submitLabel="Use this name" onSubmit={(x: string) => act.prefs({ name: x.trim().slice(0, 40) })} />
        <Box flexDirection="row" gap={1}>
          <Button key="share" variant="primary" label="Open to download or share" onPress={act.share} />
          <Button key="home" plain label="Back to the dashboard" onPress={() => act.view('home')} />
        </Box>
      </Box>
    )
  }

  const days = Object.entries(b.total.days ?? {}).map(([date, d]) => ({ date, ...d }))
  const cost = chatCost(v.chat.model ?? 'opus', v.chat.tokens)
  const lead = headlines(r, b.at)[0]!
  const calls = (Object.keys(LABEL) as ModelTier[]).map(t => ({ t, n: b.total.steps[t] ?? 0 })).filter(x => x.n > 0)
  const total = calls.reduce((n, x) => n + x.n, 0)
  const setup = b.setup
  if (Svg) {
    // An app cell is about 8 pixels across. Two cards to a row where there is room.
    const width = Math.max(340, Math.min(1180, v.columns * 8))
    const two = width >= 820
    const w = two ? (width - 16) / 2 : width
    const mood = v.prefs.theme
    const small = [
      { key: 'chat', ...chatCard(v.chat.tokens, v.chat.model ?? 'opus', v.chat.limit, mood, w), live: false },
      ...(b.limits.length > 0 ? [{ key: 'limits', ...limitsCard(b.limits, b.at, mood, w), live: false }] : []),
      ...(days.length > 1 ? [{ key: 'days', ...daysCard(days, mood, w), live: true }] : []),
      ...(b.models.length > 0 ? [{ key: 'models', ...modelsCard(b.models, mood, w), live: false }] : []),
      ...(setup !== null && setup.base > 0 ? [{ key: 'setup', ...setupCard(setup, mood, w), live: false }] : []),
    ]
    const top = total > 0 ? mastheadCard(r, b.at, mood, width) : welcomeCard(mood, width)
    // Each card goes to the shorter column, so the two end near each other.
    const columns: (typeof small)[] = two ? [[], []] : [[]]
    const heights = columns.map(() => 0)
    for (const x of small) {
      const i = heights.indexOf(Math.min(...heights))
      columns[i]!.push(x)
      heights[i]! += Number(/viewBox="0 0 [\d.]+ ([\d.]+)"/.exec(x.svg)?.[1] ?? 200)
    }
    return (
      <Box flexDirection="column" gap={1}>
        <Svg source={top.svg} alt={top.alt} isInteractive />
        <Box flexDirection="row" flexWrap="wrap" gap={1}>
          {v.chat.tokens >= 100_000 ? <Button key="compact" variant="primary" label="Compact this chat" onPress={act.compact} /> : null}
          {v.canShare && total > 0 ? <Button key="poster" label="Make a card to share" onPress={() => act.view('poster')} /> : null}
          {v.isFull ? null : <Button key="full" plain label="Full window" onPress={act.full} />}
          <Button key="refresh" plain label="Refresh" onPress={act.refresh} />
        </Box>
        <Box flexDirection="row" gap={1}>
          {columns.map((list, c) => (
            <Box key={`column-${c}`} flexDirection="column" gap={1} width={two ? '50%' : '100%'}>
              {list.map(x => (
                <Box key={x.key}>{x.live ? <Svg source={x.svg} alt={x.alt} isInteractive /> : <Svg source={x.svg} alt={x.alt} />}</Box>
              ))}
            </Box>
          ))}
        </Box>
        {(setup?.unused ?? []).slice(0, 4).map(u => (
          <Text key={`unused-${u.name}`}>
            The connector {u.name} takes {kTokens(u.tokens)} tokens and has not been used in {u.days} days. Turn it off if you don't need it.
          </Text>
        ))}
        <Text dimColor>Estimates at list prices, not a bill. On a limit ring, the notch is where steady use would be by now.{v.suggests ? '' : ' Model suggestions are off in settings.'}</Text>
      </Box>
    )
  }
  return (
    <Box flexDirection="column" gap={1}>
      {total > 0 ? (
        <Box flexDirection="column">
          <Text bold>
            {lead.figure} {lead.says}
          </Text>
          {calls.map(({ t, n }) => (
            <Box key={`calls-${t}`} flexDirection="row" gap={1}>
              <Text>{LABEL[t].padEnd(7)}</Text>
              <Box width="50%">{level((100 * n) / total)}</Box>
              <Text dimColor>{short(n)} calls</Text>
            </Box>
          ))}
        </Box>
      ) : (
        <Text bold>Your numbers start here. Send a message, and this fills in as Claude works.</Text>
      )}

      <Box flexDirection="column">
        <Text bold>This chat</Text>
        <Text>{v.chat.tokens > 0 ? `${kTokens(v.chat.tokens)} tokens. Re-reading them costs about ${money(cost.turn)} on every message.` : 'Nothing to measure yet. The figure appears after the first reply.'}</Text>
        {v.chat.tokens >= 100_000 ? <Button key="compact" label="Compact this chat" onPress={act.compact} /> : null}
      </Box>

      {b.limits.length > 0 ? (
        <Box flexDirection="column">
          <Text bold>Plan limits</Text>
          {b.limits.map(l => (
            <Box key={`limit-${l.kind}`} flexDirection="column">
              <Text>
                {l.level === 'tight' ? 'Nearly used up: ' : l.level === 'watch' ? 'Going fast: ' : ''}
                {Math.round(l.used)}% of your {l.name}
                {l.runsOutAt !== undefined ? `, gone ${inTime(l.runsOutAt - b.at)} at this pace` : ''}
                {l.resetsAt !== undefined ? `, resets ${inTime(l.resetsAt - b.at)}` : ''}
              </Text>
              {level(l.used, l.level === 'tight' ? 'error' : l.level === 'watch' ? 'warning' : undefined)}
            </Box>
          ))}
        </Box>
      ) : null}

      {days.length > 1 ? (
        <Box flexDirection="column">
          <Text bold>Estimated cost a day</Text>
          {days.slice(-7).map(d => (
              <Box key={`day-${d.date}`} flexDirection="row" gap={1}>
                <Text dimColor>{d.date.slice(5)}</Text>
                <Box width="50%">{level((100 * d.usd) / Math.max(0.01, ...days.slice(-7).map(x => x.usd)))}</Box>
                <Text>{money(d.usd)}</Text>
              </Box>
            ))}
        </Box>
      ) : null}

      {b.models.length > 0 ? (
        <Box flexDirection="column">
          <Text bold>How each model did for you</Text>
          {b.models.map(m => (
            <Text key={`model-${m.tier}`}>
              {LABEL[m.tier]}: {m.judged > 0 ? `corrected on ${Math.round((100 * m.corrected) / m.judged)}% of ${m.judged} judged replies` : 'no judged replies yet'}
              {m.passed + m.failed > 0 ? `, ${m.passed} of ${m.passed + m.failed} test runs passed` : ''}
              {m.judged + m.passed + m.failed < MIN_JUDGED ? ' (too few to trust)' : ''}
            </Text>
          ))}
          <Text dimColor>Each model gets different kinds of work, so compare with care.</Text>
        </Box>
      ) : null}

      {setup !== null && setup.base > 0 ? (
        <Box flexDirection="column">
          <Text bold>Loaded into every chat before you type</Text>
          <Text>About {kTokens(setup.base)} tokens, re-read on every call.</Text>
          {setup.items.slice(0, 6).map(i => (
            <Text key={`setup-${i.name}`} dimColor>
              {i.name}: {kTokens(i.tokens)}
              {i.note ? ` (${i.note})` : ''}
            </Text>
          ))}
          {setup.unused.slice(0, 4).map(u => (
            <Text key={`unused-${u.name}`}>
              The connector {u.name} takes {kTokens(u.tokens)} tokens and has not been used in {u.days} days. Turn it off if you don't need it.
            </Text>
          ))}
        </Box>
      ) : null}

      <Box flexDirection="row" gap={1}>
        {v.canShare && total > 0 ? <Button key="poster" label="Make a card to share" onPress={() => act.view('poster')} /> : null}
        <Button key="refresh" plain label="Refresh" onPress={act.refresh} />
      </Box>
      <Text dimColor>Estimates at list prices, not a bill.{v.suggests ? '' : ' Model suggestions are off in settings.'}</Text>
    </Box>
  )
}
