// What the dashboard and the share card have in common: the face, and plain words for numbers.
import type { ModelTier } from '../types'

export const NAME: Record<ModelTier, string> = { haiku: 'Haiku', sonnet: 'Sonnet', opus: 'Opus', fable: 'Fable' }

export const UI = `system-ui,-apple-system,'Segoe UI',sans-serif`

export const f = (n: number): string => String(Math.round(n * 10) / 10)
export const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')

/** 450k, 1.2M. */
export const k = (n: number): string => (n >= 999_500 ? `${f(n / 1e6)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(Math.round(n)))
/** $5,551, $16, $0.35. */
export const usd = (n: number): string => (n >= 9.995 ? `$${Math.round(n).toLocaleString('en-US')}` : `$${n.toFixed(2)}`)
export const pct = (a: number, b: number): number => (b > 0 ? Math.round((100 * a) / b) : 0)
