// The dashboard as two drawings: what was read in, SVG and the same findings in words out.
import type { Board, BoardLimit, ChatMessage, ModelTier, Route } from '../types'
import { DARK, DIN, LIGHT, NAME, TIERS, UI, about, esc, f, figure, k, pct, text, usd, wrap } from './sign'
import type { TextStyle } from './sign'
import { compactCost, dayKey, longFrom, priceOf } from './route'

const HOUR = 3_600_000
const DAY = 24 * HOUR

type Part = { svg: string; h: number; says: string; why: string }
type Draw = (x: number, y: number, w: number) => Part
type Data = Board & { longAt: number }

const lines = (x: number, y: number, s: string, size: number, width: number, o: TextStyle = {}, lead = 1.32): { svg: string; h: number } => {
  const all = wrap(s, size, width, o.din)
  return { svg: all.map((l, i) => text(x, y + i * size * lead, l, { size, ...o })).join(''), h: all.length * size * lead }
}

/** A finding and what is behind it: every section opens with one. */
const heading = (x: number, y: number, w: number, says: string, why: string): Part => {
  const a = lines(x, y + 24, says, 27, w, { din: true, weight: 700 }, 1.16)
  const b = lines(x, y + a.h + 24, why, 14.5, w, { fill: 'var(--soft)' }, 1.45)
  return { svg: a.svg + b.svg, h: a.h + b.h + 8, says, why }
}

const when = (t: number, now: number): string => {
  const d = new Date(Math.round(t / HOUR) * HOUR), hour = d.toLocaleTimeString('en-US', { hour: 'numeric' }).toLowerCase()
  const midnight = (x: number) => new Date(x).setHours(0, 0, 0, 0)
  const away = Math.round((midnight(d.getTime()) - midnight(now)) / DAY)
  const at = hour === '12 pm' ? 'noon' : hour === '12 am' ? 'midnight' : hour
  return `${away === 0 ? 'today' : away === 1 ? 'tomorrow' : d.toLocaleDateString('en-US', { weekday: 'long' })} around ${at}`
}

// ---------------------------------------------------------------- where the plan stands

type Level = 'clear' | 'slow' | 'stop'
type State = 'spent' | 'short' | 'close' | 'fine' | 'early'

/** Whether a limit lasts until it resets. `runsOutAt` is the pace's own answer; early in a window there is none. */
export function outlook(l: BoardLimit, now: number): { state: State; level: Level; out?: number } {
  if (l.used >= 100) return { state: 'spent', level: 'stop' }
  const all = l.start !== undefined && l.end !== undefined ? l.end - l.start : 0
  if (l.runsOutAt !== undefined && l.used >= 15 && l.runsOutAt < l.end! - all * 0.03) return { state: 'short', level: l.used >= 90 ? 'stop' : 'slow', out: l.runsOutAt }
  if (l.used >= 90) return { state: 'close', level: 'slow' }
  return { state: all > 0 && now - l.start! < all * 0.1 && l.used >= 5 ? 'early' : 'fine', level: 'clear' }
}
const RANK: Record<Level, number> = { clear: 0, slow: 1, stop: 2 }

