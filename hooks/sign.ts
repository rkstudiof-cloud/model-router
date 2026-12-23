// What the drawings share: plain words for numbers, and the road-sign type of the share card.
import type { ModelTier } from '../types'

export const NAME: Record<ModelTier, string> = { haiku: 'Haiku', sonnet: 'Sonnet', opus: 'Opus', fable: 'Fable' }

/** DIN, the face of road signs: on a Mac as DIN Alternate, on Windows as Bahnschrift. */
export const DIN = `'DIN Alternate',Bahnschrift,'DIN Condensed',system-ui,sans-serif`
export const UI = `system-ui,-apple-system,'Segoe UI',sans-serif`

export const f = (n: number): string => String(Math.round(n * 10) / 10)
export const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')

/** 450k, 1.2M. */
export const k = (n: number): string => (n >= 999_500 ? `${f(n / 1e6)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(Math.round(n)))
/** $5,551, $16, $0.35. */
export const usd = (n: number): string => (n >= 9.995 ? `$${Math.round(n).toLocaleString('en-US')}` : `$${n.toFixed(2)}`)
export const pct = (a: number, b: number): number => (b > 0 ? Math.round((100 * a) / b) : 0)

export type TextStyle = { size?: number; weight?: number; fill?: string; end?: boolean; mid?: boolean; din?: boolean; cls?: string; id?: string }
export const text = (x: number, y: number, s: string, o: TextStyle = {}): string =>
  `<text${o.id ? ` id="${o.id}"` : ''} x="${f(x)}" y="${f(y)}" font-size="${o.size ?? 14}"${o.weight ? ` font-weight="${o.weight}"` : ''} fill="${o.fill ?? 'var(--ink)'}"${o.end ? ' text-anchor="end"' : o.mid ? ' text-anchor="middle"' : ''}${o.din ? ` font-family="${DIN}"` : ''}${o.cls ? ` class="${o.cls}"` : ''}>${esc(s)}</text>`

/** A sign's big number, its unit smaller beside it. */
export const figure = (x: number, y: number, size: number, n: string, unit: string, ink: string, after = ''): string =>
  `<text x="${f(x - size * 0.03)}" y="${f(y)}" font-family="${DIN}" font-size="${f(size)}" font-weight="700" letter-spacing="${f(-size * 0.035)}" fill="${ink}">${esc(n)}${unit ? `<tspan font-size="${f(size * 0.6)}" dx="${f(size * 0.04)}">${unit}</tspan>` : ''}${after ? `<tspan font-size="${f(size * 0.21)}" letter-spacing="0" dx="${f(size * 0.1)}">${after}</tspan>` : ''}</text>`
