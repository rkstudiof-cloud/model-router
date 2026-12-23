// The drawing kit the dashboard and the share card use: road-sign type, flat color, plain words for numbers.
import type { ModelTier } from '../types'

export const TIERS: readonly ModelTier[] = ['fable', 'opus', 'sonnet', 'haiku']
export const NAME: Record<ModelTier, string> = { haiku: 'Haiku', sonnet: 'Sonnet', opus: 'Opus', fable: 'Fable' }

// A color means something or it is not used: each model has one, and yellow and red are for trouble.
// Checked for color blindness and contrast on both grounds.
export const DARK = '--bg:#0B0C0E;--ink:#F6F7F8;--soft:#A4A8AF;--line:#24272C;--mute:#5E646E;--band:#2A2E35;--slow:#FFC21A;--haiku:#E07B1F;--sonnet:#17A673;--opus:#3B78FF;--fable:#E0569B'
export const LIGHT = '--bg:#FFFFFF;--ink:#101114;--soft:#5C616A;--line:#E6E8EB;--mute:#8C929B;--band:#E4E7EB;--slow:#E9A400;--haiku:#C96A12;--sonnet:#0B8F63;--opus:#2563EB;--fable:#D13A86'

/** DIN, the face of road signs: on a Mac as DIN Alternate, on Windows as Bahnschrift. */
export const DIN = `'DIN Alternate',Bahnschrift,'DIN Condensed',system-ui,sans-serif`
export const UI = `system-ui,-apple-system,'Segoe UI',sans-serif`

export const f = (n: number): string => String(Math.round(n * 10) / 10)
export const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')

/** 450k, 1.2M. */
export const k = (n: number): string => (n >= 999_500 ? `${f(n / 1e6)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(Math.round(n)))
/** $5,551, $16, $0.35. */
export const usd = (n: number): string => (n >= 9.995 ? `$${Math.round(n).toLocaleString('en-US')}` : `$${n.toFixed(2)}`)
/** The same, rounded for an estimate. */
export const about = (n: number): string => (n >= 1 ? `$${Math.round(n).toLocaleString('en-US')}` : usd(n))
export const pct = (a: number, b: number): number => (b > 0 ? Math.round((100 * a) / b) : 0)

export type TextStyle = { size?: number; weight?: number; fill?: string; end?: boolean; mid?: boolean; din?: boolean; cls?: string; id?: string }
export const text = (x: number, y: number, s: string, o: TextStyle = {}): string =>
  `<text${o.id ? ` id="${o.id}"` : ''} x="${f(x)}" y="${f(y)}" font-size="${o.size ?? 14}"${o.weight ? ` font-weight="${o.weight}"` : ''} fill="${o.fill ?? 'var(--ink)'}"${o.end ? ' text-anchor="end"' : o.mid ? ' text-anchor="middle"' : ''}${o.din ? ` font-family="${DIN}"` : ''}${o.cls ? ` class="${o.cls}"` : ''}>${esc(s)}</text>`

/** Breaks a sentence to a width. There is nothing to measure with here, so widths are the face's averages. */
export function wrap(s: string, size: number, width: number, isDin = false): string[] {
  const wide = (x: string) => [...x].reduce((n, c) => n + (/[ .,:;'ilj|!]/.test(c) ? 0.28 : /[mwMW%]/.test(c) ? 0.86 : /[A-Z0-9$]/.test(c) ? 0.63 : 0.545), 0) * size * (isDin ? 0.88 : 1)
  const fill = (room: number) => {
    const out: string[] = []
    for (const word of s.split(' ')) {
      const line = out.at(-1)
      if (line !== undefined && wide(`${line} ${word}`) <= room) out[out.length - 1] = `${line} ${word}`
      else out.push(word)
    }
    return out
  }
  // No word left alone on the last line: the narrowest room that takes no more lines.
  if (!isDin) return fill(width)
  const n = fill(width).length
  let room = width
  while (n > 1 && room > width * 0.55 && fill(room - 8).length === n) room -= 8
  return fill(room)
}

/** A sign's big number, its unit smaller beside it. */
export const figure = (x: number, y: number, size: number, n: string, unit: string, ink: string, after = ''): string =>
  `<text x="${f(x - size * 0.03)}" y="${f(y)}" font-family="${DIN}" font-size="${f(size)}" font-weight="700" letter-spacing="${f(-size * 0.035)}" fill="${ink}">${esc(n)}${unit ? `<tspan font-size="${f(size * 0.6)}" dx="${f(size * 0.04)}">${unit}</tspan>` : ''}${after ? `<tspan font-size="${f(size * 0.21)}" letter-spacing="0" dx="${f(size * 0.1)}">${after}</tspan>` : ''}</text>`