const PAINT: Record<Level, { bg: string; ink: string; soft: string }> = {
  clear: { bg: 'none', ink: 'var(--ink)', soft: 'var(--soft)' },
  slow: { bg: '#FFC21A', ink: '#111', soft: '#4A3A00' },
  stop: { bg: '#C9271A', ink: '#fff', soft: '#FFE4E1' },
}
/** Where the plan stands: the limit that needs you most. Plain while all is well; the whole band turns yellow, then red, when it is not. */
function limitBand(d: Data, w: number, M: number): Part {
  const ranked = d.limits.map(l => ({ l, ...outlook(l, d.at) })).sort((a, b) => RANK[b.level] - RANK[a.level] || b.l.used - a.l.used)
  const first = ranked[0]
  if (!first) return costBand(d, w, M)
  const { l, level, out, state } = first
  const isWide = w >= 860, { bg, ink, soft } = PAINT[level]
  const hasWindow = l.start !== undefined && l.end !== undefined
  const start = l.start ?? 0, stop = l.end ?? 1
  const isDays = stop - start > 2 * DAY
  const early = out === undefined ? 0 : stop - out
  const span = (ms: number) => { const n = ms >= 1.5 * DAY ? Math.round(ms / DAY) : Math.max(1, Math.round(ms / HOUR)); return `${n} ${ms >= 1.5 * DAY ? 'day' : 'hour'}${n === 1 ? '' : 's'}` }
  const says = state === 'short' ? `Runs out ${when(out!, d.at)}` : state === 'spent' ? `Used up${hasWindow ? `. Back ${when(stop, d.at)}` : ''}` : state === 'close' ? `Nearly used up${hasWindow ? ', but it resets first' : ''}` : !hasWindow ? 'Room left' : state === 'early' ? 'Too early to tell the pace' : 'On track to last'
  const why = state === 'short' ? `That is ${span(early)} before it resets, if this pace holds.` : state === 'spent' || !hasWindow ? '' : `It resets ${when(stop, d.at)}.`
  const tw = isWide ? w * 0.33 : w - 2 * M, big = isWide ? 124 : 100
  let y = M + 6
  let s = text(M, y + 10, l.name, { size: 15, weight: 600, fill: ink })
  y += big * 0.94 + 8
  s += figure(M, y, big, String(Math.round(l.used)), '%', ink, 'used')
  const a = lines(M, y + 50, says, isWide ? 34 : 29, tw, { din: true, weight: 700, fill: ink }, 1.12)
  const b = why ? lines(M, y + 46 + a.h, why, 14.5, tw, { fill: soft }, 1.45) : { svg: '', h: 0 }
  s += a.svg + b.svg
  const textEnd = y + 46 + a.h + b.h
  // The window, left to right; the allowance, bottom to top.
  const x0 = isWide ? w * 0.43 : M, x1 = w - M
  const y0 = isWide ? M + 24 : textEnd + 36
  // Before its first reading the router can only guess the way: that stretch is dotted.
  const seen = l.curve.filter(p => p[0] >= start && p[0] < d.at)
  const pts: [number, number][] = [...seen, [d.at, l.used]]
  const isLate = pts[0]![0] - start > (stop - start) * 0.03
  const y1 = isWide ? Math.max(textEnd - (isLate ? 48 : 26), y0 + 150) : y0 + 160
  const X = (t: number) => x0 + ((t - start) / (stop - start)) * (x1 - x0)
  const Y = (p: number) => y1 - (p / 100) * (y1 - y0)
  let end = textEnd
  if (hasWindow) {
    s += `<path d="M${f(x0)},${f(y0)}H${f(x1)}" stroke="${ink}" stroke-opacity=".3"/><path d="M${f(x0)},${f(y1)}H${f(x1)}" stroke="${ink}" stroke-opacity=".55"/>` + text(x0, y0 - 9, '100%', { size: 13, fill: soft })
    s += `<path d="M${f(x0)},${f(y1)}L${f(x1)},${f(y0)}" stroke="${ink}" stroke-opacity=".5" stroke-dasharray="1.5 5" stroke-linecap="round" stroke-width="1.5"/>`
    // Ticks at the real midnights (or hours), each name in the middle of its own stretch.
    const next = (t: number) => { const q = new Date(t); return isDays ? new Date(q.getFullYear(), q.getMonth(), q.getDate() + 1).getTime() : Math.floor(t / HOUR) * HOUR + HOUR }
    for (let t = start; t < stop; ) {
      const to = Math.min(next(t), stop), at = new Date(t)
      if (to < stop) s += `<path d="M${f(X(to))},${f(y1)}v5" stroke="${ink}" stroke-opacity=".55"/>`
      const name = isDays ? at.toLocaleDateString('en-US', { weekday: 'short' }) : at.toLocaleTimeString('en-US', { hour: 'numeric' }).toLowerCase()
      if (X(to) - X(t) >= (isDays ? 26 : 40)) s += text((X(t) + X(to)) / 2, y1 + 20, name, { size: 13, fill: soft, mid: true })
      t = to
    }
    const at = (p: [number, number]) => `${f(X(p[0]))},${f(Y(p[1]))}`
    if (isLate) s += `<path d="M${f(x0)},${f(y1)}L${at(pts[0]!)}" stroke="${ink}" stroke-opacity=".7" stroke-width="2.5" stroke-dasharray="1 6" stroke-linecap="round"/>`
    const path = `${isLate ? 'M' : `M${f(x0)},${f(y1)}L`}${pts.map(at).join('L')}`
    s += `<g class="wipe"><path d="${path}V${f(y1)}H${f(isLate ? X(pts[0]![0]) : x0)}Z" fill="${ink}" fill-opacity=".14"/><path d="${path}" fill="none" stroke="${ink}" stroke-width="4.5" stroke-linejoin="round" stroke-linecap="round"/></g>`
    if (out !== undefined) {
      const ox = X(out), flips = ox + 14 + 150 > x1
      s += `<path d="M${f(X(d.at))},${f(Y(l.used))}L${f(ox)},${f(y0)}" stroke="${ink}" stroke-width="3" stroke-dasharray="2 8" stroke-linecap="round"/><circle cx="${f(ox)}" cy="${f(y0)}" r="7" fill="${ink}"/>`
      s += text(flips ? Math.min(ox + 7, x1) : ox + 14, flips ? y0 - 14 : y0 + 24, 'Runs out', { size: 14.5, weight: 650, fill: ink, end: flips })
    }
    s += `<circle cx="${f(X(d.at))}" cy="${f(Y(l.used))}" r="7.5" fill="${bg === 'none' ? 'var(--bg)' : bg}" stroke="${ink}" stroke-width="4"/>` + text(X(d.at) > x1 - 60 ? x1 - 14 : X(d.at) + (l.used > 80 ? 4 : 16), Y(l.used) + (l.used > 80 ? 30 : 5), 'Now', { size: 14.5, weight: 650, fill: ink, end: X(d.at) > x1 - 60 })
    if (X(d.at) < x0 + (x1 - x0) * 0.6) s += text(x1, Y(76) + 22, 'Steady pace', { size: 13, fill: soft, end: true })
    end = Math.max(end, y1 + 26)
    if (isLate) { s += text(x0, y1 + 44, 'Dotted: before the router was watching.', { size: 13, fill: soft }); end = Math.max(end, y1 + 48) }
  } else {
    // A limit without a window has no pace: just how full it is.
    const my = isWide ? textEnd - 40 : textEnd + 24
    s += `<rect x="${f(x0)}" y="${f(my)}" width="${f(x1 - x0)}" height="18" rx="3" fill="${ink}" fill-opacity=".16"/><rect x="${f(x0)}" y="${f(my)}" width="${f(Math.max(3, (Math.min(100, l.used) / 100) * (x1 - x0)))}" height="18" rx="3" fill="${ink}"/>`
    end = Math.max(end, my + 26)
  }
  if (ranked.length > 1) {
    end += 22
    let ox = M
    for (const o of ranked.slice(1)) {
      const label = `${o.l.name} ${Math.round(o.l.used)}%`, iw = label.length * 7.4 + 34
      if (ox > M && ox + iw - 34 > w - M) { ox = M; end += 24 }
      s += `<text x="${f(ox)}" y="${f(end)}" font-size="14" fill="${soft}">${esc(o.l.name)} <tspan font-family="${DIN}" font-size="17" font-weight="700" fill="${ink}">${Math.round(o.l.used)}%</tspan></text>`
      ox += iw
    }
  }
  const h = end + (isWide ? M - 12 : M - 2)
  return { svg: (bg === 'none' ? '' : `<rect width="${f(w)}" height="${f(h)}" fill="${bg}"/>`) + s, h, says: `${l.name}: ${Math.round(l.used)}% used. ${says}`, why: [why, ...ranked.slice(1).map(o => `${o.l.name}: ${Math.round(o.l.used)}% used.`)].filter(Boolean).join(' ') }
}

