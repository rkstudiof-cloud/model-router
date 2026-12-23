// The dashboard's drawings: a summary to read at a glance, and a page of detail behind each part of it.
import type { Board, BoardLimit, ModelTier } from '../types'
import { NAME, UI, esc, f, k, pct, usd } from './sign'
import { TIERS, compactCost, dayKey, longFrom, priceOf, rank } from './route'

const HOUR = 3_600_000
const DAY = 24 * HOUR

export type Theme = 'auto' | 'dark' | 'light'
/** The pages behind the summary. */
export type Detail = 'limit' | 'chat' | 'models' | 'week' | 'month'
/** What a drawing says, for a reader that cannot see it, and where there is no picture. */
export type Finding = { says: string; why: string }
/** `h`: how tall it is drawn. An app gives a drawing that does not say a box 150 pixels high. */
export type Drawn = Finding & { svg: string; h: number }
/** `longAt`: the size a chat is long from, as set; 0 where long chats are not watched. */
export type Options = { width: number; longAt: number; theme?: Theme }
type Data = Board & { longAt: number; theme: Theme }

// ---------------------------------------------------------------- the kit

// Neutral steps, one signal (yellow, then red) for what needs you, green for a limit in good shape, a color for
// each model. Cards are a wash over whatever the app's ground is. Marks were checked for contrast on both.
const DARK = '--card:rgba(255,255,255,.07);--ink:#F7F7F5;--soft:#AEAEA8;--fill:#8E8E88;--track:#4A4A46;--line:rgba(255,255,255,.12);--ok:#30D158;--warn:#FFC61A;--bad:#FF5A4F;--haiku:#E07B1F;--sonnet:#17A673;--opus:#4C86FF;--fable:#E0569B'
const LIGHT = '--card:rgba(20,20,10,.045);--ink:#1A1A18;--soft:#5E5E59;--fill:#85857E;--track:#D8D7CF;--line:rgba(20,20,10,.12);--ok:#1E8E3E;--warn:#BA7600;--bad:#D9342B;--haiku:#C96A12;--sonnet:#0B8F63;--opus:#2563EB;--fable:#D13A86'

// Nothing moves: a drawing that is not in view can stay on its first frame, and that must never show a wrong amount.
const css = (t: Theme): string =>
  `<style>${t === 'dark' ? `svg{${DARK}}` : t === 'light' ? `svg{${LIGHT}}` : `svg{${DARK}}@media(prefers-color-scheme:light){svg{${LIGHT}}}`}text{font-variant-numeric:tabular-nums}.b text{opacity:0}.b:hover text{opacity:1}.sky:has(.b:hover) .d{opacity:0}.sky:has(.b:hover) .b:not(:hover) .m{fill-opacity:.4}</style>`
const doc = (w: number, h: number, body: string, theme: Theme): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${f(w)}" height="${f(h)}" viewBox="0 0 ${f(w)} ${f(h)}" font-family="${UI}">${css(theme)}${body}</svg>`

type T = { s?: number; w?: number; c?: string; a?: 'middle' | 'end'; cls?: string }
/** Text on one line. Large type is set tighter, as the system font wants it. */
const text = (x: number, y: number, t: string, o: T = {}): string => {
  const s = o.s ?? 15
  return `<text x="${f(x)}" y="${f(y)}" font-size="${s}" font-weight="${o.w ?? 400}" fill="var(--${o.c ?? 'ink'})"${o.a ? ` text-anchor="${o.a}"` : ''}${s >= 22 ? ` letter-spacing="${(-s * 0.012).toFixed(2)}"` : ''}${o.cls ? ` class="${o.cls}"` : ''}>${esc(t)}</text>`
}
/** A number and the words that belong to it, on one line. */
const figure = (x: number, y: number, n: string, after: string, s = 30): string =>
  `<text x="${f(x)}" y="${f(y)}" font-size="${s}" font-weight="600" letter-spacing="-.5" fill="var(--ink)">${esc(n)}<tspan font-size="${s > 26 ? 17 : 16}" font-weight="400" letter-spacing="0" fill="var(--soft)" dx="6">${esc(after)}</tspan></text>`

