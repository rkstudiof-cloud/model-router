import { describe, expect, test } from 'claude-code/testing'

import type { Board, ChatMessage, LogEntry } from '../types'
import { addReadings, drawnLimits, freshest, readLimits } from '../hooks/limits'
import { around, drawDetail, drawHome, drawUsageHead, findings, offers, outlook, saving, today, wrap } from '../hooks/page'
import type { Detail } from '../hooks/page'
import { addCall, addDay, compactedSize, dayKey, estUsd, routesOf, splitCost } from '../hooks/route'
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
const AT = { width: 734, longAt: 300_000 }
const said = (b: Board, longAt = 300_000) => findings(b, longAt).map(x => `${x.says}. ${x.why}`).join(' ')
const page = (b: Board, to: Detail, o = AT) => { const d = drawDetail(b, to, o); return { ...d, text: [...d.svg.matchAll(/>([^<>]+)</g)].map(m => m[1]).join(' ') } }
const long = (o: Partial<Board> = {}) => board({ chat: chat(60), size: 690_000, window: 1_000_000, ...o })

describe('the dashboard', () => {
  test('says how a limit stands, and forecasts only from a pace', () => {
    const state = (used: number, left: number) => outlook(week(used, left)[0]!, NOW).state
    expect([state(38, 6), state(38, 3), state(92, 0.1), state(94, 2), state(100, 2), state(6, 6.95), state(12, 6)]).toEqual(['short', 'fine', 'close', 'short', 'spent', 'early', 'fine'])
    expect(said(board({ limits: week(100, 2) }))).toMatch(/100% used\. Used up\. It is back /)
    expect(said(board({ limits: week(92, 0.1) }))).toMatch(/Nearly used up\. But it resets first/)
    expect(said(board({ limits: week(38, 6) }))).toMatch(/Runs out .* around\s.*At this pace, \d+ days before it resets/)
    // Never full before it is full.
    expect(said(board({ limits: week(99.7, 2) }))).toMatch(/99% used\. Runs out/)
  })
  test('tells the time on this clock, whatever its distance from UTC', () => {
    const at = (h: number, m: number) => new Date(2026, 11, 24, h, m).getTime(), now = new Date(2026, 11, 23, 12, 13).getTime()
    expect([at(11, 35), at(11, 25), at(23, 40), at(15, 30)].map(t => around(t, now).replace(/\u00a0/g, ' '))).toEqual(['tomorrow around noon', 'tomorrow around 11 am', 'Friday around midnight', 'tomorrow around 4 pm'])
  })
  test('counts a short limit in hours, and a limit without a window by how full it is', () => {
    const five = { name: '5-hour limit', used: 71, start: NOW - 2 * HOUR, end: NOW + 3 * HOUR, runsOutAt: NOW + 0.8 * HOUR, curve: [] as [number, number][] }
    expect(said(board({ limits: [five] }))).toMatch(/At this pace, 2 hours before it resets (today|tomorrow) at/)
    const spend = board({ limits: [{ name: 'Spend limit', used: 55, curve: [] }] })
    expect(said(spend)).toMatch(/Spend limit: 55% used\. Room left/)
    expect(page(spend, 'limit').text).toMatch(/Used 55%/)
    expect(page(spend, 'limit').text).not.toMatch(/pace|Resets/)
  })
  test('leads with the limit in trouble and lists the others', () => {
    const limits = [...week(20, 3), { name: '5-hour limit', used: 80, start: NOW - 2 * HOUR, end: NOW + 3 * HOUR, runsOutAt: NOW + HOUR / 2, curve: [] as [number, number][] }, { name: 'Spend limit', used: 55, curve: [] as [number, number][] }]
    const [first] = findings(board({ limits }), 300_000)
    expect(first!.says).toMatch(/^5-hour limit: 80% used\. Runs out /)
    expect(first!.why).toMatch(/Weekly limit: 20% used\. Spend limit: 55% used\./)
    expect(page(board({ limits }), 'limit').text).toMatch(/Weekly limit 20% used Spend limit 55% used/)
  })
  test('says what helps when a limit will not last, and offers nothing once it is spent', () => {
    const routes: Board['routes'] = [{ needed: 'opus', ran: 'opus', n: 20 }, { needed: 'sonnet', ran: 'opus', n: 9, why: 'size' }]
    expect(said(long({ limits: week(47, 6.1) }))).toMatch(/A shorter chat will make it last longer/)
    expect(said(board({ limits: week(47, 6.1), chat: chat(3), size: 120_000, routes }))).toMatch(/Start small jobs in a new chat/)
    expect(said(board({ limits: week(38, 3), routes }))).not.toMatch(/Start small jobs|last longer/)
    expect(offers(long({ limits: week(47, 6.1) }), 300_000)).toBe(true)
    expect(offers(long({ limits: week(100, 2) }), 300_000)).toBe(false)
  })
  test('marks the stretch it did not watch, and explains dots only where there are some', () => {
    const watched: [number, number][] = [[NOW - DAY + HOUR, 1], [NOW - HOUR, 30]]
    expect(page(board({ limits: week(38, 6) }), 'limit').text).toMatch(/Dots are estimates: before the router/)
    expect(page(board({ limits: week(38, 6, watched) }), 'limit').text).toMatch(/Dots are an estimate, if this pace holds/)
    expect(page(board({ limits: week(38, 3, [[NOW - 4 * DAY + HOUR, 1], [NOW - HOUR, 37]]) }), 'limit').text).not.toMatch(/Dots/)
  })
  test('without a plan limit the money leads, and nobody is told what a plan does not bill', () => {
    const { hero, usage } = drawHome(board(), AT)
    expect([hero.to, hero.says, usage]).toEqual(['week', '$100 today', undefined])
    expect(page(board(), 'week').text).not.toMatch(/bill/)
    expect(page(board({ limits: week(20, 3) }), 'week').text).toMatch(/Your plan does not bill you this/)
    expect(drawHome(long(), AT).chat.why).toMatch(/each message costs less/)
  })
  test('the usual day is the middle one, not the average a few huge days pull up', () => {
    const odd = { ...days(10), [dayKey(NOW - 3 * DAY)]: { ...days(1)[dayKey(NOW)]!, usd: 5000 }, [dayKey(NOW)]: { ...days(1)[dayKey(NOW)]!, usd: 250 } }
    const b = board({ days: odd, limits: week(20, 3) })
    expect(today(b)).toEqual({ usd: 250, usual: 100, known: 9, times: 2.5 })
    expect(said(b)).toMatch(/Usage today: 2\.5× a usual day already/)
    expect(drawUsageHead(b, AT).says).toBe('Today is already 2.5 times a usual day')
    expect(drawUsageHead(board({ days: days(2) }), AT).says).toBe('Your first days with the router')
    // Two days are no pattern.
    expect(said(board({ days: days(2), limits: week(20, 3) }))).not.toMatch(/usual/)
  })
  test('offers to compact only where it pays, whatever the width', () => {
    for (const width of [340, 734, 860]) expect(drawHome(long(), { width, longAt: 300_000 }).chat.offerH > 40).toBe(true)
    expect(saving({ ...long(), longAt: 300_000, theme: 'auto' })).toBeGreaterThan(40)
    expect(page(long(), 'chat').text).toMatch(/Compacting now would cut that by/)
    // Hardly smaller afterwards, or not long at all.
    expect(offers(board({ chat: chat(3, 'opus', 310_000, 0), after: 300_000 }), 300_000)).toBe(false)
    expect(offers(board({ chat: chat(5) }), 300_000)).toBe(false)
  })
  test('shows what fills the chat, in plain words, and never less than nothing', () => {
    const t = page(long({ setup: { base: 63_000, items: [{ name: 'MCP tools', tokens: 19_000 }, { name: 'System tools', tokens: 16_000 }, { name: 'MCP server instructions', tokens: 6000 }, { name: 'System prompt', tokens: 12_000 }], unused: setup!.unused } }), 'chat').text
    expect(t).toMatch(/Conversation 627k/)
    expect(t).toMatch(/Tools and connectors 41k/)
    expect(t).toMatch(/Claude&#39;s own instructions 12k/)
    expect(t).toMatch(/Everything else 10k/)
    expect(t).toMatch(/Not used in weeks: Old &quot;one&quot; \(6k\)/)
    const over = drawHome(long({ size: 1_200_000 }), AT).chat.svg
    expect(over).toMatch(/>Full /)
    expect(over).not.toMatch(/-200/)
    // Smaller than its setup: the parts would not add up, so they are left out.
    expect(drawHome(board({ size: 40_000 }), AT).chat.svg).not.toMatch(/Setup/)
  })
  test('counts a Haiku chat as long from 100k, where its price goes up', () => {
    expect(said(board({ chat: chat(5, 'haiku', 120_000, 1000) }))).toMatch(/holds 124k tokens, which is long/)
    expect(said(board({ chat: chat(5, 'sonnet', 120_000, 1000) }))).toMatch(/holds 124k tokens, a good size/)
  })
  test('gives the reason a model was kept only as far as it is known', () => {
    const routes: Board['routes'] = [{ needed: 'opus', ran: 'opus', n: 20 }, { needed: 'sonnet', ran: 'opus', n: 9, why: 'size' }], of = (r: Board['routes']) => page(board({ routes: r, since: NOW - 4 * DAY }), 'models')
    expect(said(board({ routes }))).toMatch(/9 of 29 messages looked right for a cheaper model/)
    expect(of(routes).why).toMatch(/^They stayed on Opus because switching/)
    expect(of(routes).text).toMatch(/29 messages since .*its best guess/)
    expect(of([...routes, { needed: 'haiku', ran: 'opus', n: 3, why: 'you' }]).why).toMatch(/^You chose the bigger model for 3\. The other 9 stayed on Opus/)
    expect(of([{ needed: 'haiku', ran: 'opus', n: 30, why: 'you' }]).why).toBe('You chose the bigger model for these.')
    expect(of([{ needed: 'opus', ran: 'sonnet', n: 12, why: 'you' }]).says).toBe('12 messages looked too hard for the model that ran')
    expect(said(board({ routes: [{ needed: 'opus', ran: 'sonnet', n: 12, why: 'you' }] }))).toMatch(/12 of 12 messages looked too hard/)
    expect(of([{ needed: 'opus', ran: 'opus', n: 12 }]).says).toMatch(/ran on the model the router picked/)
    expect(said(board({ routes: [{ needed: 'opus', ran: 'opus', n: 12 }] }))).toMatch(/All 12 messages ran on the model the router picked/)
    // A handful of messages is no picture.
    expect(said(board({ routes: [{ needed: 'opus', ran: 'opus', n: 4 }] }))).not.toMatch(/messages/)
  })
  test('holds back a share of replies until there are enough, and says how it was read', () => {
    const m = (replies: number) => page(board({ models: [{ tier: 'opus', replies, pushed: 9 }] }), 'models').text
    expect(m(29)).not.toMatch(/pushed back/)
    expect(m(90)).toMatch(/Replies you pushed back on Opus 10% .*can be wrong/)
  })
  test('starts with a welcome, not with zeros', () => {
    const fresh = said(board({ chat: [], days: {}, setup: null }))
    expect(fresh).toMatch(/^Send a message and this page starts to fill/)
    expect(fresh).not.toMatch(/\$0|0%/)
    // What loads by itself is no chat yet.
    expect(said(board({ chat: [], size: 63_000 }))).toMatch(/This chat is just starting/)
    expect(page(board({ days: days(4) }), 'month').text).toMatch(/Last 7 days/)
    expect(page(board({ days: days(12) }), 'month').text).toMatch(/Last 12 days/)
    expect(page(board({ days: days(30) }), 'month').text).toMatch(/Last 30 days/)
  })
  test('is sound to draw in every state: no broken numbers, no script, small enough, its ids apart, its amounts still', () => {
    const states = [
      board(), long(), board({ limits: week(38, 6) }), board({ limits: week(100, 2), chat: [] }), board({ limits: week(0, 6.99), days: {}, chat: [], setup: null }), long({ limits: week(47, 6.1) }),
      board({ limits: [{ name: 'Monthly spend limit for the whole organization & more', used: 140, curve: [] }] }),
      board({ chat: chat(150), routes: (['fable', 'opus', 'sonnet', 'haiku'] as const).flatMap(needed => (['fable', 'opus', 'sonnet', 'haiku'] as const).map(ran => ({ needed, ran, n: 1 }))) }),
      board({ chat: chat(1), days: days(1), models: [{ tier: 'fable', replies: 1040, pushed: 0 }] }), board({ setup: { base: 0, items: [], unused: [] } }),
      board({ chat: chat(2, 'fable', 0, 0) }), long({ size: 5_000_000 }),
    ]
    for (const b of states)
      for (const width of [300, 340, 390, 460, 599, 600, 734, 860])
        for (const longAt of [0, 300_000]) {
          const o = { width, longAt }, home = drawHome(b, o)
          for (const d of [home.hero, home.chat, home.models, ...(home.usage ? [home.usage] : []), drawUsageHead(b, o), ...(['limit', 'chat', 'models', 'week', 'month'] as const).map(p => drawDetail(b, p, o))]) {
            expect(d.svg.length < 131_072).toBe(true)
            expect(d.h > 0).toBe(true)
            expect(d.says.length > 0).toBe(true)
            expect(d.says + d.why).not.toMatch(/NaN|undefined|null/)
            expect(d.svg).not.toMatch(/NaN|undefined|Infinity|null|<script|<image|foreignObject| on\w+=|width="-|height="-|@keyframes|<animate/)
            const ids = [...d.svg.matchAll(/ id="([^"]+)"/g)].map(m => m[1])
            expect(new Set(ids).size).toBe(ids.length)
          }
        }
  })
  test('leaves no word alone on the last line of a headline', () => {
    for (const width of [300, 420, 700]) {
      const out = wrap('155 of your last 300 messages could have used a cheaper model', 28, width, 700)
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
  const drawn = async (ui: typeof app) => ((await ui.findAll({ type: 'Svg' })) as unknown as { props: { source: string } }[]).map(x => x.props.source).join('')
  await app.press({ key: 'chat' })
  expect(await drawn(app)).toMatch(/Message 3: 151k tokens on Opus/)
  expect(await drawn(app)).toMatch(/>Compacted</)
  // The open page follows the chat by itself.
  await turn($, w, 't4', 160_000)
  expect(await drawn(app)).toMatch(/Message 4: 161k/)
  await app.press({ key: 'home' })
  expect(await drawn(app)).not.toMatch(/Message 4/)
  await app.unmount()
  await $.session.end({ reason: 'clear', sessionId: 's1' } as never)
  await turn($, w, 't5', 20_000)
  await command($, 'dashboard')
  const next = await $.ui.mount({ plugin: 'model-router', surface: 'desktop', component: 'Pane', requestId: 'model-router', props: { title: 'Model router', isFocused: false, bodyColumns: 140, scroll: { offset: 0, bodyRows: 40 }, view: {}, placement: 'dock' } } as never)
  await next.press({ key: 'chat' })
  expect(await drawn(next)).toMatch(/20k|21k/)
  expect(await drawn(next)).not.toMatch(/Message by message|Message 2:/)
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
