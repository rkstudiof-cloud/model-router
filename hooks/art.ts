// The drawing kit the poster and the dashboard share: glowing track figures, and calls as ribbons of light.
import type { ModelTier } from '../types'

export type Mood = 'night' | 'ember' | 'aurora'
type Ground = { label: string; ground: string; near: string; far: string }

/** Only the ground changes with the mood: a model keeps its color everywhere. */
export const MOODS: Record<Mood, Ground> = {
  night: { label: 'Night', ground: '#070A1C', near: '#5B1D6E', far: '#143B8F' },
  ember: { label: 'Ember', ground: '#12070F', near: '#7A2418', far: '#5A1450' },
  aurora: { label: 'Aurora', ground: '#04110F', near: '#0E5A4B', far: '#17377E' },
}
export const isMood = (s: unknown): s is Mood => typeof s === 'string' && s in MOODS

export const ORDER: readonly ModelTier[] = ['haiku', 'sonnet', 'opus', 'fable']
export const NAMES: Record<ModelTier, string> = { haiku: 'Haiku', sonnet: 'Sonnet', opus: 'Opus', fable: 'Fable' }
export const LIGHT: Record<ModelTier, string> = { haiku: '#22E0C4', sonnet: '#4B8BFF', opus: '#FF4D9D', fable: '#FFB224' }
export const SOFT = '#B4BFDF'
export const FONT = "'Avenir Next','Segoe UI Variable Display','Segoe UI',Inter,Roboto,'Helvetica Neue',Arial,sans-serif"

export const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
export const f = (n: number): string => String(Math.round(n * 10) / 10)

export const text = (x: number, y: number, size: number, s: string, o: { fill?: string; weight?: number; end?: boolean; id?: string } = {}): string =>
  `<text${o.id ? ` id="${o.id}"` : ''} x="${f(x)}" y="${f(y)}" fill="${o.fill ?? '#fff'}" font-size="${size}" font-weight="${o.weight ?? 600}"${size >= 26 ? ` letter-spacing="${f(-size * 0.02)}"` : ''}${o.end ? ' text-anchor="end"' : ''}>${s}</text>`

/** Two pools of light over the ground. */
export function ambient(mood: Mood, w: number, h: number, radius = 0, strength = 1): string {
  const m = MOODS[mood]
  const rect = (fill: string) => `<rect width="${f(w)}" height="${f(h)}"${radius ? ` rx="${radius}"` : ''} fill="${fill}"/>`
  return `<defs><radialGradient id="near" cx=".85" cy=".55" r=".65"><stop offset="0" stop-color="${m.near}" stop-opacity="${f(0.8 * strength)}"/><stop offset="1" stop-color="${m.near}" stop-opacity="0"/></radialGradient><radialGradient id="far" cx=".08" cy=".12" r=".62"><stop offset="0" stop-color="${m.far}" stop-opacity="${f(0.75 * strength)}"/><stop offset="1" stop-color="${m.far}" stop-opacity="0"/></radialGradient></defs>${rect(m.ground)}${rect('url(#near)')}${rect('url(#far)')}`
}

