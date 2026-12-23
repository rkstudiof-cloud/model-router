import { describe, expect, test } from 'claude-code/testing'

import type { Board, ChatMessage, LogEntry } from '../types'
import { addReadings, drawnLimits, freshest, readLimits } from '../hooks/limits'
import { drawPage, outlook } from '../hooks/page'
import { addCall, addDay, compactedSize, dayKey, estUsd, routesOf, splitCost } from '../hooks/route'
import { wrap } from '../hooks/sign'
import { command, step, submit, turn, world } from './world'
import type { World } from './world'

const OPUS = 'claude-opus-5-6'
const START = { cwd: '/', surface: 'desktop', isInteractive: true } as const
const HOUR = 3_600_000
const DAY = 24 * HOUR
const NOW = Date.UTC(2026, 11, 23, 9)
const iso = (t: number) => new Date(t).toISOString()
const usage = (input: number, read: number, write: number, output: number) => ({ input_tokens: input, output_tokens: output, cache_read_input_tokens: read, cache_creation_input_tokens: write, ephemeral_1h_input_tokens: write })

describe('what a call paid for', () => {
  test('adds up to its price', () => {
    const u = usage(1000, 400_000, 20_000, 2000)
    const s = splitCost(OPUS, u, 400_000)
    expect(Math.abs(s.reread + s.fresh + s.reply - estUsd(OPUS, u)) < 1e-9).toBe(true)
    // 400k read at $0.20, 20k stored at $8, 1k in at $4, 2k out at $20, by the million.
    expect([s.reread, s.fresh, s.reply].map(n => Number(n.toFixed(3)))).toEqual([0.08, 0.164, 0.04])
  })
  test('a chat stored again after a break is re-reading, not new', () => {
    const s = splitCost(OPUS, usage(0, 0, 410_000, 0), 400_000)
    expect(Number(s.reread.toFixed(2))).toBe(3.2)
    expect(Number(s.fresh.toFixed(2))).toBe(0.08)
    // Nothing is known of what a helper held before.
    expect(splitCost(OPUS, usage(0, 0, 410_000, 0), 0).reread).toBe(0)
  })
  test('goes to the day it is where the person is, for 60 days', () => {
    let days: unknown
    const c = { usd: 1, reread: 0.7, fresh: 0.2, reply: 0.1 }
    days = addDay(days, NOW, c, true)
    days = addDay(days, NOW, c, false)
    expect((days as Board['days'])[dayKey(NOW)]).toEqual({ usd: 2, calls: 2, reread: 1.4, fresh: 0.4, reply: 0.2, long: 0.7 })
    for (let i = 1; i < 70; i++) days = addDay(days, NOW + i * DAY, c, false)
    expect(Object.keys(days as object).length).toBe(60)
    const late = new Date(2026, 11, 23, 23, 59).getTime()
    expect([dayKey(late), dayKey(late + 2 * 60_000)]).toEqual(['2026-12-23', '2026-12-24'])
  })
})

test('calls are gathered under the message they answer', () => {
  let list: ChatMessage[] = []
  const call = (id: string, prompt: number, isCompacted = false) => (list = addCall(list, { id, tier: 'opus', prompt, usd: 0.5, isCompacted }))
  call('a', 100_000); call('a', 120_000); call('b', 60_000, true); call('b', 70_000)
  expect(list).toEqual([
    { tier: 'opus', ctx: 120_000, usd: 1, calls: 2 },
    { id: 'b', tier: 'opus', ctx: 70_000, usd: 1, calls: 2, after: 60_000 },
  ])
  for (let i = 0; i < 200; i++) call(`m${i}`, 1000)
  expect(list.length).toBe(150)
  expect(JSON.stringify(list).length < 10_000).toBe(true)
})

