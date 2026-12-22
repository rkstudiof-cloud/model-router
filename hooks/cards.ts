// The dashboard's cards: each a drawing of its own, `w` wide in CSS pixels.
import type { Board, ModelTier } from '../types'
import { FONT, LIGHT, MOODS, NAMES, SOFT, ambient, esc, f, neon, paints, personaOf, ribbons, stopLabels, text } from './art'
import type { Mood } from './art'
import { inTime } from './limits'
import { headlines } from './poster'
import type { Results } from './poster'
import { COMPACTED, MIN_JUDGED, chatCost, kTokens, money, wilson } from './route'

const PAD = 24
const GOOD = '#22E0C4'
const WATCH = '#FFB224'
const TIGHT = '#FF5C7A'

type Card = { svg: string; alt: string }

function card(mood: Mood, w: number, h: number, body: string, light = 0.42): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${f(w)} ${f(h)}" font-family="${esc(FONT)}">${paints(0, w, 0.5)}${ambient(mood, w, h, 20, light)}<rect x=".75" y=".75" width="${f(w - 1.5)}" height="${f(h - 1.5)}" rx="19.5" fill="none" stroke="url(#rim)" stroke-width="1.5" opacity=".6"/>${body}</svg>`
}

const title = (s: string): string => text(PAD, 38, 16, s, { fill: SOFT })

/** The first thing on the page: the figure, the kind of router you are, and your calls on their way. */
export function mastheadCard(r: Results, now: number, mood: Mood, w: number): Card {
  const h = headlines(r, now)[0]!
  const who = personaOf(r.steps)
  const isWide = w >= 700
  const tall = isWide ? 400 : 430
  const size = isWide ? 21 : 18
  const big = neon(h.figure, PAD - 4, 26, isWide ? 150 : 118, isWide ? w * 0.46 : w - 2 * PAD, MOODS[mood].ground)
  const under = 26 + big.h
  const x1 = w - (isWide ? 190 : 150)
  const top = under + (isWide ? 44 : 100)
  const way = ribbons(r.steps, { x0: -30, x1, y: top, h: tall - top - 22 }, { strands: 60, line: 0.75, moving: true, least: 30 })
  const type = isWide
    ? text(w - PAD, 78, 40, who.name, { weight: 800, end: true }) + text(w - PAD, 106, 15, who.line, { fill: '#CBD5EF', weight: 500, end: true })
    : text(PAD, under + 60, 28, who.name, { weight: 800 }) + text(PAD, under + 82, 14, who.line, { fill: '#CBD5EF', weight: 500 })
  return {
    svg: card(mood, w, tall, `${way.svg}${big.svg}${text(PAD, under + 24, 18, esc(h.says))}${type}${stopLabels(way.stops, x1, size)}`, 1),
    alt: `${h.figure} ${h.says}. Your router type is ${who.name}. ${way.stops.map(s => `${NAMES[s.tier]} ${Math.round(s.share * 100)}%`).join(', ')} of calls.`,
  }
}

/** Before there is anything to show. */
export function welcomeCard(mood: Mood, w: number): Card {
  const way = ribbons({ haiku: 1, sonnet: 1, opus: 1 }, { x0: -30, x1: w + 30, y: 96, h: 130 }, { strands: 48, line: 0.7, moving: true, least: 20 })
  return {
    svg: card(mood, w, 250, `${way.svg}${text(PAD, 52, w >= 520 ? 28 : 23, 'Your numbers start here', { weight: 800 })}${text(PAD, 78, 15, 'Send a message, and this fills in as Claude works.', { fill: '#CBD5EF', weight: 500 })}`, 1),
    alt: 'Your numbers start here. Send a message, and this fills in as Claude works.',
  }
}