/** What the figures and ribbons are painted with; `x0` to `x1` is the ribbons' way, dim to bright. */
export const paints = (x0: number, x1: number, k = 1): string => `<defs>
<linearGradient id="hues" x1="0" x2="1" y1="0" y2="1"><stop offset="0" stop-color="${LIGHT.haiku}"/><stop offset=".4" stop-color="${LIGHT.sonnet}"/><stop offset=".72" stop-color="${LIGHT.opus}"/><stop offset="1" stop-color="${LIGHT.fable}"/></linearGradient>
${ORDER.map(t => `<linearGradient id="t-${t}" gradientUnits="userSpaceOnUse" x1="${f(x0)}" x2="${f(x1)}" y1="0" y2="0"><stop offset="0" stop-color="${LIGHT[t]}" stop-opacity=".12"/><stop offset=".45" stop-color="${LIGHT[t]}" stop-opacity=".75"/><stop offset=".92" stop-color="${LIGHT[t]}"/><stop offset="1" stop-color="#fff"/></linearGradient>`).join('')}
<linearGradient id="rim" x1="0" x2="1" y1="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".5"/><stop offset=".5" stop-color="#fff" stop-opacity=".07"/><stop offset="1" stop-color="#fff" stop-opacity=".32"/></linearGradient>
<linearGradient id="bar" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#fff"/><stop offset=".4" stop-color="#9DB8FF"/><stop offset="1" stop-color="${LIGHT.sonnet}" stop-opacity=".35"/></linearGradient>
<filter id="bloom" x="-30%" y="-40%" width="160%" height="180%"><feGaussianBlur stdDeviation="17"/></filter><filter id="soft" x="-15%" y="-40%" width="130%" height="180%"><feGaussianBlur stdDeviation="${f(9 * k)}"/></filter><filter id="halo" x="-200%" y="-200%" width="500%" height="500%"><feGaussianBlur stdDeviation="${f(9 * k)}"/></filter><filter id="lit" x="-15%" y="-40%" width="130%" height="180%"><feGaussianBlur stdDeviation="${f(0.9 * k)}"/><feColorMatrix values="1 0 0 0 .45  0 1 0 0 .45  0 0 1 0 .45  0 0 0 1 0"/></filter></defs>`

// ---------------------------------------------------------------- figures of glowing track

// One center line each on a 160-high grid: [width, path].
const FIGURES: Record<string, readonly [number, string]> = {
  '0': [100, 'M0,50 A50,50 0 0 1 100,50 V110 A50,50 0 0 1 0,110 Z'],
  '1': [42, 'M2,30 L42,0 V160'],
  '2': [100, 'M2,48 A48,48 0 0 1 98,48 C98,92 2,112 2,160 H100'],
  '3': [88, 'M4,38 A40,38 0 1 1 44,76 A42,42 0 1 1 2,118'],
  '4': [104, 'M76,160 V0 L0,112 H104'],
  '5': [96, 'M88,0 H14 V66 H48 A47,47 0 0 1 48,160 H2'],
  '6': [100, 'M80,0 C32,20 0,62 0,110 A50,50 0 1 0 100,110 A50,50 0 1 0 0,110'],
  '7': [98, 'M0,0 H98 L38,160'],
  '8': [88, 'M44,0 A38,38 0 1 1 43.9,0 Z M44,76 A42,42 0 1 1 43.9,76 Z'],
  '9': [100, 'M20,160 C68,140 100,98 100,50 A50,50 0 1 0 0,50 A50,50 0 1 0 100,50'],
  $: [88, 'M84,44 A40,34 0 0 0 44,12 A38,34 0 0 0 44,80 A42,34 0 0 1 44,148 A42,34 0 0 1 2,116 M44,-16 V12 M44,148 V176'],
  '.': [2, 'M1,160 h0.01'],
  ',': [8, 'M8,156 L0,184'],
  K: [92, 'M0,0 V160 M86,0 L0,98 M34,60 L92,160'],
  M: [124, 'M0,160 V0 L62,92 L124,0 V160'],
  B: [92, 'M0,0 V160 H50 A42,42 0 0 0 50,76 H0 M50,76 A38,38 0 0 0 50,0 H0'],
}