test('routes come from what the router wanted, older entries included, and guess nothing', () => {
  const e = (tier: LogEntry['tier'], reason: string, wanted?: LogEntry['wanted']): LogEntry => ({ at: 0, snippet: '', tier, effort: 'low', delegate: 'inline', source: 'heuristic', reason, ...(wanted ? { wanted } : {}) })
  expect(
    routesOf([
      e('opus', 'hard task'),
      e('opus', 'kept Opus: a switch to Sonnet would re-read ~202k tokens uncached'),
      e('opus', 'kept Opus: a switch to Sonnet would re-read ~646k tokens uncached', { tier: 'sonnet', why: 'size' }),
      e('opus', 'you kept Opus'), // which model was turned down was not kept then
      e('opus', 'you kept Opus', { tier: 'haiku', why: 'you' }),
    ]),
  ).toEqual([
    { needed: 'opus', ran: 'opus', n: 1 },
    { needed: 'sonnet', ran: 'opus', n: 2, why: 'size' },
    { needed: 'haiku', ran: 'opus', n: 1, why: 'you' },
  ])
})

describe('limit readings', () => {
  const at = (used: number, now: number, resetsAt = NOW + 5 * DAY) => readLimits([{ kind: 'seven_day', percentUsed: used, resetsAt: iso(resetsAt) }], now)
  test('are kept when they move, never go down in a window, and start again in the next', () => {
    let r = addReadings(undefined, at(10, NOW), NOW)
    const same = addReadings(r, at(10.2, NOW + 60_000), NOW + 60_000)
    expect(same).toBe(r)
    r = addReadings(r, at(12, NOW + 60_000), NOW + 60_000)
    // An idle chat still has last hour's figure.
    expect(addReadings(r, at(10, NOW + HOUR), NOW + HOUR)).toBe(r)
    expect(r.seven_day!.points.map(p => p[1])).toEqual([10, 12])
    const next = NOW + 5 * DAY + HOUR
    expect(addReadings(r, at(1, next, next + 7 * DAY), next).seven_day!.points).toEqual([[next, 1]])
  })
  test('the highest figure any chat has seen counts', () => {
    const r = addReadings(undefined, at(40, NOW), NOW)
    const w = [{ kind: 'seven_day', percentUsed: 12, resetsAt: iso(NOW + 5 * DAY) }]
    expect(freshest(w, r)[0]!.percentUsed).toBe(40)
    expect(freshest([{ ...w[0]!, resetsAt: iso(NOW + 12 * DAY) }], r)[0]!.percentUsed).toBe(12)
  })
})

test('a compacted chat is as big as those before it, or as its setup and a summary', () => {
  expect(compactedSize([200_000, 130_000, 140_000])).toBe(140_000)
  expect(compactedSize([], 63_000)).toBe(108_000)
  expect(compactedSize(undefined)).toBe(120_000)
})

const chat = (n: number, tier: ChatMessage['tier'] = 'opus', from = 100_000, by = 10_000): ChatMessage[] => Array.from({ length: n }, (_, i) => ({ id: `m${i}`, tier, ctx: from + i * by, usd: 1, calls: 10 }))
const days = (n: number): Board['days'] => Object.fromEntries(Array.from({ length: n }, (_, i) => [dayKey(NOW - i * DAY), { usd: 100, calls: 50, reread: 73, fresh: 17, reply: 10, long: 50 }]))
const setup: Board['setup'] = { base: 63_000, items: [{ name: 'MCP tools', tokens: 40_000 }, { name: 'System <tools>', tokens: 23_000 }], unused: [{ name: 'Old "one"', tokens: 6000, days: 20 }] }
const board = (o: Partial<Board> = {}): Board => ({ at: NOW, total: {} as Board['total'], limits: [], days: days(30), routes: [], chat: chat(40), after: 136_000, models: [], setup, ...o })
const week = (used: number, daysLeft: number, points: [number, number][] = []) => drawnLimits(readLimits([{ kind: 'seven_day', percentUsed: used, resetsAt: iso(NOW + daysLeft * DAY) }], NOW), points.length ? { seven_day: { resetsAt: NOW + daysLeft * DAY, points } } : undefined)
const said = (b: Board, longAt = 300_000) => drawPage(b, { width: 1120, longAt }).findings.map(x => `${x.says}. ${x.why}`).join(' ')