/** What the open chat costs, and where it stands on the way to the size worth compacting. */
export function chatCard(tokens: number, model: string, limit: number, mood: Mood, w: number): Card {
  const cost = chatCost(model, tokens).turn
  const after = chatCost(model, COMPACTED).turn
  const end = Math.max(limit > 0 ? limit * 1.5 : 450_000, tokens * 1.08)
  const x = (n: number) => PAD + (n / end) * (w - 2 * PAD)
  const isLong = limit > 0 && tokens >= limit
  const color = isLong ? WATCH : GOOD
  const shown = tokens > 0
  return {
    svg: card(
      mood,
      w,
      206,
      `${title('This chat')}${text(PAD, 92, 44, shown ? money(cost) : '$0', { weight: 800 })}${text(PAD, 116, 14, shown ? 'to re-read on every message' : 'until the first reply', { fill: SOFT, weight: 500 })}
<rect x="${PAD}" y="146" width="${f(w - 2 * PAD)}" height="10" rx="5" fill="#fff" opacity=".12"/><rect x="${PAD}" y="146" width="${f(Math.max(10, x(tokens) - PAD))}" height="10" rx="5" fill="${color}"/><rect x="${PAD}" y="146" width="${f(Math.max(10, x(tokens) - PAD))}" height="10" rx="5" fill="${color}" filter="url(#soft)" opacity=".7"/>
${limit > 0 ? `<path d="M${f(x(limit))},139 V163" stroke="#fff" stroke-width="2" opacity=".75"/>` : ''}${text(PAD, 184, 13, `${kTokens(tokens)} tokens`, { weight: 600 })}${text(w - PAD, 184, 13, isLong ? `about ${money(after)} once compacted` : limit > 0 ? `long at ${kTokens(limit)}` : '', { fill: SOFT, weight: 500, end: true })}`,
    ),
    alt: `This chat holds ${kTokens(tokens)} tokens and costs about ${money(cost)} to re-read on every message.`,
  }
}

/** A ring for each plan limit. The notch is where steady use would be by now: a ring past its notch is running ahead. */
export function limitsCard(limits: Board['limits'], now: number, mood: Mood, w: number): Card {
  const LENGTH: Record<string, number> = { five_hour: 5 * 3_600_000, seven_day: 7 * 86_400_000 }
  const row = 96
  const R = 32
  const body = limits.map((l, i) => {
    const cy = 60 + row * i + row / 2
    const cx = PAD + R + 4
    const color = l.level === 'tight' ? TIGHT : l.level === 'watch' ? WATCH : GOOD
    const round = 2 * Math.PI * R
    const arc = (Math.min(100, Math.max(1.5, l.used)) / 100) * round
    const ring = (extra: string) => `<circle cx="${cx}" cy="${f(cy)}" r="${R}" fill="none" stroke="${color}" stroke-width="9" stroke-linecap="round" stroke-dasharray="${f(arc)} ${f(round)}" transform="rotate(-90 ${cx} ${f(cy)})"${extra}/>`
    const length = LENGTH[l.kind]
    const gone = length !== undefined && l.resetsAt !== undefined ? 1 - (l.resetsAt - now) / length : undefined
    const a = gone === undefined ? 0 : gone * 2 * Math.PI - Math.PI / 2
    const notch = gone === undefined ? '' : `<path d="M${f(cx + Math.cos(a) * (R - 8))},${f(cy + Math.sin(a) * (R - 8))} L${f(cx + Math.cos(a) * (R + 8))},${f(cy + Math.sin(a) * (R + 8))}" stroke="#fff" stroke-width="2.5" stroke-linecap="round"/>`
    const tx = cx + R + 26
    const says = l.runsOutAt !== undefined ? `Gone ${inTime(l.runsOutAt - now)} at this pace` : l.level === 'tight' ? 'Nearly used up' : 'On track'
    const mark = l.level === 'ok' ? '' : `<circle cx="${f(tx + 5)}" cy="${f(cy + 14)}" r="4.5" fill="${color}"/>`
    return `<circle cx="${cx}" cy="${f(cy)}" r="${R}" fill="none" stroke="#fff" stroke-width="9" opacity=".12"/>${ring(' filter="url(#soft)" opacity=".7"')}${ring('')}${notch}${text(cx, cy + 6, 17, `${Math.round(l.used)}%`, { weight: 700 }).replace('<text', '<text text-anchor="middle"')}${text(tx, cy - 6, 16, esc(l.name.charAt(0).toUpperCase() + l.name.slice(1)))}${mark}${text(tx + (mark ? 16 : 0), cy + 19, 14, says, { fill: '#E3E9FA', weight: 500 })}${l.resetsAt === undefined ? '' : text(w - PAD, cy - 6, 13, `resets ${inTime(l.resetsAt - now)}`, { fill: SOFT, weight: 500, end: true })}`
  })
  return {
    svg: card(mood, w, 66 + row * limits.length + 10, title('Plan limits') + body.join('')),
    alt: limits.map(l => `${Math.round(l.used)}% of your ${l.name} used${l.runsOutAt !== undefined ? `, gone ${inTime(l.runsOutAt - now)} at this pace` : ''}${l.resetsAt !== undefined ? `, resets ${inTime(l.resetsAt - now)}` : ''}`).join('. '),
  }
}