/** No plan limit to watch, as on an API key: the money leads. */
function costBand(d: Data, w: number, M: number): Part {
  const m = month(d)
  if (m.all.usd <= 0) return { svg: '', h: 0, says: '', why: '' }
  const isWide = w >= 860, big = isWide ? 124 : 100
  let s = text(M, M + 16, 'Today so far, at API prices', { size: 15, weight: 600 })
  const y = M + 14 + big * 0.94
  s += figure(M, y, big, usd(m.today.usd), '', 'var(--ink)')
  const past = m.list.slice(0, -1).filter(q => q.usd > 0), usual = past.reduce((a, q) => a + q.usd, 0) / Math.max(1, past.length)
  const says = past.length > 2 ? `A usual working day is about ${about(usual)}` : 'Your first days with the router'
  const why = `${about(m.all.usd)} ${m.since}.`
  const a = lines(M, y + 50, says, isWide ? 34 : 29, isWide ? w * 0.32 : w - 2 * M, { din: true, weight: 700 }, 1.16)
  const b = text(M, y + 46 + a.h, why, { size: 14.5, fill: 'var(--soft)' })
  s += a.svg + b
  const end = y + 46 + a.h + 10
  const x0 = isWide ? w * 0.43 : M, x1 = w - M, y1 = isWide ? end - 6 : end + 150, H = isWide ? y1 - M - 10 : 120
  s += bars(m, x0, y1, x1 - x0, H)
  return { svg: s, h: (isWide ? Math.max(end, y1 + 26) : y1 + 26) + M - 12, says: `${usd(m.today.usd)} today, at API prices. ${says}`, why }
}

type Day = { date: string; usd: number }
type Month = { list: Day[]; today: { usd: number }; week: { usd: number }; all: { usd: number; reread: number; fresh: number; reply: number; long: number }; since: string; known: number }

const sayDate = (date: string): string => new Date(`${date}T12:00`).toLocaleDateString('en-US', { day: 'numeric', month: 'short' })

/** The last 30 days, from the first one kept. */
function month(d: Pick<Board, 'at' | 'days'>): Month {
  const noon = new Date(d.at).setHours(12, 0, 0, 0)
  const keys = Array.from({ length: 30 }, (_, i) => dayKey(noon - (29 - i) * DAY))
  const from = Math.max(0, keys.findIndex(x => d.days[x] !== undefined))
  const list = keys.slice(d.days[keys[from]!] === undefined ? 29 : from).map(date => ({ date, usd: d.days[date]?.usd ?? 0 }))
  const sum = (some: string[]) => some.reduce((a, x) => { const q = d.days[x]; return q ? { usd: a.usd + q.usd, reread: a.reread + q.reread, fresh: a.fresh + q.fresh, reply: a.reply + q.reply, long: a.long + q.long } : a }, { usd: 0, reread: 0, fresh: 0, reply: 0, long: 0 })
  const known = list.length
  return { list, today: sum(keys.slice(-1)), week: sum(keys.slice(-7)), all: sum(keys), known, since: known === 1 ? 'today' : known >= 29 ? 'in the last 30 days' : `since ${sayDate(list[0]!.date)}` }
}