describe('the dashboard', () => {
  test('says how a limit stands, and forecasts only from a pace', () => {
    const state = (used: number, left: number) => outlook(week(used, left)[0]!, NOW).state
    expect([state(38, 6), state(38, 3), state(92, 0.1), state(94, 2), state(100, 2), state(6, 6.95), state(12, 6)]).toEqual(['short', 'fine', 'close', 'short', 'spent', 'early', 'fine'])
    expect(said(board({ limits: week(100, 2) }))).toMatch(/100% used\. Used up\. Back /)
    expect(said(board({ limits: week(92, 0.1) }))).toMatch(/resets first/)
  })
  test('leads with the limit in trouble and lists the others', () => {
    const limits = [...week(20, 3), { name: '5-hour limit', used: 80, start: NOW - 2 * HOUR, end: NOW + 3 * HOUR, runsOutAt: NOW + HOUR / 2, curve: [] as [number, number][] }, { name: 'Spend limit', used: 55, curve: [] as [number, number][] }]
    const p = drawPage(board({ limits }), { width: 1120, longAt: 300_000 })
    expect(p.findings[0]!.says).toMatch(/^5-hour limit: 80% used\. Runs out /)
    expect(p.findings[0]!.why).toMatch(/Spend limit: 55% used\. Weekly limit: 20% used\./)
    // No window, no pace: only how full it is.
    expect(said(board({ limits: [limits[2]!] }))).toMatch(/Spend limit: 55% used\. Room left/)
  })
  test('marks the stretch it did not watch', () => {
    const dotted = /before the router was watching/
    expect(drawPage(board({ limits: week(38, 6) }), { width: 460, longAt: 300_000 }).top).toMatch(dotted)
    expect(drawPage(board({ limits: week(38, 6, [[NOW - DAY + HOUR, 1], [NOW - HOUR, 30]]) }), { width: 460, longAt: 300_000 }).top).not.toMatch(dotted)
  })
  test('without a plan limit the money leads, and nobody is told what a plan does not bill', () => {
    expect(said(board())).toMatch(/^\$100 today, at API prices/)
    expect(said(board())).not.toMatch(/bill/)
    expect(said(board({ limits: week(20, 3) }))).toMatch(/Your plan does not bill you this/)
  })
  test('offers the compacting sum only where it pays, whatever the width', () => {
    const long = board({ chat: chat(60) })
    const sums = [460, 1120].map(width => /as is: about (\$\d+)[^]*Compacted first: about (\$\d+)/.exec(drawPage(long, { width, longAt: 300_000 }).rest)?.slice(1))
    expect(sums[0]).toBeDefined()
    expect(sums[0]).toEqual(sums[1])
    expect(drawPage(board({ chat: chat(3, 'opus', 310_000, 0) , after: 300_000 }), { width: 1120, longAt: 300_000 }).rest).not.toMatch(/Compacted first/)
    expect(drawPage(long, { width: 1120, longAt: 300_000 }).isLong).toBe(true)
    expect(drawPage(board({ chat: chat(5) }), { width: 1120, longAt: 300_000 }).isLong).toBe(false)
  })
  test('leaves no room for a forecast it does not draw', () => {
    const short = board({ chat: chat(6, 'opus', 100_000, 53_000).map(m => ({ ...m, calls: 1 })) })
    const p = drawPage(short, { width: 1120, longAt: 300_000 })
    expect(p.isLong).toBe(true)
    expect(p.rest).not.toMatch(/Compacted first|>600k<|>900k</)
  })
  test('counts a Haiku chat as long from 100k, where its price goes up', () => {
    expect(said(board({ chat: chat(5, 'haiku', 120_000, 1000) }))).toMatch(/carrying 124k tokens/)
    expect(said(board({ chat: chat(5, 'sonnet', 120_000, 1000) }))).toMatch(/good size at 124k tokens/)
  })
  test('gives the reason a model was kept only as far as it is known', () => {
    const routes: Board['routes'] = [{ needed: 'opus', ran: 'opus', n: 20 }, { needed: 'sonnet', ran: 'opus', n: 9, why: 'size' }]
    expect(said(board({ routes }))).toMatch(/9 of your last 29 messages could have used a cheaper model\. The router kept them on Opus because the chat was too big/)
    expect(said(board({ routes: [...routes, { needed: 'haiku', ran: 'opus', n: 3, why: 'you' }] }))).toMatch(/12 of your last 32.*9 stayed on Opus.*You chose the rest/)
    expect(said(board({ routes: [{ needed: 'opus', ran: 'sonnet', n: 12, why: 'you' }] }))).toMatch(/12 of your last 12 messages may have needed a stronger model/)
    expect(said(board({ routes: [{ needed: 'opus', ran: 'opus', n: 12 }] }))).toMatch(/all ran on the model the router picked/)
    // A handful of messages is no picture.
    expect(said(board({ routes: [{ needed: 'opus', ran: 'opus', n: 4 }] }))).not.toMatch(/messages/)
  })
  test('holds back a score until there are enough replies', () => {
    const m = (judged: number) => board({ models: [{ tier: 'opus', judged, corrected: 9, passed: 0, failed: 0 }] })
    expect(said(m(29))).not.toMatch(/corrected/)
    expect(said(m(30))).toMatch(/You corrected Opus on about 30% of replies/)
  })
  test('starts with a welcome, not with zeros, and says since when it counts', () => {
    const fresh = said(board({ chat: [], days: {}, setup: null }))
    expect(fresh).toMatch(/^Send a message and this page starts to fill/)
    expect(fresh).not.toMatch(/\$0|0%/)
    expect(said(board({ days: days(1) }))).toMatch(/Today at API prices/)
    expect(drawPage(board({ days: days(1), limits: week(20, 3) }), { width: 1120, longAt: 0 }).rest.match(/>Today</g)?.length).toBe(1)
    expect(said(board({ days: days(4) }))).toMatch(/Since Dec \d+ at API prices/)
    expect(said(board({ days: days(30) }))).toMatch(/Last 30 days at API prices/)
  })
  test('is sound to draw in every state: no broken numbers, no script, small enough, its two ids apart', () => {
    const states = [
      board(), board({ limits: week(38, 6) }), board({ limits: week(100, 2), chat: [] }), board({ limits: week(0, 6.99), days: {}, chat: [], setup: null }),
      board({ chat: chat(150), routes: (['fable', 'opus', 'sonnet', 'haiku'] as const).flatMap(needed => (['fable', 'opus', 'sonnet', 'haiku'] as const).map(ran => ({ needed, ran, n: 1 }))) }),
      board({ chat: chat(1), days: days(1), models: [{ tier: 'fable', judged: 40, corrected: 0, passed: 30, failed: 1 }] }), board({ setup: { base: 0, items: [], unused: [] } }),
      board({ chat: chat(2, 'fable', 0, 0) }),
    ]
    for (const b of states)
      for (const width of [340, 460, 859, 860, 1180])
        for (const longAt of [0, 300_000]) {
          const p = drawPage(b, { width, longAt, moves: true })
          for (const svg of [p.top, p.rest]) {
            expect(svg.length < 131_072).toBe(true)
            expect(svg).not.toMatch(/NaN|undefined|Infinity|null|<script|<image|foreignObject| on\w+=|width="-|height="-/)
          }
          const ids = [...(p.top + p.rest).matchAll(/ id="([^"]+)"/g)].map(m => m[1])
          expect(new Set(ids).size).toBe(ids.length)
          expect(p.findings.length > 0).toBe(true)
        }
    expect(drawPage(board(), { width: 460, longAt: 0 }).rest).toMatch(/Old &quot;one&quot;/)
  })
  test('leaves no word alone on the last line of a headline', () => {
    for (const width of [300, 420, 700]) {
      const out = wrap('155 of your last 300 messages could have used a cheaper model', 27, width, true)
      expect(out.length === 1 || out.at(-1)!.includes(' ')).toBe(true)
    }
  })
})