/** `s` as four nested tubes of light, one per model color, inside `h` by `maxW` from (x, y). */
export function neon(s: string, x: number, y: number, h: number, maxW: number, ground: string): { svg: string; h: number; w: number } {
  let at = 0
  let d = ''
  for (const c of s) {
    const g = FIGURES[c]
    if (!g) continue
    d += `<path transform="translate(${at} 0)" d="${g[1]}"/>`
    at += g[0] + 62
  }
  const w = Math.max(0, at - 62)
  const pad = 26
  const over = s.includes('$') ? 16 : 0 // the dollar sign stands above and below the figures
  const tall = 160 + 2 * (pad + over)
  const k = Math.min(h / tall, maxW / (w + 2 * pad))
  const line = (stroke: string, width: number) => `<g fill="none" stroke="${stroke}" stroke-width="${f(width)}" stroke-linecap="round" stroke-linejoin="round">${d}</g>`
  let tubes = ''
  let cores = ''
  ORDER.forEach((t, i) => {
    const width = 46 - i * 11.4
    tubes += line(LIGHT[t], width) + line(ground, width - 6)
    cores += line('#fff', width - 1.6) + line('#000', width - 4.4)
  })
  return {
    svg: `<g transform="translate(${f(x + pad * k)} ${f(y + (pad + over) * k)}) scale(${k.toFixed(4)})"><g filter="url(#bloom)" opacity=".85">${line('url(#hues)', 40)}</g>${tubes}<g style="mix-blend-mode:screen" opacity=".55">${cores}</g></g>`,
    h: tall * k,
    w: (w + 2 * pad) * k,
  }
}

// ---------------------------------------------------------------- calls as light

export type Calls = Partial<Record<ModelTier, number>>
export type Stop = { tier: ModelTier; y: number; share: number }

const ease = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t))

function smooth(p: readonly (readonly [number, number])[]): string {
  let d = `M${f(p[0]![0])},${f(p[0]![1])}`
  for (let i = 0; i < p.length - 1; i++) {
    const a = p[i - 1] ?? p[i]!
    const b = p[i]!
    const c = p[i + 1]!
    const e = p[i + 2] ?? c
    d += `C${f(b[0] + (c[0] - a[0]) / 6)},${f(b[1] + (c[1] - a[1]) / 6)} ${f(c[0] - (e[0] - b[0]) / 6)},${f(c[1] - (e[1] - b[1]) / 6)} ${f(c[0])},${f(c[1])}`
  }
  return d
}

/** How many strands each model gets: its share of the calls, and never fewer than two for one that was used. */
export function strandsOf(calls: readonly number[], strands: number): number[] {
  const total = calls.reduce((n, c) => n + c, 0)
  return calls.map(c => (c <= 0 || total === 0 ? 0 : Math.max(2, Math.round((c / total) * strands))))
}