// There is nothing to measure with here, so widths are the face's averages.
const wide = (t: string, s: number, w = 400): number => [...t].reduce((n, c) => n + (/[ \u00a0.,:;'ilj|!]/.test(c) ? 0.28 : /[mwMW%]/.test(c) ? 0.86 : /[A-Z0-9$]/.test(c) ? 0.63 : 0.545), 0) * s * (w >= 600 ? 1.04 : 1)
/** A name cut to the room it has. */
const fit = (t: string, s: number, room: number, w = 400): string => {
  let n = t.length
  while (n > 3 && wide(`${t.slice(0, n)}…`, s, w) > room) n--
  return wide(t, s, w) <= room ? t : `${t.slice(0, n).trimEnd()}…`
}
/** Breaks a sentence to a width; a headline so that its lines come out about even. */
export function wrap(t: string, s: number, room: number, w = 400): string[] {
  const fill = (r: number) => {
    const out: string[] = []
    for (const word of t.split(' ')) {
      const l = out.at(-1)
      if (l !== undefined && wide(`${l} ${word}`, s, w) <= r) out[out.length - 1] = `${l} ${word}`
      else out.push(word)
    }
    return out
  }
  const n = fill(room).length
  let r = room
  if (s >= 22) while (n > 1 && r > room * 0.55 && fill(r - 6).length === n) r -= 6
  return fill(r)
}
/** Lines from a first baseline at `y`; `end` is the last one. */
const para = (x: number, y: number, t: string, room: number, o: T = {}, lead = 1.35): { svg: string; end: number } => {
  const s = o.s ?? 15, all = wrap(t, s, room, o.w)
  return { svg: all.map((l, i) => text(x, y + i * s * lead, l, o)).join(''), end: y + (all.length - 1) * s * lead }
}
const rect = (x: number, y: number, w: number, h: number, c: string, r = 0, more = ''): string => `<rect x="${f(x)}" y="${f(y)}" width="${f(Math.max(0, w))}" height="${f(Math.max(0, h))}" rx="${r}" fill="var(--${c})"${more}/>`
/** A bar's upper part: round on top, square where it meets the rest. */
const capped = (x: number, y: number, w: number, h: number, r: number, c: string): string => { const q = Math.min(r, h); return `<path class="m" d="M${f(x)},${f(y + h)}V${f(y + q)}a${f(q)},${f(q)} 0 0 1 ${f(q)},${f(-q)}H${f(x + w - q)}a${f(q)},${f(q)} 0 0 1 ${f(q)},${f(q)}V${f(y + h)}Z" fill="var(--${c})"/>` }
/** As round as the wash the app lays over a card under the pointer. */
const RADIUS = 12, PAD = 20
const panel = (y: number, w: number, h: number): string => rect(0, y, w, h, 'card', RADIUS)
const chevron = (x: number, y: number): string => `<path d="M${f(x)},${f(y - 5)}l5,5l-5,5" fill="none" stroke="var(--fill)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`
/** Cuts `path` out of what is drawn under it, so the ground shows, whatever its color. */
const cut = (id: string, path: string, width: number): string => `<mask id="${id}" maskUnits="userSpaceOnUse" x="-20" y="-20" width="4000" height="4000"><rect x="-20" y="-20" width="4000" height="4000" fill="#fff"/><path d="${path}" stroke="#000" stroke-width="${width}"/></mask>`
const mark = (path: string): string => `<path d="${path}" stroke="var(--ink)" stroke-width="3" stroke-linecap="round"/>`

const legend = (items: readonly (readonly [color: string, name: string, n: string])[], x: number, y: number, room: number): { svg: string; end: number } => {
  let s = '', at = x
  for (const [c, name, n] of items) {
    const iw = 16 + wide(name, 14) + 6 + wide(n, 14, 600), isTrack = c === 'track'
    if (at > x && at + iw > x + room) { at = x; y += 22 }
    s += `<circle cx="${f(at + 5)}" cy="${f(y - 5)}" r="${isTrack ? 4.25 : 5}" fill="var(--${c})"${isTrack ? ' stroke="var(--fill)" stroke-width="1.5"' : ''}/><text x="${f(at + 16)}" y="${f(y)}" font-size="14" fill="var(--soft)">${esc(name)} <tspan fill="var(--ink)" font-weight="600">${esc(n)}</tspan></text>`
    at += iw + 22
  }
  return { svg: s, end: y }
}

type Row = { name: string; value: string; note?: string; c?: string; part?: number }
/** A grouped list: names on the left, numbers on the right, a hairline between. */
function rows(list: readonly Row[], y: number, w: number): { svg: string; end: number } {
  const hs = list.map(r => (r.part !== undefined ? 62 : r.note ? 60 : 46)), H = hs.reduce((a, n) => a + n, 0)
  let s = panel(y, w, H), at = y
  list.forEach((r, i) => {
    const x = PAD + (r.c ? 20 : 0), base = at + 29
    if (i > 0) s += `<path d="M${PAD},${f(at)}H${f(w)}" stroke="var(--line)"/>`
    if (r.c) s += `<circle cx="${PAD + 5}" cy="${f(base - 5)}" r="5.5" fill="var(--${r.c})"/>`
    s += text(x, base, fit(r.name, 15, w - PAD - x - wide(r.value, 15, 600) - 16)) + text(w - PAD, base, r.value, { w: 600, a: 'end' })
    if (r.note) s += text(x, base + 19, fit(r.note, 13, w - PAD - x), { s: 13, c: 'soft' })
    if (r.part !== undefined) s += rect(x, base + 13, w - PAD - x, 6, 'track', 3) + rect(x, base + 13, Math.max(6, r.part * (w - PAD - x)), 6, r.c ?? 'ink', 3)
    at += hs[i]!
  })
  return { svg: s, end: at }
}
const caption = (t: string, y: number, w: number): { svg: string; end: number } => (t ? para(PAD, y, t, w - 2 * PAD, { s: 13, c: 'soft' }) : { svg: '', end: y - 22 })
const label = (t: string, y: number): string => text(PAD, y, t, { w: 600, c: 'soft' })
/** What a page has found, and what is behind it. */
const head = (says: string, why: string, w: number): { svg: string; end: number } => {
  const a = para(0, 28, says, w, { s: 28, w: 700 }, 1.16)
  if (!why) return a
  const b = para(0, a.end + 28, why, Math.min(w, 620), { s: 16, c: 'soft' }, 1.4)
  return { svg: a.svg + b.svg, end: b.end }
}

// ---------------------------------------------------------------- words for times

const messages = (n: number): string => `${n} message${n === 1 ? '' : 's'}`
const NB = '\u00a0' // keeps a time on one line
const midnight = (t: number): number => new Date(t).setHours(0, 0, 0, 0)
const daily = (t: number, now: number): string => { const away = Math.round((midnight(t) - midnight(now)) / DAY); return away === 0 ? 'today' : away === 1 ? 'tomorrow' : new Date(t).toLocaleDateString('en-US', { weekday: 'long' }) }
const clock = (t: number): string => new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).toLowerCase().replace(':00', '').replace(/\s/, NB)
/** "tomorrow around noon". To the nearest hour on this clock, not in UTC: India is half an hour off. */
export const around = (t: number, now: number): string => {
  const d = new Date(t + HOUR / 2)
  d.setMinutes(0, 0, 0)
  const h = d.getHours()
  return `${daily(+d, now)} around${NB}${h === 12 ? 'noon' : h === 0 ? 'midnight' : `${h % 12 || 12}${NB}${h < 12 ? 'am' : 'pm'}`}`
}
/** "on Tuesday", or with the time where it is near. */
const onDay = (t: number, now: number): string => { const x = daily(t, now); return x === 'today' || x === 'tomorrow' ? `${x} at${NB}${clock(t)}` : `on ${x}` }
const short = (t: number): string => new Date(t).toLocaleDateString('en-US', { weekday: 'short', day: 'numeric', month: 'short' })
const span = (ms: number): string => { const isDays = ms >= 1.5 * DAY, n = Math.max(1, Math.round(ms / (isDays ? DAY : HOUR))); return `${n} ${isDays ? 'day' : 'hour'}${n === 1 ? '' : 's'}` }

// ---------------------------------------------------------------- what the numbers say

type Day = { key: string; at: number; usd: number; reread: number; fresh: number; reply: number }
function lastDays(d: Data, n: number): Day[] {
  const noon = new Date(d.at).setHours(12, 0, 0, 0)
  return Array.from({ length: n }, (_, i) => { const at = noon - (n - 1 - i) * DAY, key = dayKey(at), q = d.days[key]; return { key, at, usd: q?.usd ?? 0, reread: q?.reread ?? 0, fresh: q?.fresh ?? 0, reply: q?.reply ?? 0 } })
}
/** Today against the middle one of the days before it that had any work: a few huge days do not move it. */
export function today(d: Pick<Board, 'at' | 'days'>): { usd: number; usual: number; known: number; times: number } {
  const all = lastDays(d as Data, 30), past = all.slice(0, -1).map(q => q.usd).filter(n => n > 0).sort((a, b) => a - b)
  const usual = past[past.length >> 1] ?? 0, now = all.at(-1)!.usd
  return { usd: now, usual, known: past.length, times: usual > 0 ? now / usual : 0 }
}
/** Under this many days there is no usual one. */
const FEW_DAYS = 3
/** Under this many messages, or replies, a share says nothing. */
const FEW_MESSAGES = 10, FEW_REPLIES = 30

type Held = { total: number; n: number; by: { t: ModelTier; n: number }[]; weak: number; weakBy: { t: ModelTier; n: number }[]; stay: { t: ModelTier; n: number }[]; on: string; size: number }
/** Messages by the model the router had in mind and the one that ran: `n` ran on a bigger one, `weak` on a smaller one. */
function held(d: Pick<Board, 'routes'>): Held {
  const sum = (list: Board['routes']) => list.reduce((a, r) => a + r.n, 0)
  const by = (list: Board['routes']) => TIERS.map(t => ({ t, n: sum(list.filter(r => r.needed === t)) })).filter(q => q.n > 0)
  const over = d.routes.filter(r => rank(r.needed) < rank(r.ran)), under = d.routes.filter(r => rank(r.needed) > rank(r.ran)), from = [...new Set(over.map(r => r.ran))]
  return { total: sum(d.routes), n: sum(over), by: by(over), weak: sum(under), weakBy: by(under), stay: by(d.routes.filter(r => r.needed === r.ran)), on: from.length === 1 ? `on ${NAME[from[0]!]}` : 'where they were', size: sum(over.filter(r => r.why === 'size')) }
}

type Chat = { size: number; window: number; tier: ModelTier; long: number; isLong: boolean; setup: { name: string; tokens: number }[]; base: number }
/** Setup in plain words: the names /context has for it, gathered into a few. */
const plainly = (name: string): string => (/system prompt/i.test(name) ? "Claude's own instructions" : /memory/i.test(name) ? 'Your instructions' : /skill/i.test(name) ? 'Skills' : /tool|mcp|agent/i.test(name) ? 'Tools and connectors' : name)
function chatOf(d: Data): Chat {
  const last = d.chat.at(-1), tier = last?.tier ?? 'opus', size = d.size ?? last?.ctx ?? 0, long = longFrom(tier, d.longAt > 0 ? d.longAt : undefined)
  const sums = new Map<string, number>()
  for (const i of d.setup?.items ?? []) sums.set(plainly(i.name), (sums.get(plainly(i.name)) ?? 0) + i.tokens)
  const base = d.setup?.base ?? 0, listed = [...sums.values()].reduce((a, n) => a + n, 0)
  if (base - listed > 500) sums.set('Everything else', base - listed)
  const isSplit = base > 0 && size > base * 1.05
  // Nothing said yet: what loads by itself is no chat.
  const isNew = last === undefined && !isSplit
  return { size: isNew ? 0 : size, window: Math.max(d.window ?? 0, 200_000), tier, long, isLong: size >= long, setup: isSplit ? [...sums].map(([name, tokens]) => ({ name, tokens })).sort((a, b) => b.tokens - a.tokens) : [], base: isSplit ? base : 0 }
}
const AHEAD = 12
/** How much less the next messages re-read if the chat is compacted first, in percent. Compacting is not free. */
export function saving(d: Data): number {
  const c = chatOf(d), recent = d.chat.slice(-40)
  if (recent.length === 0) return 0
  const steps = recent.reduce((a, m) => a + m.calls, 0) / recent.length
  const each = recent.slice(1).map((m, i) => m.ctx - recent[i]!.ctx).filter(n => n > 0).reduce((a, n) => a + n, 0) / recent.length
  const cost = (from: number) => Array.from({ length: AHEAD }, (_, i) => { const n = Math.min(c.window, from + each * (i + 1)); return ((n * priceOf(c.tier, n).read) / 1e6) * steps }).reduce((a, n) => a + n, 0)
  const asIs = cost(c.size)
  return asIs > 0 ? Math.round((100 * (asIs - cost(Math.min(d.after ?? 120_000, c.size)) - compactCost(c.tier, c.size))) / asIs) : 0
}
/** Compacting is offered where it pays, while there is still something to spare. */
const offersOf = (d: Data): boolean => chatOf(d).isLong && saving(d) >= 20 && !d.limits.some(l => l.used >= 100)
const share = (p: number): string => (p >= 70 ? 'over two thirds' : p >= 58 ? 'over half' : p >= 46 ? 'about half' : p >= 38 ? 'about 40%' : p >= 29 ? 'about a third' : `about ${Math.round(p / 5) * 5}%`)

type State = 'spent' | 'short' | 'close' | 'early' | 'fine' | 'open'
const ORDER: readonly State[] = ['spent', 'short', 'close', 'fine', 'early', 'open']
/** Whether a limit lasts until it resets. `runsOutAt` is the pace's own answer; early in a window there is none. */
export function outlook(l: BoardLimit, now: number): { state: State; out?: number } {
  if (l.used >= 100) return { state: 'spent' }
  const isTimed = l.start !== undefined && l.end !== undefined, all = isTimed ? l.end! - l.start! : 0
  if (isTimed && l.runsOutAt !== undefined && l.used >= 15 && l.runsOutAt < l.end! - all * 0.03) return { state: 'short', out: l.runsOutAt }
  if (l.used >= 90) return { state: 'close' }
  return { state: !isTimed ? 'open' : now - l.start! < all * 0.1 ? 'early' : 'fine' }
}
/** The limits, the one that needs you most first. */
const ranked = (d: Data): BoardLimit[] => [...d.limits].sort((a, b) => ORDER.indexOf(outlook(a, d.at).state) - ORDER.indexOf(outlook(b, d.at).state) || b.used - a.used)

type Stand = Finding & { state: State; out?: number; color: string; help: string; even?: number; used: number }
/** Where a limit stands, what is behind it and, when it will not last, what helps. */
function stand(d: Data, l: BoardLimit): Stand {
  const { state, out } = outlook(l, d.at), now = d.at, isTimed = l.start !== undefined && l.end !== undefined
  const back = isTimed ? onDay(l.end!, now) : ''
  const says = { spent: 'Used up', short: out === undefined ? '' : `Runs out ${around(out, now)}`, close: 'Nearly used up', early: 'Just getting started', fine: 'On track', open: 'Room left' }[state]
  const why = { spent: back && `It is back ${back}.`, short: out === undefined ? '' : `At this pace, ${span(l.end! - out)} before it resets ${back}.`, close: back && `But it resets first, ${back}.`, early: `Too early to tell a pace. It resets ${back}.`, fine: `At this pace it lasts until it resets ${back}.`, open: '' }[state]
  const help = state !== 'short' ? '' : offersOf(d) ? 'A shorter chat will make it last longer.' : held(d).n > 0 ? 'Start small jobs in a new chat, where a cheaper model can take them.' : 'Shorter chats use less of it.'
  return {
    state, says, why, help, ...(out === undefined ? {} : { out }),
    color: state === 'spent' || (state === 'short' && l.used >= 90) ? 'bad' : state === 'short' || state === 'close' ? 'warn' : 'ok',
    ...(isTimed ? { even: Math.max(0, Math.min(100, Math.round((100 * (now - l.start!)) / (l.end! - l.start!)))) } : {}),
    // Never a full number before it is full.
    used: l.used >= 100 ? 100 : Math.floor(l.used),
  }
}

// ---------------------------------------------------------------- the summary

/** Side by side from here; under it the ring stands over its words. */
const SIDE = 600

/** The limit that needs you most, as a ring. The mark is where an even pace would be by now. */
function limitHero(d: Data, l: BoardLimit, w: number): Drawn {
  const p = stand(d, l), side = w >= SIDE
  const D = side ? 232 : Math.min(224, w - 40), S = 24, R = (D - S) / 2, len = 2 * Math.PI * R
  const cx = side ? PAD + D / 2 : w / 2, cy = (side ? 14 : 46) + D / 2
  const at = (q: number, r: number) => { const a = (q / 100) * 2 * Math.PI - Math.PI / 2; return `${f(cx + r * Math.cos(a))},${f(cy + r * Math.sin(a))}` }
  const isFull = l.used >= 100
  // On top of the end of the ring the mark would only blur both.
  const hasMark = p.even !== undefined && !isFull && Math.abs(p.even - l.used) >= 5 && p.state !== 'early'
  const tick = hasMark ? `M${at(p.even!, R - S / 2 - 5)}L${at(p.even!, R + S / 2 + 5)}` : ''
  // The round ends stay inside the amount, so 97% does not look closed.
  const dash = isFull ? len : Math.max(0.1, (len * l.used) / 100 - S), turn = isFull ? -90 : (S / 2 / len) * 360 - 90
  const ring = `<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(R)}" fill="none" stroke="var(--track)" stroke-width="${S}"/>` + (l.used > 0 ? `<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(R)}" fill="none" stroke="var(--${p.color})" stroke-width="${S}" stroke-linecap="round" stroke-dasharray="${f(dash)} ${f(len * 2)}" transform="rotate(${turn.toFixed(2)} ${f(cx)} ${f(cy)})"/>` : '')
  let s = hasMark ? `${cut('pace', tick, 8)}<g mask="url(#pace)">${ring}</g>${mark(tick)}` : ring
  s += `<text x="${f(cx)}" y="${f(cy + 15)}" text-anchor="middle" fill="var(--ink)" font-size="64" font-weight="600" letter-spacing="-2">${p.used}<tspan font-size="34" dx="2" font-weight="500">%</tspan></text>` + text(cx, cy + 40, 'used', { c: 'soft', a: 'middle' })
  const even = hasMark ? `An even pace would be ${p.even}%` : ''
  const mid = side ? undefined : ('middle' as const), x = side ? PAD + D + 40 : w / 2, room = side ? w - x - 8 : w - 16
  // The words, one under another; written once to learn how tall they are.
  const words = (y: number) => {
    let q = y, out = ''
    const add = (gap: number, t: string, o: T, lead: number) => { if (t) { const a = para(x, q + gap, t, room, { ...o, ...(mid ? { a: mid } : {}) }, lead); out += a.svg; q = a.end } }
    if (side) { const name = fit(l.name, 15, room - 24, 600); out += text(x, q, name, { w: 600, c: 'soft' }) + chevron(x + wide(name, 15, 600) + 8, q - 5) }
    add(side ? 42 : 0, p.says, { s: side ? 32 : 26, w: 650 }, 1.17)
    add(side ? 31 : 28, p.why, { s: side ? 17 : 16, c: 'soft' }, 1.35)
    add(side ? 32 : 30, p.help, { s: side ? 17 : 16, w: 500 }, 1.35)
    if (even) { const mx = side ? x : x - (wide(even, 15) + 13) / 2; out += mark(`M${f(mx + 1.5)},${f(q + 21)}v15`) + text(mx + 13, q + 34, even, { c: 'soft' }); q += 38 }
    return { out, end: q }
  }
  let h: number
  if (side) { const tall = words(0).end + 11, y = Math.max(16, cy - tall / 2 + 11); s += words(y).out; h = Math.max(D + 30, y + tall) }
  else {
    const name = fit(l.name, 15, w - 60, 600), t = words(cy + D / 2 + 46)
    s += text(w / 2 - 7, 18, name, { w: 600, c: 'soft', a: 'middle' }) + chevron(w / 2 + wide(name, 15, 600) / 2 + 2, 13) + t.out
    h = t.end + 16
  }
  return { svg: doc(w, h, s, d.theme), h: Math.ceil(h), says: `${l.name}: ${p.used}% used. ${p.says}`, why: [p.why, p.help, even && `${even}.`].filter(Boolean).join(' ') }
}

/** Seven days, today in full ink, the usual day as a dashed line. */
function week(d: Data, x: number, y: number, w: number, H: number): string {
  const list = lastDays(d, 7), t = today(d), hasUsual = t.known >= FEW_DAYS, max = Math.max(...list.map(q => q.usd), hasUsual ? t.usual : 0, 0.01), step = w / 7, bw = Math.min(34, step - 6)
  let bars = '', names = ''
  list.forEach((q, i) => {
    const h = Math.max(3, (q.usd / max) * H), bx = x + i * step + (step - bw) / 2, isNow = i === 6
    bars += rect(bx, y + H - h, bw, h, isNow ? 'ink' : 'fill', 4)
    names += text(bx + bw / 2, y + H + 18, new Date(q.at).toLocaleDateString('en-US', { weekday: 'narrow' }), { s: 12, c: isNow ? 'ink' : 'soft', w: isNow ? 600 : 400, a: 'middle' })
  })
  return names + (hasUsual ? usualLine(bars, x, y + H - (t.usual / max) * H, w) : bars)
}
const usualLine = (bars: string, x: number, y: number, w: number): string => { const path = `M${f(x)},${f(y)}H${f(x + w)}`; return `${cut('usual', path, 4)}<g mask="url(#usual)">${bars}</g><path d="${path}" stroke="var(--soft)" stroke-width="1.5" stroke-dasharray="4 4"/>` }

/** No plan limit, as on an API key: the day's cost leads instead, or a welcome before there is any. */
function costHero(d: Data, w: number): Drawn {
  const t = today(d), side = w >= SIDE
  if (t.usd <= 0 && t.known === 0) {
    const says = 'Send a message and this page starts to fill', why = 'It will show how far your limit has come, how big your chat is, and where your usage goes.', hd = head(says, why, w)
    return { svg: doc(w, hd.end + 14, hd.svg, d.theme), h: Math.ceil(hd.end + 14), says, why }
  }
  const why = t.known >= FEW_DAYS ? `At API prices. A usual day is ${usd(t.usual)}.` : 'At API prices.'
  const b = para(PAD, 130, why, side ? w * 0.42 : w - 2 * PAD, { s: 17, c: 'soft' })
  const s = text(PAD, 30, 'Today so far', { w: 600, c: 'soft' }) + chevron(PAD + wide('Today so far', 15, 600) + 8, 25) + text(PAD - 3, 100, usd(t.usd), { s: 68, w: 600 }) + b.svg + (side ? week(d, w * 0.52, 30, w * 0.48 - PAD, 96) : week(d, PAD, b.end + 28, w - 2 * PAD, 84))
  const h = side ? 170 : b.end + 146
  return { svg: doc(w, h, s, d.theme), h: Math.ceil(h), says: `${usd(t.usd)} today`, why }
}

/** What fills the open chat, against what fits. The mark is where a chat starts to be long; yellow is what lies past it. */
function storage(c: Chat, x: number, y: number, w: number, H: number): { svg: string; end: number } {
  const free = Math.max(0, c.window - c.size), X = (n: number) => (Math.min(n, c.window) / c.window) * w, a = c.base > 0 ? Math.max(4, X(c.base)) + 2 : 0, mx = x + X(c.long)
  const hasMark = c.long < c.window * 0.98, tick = `M${f(mx)},${f(y - 5)}v${H + 10}`
  const bar = `<g clip-path="url(#bar)">${rect(x, y, w, H, 'track')}${a ? rect(x, y, a - 2, H, 'fill') : ''}${rect(x + a, y, Math.max(3, X(Math.min(c.size, c.long)) - a), H, 'ink')}${c.isLong ? rect(mx, y, X(c.size) - X(c.long), H, 'warn') : ''}</g>`
  let s = `<clipPath id="bar"><rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${H}" rx="7"/></clipPath>`
  if (hasMark) { const says = `Long from ${k(c.long)}`, isLate = mx + 9 + wide(says, 13) > x + w; s += `${cut('long', tick, 7)}<g mask="url(#long)">${bar}</g>${mark(tick)}${text(mx + (isLate ? -9 : 9), y - 9, says, { s: 13, c: 'soft', ...(isLate ? { a: 'end' } : {}) })}` }
  else s += bar
  const g = legend([...(a ? [['fill', 'Setup', k(c.base)] as const] : []), ['ink', 'Conversation', k(c.size - c.base)], ['track', free > 0 ? 'Free' : 'Full', free > 0 ? k(free) : '']], x, y + H + 28, w)
  return { svg: s + g.svg, end: g.end }
}

/** `offerH`: how tall the strip that offers to compact is, at the foot of the card; 0 where it is not offered. */
type ChatCard = Drawn & { offerH: number }
/** The open chat as a storage bar. When it is long, what to do about it is underneath; the app's own button goes beside it. */
function chatCard(d: Data, w: number): ChatCard {
  const c = chatOf(d)
  let s = text(PAD, 32, 'This chat', { w: 600, c: 'soft' }) + chevron(w - PAD - 5, 27)
  if (c.size <= 0) return { svg: doc(w, 114, panel(0, w, 114) + s + text(PAD, 66, 'Just starting', { s: 28, w: 600 }) + text(PAD, 92, 'Its size shows here after the first reply.', { c: 'soft' }), d.theme), h: 114, says: 'This chat is just starting', why: '', offerH: 0 }
  const b = storage(c, PAD, 104, w - 2 * PAD, 24)
  s += figure(PAD, 67, k(c.size), `tokens, ${c.isLong ? 'which is long' : 'a good size'}`) + b.svg
  let h = b.end + 22, offerH = 0, why = c.window > c.size ? `Room for ${k(c.window - c.size)} more.` : ''
  if (offersOf(d)) {
    why = 'Claude keeps a summary and drops the detail, so each message uses less of your limit.'
    if (d.limits.length === 0) why = why.replace('uses less of your limit', 'costs less')
    const top = b.end + 20, a = para(PAD, top + 53, why, w - 2 * PAD - 112, { s: 14, c: 'soft' })
    s += `<path d="M${PAD},${f(top)}H${f(w - PAD)}" stroke="var(--line)"/>` + text(PAD, top + 32, 'Make this chat shorter', { w: 600 }) + a.svg
    h = a.end + 20
    offerH = h - top
    why = `Make it shorter: ${why}`
  }
  return { svg: doc(w, h, panel(0, w, h) + s, d.theme), h: Math.ceil(h), says: `This chat holds ${k(c.size)} tokens, ${c.isLong ? 'which is long' : 'a good size'}`, why, offerH }
}

const hasRoutes = (d: Pick<Board, 'routes'>): boolean => held(d).total >= FEW_MESSAGES
/** The pair of cards is as tall as the fuller one needs, and short while neither has anything to show. */
const tallOf = (w: number, d: Data): number => (!hasRoutes(d) && today(d).known < FEW_DAYS ? 118 : w < 260 ? 232 : w < 340 ? 204 : 184)
const cardTop = (title: string, x: number, w: number, H: number): string => panel(0, w, H) + text(x, 32, title, { w: 600, c: 'soft' }) + chevron(w - x - 5, 27)

function modelCard(d: Data, w: number): Drawn {
  const q = held(d), x = w < 230 ? 16 : PAD, H = tallOf(w, d), bw = w - 2 * x
  let s = cardTop('Models', x, w, H)
  if (!hasRoutes(d)) return { svg: doc(w, H, s + para(x, 66, 'Shows after about ten messages.', bw, { c: 'soft' }).svg, d.theme), h: H, says: 'Models', why: 'Shows after about ten messages.' }
  const [n, after, what, by] = q.n > 0 ? ([String(q.n), `of ${q.total}`, 'messages looked right for a cheaper model', q.by] as const) : q.weak > 0 ? ([String(q.weak), `of ${q.total}`, 'messages looked too hard for the model that ran', q.weakBy] as const) : ([`All ${q.total}`, 'messages', 'ran on the model the router picked', q.stay] as const)
  const a = para(x, 90, what, bw, { c: 'soft' }), y = Math.max(a.end + 22, w < 260 ? 0 : H - 78)
  s += figure(x, 67, n, after) + a.svg + `<clipPath id="split"><rect x="${x}" y="${f(y)}" width="${f(bw)}" height="20" rx="6"/></clipPath><g clip-path="url(#split)">${rect(x, y, bw, 20, 'track')}`
  let at = x
  for (const i of by) { const iw = (i.n / q.total) * bw; s += rect(at, y, iw - 2, 20, i.t); at += iw }
  s += '</g>' + legend(by.map(i => [i.t, NAME[i.t], String(i.n)] as const), x, y + 46, bw + 8).svg
  return { svg: doc(w, H, s, d.theme), h: H, says: `${n} ${after} ${what}`, why: '' }
}

function usageCard(d: Data, w: number): Drawn {
  const t = today(d), x = w < 230 ? 16 : PAD, H = tallOf(w, d), s = cardTop('Usage today', x, w, H)
  if (t.known < FEW_DAYS) return { svg: doc(w, H, s + para(x, 66, 'Compares your days once there are a few.', w - 2 * x, { c: 'soft' }).svg, d.theme), h: H, says: 'Usage today', why: 'Compares your days once there are a few.' }
  const [n, after] = t.times >= 1.15 ? [`${f(t.times)}×`, w < 260 ? 'a usual day' : 'a usual day already'] : t.times > 0.85 ? ['About', 'a usual day'] : [`${pct(t.usd, t.usual)}%`, 'of a usual day']
  return { svg: doc(w, H, s + figure(x, 67, n, after) + week(d, x, 88, w - 2 * x, H - 130), d.theme), h: H, says: `Usage today: ${n} ${after}`, why: '' }
}

/** `chat.offerH` tells where the app's Compact button goes. No `usage` where the day's cost already leads. */
export type Home = { hero: Drawn & { to: Detail }; chat: ChatCard; models: Drawn; usage?: Drawn; half: number }
const dataOf = (b: Board, o: Options): Data => ({ ...b, longAt: o.longAt, theme: o.theme ?? 'auto' })

export function drawHome(board: Board, o: Options): Home {
  const d = dataOf(board, o), w = o.width, l = ranked(d)[0]
  // Side by side while there is room for their words.
  const half = l && w >= 390 ? Math.floor((w - 10) / 2) : w
  return { hero: l ? { ...limitHero(d, l, w), to: 'limit' } : { ...costHero(d, w), to: 'week' }, chat: chatCard(d, w), models: modelCard(d, half), ...(l ? { usage: usageCard(d, half) } : {}), half }
}

/** The summary in words. */
export function findings(board: Board, longAt: number): Finding[] {
  const { hero, chat, models, usage } = drawHome(board, { width: 700, longAt })
  const d = dataOf(board, { width: 700, longAt }), others = ranked(d).slice(1).map(l => `${l.name}: ${Math.floor(l.used)}% used.`).join(' ')
  return [{ says: hero.says, why: [hero.why, others].filter(Boolean).join(' ') }, chat, ...(hasRoutes(d) ? [models] : []), ...(usage && today(d).known >= FEW_DAYS ? [usage] : [])].map(({ says, why }) => ({ says, why }))
}

// ---------------------------------------------------------------- the pages behind it

const pageOf = (d: Data, w: number, body: string, h: number, says: string, why = ''): Drawn => ({ svg: doc(w, h + 2, body, d.theme), h: Math.ceil(h + 2), says, why })

function limitPage(d: Data, w: number): Drawn {
  const [l, ...rest] = ranked(d)
  if (!l) return usagePage(d, w, 'week')
  const p = stand(d, l), why = [p.why, p.help].filter(Boolean).join(' '), hd = head(p.says, why, w), isTimed = l.start !== undefined && l.end !== undefined
  const list: Row[] = [{ name: 'Used', value: `${p.used}%` }, ...(isTimed ? [{ name: 'Even pace by now', value: `${p.even}%` }, { name: 'Resets', value: `${short(l.end!)}, ${clock(l.end!)}` }] : []), ...rest.map(o => ({ name: o.name, value: `${Math.floor(o.used)}% used` }))]
  if (!isTimed) { const r = rows(list, hd.end + 28, w); return pageOf(d, w, hd.svg + r.svg, r.end, `${l.name}: ${p.says}`, why) }
  const start = l.start!, stop = l.end!, now = d.at, isDays = stop - start > 2 * DAY
  const top = hd.end + 28, H = 280, x0 = PAD, x1 = w - PAD, y0 = top + 44, y1 = top + H - 40
  const X = (t: number) => x0 + ((t - start) / (stop - start)) * (x1 - x0), Y = (n: number) => y1 - (Math.min(100, n) / 100) * (y1 - y0)
  let s = hd.svg + panel(top, w, H) + `<path d="M${f(x0)},${f(y0)}H${f(x1)}M${f(x0)},${f(y1)}H${f(x1)}" stroke="var(--line)"/>` + text(x0, y0 - 9, '100%', { s: 13, c: 'soft' })
  s += `<path d="M${f(x0)},${f(y1)}L${f(x1)},${f(y0)}" stroke="var(--fill)" stroke-width="1.5" stroke-dasharray="4 4"/>`
  if (X(now) < x0 + (x1 - x0) * 0.6) s += text(x1, Y(72), 'Even pace', { s: 13, c: 'soft', a: 'end' })
  // Names in the middle of their own day, or hour.
  const next = (t: number) => { const q = new Date(t); return isDays ? new Date(q.getFullYear(), q.getMonth(), q.getDate() + 1).getTime() : new Date(q.getFullYear(), q.getMonth(), q.getDate(), q.getHours() + 1).getTime() }
  for (let t = start; t < stop; ) {
    const to = Math.min(next(t), stop), q = new Date(t), isNow = now >= t && now < to
    if (X(to) - X(t) > (isDays ? 28 : 44)) s += text((X(t) + X(to)) / 2, y1 + 22, isDays ? q.toLocaleDateString('en-US', { weekday: 'short' }) : q.toLocaleTimeString('en-US', { hour: 'numeric' }).toLowerCase(), { s: 13, c: isNow ? 'ink' : 'soft', w: isNow ? 600 : 400, a: 'middle' })
    t = to
  }
  // The way so far. What the router did not watch is dotted, like what is still ahead.
  const pts: [number, number][] = [...l.curve.filter(q => q[0] >= start && q[0] < now), [now, l.used]], at = (q: [number, number]) => `${f(X(q[0]))},${f(Y(q[1]))}`
  const dots = (a: string, b: string) => `<path d="M${a}L${b}" stroke="var(--${p.color})" stroke-width="3.5" stroke-dasharray="0.1 7" stroke-linecap="round" fill="none"/>`
  const zero = `${f(x0)},${f(y1)}`, isLate = pts[0]![0] - start > (stop - start) * 0.03, isShort = X(now) - X(pts[0]![0]) < 18
  if (isLate) s += dots(zero, at(isShort ? pts.at(-1)! : pts[0]!))
  if (!isLate || !isShort) s += `<path d="M${isLate ? '' : `${zero}L`}${pts.map(at).join('L')}" stroke="var(--${p.color})" stroke-width="4" stroke-linejoin="round" stroke-linecap="round" fill="none"/>`
  if (p.out !== undefined) {
    const flips = X(p.out) + 80 > x1
    s += dots(at([now, l.used]), `${f(X(p.out))},${f(y0)}`) + `<circle cx="${f(X(p.out))}" cy="${f(y0)}" r="6" fill="var(--${p.color})"/>` + text(X(p.out) + (flips ? 0 : 13), flips ? y0 - 12 : y0 + 19, 'Runs out', { s: 14, w: 600, ...(flips ? { a: 'end' } : {}) })
  }
  const isRight = X(now) + 60 > x1
  s += `<circle cx="${f(X(now))}" cy="${f(Y(l.used))}" r="7.5" fill="var(--${p.color})"/><circle cx="${f(X(now))}" cy="${f(Y(l.used))}" r="3" fill="var(--ink)"/>` + text(X(now) + (isRight ? -15 : 15), Y(l.used) + (l.used > 86 ? 24 : 5), 'Now', { s: 14, w: 600, ...(isRight ? { a: 'end' } : {}) })
  const c = caption(isLate && p.out !== undefined ? 'Dots are estimates: before the router took its first reading, and ahead at this pace.' : isLate ? 'Dots are an estimate from before the router took its first reading.' : p.out !== undefined ? 'Dots are an estimate, if this pace holds.' : '', top + H + 22, w)
  const r = rows(list, c.end + 24, w)
  return pageOf(d, w, s + c.svg + r.svg, r.end, `${l.name}: ${p.says}`, why)
}

function chatPage(d: Data, w: number): Drawn {
  const c = chatOf(d), list = d.chat
  if (c.size <= 0) { const hd = head('This chat is just starting', 'Its size shows here after the first reply.', w); return pageOf(d, w, hd.svg, hd.end + 8, 'This chat is just starting') }
  const steps = list.length ? list.reduce((a, m) => a + m.calls, 0) / list.length : 0, says = c.isLong ? 'This chat is long' : 'This chat is a good size'
  const why = `Claude re-reads the whole chat each time it acts${steps >= 1.5 ? `, about ${Math.round(steps)} times a message here` : ''}. ${offersOf(d) ? `Compacting now would cut that by ${share(saving(d))} over your next ${AHEAD} messages.` : `The longer it is, the ${d.limits.length ? 'faster your limit goes' : 'more each message costs'}.`}`
  const hd = head(says, why, w), top = hd.end + 28, b = storage(c, PAD, top + 82, w - 2 * PAD, 24)
  let s = hd.svg + panel(top, w, b.end + 22 - top) + figure(PAD, top + 42, k(c.size), `of ${k(c.window)} tokens`, 24) + b.svg, y = b.end + 60
  if (list.length > 2) {
    s += label('Message by message', y)
    const t0 = y + 14, H = 232, bw = w - 2 * PAD - 44, base = t0 + H - 34, tall = H - 96, shown = list.slice(-Math.floor(bw / 6)), step = Math.min(30, bw / shown.length), gap = step > 9 ? 3 : 1.5, max = Math.max(...shown.map(m => m.ctx), 100_000)
    const Y = (n: number) => base - (n / max) * tall, longOf = (t: ModelTier) => longFrom(t, d.longAt > 0 ? d.longAt : undefined), grid = max > 600_000 ? 300_000 : max > 250_000 ? 100_000 : 50_000
    s += panel(t0, w, H)
    for (let n = grid; n <= max * 1.02; n += grid) s += `<path d="M${PAD},${f(Y(n))}H${f(PAD + bw)}" stroke="var(--line)"/>` + text(w - PAD, Y(n) + 4, k(n), { s: 13, c: 'soft', a: 'end' })
    s += '<g class="sky">' + shown.map((m, i) => {
      const x = PAD + i * step, h = Math.max(3, base - Y(m.ctx)), long = longOf(m.tier), isLong = m.ctx >= long, r = Math.min(3, step / 4), cls = ' class="m"'
      return `<g class="b"><rect x="${f(x)}" y="${f(t0)}" width="${f(step)}" height="${f(H - 34)}" fill="transparent"/>${isLong ? capped(x + gap / 2, base - h, step - gap, Y(long) - base + h, r, 'warn') + rect(x + gap / 2, Y(long) + 1, step - gap, base - Y(long) - 1, 'ink', 0, cls) : rect(x + gap / 2, base - h, step - gap, h, 'ink', r, cls)}${text(PAD, t0 + 32, `Message ${list.length - shown.length + i + 1}: ${k(m.ctx)} tokens on ${NAME[m.tier]}`, { s: 14, w: 600 })}</g>`
    }).join('') + text(PAD, t0 + 32, 'How big the chat was at each message', { s: 14, c: 'soft', cls: 'd' }) + '</g>'
    // Each compaction has its mark; one too close to the next goes without its name.
    let free = Infinity
    for (let i = shown.length - 1; i > 0; i--) {
      if (shown[i]!.after === undefined) continue
      const x = PAD + i * step + step / 2
      s += `<path d="M${f(x)},${f(base + 4)}l3.5,5h-7Z" fill="var(--fill)"/>`
      if (free - x > 80) { s += text(Math.max(PAD + 34, Math.min(x, w - PAD - 34)), base + 22, 'Compacted', { s: 13, c: 'soft', a: 'middle' }); free = x }
    }
    y = t0 + H + 38
  }
  s += label('What fills it', y)
  const r = rows([{ name: 'Conversation', value: k(c.size - c.base), note: 'What you and Claude wrote, and the files it read' }, ...c.setup.map((i, n) => ({ name: i.name, value: k(i.tokens), ...(n === 0 ? { note: 'Setup, loaded before you type' } : {}) }))], y + 14, w)
  const idle = (d.setup?.unused ?? []).slice(0, 3), note = caption(idle.length ? `Not used in weeks: ${idle.map(u => `${u.name} (${k(u.tokens)})`).join(', ')}. Turn off what you don't need.` : '', r.end + 22, w)
  return pageOf(d, w, s + r.svg + note.svg, idle.length ? note.end + 8 : r.end, says, why)
}

function modelsPage(d: Data, w: number): Drawn {
  const q = held(d), known = d.models.filter(m => m.replies >= FEW_REPLIES).sort((a, b) => b.replies - a.replies)
  const says = !hasRoutes(d) ? 'Models show here after about ten messages' : q.n > 0 ? `${messages(q.n)} looked right for a cheaper model` : q.weak > 0 ? `${messages(q.weak)} looked too hard for the model that ran` : 'Every message ran on the model the router picked'
  const you = q.n - q.size, saves = 'switching in the middle of a long chat saves too little. In a new chat the router can use the cheaper model from the start.'
  const why = !hasRoutes(d) ? '' : q.n > 0 ? (q.size === 0 ? 'You chose the bigger model for these.' : you === 0 ? `They stayed ${q.on} because ${saves}` : `You chose the bigger model for ${you}. The other ${q.size} stayed ${q.on} because ${saves}`) : q.weak > 0 ? 'You chose the model for these.' : 'None were held back by the size of a chat.'
  const hd = head(says, why, w)
  let s = hd.svg, y = hd.end + 44, end = hd.end + 8
  const add = (name: string, of: { t: ModelTier; n: number }[]) => { if (of.length === 0) return; const r = rows(of.map(i => ({ name: NAME[i.t], value: messages(i.n), c: i.t, part: i.n / q.total })), y + 14, w); s += label(name, y) + r.svg; end = r.end; y = r.end + 38 }
  if (hasRoutes(d)) {
    add('Looked right for', [...q.by].reverse())
    add('Needed a stronger model', [...q.weakBy].reverse())
    add('Ran on the model the router picked', [...q.stay].sort((a, b) => b.n - a.n))
    const c = caption(`${q.total} messages${d.since === undefined ? '' : ` since ${short(d.since)}`}. The router judges each one before it runs, so this is its best guess.`, end + 22, w)
    s += c.svg; end = c.end + 8; y = c.end + 38
  }
  if (known.length > 0) {
    const r = rows(known.map(m => ({ name: NAME[m.tier], value: `${pct(m.pushed, m.replies)}%`, c: m.tier })), y + 14, w)
    const c = caption(`Out of ${known.map(m => m.replies.toLocaleString('en-US')).join(' and ')} replies, as read from your next message. That reading can be wrong.`, r.end + 22, w)
    s += label('Replies you pushed back on', y) + r.svg + c.svg; end = c.end + 8
  }
  return pageOf(d, w, s, end, says, why)
}

/** What the usage pages open with; the app's Week and Month buttons go under it. */
export function drawUsageHead(board: Board, o: Options): Drawn {
  const d = dataOf(board, o), t = today(d), q = lastDays(d, 1)[0]!
  const says = t.known < FEW_DAYS ? 'Your first days with the router' : t.times >= 1.15 ? `Today is already ${f(t.times)} times a usual day` : t.times > 0.85 ? 'Today is a usual day' : 'Today is a light day so far'
  const why = q.usd > 0 ? `${pct(q.reread, q.usd)}% of today went on Claude re-reading its chats, ${pct(q.reply, q.usd)}% on writing its replies.` : ''
  const hd = head(says, why, o.width)
  return pageOf(d, o.width, hd.svg, hd.end + 8, says, why)
}

function usagePage(d: Data, w: number, of: 'week' | 'month'): Drawn {
  const all = lastDays(d, of === 'week' ? 7 : 30), from = Math.max(0, of === 'week' ? 0 : Math.min(23, all.findIndex(q => q.usd > 0))), list = all.slice(from), n = list.length, isWeek = n <= 7
  const t = today(d), sum = (key: 'usd' | 'reread' | 'fresh' | 'reply') => list.reduce((a, q) => a + q[key], 0), total = sum('usd'), hasUsual = t.known >= FEW_DAYS
  const H = 286, bw = w - 2 * PAD, base = H - 40, tall = H - 122, max = Math.max(...list.map(q => q.usd), hasUsual ? t.usual : 0, 0.01), step = bw / n, gap = isWeek ? 10 : step > 9 ? 4 : 2
  const Y = (v: number) => base - (v / max) * tall, says = isWeek ? 'Last 7 days' : `Last ${n} days`
  let names = '', bars = ''
  list.forEach((q, i) => {
    const x = PAD + i * step, h = Math.max(3, base - Y(q.usd)), isNow = i === n - 1
    bars += `<g class="b"><rect x="${f(x)}" y="0" width="${f(step)}" height="${H - 34}" fill="transparent"/>${rect(x + gap / 2, base - h, step - gap, h, isNow ? 'ink' : 'fill', isWeek ? 6 : Math.min(3, step / 4), ' class="m"')}${text(PAD, 34, isNow ? 'Today' : short(q.at), { s: 14, c: 'soft', w: 600 })}${text(PAD, 62, usd(q.usd), { s: 26, w: 600 })}</g>`
    if (isWeek || i % 7 === (n - 1) % 7) names += text(isWeek ? x + step / 2 : Math.max(PAD + 17, Math.min(x + step / 2, w - PAD - 19)), base + 22, new Date(q.at).toLocaleDateString('en-US', isWeek ? { weekday: 'short' } : { day: 'numeric', month: 'short' }), { s: 13, c: isNow ? 'ink' : 'soft', w: isNow ? 600 : 400, a: 'middle' })
  })
  bars = `<g class="sky">${bars}<g class="d">${text(PAD, 34, says, { s: 14, c: 'soft', w: 600 })}${text(PAD, 62, usd(total), { s: 26, w: 600 })}</g></g>`
  let s = panel(0, w, H) + names
  // The line lets the pointer through to the days under it.
  if (hasUsual) { const path = `M${f(PAD)},${f(Y(t.usual))}H${f(PAD + bw)}`; s += `${cut('usual', path, 4)}<g mask="url(#usual)">${bars}</g><path d="${path}" stroke="var(--soft)" stroke-width="1.5" stroke-dasharray="4 4" pointer-events="none"/>` + text(w - PAD, 34, `Usual day ${usd(t.usual)}`, { s: 14, c: 'soft', a: 'end' }) }
  else s += bars
  const c = caption(`What this would cost at API prices, helper agents included.${d.limits.length > 0 ? ' Your plan does not bill you this.' : ''}`, H + 22, w)
  if (total <= 0) return pageOf(d, w, s + c.svg, c.end + 8, says)
  const parts = [['Re-reading chats', sum('reread')], ['New files and results', sum('fresh')], ["Claude's replies", sum('reply')]] as const, y = c.end + 38
  const r = rows(parts.map(([name, v]) => ({ name, value: `${pct(v, total)}%`, part: v / total })), y + 14, w)
  return pageOf(d, w, s + c.svg + label('Where it goes', y) + r.svg, r.end, `${says}: ${usd(total)} at API prices`, parts.map(([name, v]) => `${name} ${pct(v, total)}%.`).join(' '))
}

export function drawDetail(board: Board, page: Detail, o: Options): Drawn {
  const d = dataOf(board, o), w = o.width
  return page === 'limit' ? limitPage(d, w) : page === 'chat' ? chatPage(d, w) : page === 'models' ? modelsPage(d, w) : usagePage(d, w, page)
}
/** Whether the pages offer to compact the open chat. */
export const offers = (board: Board, longAt: number): boolean => offersOf(dataOf(board, { width: 700, longAt }))