test('the records behind the page are kept as the chat goes', async ($, on) => {
  const w: World = { model: OPUS, contextTokens: 400_000, compact: 2, now: NOW, limits: [{ kind: 'seven_day', percentUsed: 38, resetsAt: iso(NOW + 6 * DAY) }] }
  world(on, w, [], [])
  await $.session.start(START)
  await turn($, w, 't1', 400_000)
  const day = (w.disk!['days-1'] as Board['days'])[dayKey(NOW)]!
  expect(day.calls).toBe(1)
  expect(Number(day.reread.toFixed(2))).toBe(0.08)
  expect(day.long).toBe(day.reread)
  expect((w.disk!['limit-readings-1'] as { seven_day: { points: unknown[] } }).seven_day.points).toEqual([[NOW, 38]])
  // The first call after a compaction tells how big a compacted chat is.
  await $.session.compact({ trigger: 'manual', messages: [{ role: 'user', text: 'Summary.', toolUses: [] }] } as never)
  await turn($, w, 't2', 139_000)
  await turn($, w, 't3', 150_000)
  expect(w.disk!['after-compact-1']).toEqual([140_000])
  await command($, 'dashboard')
  const app = await $.ui.mount({ plugin: 'model-router', surface: 'desktop', component: 'Pane', requestId: 'model-router', props: { title: 'Model router', isFocused: false, bodyColumns: 140, scroll: { offset: 0, bodyRows: 40 }, view: {}, placement: 'dock' } } as never)
  const rest = async () => ((await app.findAll({ type: 'Svg' })) as unknown as { props: { source: string } }[])[1]!.props.source
  expect(await rest()).toMatch(/Message 3: 151k tokens on Opus/)
  expect(await rest()).toMatch(/>Compacted</)
  // It moves as it opens, and never again.
  expect(await rest()).toMatch(/@keyframes/)
  await turn($, w, 't4', 160_000)
  expect(await rest()).toMatch(/Message 4: 161k/)
  expect(await rest()).not.toMatch(/@keyframes/)
  await app.unmount()
  await $.session.end({ reason: 'clear', sessionId: 's1' } as never)
  await turn($, w, 't5', 20_000)
  await command($, 'dashboard')
  const next = await $.ui.mount({ plugin: 'model-router', surface: 'desktop', component: 'Pane', requestId: 'model-router', props: { title: 'Model router', isFocused: false, bodyColumns: 140, scroll: { offset: 0, bodyRows: 40 }, view: {}, placement: 'dock' } } as never)
  expect(((await next.findAll({ type: 'Svg' })) as unknown as { props: { source: string } }[])[1]!.props.source).not.toMatch(/Message 2:/)
  await next.unmount()
})

