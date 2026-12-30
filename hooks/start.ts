// A chat that Claude starts gets its model and effort from the router, and keeps them for its first task.
import type { Decision, Effort, ModelTier } from '../types'
import { LABEL, minOf, rank, tierOf } from './route'

export const START_TOOL = 'mcp__ccd_session__start_session'

/** The full names a start takes. The same family as the chat that starts it is left out: it is inherited. */
const FULL: Record<ModelTier, string> = { haiku: 'claude-haiku-5-5', sonnet: 'claude-sonnet-5-6', opus: 'claude-opus-5-6', fable: 'claude-fable-5-2' }
const LEVELS = ['low', 'medium', 'high', 'xhigh', 'max']

export type StartInput = { prompt?: unknown; context?: unknown; target?: unknown; proposal_id?: unknown; initiation?: unknown; model?: unknown; effort?: unknown; title?: unknown }

/** Only a fresh chat with a brief, in this app, takes a model and an effort. */
export const isSizable = (e: StartInput): boolean =>
  typeof e.prompt === 'string' && e.prompt.trim() !== '' && e.context !== 'fork' && e.target !== 'cloud' && e.proposal_id === undefined

/** What the start is given. No chat can start a stronger one than itself, and what the caller named stays. */
export function startWith(d: Decision, e: StartInput, own: { model: string | null; effort: string | number | undefined }): { add: { model?: string; effort?: string }; decision: Decision } {
  const mine = tierOf(own.model)
  const named = typeof e.model === 'string' ? tierOf(e.model) : 'other'
  const tier = named !== 'other' ? named : mine === 'other' ? d.tier : minOf(d.tier, mine)
  const top = typeof own.effort === 'string' ? LEVELS.indexOf(own.effort) : -1
  const capped = (top >= 0 && top < LEVELS.indexOf(d.effort) ? LEVELS[top] : d.effort) as Effort
  const given = typeof e.effort === 'string' ? e.effort : undefined
  const add = {
    ...(e.model === undefined && mine !== 'other' && tier !== mine ? { model: FULL[tier] } : {}),
    ...(given === undefined ? { effort: capped } : {}),
  }
  const held = named === 'other' && rank(d.tier) > rank(tier) ? { reason: `${d.reason} (${LABEL[d.tier]} would suit it better, but a chat cannot start a stronger one)`, kind: d.kind ?? d.reason } : {}
  // Above "high" is the person's own choice: the router's top level never pulls it down.
  return { add, decision: { ...d, ...held, tier, effort: given === 'low' || given === 'medium' ? given : given === undefined ? capped : 'high', delegate: 'inline' } }
}

/** A mark of a brief that says nothing of its words. */
export function markOf(text: string): string {
  let h = 0x811c9dc5
  for (const c of text.replace(/\s+/g, ' ').trim().slice(0, 240)) h = Math.imul(h ^ c.codePointAt(0)!, 0x01000193) >>> 0
  return h.toString(36)
}

/** Every place in a first message where the brief may begin: the app puts notes and the background in front of it. */
export const briefsIn = (text: string): string[] => [text, ...[...text.matchAll(/(?:^|\n)Task:\n/g)].map(m => text.slice(m.index + m[0].length))]

export type Start = { at: number; mark: string; decision: Decision }
const DAY = 86_400_000

export const startsOf = (stored: unknown, now: number): Start[] =>
  (Array.isArray(stored) ? (stored as Start[]) : []).filter(s => typeof s?.mark === 'string' && s.decision !== undefined && now - s.at < 2 * DAY)

export function findStart(stored: unknown, text: string, now: number): Decision | undefined {
  const marks = new Set(briefsIn(text).map(markOf))
  return startsOf(stored, now).findLast(s => marks.has(s.mark))?.decision
}