/** A bar a day, today lit; the pointer reads each one out. */
function bars(m: Month, x: number, base: number, w: number, H: number): string {
  const step = Math.min(46, w / m.list.length), max = Math.max(1, ...m.list.map(q => q.usd))
  return `<g class="sky">${m.list.map((q, i) => {
    const h = Math.max(2, (q.usd / max) * H)
    return `<g class="b"><rect x="${f(x + i * step)}" y="${f(base - H)}" width="${f(step)}" height="${f(H)}" fill="transparent"/><rect class="rise" x="${f(x + i * step + 1)}" y="${f(base - h)}" width="${f(step - 2)}" height="${f(h)}" rx="1.5" fill="${i === m.list.length - 1 ? 'var(--ink)' : 'var(--mute)'}"/>${text(x, base + 20, `${sayDate(q.date)}: ${usd(q.usd)}`, { size: 13, cls: 'r' })}</g>`
  }).join('')}${text(x, base + 20, m.known === 1 ? 'Today' : `Each day since ${sayDate(m.list[0]!.date)}`, { size: 13, fill: 'var(--soft)', cls: 'd' })}</g>`
}

// ---------------------------------------------------------------- which model ran what

/** What the router would have picked on the left, what ran on the right. Only the jobs that went elsewhere are in color. */
function routes(d: Data, x: number, y: number, w: number): Part {
  const total = d.routes.reduce((n, r) => n + r.n, 0)
  const rank = (t: ModelTier) => TIERS.indexOf(t)
  const sum = (list: Route[]) => list.reduce((n, r) => n + r.n, 0)
  const over = d.routes.filter(r => rank(r.needed) > rank(r.ran)), under = d.routes.filter(r => rank(r.needed) < rank(r.ran))
  const n = sum(over), size = sum(over.filter(r => r.why === 'size')), less = sum(under)
  const count = (side: 'needed' | 'ran', t: ModelTier) => sum(d.routes.filter(r => r[side] === t))
  if (n + less === 0) {
    const head = heading(x, y, w, `Your last ${total} messages all ran on the model the router picked`, 'None were held back by the size of a chat.')
    const top = y + head.h + 26, tall = w > 520 ? 150 : 44
    let at = x, out = head.svg
    for (const t of [...TIERS].reverse()) {
      const c = count('ran', t), bw = (c / total) * w
      if (c === 0) continue
      out += `<rect class="grow" x="${f(at)}" y="${f(top)}" width="${f(Math.max(2, bw - 2))}" height="${tall}" rx="2" fill="var(--${t})"/>`
      at += bw
    }
    const shown = [...TIERS].reverse().filter(t => count('ran', t) > 0)
    shown.forEach((t, i) => { const cx = x + (i * w) / Math.max(4, shown.length); out += `<circle cx="${f(cx + 5)}" cy="${f(top + tall + 23)}" r="5" fill="var(--${t})"/>` + text(cx + 16, top + tall + 28, NAME[t], { size: 14, fill: 'var(--soft)' }) + text(cx, top + tall + 56, String(count('ran', t)), { size: 26, din: true, weight: 700 }) })
    return { ...head, svg: out, h: top + tall + 62 - y }
  }
  const from = [...new Set(over.map(r => r.ran))], on = from.length === 1 ? `on ${NAME[from[0]!]}` : 'where they were'
  const reason = n === 0 ? '' : size === n ? `The router kept them ${on} because the chat was too big to switch cheaply. Small jobs cost less in a fresh chat.` : size > 0 ? `${size} stayed ${on} because the chat was too big to switch cheaply. You chose the rest.` : 'You kept those on the model you had chosen.'
  const also = less > 0 ? `${n > 0 ? ' ' : ''}${less} ran on a smaller model than the router would pick.` : ''
  const head = heading(x, y, w, n > 0 ? `${n} of your last ${total} messages could have used a cheaper model` : `${less} of your last ${total} messages may have needed a stronger model`, reason + also)
  const NODE = 9, GAP = 22, top0 = y + head.h + 48
  const lx = x + 92, rx = x + w - 92
  const some = (side: 'needed' | 'ran') => TIERS.filter(t => count(side, t) > 0)
  const most = Math.max(some('needed').length, some('ran').length)
  const H = (w > 520 ? 270 : 200) + (most - 2) * GAP, scale = (H - (most - 1) * GAP) / total
  const nodes = (side: 'needed' | 'ran') => {
    let at = top0
    return new Map(some(side).map(t => { const h = Math.max(3, count(side, t) * scale), room = Math.max(h, 20); const o = { y: at + (room - h) / 2, h, used: 0 }; at += room + GAP; return [t, o] as const }))
  }
  const L = nodes('needed'), R = nodes('ran')
  let defs = '', still = '', moved = '', labels = ''
  const ordered = [...d.routes].sort((a, b) => rank(a.needed) - rank(b.needed) || rank(a.ran) - rank(b.ran))
  const m = (lx + rx) / 2
  for (const r of ordered) {
    const a = L.get(r.needed)!, b = R.get(r.ran)!, h = Math.max(2, r.n * scale)
    const ya = a.y + a.used, yb = b.y + b.used
    a.used += h; b.used += h
    const id = `mr-${r.needed}-${r.ran}`, isSame = r.needed === r.ran
    if (!isSame) defs += `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${f(lx)}" x2="${f(rx)}"><stop offset=".45" stop-color="var(--${r.needed})"/><stop offset=".95" stop-color="var(--${r.ran})"/></linearGradient>`
    const band = `<path class="flow" d="M${f(lx)},${f(ya)}C${f(m)},${f(ya)} ${f(m)},${f(yb)} ${f(rx)},${f(yb)}V${f(yb + h)}C${f(m)},${f(yb + h)} ${f(m)},${f(ya + h)} ${f(lx)},${f(ya + h)}Z" fill="${isSame ? 'var(--band)' : `url(#${id})`}"><title>${r.n} messages: ${NAME[r.needed]} would do, ${NAME[r.ran]} ran it</title></path>`
    if (isSame) still += band
    else {
      moved += band
      if (h >= 20) labels += text(lx + 16, ya + h / 2 + 7, String(r.n), { size: 21, din: true, weight: 700, fill: '#fff' })
    }
  }
  for (const [side, map] of [['needed', L], ['ran', R]] as const) {
    const isLeft = side === 'needed', cx = isLeft ? lx - NODE - 12 : rx + NODE + 12
    for (const [t, o] of map) {
      const my = o.y + o.h / 2, num = String(count(side, t))
      labels += `<rect x="${f(isLeft ? lx - NODE : rx)}" y="${f(o.y)}" width="${NODE}" height="${f(o.h)}" fill="var(--${t})"/>`
      labels += o.h >= 34
        ? text(cx, my - 1, num, { size: 26, din: true, weight: 700, end: isLeft }) + text(cx, my + 17, NAME[t], { size: 14, fill: 'var(--soft)', end: isLeft })
        : `<text x="${f(cx)}" y="${f(my + 6)}" font-size="14" fill="var(--soft)"${isLeft ? ' text-anchor="end"' : ''}><tspan font-family="${DIN}" font-size="20" font-weight="700" fill="var(--ink)">${num}</tspan> ${NAME[t]}</text>`
    }
  }
  const caps = text(x, top0 - 18, 'The router would pick', { size: 13.5, fill: 'var(--soft)' }) + text(x + w, top0 - 18, 'What ran', { size: 13.5, fill: 'var(--soft)', end: true })
  return { ...head, svg: `<defs>${defs}</defs>${head.svg}${caps}<g class="wipe">${still}${moved}</g>${labels}`, h: head.h + 48 + H + 6 }
}

// ---------------------------------------------------------------- what it goes on

/** What the money bought, and how the days compare. */
function spend(d: Data, x: number, y: number, w: number): Part {
  const m = month(d), s = m.all
  const plan = d.limits.length > 0 ? ' Your plan does not bill you this.' : ''
  const long = s.long > 0 ? ` ${pct(s.long, s.reread)}% of it was in chats over ${k(d.longAt > 0 ? d.longAt : longFrom('opus'))} tokens.` : ''
  const when30 = m.known === 1 ? 'Today' : m.known >= 29 ? 'Last 30 days' : `Since ${sayDate(m.list[0]!.date)}`
  const head = heading(x, y, w, `Re-reading chats is ${pct(s.reread, s.usd)}% of your usage`, `${when30} at API prices, helper agents included.${plan}${long}`)
  const rows = [['Re-reading chats', s.reread, 'var(--ink)'], ['New files and results', s.fresh, 'var(--soft)'], ["Claude's replies", s.reply, 'var(--soft)']] as const
  let at = y + head.h + 30, out = head.svg
  const most = Math.max(...rows.map(r => r[1]), 0.01)
  for (const [label, n, fill] of rows) {
    out += text(x, at, label, { size: 14 }) + text(x + w, at, usd(n), { size: 18, din: true, weight: 700, end: true })
    out += `<rect class="grow" x="${f(x)}" y="${f(at + 9)}" width="${f(Math.max(3, (n / most) * w))}" height="8" rx="2" fill="${fill}"/>`
    at += 46
  }
  // One day is no comparison: its sum says it all.
  const base = m.known > 1 ? at + 64 : at - 36
  if (m.known > 1) out += bars(m, x, base, w, 58)
  const sums = [['Today', m.today.usd], ...(m.known > 2 ? [[m.known >= 7 ? 'Last 7 days' : when30, m.week.usd]] : []), ...(m.known > 7 ? [[when30, s.usd]] : [])] as [string, number][]
  sums.forEach(([label, n], i) => { const cx = x + (i * w) / 3; out += text(cx, base + 58, usd(n), { size: 22, din: true, weight: 700 }) + text(cx, base + 76, label, { size: 13, fill: 'var(--soft)' }) })
  return { ...head, svg: out, h: base + 80 - y }
}

// ---------------------------------------------------------------- the open chat

/** The open chat, a bar for each message, as tall as what Claude had to re-read. Then the fork: go on, or compact. */
function skyline(d: Data, x: number, y: number, w: number): Part {
  const all = d.chat, last = all.at(-1)
  if (!last) return heading(x, y, w, 'This chat is just starting', 'Its size shows here after the first reply.')
  // Everything below is worked out from the last 40 messages, however many fit on the page.
  const AHEAD = 12, recent = all.slice(-40)
  const longAt = (t: ModelTier) => longFrom(t, d.longAt > 0 ? d.longAt : undefined), LONG = longAt(last.tier)
  const steps = recent.reduce((a, m) => a + m.calls, 0) / recent.length
  const each = recent.slice(1).map((m, i) => m.ctx - recent[i]!.ctx).filter(n => n > 0).reduce((a, n) => a + n, 0) / recent.length
  const AFTER = Math.min(d.after ?? 120_000, last.ctx)
  const read = (ctx: number) => (ctx * priceOf(last.tier, ctx).read) / 1e6
  const go = (from: number, n = AHEAD) => Array.from({ length: n }, (_, i) => from + each * (i + 1))
  const cost = (from: number) => go(from).reduce((a, c) => a + read(c) * steps, 0)
  // Compacting is not free: one more read, a summary written, and the shorter chat stored again.
  const once = compactCost(last.tier, last.ctx)
  const asIs = cost(last.ctx), compacted = once + cost(AFTER)
  const isLong = last.ctx >= LONG
  const pays = isLong && asIs - compacted >= 1
  const a = usd(read(last.ctx) * steps), b = usd(read(AFTER) * steps)
  const head = isLong
    ? heading(x, y, w, `This chat is carrying ${k(last.ctx)} tokens`, `Claude re-reads all of it each time it acts${steps >= 1.5 ? `, about ${Math.round(steps)} times a message` : ''}. At API prices that is ${a} a message${pays ? `, or ${b} once compacted` : ''}.`)
    : heading(x, y, w, `This chat is a good size at ${k(last.ctx)} tokens`, `${read(last.ctx) * steps < 0.01 ? 'Re-reading it costs next to nothing' : `Re-reading it takes about ${a} of each message, at API prices`}. Think about compacting from about ${k(LONG)}.`)
  const ahead = pays ? AHEAD : 0
  const AXIS = 44, pw = w - AXIS
  const step = Math.max(5.5, Math.min(w >= 700 ? 24 : 16, pw / (all.length + ahead + (ahead ? 1 : 0))))
  const shown = all.slice(-Math.floor(pw / step - ahead - (ahead ? 1 : 0) + 0.001))
  const H = w >= 700 ? 200 : 150, top = y + head.h + 46, base = top + H
  const max = Math.max(...shown.map(m => m.ctx), ...(ahead ? go(last.ctx) : []), 100_000) * 1.02
  const Yh = (n: number) => (n / max) * H
  let out = head.svg
  const tick = max > 600_000 ? 300_000 : max > 250_000 ? 100_000 : 50_000
  for (let t = tick; t < max; t += tick) out += `<path d="M${f(x)},${f(base - Yh(t))}H${f(x + pw)}" stroke="var(--line)"/>` + text(x + w, base - Yh(t) + 4, k(t), { size: 12.5, fill: 'var(--soft)', end: true })
  out += '<g class="sky">'
  const bar = (bx: number, n: number, t: ModelTier) => {
    const h = Math.max(2, Yh(n)), cut = Yh(longAt(t)), low = Math.min(h, cut)
    return `<rect class="rise" x="${f(bx + 0.75)}" y="${f(base - low)}" width="${f(step - 1.5)}" height="${f(low)}" fill="var(--${t})"/>` + (h > cut + 1.5 ? `<rect class="rise" x="${f(bx + 0.75)}" y="${f(base - h)}" width="${f(step - 1.5)}" height="${f(h - cut - 1.5)}" fill="var(--slow)"/>` : '')
  }
  shown.forEach((m, i) => {
    const bx = x + i * step, nth = all.length - shown.length + i + 1
    out += `<g class="b"><rect x="${f(bx)}" y="${f(top - 10)}" width="${f(step)}" height="${f(H + 10)}" fill="transparent"/>${bar(bx, m.ctx, m.tier)}${text(x, top - 20, `Message ${nth}: ${k(m.ctx)} tokens on ${NAME[m.tier]}, ${usd(m.usd)}`, { size: 14, weight: 600, cls: 'r' })}</g>`
  })
  out += `<g class="d">${text(x, top - 20, 'A bar for each message, as tall as the chat was.', { size: 14, fill: 'var(--soft)' })}</g></g>`
  let free = -1e9
  const stop = x + shown.length * step
  shown.forEach((m, i) => {
    const mx = x + i * step
    if (m.after === undefined || i === 0 || mx < free) return
    out += `<path d="M${f(mx)},${f(base + 4)}l4,7h-8Z" fill="var(--soft)"/>`
    free = mx + 12
    if (mx + 78 < (ahead ? stop : x + pw)) { out += text(mx + 8, base + 14, 'Compacted', { size: 13, fill: 'var(--soft)' }); free = mx + 88 }
  })
  if (ahead) {
    const fx = stop + step
    const ghost = (from: number, fill: string) => { go(from).forEach((n, i) => { out += `<rect x="${f(fx + i * step + 0.75)}" y="${f(base - Yh(n))}" width="${f(step - 1.5)}" height="${f(Yh(n))}" fill="${fill}"/>` }) }
    ghost(last.ctx, 'var(--mute)'); ghost(AFTER, 'var(--ink)')
  }
  const used = TIERS.filter(t => shown.some(m => m.tier === t))
  const items: [string, string][] = [
    ...used.map((t): [string, string] => [`var(--${t})`, NAME[t]]),
    ...(shown.some(m => m.ctx > longAt(m.tier)) ? [['var(--slow)', `Over ${k(LONG)}`] as [string, string]] : []),
    ...(ahead ? [['var(--mute)', `Next ${AHEAD} messages as is: about ${about(asIs)}`], ['var(--ink)', `Compacted first: about ${about(compacted)}`]] as [string, string][] : []),
  ]
  let lx = x, ly = base + 46
  for (const [fill, says] of items) {
    const iw = says.length * 7 + 44
    if (lx > x && lx + iw - 24 > x + w) { lx = x; ly += 24 }
    out += `<rect x="${f(lx)}" y="${f(ly - 10)}" width="11" height="11" fill="${fill}"/>` + text(lx + 19, ly, says, { size: 14 })
    lx += iw
  }
  return { ...head, svg: out, h: ly + 6 - y }
}

// ---------------------------------------------------------------- how the models do, and what loads first

/** Under this many judged replies a share says nothing. */
const ENOUGH = 30

function trust(d: Data, x: number, y: number, w: number): Part {
  const known = [...d.models].filter(m => m.judged >= ENOUGH).sort((a, b) => b.judged - a.judged)
  const lead = known[0]
  const head = heading(x, y, w, lead ? `You corrected ${NAME[lead.tier]} on about ${pct(lead.corrected, lead.judged)}% of replies` : 'Still learning how each model does for you', 'Of the replies the router could judge from your answers. Each model gets different work, so compare with care.')
  let at = y + head.h + 30, out = head.svg
  for (const m of [...d.models].sort((a, b) => b.judged - a.judged)) {
    const runs = m.passed + m.failed
    const judged = m.judged >= ENOUGH ? `${m.judged} judged` : `Only ${m.judged} so far, shows at ${ENOUGH}`
    out += `<circle cx="${f(x + 6)}" cy="${f(at - 5)}" r="6" fill="var(--${m.tier})"/>` + text(x + 22, at, NAME[m.tier], { size: 14, weight: 600 })
    out += text(x + 92, at, runs >= 20 && w > 330 ? `${judged}, ${pct(m.passed, runs)}% of tests passed` : judged, { size: 14, fill: 'var(--soft)' })
    out += m.judged >= ENOUGH ? text(x + w, at + 1, `${pct(m.corrected, m.judged)}%`, { size: 20, din: true, weight: 700, end: true }) : ''
    at += 32
  }
  return { ...head, svg: out, h: at - y - 12 }
}

const SHADES = [1, 0.8, 0.66, 0.55, 0.46, 0.38]

function setup(d: Data, x: number, y: number, w: number): Part {
  const s = d.setup!
  const head = heading(x, y, w, `${k(s.base)} tokens load before you type`, 'In this project: tools, skills and instructions, re-read each time Claude acts.')
  const items = s.items.slice(0, 5), rest = s.base - items.reduce((a, i) => a + i.tokens, 0)
  const parts = rest > 500 ? [...items, { name: 'Everything else', tokens: rest }] : items
  let at = y + head.h + 22, out = head.svg, bx = x
  parts.forEach((i, n) => { const iw = (i.tokens / s.base) * w; out += `<rect x="${f(bx)}" y="${f(at)}" width="${f(Math.max(1, iw - 2))}" height="16" rx="2" fill="var(--ink)" fill-opacity="${SHADES[n]}"><title>${esc(i.name)}: ${k(i.tokens)}</title></rect>`; bx += iw })
  const idle = s.unused.slice(0, 3)
  const waste = idle.length > 0 ? `Not used in weeks: ${idle.map(u => `${u.name} (${k(u.tokens)})`).join(', ')}. Turn off what you don't need.` : ''
  if (w <= 420) {
    const a = lines(x, at + 40, `Largest: ${parts.slice(0, 2).map(i => `${i.name} ${k(i.tokens)}`).join(', ')}.`, 14, w)
    const b = waste ? lines(x, at + 44 + a.h, waste, 14, w) : { svg: '', h: 0 }
    return { ...head, why: waste ? `${head.why} ${waste}` : head.why, svg: out + a.svg + b.svg, h: at + 28 + a.h + b.h - y }
  }
  at += 42
  parts.forEach((i, n) => {
    const col = n % 2, cx = x + col * (w / 2 + 12), cw = w / 2 - 12
    out += `<rect x="${f(cx)}" y="${f(at - 10)}" width="10" height="10" rx="2" fill="var(--ink)" fill-opacity="${SHADES[n]}"/>` + text(cx + 18, at, i.name, { size: 14 }) + text(cx + cw, at, k(i.tokens), { size: 16, din: true, weight: 700, end: true })
    if (col === 1 || n === parts.length - 1) at += 27
  })
  if (waste) { const b = lines(x, at + 6, waste, 14, w); out += b.svg; at += b.h + 6 }
  return { ...head, why: waste ? `${head.why} ${waste}` : head.why, svg: out, h: at - y - 10 }
}

// ---------------------------------------------------------------- the page

const CSS = (theme: Theme, moves: boolean): string => {
  const vars = theme === 'dark' ? `svg{${DARK}}` : theme === 'light' ? `svg{${LIGHT}}` : `svg{${DARK}}@media(prefers-color-scheme:light){svg{${LIGHT}}}`
  // The still page is the finished page: movement only ever plays over it, once, on opening.
  const play = '@media(prefers-reduced-motion:no-preference){.wipe{animation:w .8s ease-out}.rise{animation:w .6s ease-out}.grow{animation:g .6s cubic-bezier(.2,.7,.2,1);transform-box:fill-box}}@keyframes w{from{opacity:.15}}@keyframes g{from{transform:scaleX(.2)}}'
  return `<style>${vars}.r{opacity:0}.b:hover .r{opacity:1}.b:hover .rise{fill:var(--ink)}.sky:hover .d{opacity:0}.flow:hover{filter:brightness(1.15)}${moves ? play : ''}</style>`
}

export type Theme = 'auto' | 'dark' | 'light'

const sheet = (w: number, h: number, body: string, css: string, id: string): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${f(w)}" height="${f(h)}" viewBox="0 0 ${f(w)} ${f(h)}" font-family="${UI}">${css}<clipPath id="${id}"><rect width="${f(w)}" height="${f(h)}" rx="14"/></clipPath><g clip-path="url(#${id})"><rect width="${f(w)}" height="${f(h)}" fill="var(--bg)"/>${body}</g></svg>`

export type Finding = { says: string; why: string }
/** `topH` and `restH`: how tall each is drawn. An app gives a drawing that does not say a box 150 pixels high. */
export type Page = { top: string; topH: number; rest: string; restH: number; findings: Finding[]; isLong: boolean }

/** Two drawings: where you stand, then why. The app's own buttons sit between them. A section shows once it has something to say. */
export function drawPage(board: Board, o: { width: number; longAt: number; moves?: boolean; theme?: Theme }): Page {
  const d: Data = { ...board, longAt: o.longAt }
  const w = o.width
  const isWide = w >= 860
  const M = isWide ? 40 : 22, G = isWide ? 46 : 36
  const inner = w - 2 * M
  const css = CSS(o.theme ?? 'auto', o.moves ?? false)
  const band = limitBand(d, w, M)
  const findings: Finding[] = band.says ? [{ says: band.says, why: band.why }] : []
  let y = M, body = ''
  const put = (p: Part): number => { body += p.svg; findings.push({ says: p.says, why: p.why }); return p.h }
  const rule = () => { body += `<path d="M${M},${f(y)}H${f(w - M)}" stroke="var(--line)"/>`; y += G - 8 }

  const isNew = d.chat.length === 0 && month(d).all.usd <= 0
  const start: Draw = (x, y, w) => heading(x, y, w, 'Send a message and this page starts to fill', 'It will show what your chats cost to carry, when it is time to compact, and where your usage goes.')
  const hasRoutes = d.routes.reduce((n, r) => n + r.n, 0) >= 10
  const groups: [Draw[], number][] = [
    [[isNew ? start : (x, y, w) => skyline(d, x, y, w)], 1],
    [[...(hasRoutes ? [((x, y, w) => routes(d, x, y, w)) as Draw] : []), ...(month(d).all.usd > 0 ? [((x, y, w) => spend(d, x, y, w)) as Draw] : [])], 0.6],
    [[...(d.setup !== null && d.setup.base > 0 ? [((x, y, w) => setup(d, x, y, w)) as Draw] : []), ...(d.models.some(m => m.judged >= ENOUGH) ? [((x, y, w) => trust(d, x, y, w)) as Draw] : [])], 0.6],
  ]
  let isFirst = true
  for (const [list, split] of groups) {
    if (list.length === 0) continue
    if (!isFirst) rule()
    isFirst = false
    const [a, b] = list
    if (a && b && isWide) {
      const gap = 80, aw = (inner - gap) * split
      y += Math.max(put(a(M, y, aw)), put(b(M + aw + gap, y, inner - gap - aw))) + G
    } else {
      list.forEach((draw, i) => { if (i > 0) rule(); y += put(draw(M, y, inner)) + G })
    }
  }
  const last = d.chat.at(-1)
  return {
    top: band.h ? sheet(w, band.h, band.svg, css, 'mr-top') : '',
    topH: Math.ceil(band.h),
    rest: sheet(w, y - G + M, body, css, 'mr-rest'),
    restH: Math.ceil(y - G + M),
    findings,
    isLong: last !== undefined && last.ctx >= longFrom(last.tier, o.longAt > 0 ? o.longAt : undefined),
  }
}