test('a helper agent costs its day money, and is no message of the chat', async ($, on) => {
  const w: World = { model: OPUS, contextTokens: 2000, now: NOW, cacheRead: 50_000 }
  world(on, w, [], [])
  await $.session.start(START)
  const s = $.turn.step({ turnId: 'h1', index: 0, model: 'claude-haiku-5-5', effort: 'low', messageCount: 1, agentId: 'a1' } as never)
  for await (const _ of s) {
    // drain
  }
  expect((w.disk!['days-1'] as Board['days'])[dayKey(NOW)]!.calls).toBe(1)
  await step($, 't1', 0, OPUS)
  expect((w.disk!['days-1'] as Board['days'])[dayKey(NOW)]!.calls).toBe(2)
})

test('compacting is not offered where it would hardly make the chat smaller', { options: { longChatTokens: 150_000 } }, async ($, on) => {
  const w: World = { model: OPUS, contextTokens: 160_000, compact: 0, disk: { 'after-compact-1': [130_000, 136_000, 140_000] } }
  world(on, w, [], [])
  await $.session.start(START)
  await turn($, w, 't1', 185_000)
  expect(w.asked ?? []).toEqual([])
  await turn($, w, 't2', 200_000)
  expect(w.asked?.length).toBe(1)
  // 136k x $0.20/M x 11 calls.
  expect(w.asked?.[0]).toMatch(/then about \$0\.30 a message/)
})

test('what the router wanted is logged where another model ran', { options: { suggestModels: true } }, async ($, on) => {
  const w: World = { model: OPUS, contextTokens: 2000, answer: 'stay', now: NOW }
  world(on, w, [], [])
  await $.session.start(START)
  await $.prompt.submit(submit('fix the typo in the README title'))
  const kept = (w.disk!['decision-log-1'] as LogEntry[]).at(-1)!
  expect(kept.tier).toBe('opus')
  expect(kept.wanted?.why).toBe('you')
  await step($, 't1', 0, OPUS)
  w.contextTokens = 400_000
  await $.prompt.submit(submit('fix the typo in the CHANGELOG title'))
  expect((w.disk!['decision-log-1'] as LogEntry[]).at(-1)!.wanted?.why).toBe('size')
})
