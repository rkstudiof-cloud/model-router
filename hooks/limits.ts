// Plan limits: how much is used, and whether it will last until it resets.
import type { BoardLimit } from '../types'

export type LimitLevel = 'ok' | 'watch' | 'tight'
export type Limit = { kind: string; name: string; used: number; resetsAt?: number; runsOutAt?: number; level: LimitLevel }

const HOUR = 3_600_000
const WINDOWS: Record<string, { name: string; ms?: number }> = {
  five_hour: { name: '5-hour limit', ms: 5 * HOUR },
  seven_day: { name: 'weekly limit', ms: 7 * 24 * HOUR },
  spend_limit: { name: 'spend limit' },
}

export function readLimits(windows: readonly { kind: string; percentUsed: number; resetsAt?: string }[], now: number): Limit[] {
  return windows.flatMap(w => {
    const used = Math.max(0, w.percentUsed)
    if (!Number.isFinite(used)) return []
    const known = WINDOWS[w.kind]
    const at = w.resetsAt === undefined ? NaN : Date.parse(w.resetsAt)
    // Already reset: the figure is from the window before.
    if (Number.isFinite(at) && at <= now) return []
    const resetsAt = Number.isFinite(at) ? at : undefined
    let runsOutAt: number | undefined
    if (known?.ms !== undefined && resetsAt !== undefined && used > 0 && used < 100) {
      const gone = known.ms - (resetsAt - now)
      // Too early in a window the pace says nothing.
      if (gone >= known.ms * 0.1) {
        const end = now + ((100 - used) * gone) / used
        if (end < resetsAt) runsOutAt = end
      }
    }
    const early = runsOutAt !== undefined
    const level: LimitLevel = used >= 90 || (early && used >= 75) ? 'tight' : used >= 75 || (early && used >= 40) ? 'watch' : 'ok'
    return [{ kind: w.kind, name: known?.name ?? `${w.kind.replace(/_/g, ' ')} limit`, used, ...(resetsAt ? { resetsAt } : {}), ...(early ? { runsOutAt } : {}), level }]
  })
}

/** Each limit's readings, by kind, for the window it is in now. */
export type Readings = Record<string, { resetsAt: number; points: [at: number, used: number][] }>

/** Notes how much is used now, if it moved or half an hour has passed. The same object back: nothing to write. */
export function addReadings(prev: Readings | undefined, limits: readonly Limit[], now: number): Readings {
  const old = prev ?? {}
  let next = old
  for (const l of limits) {
    if (l.resetsAt === undefined || WINDOWS[l.kind]?.ms === undefined) continue
    const held = old[l.kind]
    // The same window, whatever the seconds of its reset time do.
    const points = held && Math.abs(held.resetsAt - l.resetsAt) < HOUR ? held.points : []
    const last = points.at(-1)
    // Use only grows within a window: a lower figure is an idle chat's old one.
    if (last && (l.used < last[1] || (l.used - last[1] < 0.5 && now - last[0] < HOUR / 2))) continue
    // Thinned out when there are many: the shape is what counts.
    const kept = points.length >= 160 ? points.filter((_, i) => i % 2 === 0) : points
    next = { ...next, [l.kind]: { resetsAt: l.resetsAt, points: [...kept, [now, l.used]] } }
  }
  return next
}

/** The windows as the best informed chat knows them: each chat only learns its figures from its own calls. */
export function freshest<W extends { kind: string; percentUsed: number; resetsAt?: string }>(windows: readonly W[], readings: Readings | undefined): W[] {
  return windows.map(w => {
    const held = readings?.[w.kind]
    const last = held?.points.at(-1)
    const isSame = held !== undefined && w.resetsAt !== undefined && Math.abs(held.resetsAt - Date.parse(w.resetsAt)) < HOUR
    return isSame && last && last[1] > w.percentUsed ? { ...w, percentUsed: last[1] } : w
  })
}

/** What the dashboard draws of each limit. */
export function drawnLimits(limits: readonly Limit[], readings: Readings | undefined): BoardLimit[] {
  return limits.map(l => {
    const ms = WINDOWS[l.kind]?.ms
    const held = readings?.[l.kind]
    const isSame = held !== undefined && l.resetsAt !== undefined && Math.abs(held.resetsAt - l.resetsAt) < HOUR
    return {
      name: l.name.charAt(0).toUpperCase() + l.name.slice(1),
      used: l.used,
      ...(ms !== undefined && l.resetsAt !== undefined ? { start: l.resetsAt - ms, end: l.resetsAt } : {}),
      ...(l.runsOutAt !== undefined ? { runsOutAt: l.runsOutAt } : {}),
      curve: isSame ? held.points : [],
    }
  })
}

const RANK: Record<LimitLevel, number> = { ok: 0, watch: 1, tight: 2 }
export const worst = (limits: readonly Limit[]): Limit | undefined => [...limits].sort((a, b) => RANK[b.level] - RANK[a.level] || b.used - a.used)[0]

/** "in 40 minutes", "in 3 hours", "in 2 days". */
export function inTime(ms: number): string {
  const say = (n: number, unit: string) => `in ${n} ${unit}${n === 1 ? '' : 's'}`
  if (ms < 90 * 60_000) return say(Math.max(1, Math.round(ms / 60_000)), 'minute')
  if (ms < 36 * HOUR) return say(Math.round(ms / HOUR), 'hour')
  return say(Math.round(ms / (24 * HOUR)), 'day')
}

export function limitNotice(l: Limit, now: number, compacts: boolean): string {
  const resets = l.resetsAt === undefined ? '' : `resets ${inTime(l.resetsAt - now)}`
  const pace = l.runsOutAt === undefined ? (resets ? ` It ${resets}.` : '') : ` At this pace it runs out ${inTime(l.runsOutAt - now)}${resets ? `, and it ${resets}` : ''}.`
  return `You have used ${Math.round(l.used)}% of your ${l.name}.${pace}${compacts ? ' Re-reading long chats uses the most, so the router now offers to compact them sooner.' : ''}`
}

/** Long chats are offered sooner when a limit is close: re-reading them is most of what uses it up. */
export function longChatLimit(limit: number, level: LimitLevel, least: number): number {
  if (limit <= 0 || level === 'ok') return limit
  return Math.max(least, Math.min(limit, level === 'tight' ? least : 200_000))
}
