// Plan limits: how much is used, and whether it will last until it resets.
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