/** Each model a ribbon of light, as many strands as its share, twisting on the way to its stop. `moving` sends pulses along. */
export function ribbons(calls: Calls, box: { x0: number; x1: number; y: number; h: number }, o: { strands: number; line?: number; moving?: boolean; least: number }): { svg: string; stops: Stop[] } {
  const used = ORDER.filter(t => (calls[t] ?? 0) > 0)
  const total = used.reduce((n, t) => n + calls[t]!, 0)
  if (total === 0) return { svg: '', stops: [] }
  const count = strandsOf(used.map(t => calls[t]!), o.strands)
  const least = Math.min(o.least / 2, box.h / used.length / 2 - 1)
  const spare = Math.max(0, box.h * 0.94 - least * 2 * used.length)
  const half = used.map(t => least + ((calls[t]! / total) * spare) / 2)
  const gap = (box.h - half.reduce((n, h) => n + 2 * h, 0)) / used.length
  const line = o.line ?? 1
  const N = 11
  let y = box.y + gap / 2
  let svg = ''
  let pulses = ''
  const stops: Stop[] = []
  used.forEach((t, i) => {
    const r = half[i]!
    const end = y + r
    y += 2 * r + gap
    const start = box.y + box.h / 2 + (i - (used.length - 1) / 2) * box.h * 0.09
    const n = count[i]!
    let fine = ''
    let bold = ''
    for (let k = 0; k < n; k++) {
      const u = (k / (n - 1)) * 2 - 1
      const points: [number, number][] = []
      for (let j = 0; j <= N; j++) {
        const q = j / N
        const s = ease((q - 0.12) / 0.8)
        const wide = r * (1.35 - 0.35 * s) * (1 - 0.33 * Math.sin(Math.PI * q))
        const twist = Math.cos(u * 1.45 + Math.sin(q * 4.6 + i * 1.7) * 1.5 + q * 1.2)
        const settle = ease((q - 0.72) / 0.28)
        points.push([box.x0 + (box.x1 - box.x0) * q, start + (end - start) * s + wide * (twist * (1 - settle) + u * 0.62 * settle) + Math.sin(q * 6.3 + i * 2) * box.h * 0.05 * (1 - s)])
      }
      const d = smooth(points)
      if (k % 3 === 0) bold += d
      else fine += d
      if (o.moving && (k * 5) % Math.max(5, Math.ceil(n / 3)) === 0) pulses += `<path class="pulse" d="${d}" stroke="url(#t-${t})" stroke-width="${f(3.2 * line)}" style="animation-duration:${f(3.4 + ((k * 7 + i * 3) % 9) * 0.35)}s;animation-delay:-${f((k * 1.7 + i) % 5)}s"/>`
    }
    svg += `<path d="${fine}" stroke="url(#t-${t})" stroke-width="${f(1.25 * line)}" opacity=".62"/><path d="${bold}" stroke="url(#t-${t})" stroke-width="${f(2.1 * line)}"/>`
    stops.push({ tier: t, y: end, share: calls[t]! / total })
  })
  const way = Math.round(Math.abs(box.x1 - box.x0) * 1.3)
  const motion = o.moving
    ? `<style>.pulse{stroke-linecap:round;stroke-dasharray:${Math.round(way * 0.035)} ${way};stroke-dashoffset:${Math.round(way * 0.035)};animation:go 4s linear infinite}@keyframes go{to{stroke-dashoffset:-${way}}}@media(prefers-reduced-motion:reduce){.pulse{display:none}}</style>`
    : ''
  return { svg: `${motion}<g fill="none" style="mix-blend-mode:screen"><g filter="url(#soft)" opacity=".8">${svg}</g>${svg}${pulses ? `<g filter="url(#soft)">${pulses}</g><g filter="url(#lit)">${pulses}</g>` : ''}</g>`, stops }
}

export const percent = (share: number): string => (share < 0.01 ? '<1%' : share > 0.99 && share < 1 ? '>99%' : `${Math.round(share * 100)}%`)

/** The names at the end of the ribbons. */
export const stopLabels = (stops: readonly Stop[], x: number, size: number): string =>
  stops
    .map(s => `<circle cx="${f(x)}" cy="${f(s.y)}" r="${f(size * 0.5)}" fill="${LIGHT[s.tier]}" opacity=".6" filter="url(#halo)"/><circle cx="${f(x)}" cy="${f(s.y)}" r="${f(size * 0.18)}" fill="#fff"/>${text(x + size * 0.9, s.y + size * 0.35, size, `${NAMES[s.tier]}<tspan dx="${f(size * 0.32)}" fill="${SOFT}" font-weight="500">${esc(percent(s.share))}</tspan>`, { weight: 700 })}`)
    .join('')

export type Persona = { name: string; line: string }

/** The kind of router someone is, read off how their calls split. */
export function personaOf(calls: Calls): Persona {
  const total = ORDER.reduce((n, t) => n + (calls[t] ?? 0), 0) || 1
  const s = (t: ModelTier) => (calls[t] ?? 0) / total
  if (s('fable') >= 0.15) return { name: 'Moonshot', line: 'Saves the biggest model for the biggest ideas.' }
  if (s('opus') + s('fable') >= 0.85) return { name: 'Deep Diver', line: 'Goes straight for the hard problems.' }
  if (s('haiku') >= 0.4) return { name: 'Speedrunner', line: 'Small model, big throughput.' }
  if (ORDER.filter(t => s(t) >= 0.15).length >= 3) return { name: 'Conductor', line: 'Right model, right moment.' }
  if (s('sonnet') >= 0.5) return { name: 'Steady Hand', line: 'Ships every day without overspending.' }
  return { name: 'Strategist', line: 'Heavy thinking up top, quick hands below.' }
}