const dayName = (date: string): string => new Date(`${date}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })

/** Estimated cost a day, up to 30 days; a day says its figure under the pointer. */
export function daysCard(days: readonly { date: string; usd: number; saved: number }[], mood: Mood, w: number): Card {
  const list = days.slice(-30)
  const top = Math.max(0.01, ...list.map(d => d.usd))
  const total = list.reduce((n, d) => n + d.usd, 0)
  const base = 184
  const slot = Math.min(44, (w - 2 * PAD) / list.length)
  const bw = Math.max(4, Math.min(22, slot * 0.62))
  const bars = list.map((d, i) => {
    const h = d.usd <= 0 ? 2 : Math.max(4, (d.usd / top) * 92)
    const x = PAD + i * slot
    const tip = Math.min(w - PAD - 62, Math.max(PAD + 62, x + bw / 2))
    return `<g class="d"><rect x="${f(x - (slot - bw) / 2)}" y="60" width="${f(slot)}" height="${base - 60}" fill="#fff" opacity="0"/><rect class="b" x="${f(x)}" y="${f(base - h)}" width="${f(bw)}" height="${f(h)}" rx="${f(Math.min(bw / 2, h / 2, 6))}" fill="url(#bar)"/><g class="t"><rect x="${f(tip - 62)}" y="50" width="124" height="28" rx="8" fill="#fff"/>${text(tip, 69, 13, `${dayName(d.date)}: $${d.usd.toFixed(2)}`, { fill: '#0B1226' }).replace('<text', '<text text-anchor="middle"')}</g></g>`
  })
  return {
    svg: card(
      mood,
      w,
      220,
      `<style>.t{opacity:0;transition:opacity .12s}.d:hover .t{opacity:1}.d:hover .b{filter:brightness(1.35)}</style>${title('Estimated cost a day')}${text(w - PAD, 38, 16, `${money(total)} in ${list.length} days`, { end: true })}${bars.join('')}${text(PAD, 206, 13, dayName(list[0]!.date), { fill: SOFT, weight: 500 })}${text(w - PAD, 206, 13, dayName(list.at(-1)!.date), { fill: SOFT, weight: 500, end: true })}`,
    ),
    alt: `Estimated cost a day: ${list.map(d => `${dayName(d.date)} $${d.usd.toFixed(2)}`).join(', ')}`,
  }
}

/** How often you corrected each model: the rate as a point, and as a line the range it could be by chance. */
export function modelsCard(models: Board['models'], mood: Mood, w: number): Card {
  const row = 58
  const x0 = PAD + 74
  const x1 = w - PAD - 96
  const x = (p: number) => x0 + (Math.min(100, p) / 100) * (x1 - x0)
  const rows = models.map((m, i) => {
    const y = 74 + i * row + row / 2 - 8
    const color = LIGHT[m.tier as ModelTier]
    const rate = m.judged ? (100 * m.corrected) / m.judged : 0
    const [lo, hi] = wilson(m.corrected, m.judged)
    const faint = m.judged < MIN_JUDGED
    const plot = m.judged === 0 ? text(x0, y + 5, 13, 'no judged replies yet', { fill: SOFT, weight: 500 }) : `<path d="M${f(x(0))},${f(y)} H${f(x(100))}" stroke="#fff" stroke-width="1.5" opacity=".14"/><path d="M${f(x(lo))},${f(y)} H${f(x(hi))}" stroke="${color}" stroke-width="7" stroke-linecap="round" opacity="${faint ? 0.25 : 0.45}"/><circle cx="${f(x(rate))}" cy="${f(y)}" r="7" fill="${color}" stroke="#fff" stroke-width="2"${faint ? ' opacity=".6"' : ''}/>`
    const checks = m.passed + m.failed
    const under = [m.judged ? `${m.judged} replies${faint ? ', too few to trust' : ''}` : '', checks ? `${m.passed} of ${checks} test runs passed` : ''].filter(Boolean).join('; ')
    return `${text(PAD, y + 5, 15, NAMES[m.tier as ModelTier])}${plot}${m.judged ? text(w - PAD, y + 6, 17, `${Math.round(rate)}%`, { weight: 700, end: true }) : ''}${text(x0, y + 26, 12, under, { fill: SOFT, weight: 500 })}`
  })
  return {
    svg: card(mood, w, 84 + row * models.length + 4, `${title('How often you corrected each model')}${rows.join('')}`),
    alt: models.map(m => `${NAMES[m.tier as ModelTier]}: ${m.judged ? `corrected on ${Math.round((100 * m.corrected) / m.judged)}% of ${m.judged} judged replies` : 'no judged replies'}${m.passed + m.failed ? `, ${m.passed} of ${m.passed + m.failed} test runs passed` : ''}`).join('. '),
  }
}

const SLICES = ['#9DB8FF', '#6E8FE8', '#4B6BC4', '#3A5299', '#2E4177']

/** What loads into every chat before a word is typed: one bar, the largest parts named. */
export function setupCard(setup: NonNullable<Board['setup']>, mood: Mood, w: number): Card {
  const big = setup.items.slice(0, 4)
  const rest = setup.items.slice(4).reduce((n, i) => n + i.tokens, 0)
  const parts = [...big, ...(rest > 0 ? [{ name: 'Everything else', tokens: rest } as (typeof big)[number]] : [])]
  let x = PAD
  const span = w - 2 * PAD - 2 * (parts.length - 1)
  const bar = parts.map((p, i) => {
    const width = Math.max(3, (p.tokens / setup.base) * span)
    const out = `<rect x="${f(x)}" y="104" width="${f(width)}" height="16" rx="4" fill="${SLICES[i]}"/>`
    x += width + 2
    return out
  })
  const list = parts.map((p, i) => {
    const y = 148 + i * 25
    return `<rect x="${PAD}" y="${y - 10}" width="11" height="11" rx="3" fill="${SLICES[i]}"/>${text(PAD + 20, y, 14, esc(p.name), { weight: 500 })}${p.note && w >= 460 ? text(w - PAD - 66, y, 12, esc(p.note.length > 44 ? `${p.note.slice(0, 43)}…` : p.note), { fill: SOFT, weight: 500, end: true }) : ''}${text(w - PAD, y, 14, kTokens(p.tokens), { end: true })}`
  })
  return {
    svg: card(mood, w, 138 + parts.length * 25 + 8, `${title('Loaded into every chat before you type')}${text(PAD, 82, 32, kTokens(setup.base), { weight: 800 })}${text(PAD + 26 + kTokens(setup.base).length * 18, 82, 14, 'tokens, re-read on every call', { fill: SOFT, weight: 500 })}${bar.join('')}${list.join('')}`),
    alt: `About ${kTokens(setup.base)} tokens load into every chat: ${parts.map(p => `${p.name} ${kTokens(p.tokens)}`).join(', ')}`,
  }
}
