import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type {
  CompactPlan,
  Compacted,
  Decision,
  Effort,
  Feedback,
  Forced,
  LastTurn,
  LogEntry,
  RouterMode,
  RouterStats,
  ModelTier,
  TurnLock,
} from '../types'
import {
  COMPACTED,
  COMPACT_KEEP,
  EMPTY_STATS,
  LABEL,
  LONG_CHAT_STEP,
  MIN_LONG_CHAT,
  TASK_SYSTEM,
  chatCost,
  compactCost,
  compactedCallSaving,
  formatReport,
  learnPrice,
  loadPriceScales,
  priceScales,
  startsInjected,
  kTokens,
  kindOf,
  parseTask,
  raiseIfTroubled,
  taskPrompt,
  troubledKinds,
  turnSaving,
  withoutPastes,
  addStats,
  decide,
  detectOverride,
  estUsd,
  formatStats,
  fromClassifier,
  guardSwitch,
  guidance,
  isAutomated,
  isEffort,
  isFollowUp,
  isTier,
  minOf,
  ownWords,
  formatQuality,
  parseReaction,
  REACTION_SYSTEM,
  reactionPrompt,
  ruleReaction,
  money,
  switchCost,
  tierOf,
} from './route'
import type { CacheTtl } from './route'

const P = 'model-router'

// What you chose (off, pinned, your answers) is written with `lasts: 'transcript'`, so it holds when the chat is resumed.
// Bump a shape tag when that value's fields change: older stored values are then read as the initial one.
const decision = atom({ plugin: 'model-router', key: 'decision' } as const, null, { shape: 'decision-1' })
const stats = atom({ plugin: 'model-router', key: 'stats' } as const, EMPTY_STATS, { shape: 'stats-1' })
const mode = atom({ plugin: 'model-router', key: 'mode' } as const, 'auto' as RouterMode)
const forced = atom({ plugin: 'model-router', key: 'forced' } as const, null as Forced | null)
const failStreak = atom({ plugin: 'model-router', key: 'failStreak' } as const, 0)
const sessionModel = atom({ plugin: 'model-router', key: 'sessionModel' } as const, null as string | null)
const running = atom({ plugin: 'model-router', key: 'running' } as const, null as ModelTier | null)
const lock = atom({ plugin: 'model-router', key: 'lock' } as const, null as TurnLock | null)
const lastTurn = atom({ plugin: 'model-router', key: 'lastTurn' } as const, null as LastTurn | null)
const reaction = atom({ plugin: 'model-router', key: 'reaction' } as const, null as string | null)

// Models you said no to in this chat: not suggested again until /router auto.
const turnedDown = atom({ plugin: 'model-router', key: 'turnedDown' } as const, [] as readonly ModelTier[])
// You answered "always" to a suggested switch in this chat.
const alwaysSwitch = atom({ plugin: 'model-router', key: 'alwaysSwitch' } as const, false)
// How many tokens the chat held at its last model call, and at the last long-chat notice.
const context = atom({ plugin: 'model-router', key: 'context' } as const, 0)
const longChatTold = atom({ plugin: 'model-router', key: 'longChatTold' } as const, 0)
const compactPlan = atom({ plugin: 'model-router', key: 'compactPlan' } as const, 'no' as CompactPlan)
const compacted = atom({ plugin: 'model-router', key: 'compacted' } as const, null as Compacted | null)

// The full id of the model that answered last, for prices.
const answering = atom({ plugin: 'model-router', key: 'answering' } as const, null as string | null)

// -3: totals under -2 took credit for helper agents Claude ran on cheaper models by itself.
const LIFETIME = 'lifetime-stats-3'
const LOG = 'decision-log-1'
const PRICES = 'price-scales-1'
const LOG_MAX = 300
const FEEDBACK = 'quality-signals-2'
/** Where 0.3.0 kept signals, with message text. */
const OLD_FEEDBACK = 'quality-signals-1'
const FEEDBACK_MAX = 2000
/** Dollars below which a model switch goes without a notice. */
const WORTH_SAYING = 0.25

/**
 * Changes a stored value that every open session writes. A plain get-then-set loses whatever
 * another session wrote in between, so write only if the value still stands as it was read.
 */
async function change($: EngineInterface, key: string, fn: (prev: unknown) => unknown): Promise<void> {
  for (let i = 0; i < 8; i++) {
    const held = await $.store.get(key, { isVersioned: true })
    const { isSet } = await $.store.set(key, fn(held.value), { ifVersion: held.version })
    if (isSet) return
  }
}

const append = (entry: unknown, max: number) => (prev: unknown) => [...(Array.isArray(prev) ? prev : []), entry].slice(-max)

async function addFeedback($: EngineInterface, f: Omit<Feedback, 'at'>): Promise<void> {
  try {
    const entry: Feedback = { at: await $.clock.now(), ...f }
    await change($, FEEDBACK, append(entry, FEEDBACK_MAX))
  } catch {
    // Recording quality never breaks a turn.
  }
}

type Config = {
  maxTier: ModelTier
  /** A maxTier that names no model: suggestions stay off rather than guess how far they may go. */
  badMaxTier: string | undefined
  switchContextTokens: number
  useClassifier: boolean
  respectManualSwitch: boolean
  showBand: boolean
  escalateAfter: number
  judgeReactions: boolean
  longChatTokens: number
  /** Whether the router sizes messages and suggests models at all. */
  suggestModels: boolean
  offerAlwaysCompact: boolean
  switchNotice: boolean
  keepMessageText: boolean
  classifierTimeoutMs: number
}

function config(options: Readonly<Record<string, unknown>>): Config {
  const s = (k: string) => (typeof options[k] === 'string' ? (options[k] as string) : undefined)
  const n = (k: string, d: number) => (typeof options[k] === 'number' && Number.isFinite(options[k]) ? (options[k] as number) : d)
  const b = (k: string, d: boolean) => (typeof options[k] === 'boolean' ? (options[k] as boolean) : d)
  const maxTier = s('maxTier')?.trim().toLowerCase() || 'opus'
  const long = n('longChatTokens', 300000)
  return {
    maxTier: isTier(maxTier) ? maxTier : 'opus',
    badMaxTier: isTier(maxTier) ? undefined : maxTier,
    switchContextTokens: n('switchContextTokens', 20000),
    suggestModels: b('suggestModels', false) && isTier(maxTier),
    offerAlwaysCompact: b('offerAlwaysCompact', false),
    switchNotice: b('switchNotice', true),
    keepMessageText: b('keepMessageText', false),
    useClassifier: b('useClassifier', false),
    respectManualSwitch: b('respectManualSwitch', true),
    showBand: b('showBand', true),
    escalateAfter: Math.max(1, Math.round(n('escalateAfter', 2))),
    judgeReactions: b('judgeReactions', false),
    longChatTokens: long <= 0 ? 0 : Math.max(MIN_LONG_CHAT, long),
    classifierTimeoutMs: 4000,
  }
}

/** One short Haiku answer, or undefined on any failure or after `ms`. */
async function askHaiku($: EngineInterface, system: string, prompt: string, ms: number): Promise<string | undefined> {
  const stop = new AbortController()
  const timeout = $.clock.sleep(ms, { signal: stop.signal }).then(
    () => undefined,
    () => undefined,
  )
  try {
    const r = await Promise.race([
      $.model.complete({ model: 'haiku', system, prompt, maxTokens: 8 }, { signal: stop.signal }).catch(() => undefined),
      timeout,
    ])
    return r && r.isAnswered ? r.text : undefined
  } finally {
    stop.abort()
  }
}

const snip = (text: string) => text.replace(/\s+/g, ' ').slice(0, 60)

async function addLifetime($: EngineInterface, delta: Partial<RouterStats>): Promise<void> {
  const now = await $.clock.now()
  await change($, LIFETIME, prev => addStats(prev && typeof prev === 'object' && 'turns' in prev ? (prev as RouterStats) : { ...EMPTY_STATS, since: now }, delta))
}

async function bumpStats($: EngineInterface, delta: Partial<RouterStats>): Promise<void> {
  try {
    await update($, stats, s => addStats(s ?? EMPTY_STATS, delta))
    await addLifetime($, delta)
  } catch {
    // Counting never stands in the way of what is counted.
  }
}

async function logDecision($: EngineInterface, snippet: string, d: Decision): Promise<void> {
  const entry: LogEntry = {
    at: await $.clock.now(),
    snippet,
    tier: d.tier,
    effort: d.effort,
    delegate: d.delegate,
    source: d.source,
    reason: d.held ?? d.reason,
  }
  await change($, LOG, append(entry, LOG_MAX)).catch(() => undefined)
}

// After a main-loop turn: judge the message that started it against the previous reply, note
// whether you stopped it, and remember this turn for judging your next message.
async function recordTurn(
  $: EngineInterface,
  e: { turnId: string; answer: string; isAborted: boolean },
  judge: { on: boolean; timeoutMs: number; keepText: boolean; keepAnswer: boolean },
): Promise<void> {
  const prev = await read($, lastTurn)
  const text = await read($, reaction)
  await update($, reaction, () => null)
  if (judge.on && prev && text !== null) {
    const judged = parseReaction(await askHaiku($, REACTION_SYSTEM, reactionPrompt(prev.answerTail, text), judge.timeoutMs))
    await addFeedback($, {
      signal: judged ?? ruleReaction(text),
      tier: prev.tier,
      routed: prev.routed,
      ...(prev.effort ? { effort: prev.effort } : {}),
      ...(prev.source ? { source: prev.source } : {}),
      ...(prev.kind ? { kind: prev.kind } : {}),
      by: judged ? 'haiku' : 'rules',
      snippet: judge.keepText ? snip(text) : '',
    })
  }
  const ran = await read($, running)
  if (!ran) return
  const d = await read($, decision)
  const selected = tierOf(await $.session.model())
  const chose = d !== null && !d.declined && d.tier === ran
  const kind = chose ? kindOf(d) : undefined
  const turn: LastTurn = {
    turnId: e.turnId,
    tier: ran,
    routed: selected !== 'other' && selected !== ran,
    answerTail: judge.keepAnswer ? (e.answer ?? '').slice(-1500) : '',
    ...(chose ? { effort: d.effort, source: d.source } : {}),
    ...(kind ? { kind } : {}),
  }
  if (judge.on && e.isAborted) {
    await addFeedback($, { signal: 'interrupted', tier: ran, routed: turn.routed, ...(turn.source ? { source: turn.source } : {}), by: 'you', snippet: '' })
  }
  await update($, lastTurn, () => turn)
}

/**
 * Most of what a long chat costs is re-reading it on every model call, whichever model answers.
 * Ask once when it passes the limit, and again each time it has grown a good deal more, whether
 * to compact it. The compaction waits for the reply: the engine refuses one under a prompt.
 */
async function offerCompact(
  $: EngineInterface,
  // `model` answers the messages; `session` is the one you selected, which does the compacting.
  c: { model: string; session: string; tokens: number; ttl: CacheTtl | undefined; limit: number; withAlways: boolean },
): Promise<void> {
  const { model, tokens, limit } = c
  if (limit <= 0) return
  const told = await read($, longChatTold)
  if (tokens < limit) {
    if (told !== 0) await update($, longChatTold, () => 0, { lasts: 'transcript' }) // compacted
    return
  }
  if (c.withAlways && (await read($, compactPlan)) === 'always') return
  if (told !== 0 && tokens < told + LONG_CHAT_STEP) return
  await update($, longChatTold, () => tokens, { lasts: 'transcript' })
  const now = money(chatCost(model, tokens).turn)
  const after = money(chatCost(model, COMPACTED).turn)
  await bumpStats($, { offers: 1 })
  const once = 'Compact after this reply'
  const always = `Always at ${kTokens(limit)} in this chat`
  try {
    const answer = await $.ui.ask(
      `This chat holds ${kTokens(tokens)} tokens, and re-reading them costs about ${now} on every message (an estimate). Compacting it to a summary costs about ${money(compactCost(c.session, tokens, c.ttl, tierOf(c.session) === tierOf(model)))} once, then about ${after} a message. Finer details of earlier work are lost. Compact it?`,
      { header: 'Long chat', options: c.withAlways ? [once, always, 'Keep it whole'] : [once, 'Keep it whole'] },
    )
    if (answer === once) await update($, compactPlan, () => 'once' as CompactPlan, { lasts: 'transcript' })
    if (answer === always) await update($, compactPlan, () => 'always' as CompactPlan, { lasts: 'transcript' })
  } catch {
    // Dismissed, or nobody to ask.
    $.ui.toast(`This chat holds ${kTokens(tokens)} tokens: about ${now} a message to re-read. /compact or a new chat for the next task is much cheaper.`)
  }
}

/** Compacts at the end of a turn when you asked for it. `/compact` is the one way that works in every kind of session. */
async function compactIfPlanned($: EngineInterface, limit: number, mayAlways: boolean): Promise<void> {
  const plan = await read($, compactPlan)
  if (plan === 'always' && !mayAlways) return
  const before = await read($, context)
  if (plan === 'no' || limit <= 0 || before < limit || (await read($, mode)) === 'off') return
  // First, so the compaction's own turn cannot start another.
  await update($, context, () => 0)
  if (plan === 'once') await update($, compactPlan, () => 'no' as CompactPlan, { lasts: 'transcript' })
  try {
    const { context: window, promptCache } = await $.session.usage({ breakdown: 'summary' })
    const autoCompactAt = window.breakdown?.autoCompactThreshold ?? window.window
    await $.command.run({ command: 'compact', args: COMPACT_KEEP })
    await update($, compacted, () => ({ before, autoCompactAt }))
    const session = await $.session.model()
    const last = (await read($, answering)) ?? session
    await bumpStats($, { compactions: 1, chatSavedUsd: -compactCost(session, before, promptCache?.ttl, tierOf(session) === tierOf(last)) })
  } catch {
    $.ui.toast('Model router could not compact this chat. Run /compact yourself.')
  }
}

/** Counts what a compaction the router made saves on this call, in a chat that is now `tokens` long. */
async function countCompacted($: EngineInterface, model: string, tokens: number): Promise<void> {
  const c = await read($, compacted)
  if (c === null) return
  if (c.dropped === undefined) {
    // The first call since: what is gone is what the compaction dropped.
    const dropped = c.before - tokens
    await update($, compacted, () => (dropped > 0 ? { ...c, dropped } : null))
    if (dropped > 0) await bumpStats($, { chatSavedUsd: compactedCallSaving(model, tokens, dropped, c.autoCompactAt) })
    return
  }
  const saved = compactedCallSaving(model, tokens, c.dropped, c.autoCompactAt)
  if (saved > 0) await bumpStats($, { chatSavedUsd: saved })
}

/** With `keepMessageText` off nothing you wrote stays on disk, what earlier versions kept included. */
async function dropStoredText($: EngineInterface): Promise<void> {
  const clean = (keep: (e: { snippet?: string }) => boolean) => async (key: string) => {
    const list = (await $.store.get(key)) as { snippet?: string }[] | undefined
    if (!Array.isArray(list) || !list.some(e => e.snippet)) return
    await change($, key, prev => (Array.isArray(prev) ? prev : []).filter(keep).map(e => ({ ...e, snippet: '' })))
  }
  await clean(() => true)(LOG).catch(() => undefined)
  // Without the words, signals judged from notifications could no longer be told apart: drop them now.
  await clean(e => !startsInjected(e.snippet ?? ''))(FEEDBACK).catch(() => undefined)
}

export const describe = (d: Decision): string =>
  `${LABEL[d.tier]} · ${d.declined ? 'your effort' : d.effort} · ${d.delegate}: ${d.held ?? d.reason}`

/** Forgets how long the chat was, when it is not that chat any more. */
async function forgetSize($: EngineInterface): Promise<void> {
  await update($, context, () => 0)
  await update($, compacted, () => null)
  await update($, longChatTold, () => 0, { lasts: 'transcript' })
}

/** Back to automatic, with every earlier answer forgotten. */
async function resume($: EngineInterface): Promise<void> {
  await update($, mode, () => 'auto' as RouterMode, { lasts: 'transcript' })
  await update($, forced, () => null, { lasts: 'transcript' })
  await update($, turnedDown, () => [], { lasts: 'transcript' })
  await update($, alwaysSwitch, () => false, { lasts: 'transcript' })
  await update($, compactPlan, () => 'no' as CompactPlan, { lasts: 'transcript' })
  // Take whatever model is selected now as the new baseline.
  await update($, sessionModel, () => null)
}

async function stop($: EngineInterface): Promise<void> {
  await update($, mode, () => 'off' as RouterMode, { lasts: 'transcript' })
  await update($, forced, () => null, { lasts: 'transcript' })
  await update($, compactPlan, () => 'no' as CompactPlan, { lasts: 'transcript' })
}

/** The helpers the router's delegation notes point to. */
async function registerAgents($: EngineInterface): Promise<void> {
  await $.agent.register({
    name: 'scout',
    description:
      'Cheap read-only codebase explorer (Haiku). Use for broad searches across many files; it returns a short summary with file paths and line numbers, not file dumps.',
    prompt:
      'You are a fast, read-only code scout. Search the codebase to answer the question you are given. Never edit files. Reply with a compact summary: the answer, then the relevant file paths with line numbers and one line on each. No file dumps.',
    model: 'haiku',
    effort: 'low',
    disallowedTools: ['Edit', 'Write', 'NotebookEdit', 'Agent'],
    maxTurns: 40,
  })
  await $.agent.register({
    name: 'builder',
    description:
      'Implements one self-contained piece of work (Sonnet). Use for independent subtasks that can run in parallel; give it the exact files, the goal and what done looks like.',
    prompt:
      'You implement one well-scoped piece of work. Stay inside the files and goal you are given. When done, reply with what you changed (files, one line each), how you checked it, and anything left undone.',
    model: 'sonnet',
    effort: 'medium',
    disallowedTools: ['Agent'],
  })
  await $.agent.register({
    name: 'architect',
    description:
      'Read-only planner for design-heavy work (Opus, high effort). Use before multi-file refactors, migrations or architecture changes; it returns a short step-by-step plan.',
    prompt:
      'You are a senior architect. Read what you need, edit nothing, and return a concise plan: the approach and why, the files to change in order, risks, and how to verify. Keep it under 40 lines.',
    model: 'opus',
    effort: 'high',
    disallowedTools: ['Edit', 'Write', 'NotebookEdit', 'Agent'],
  })
}

const HELP = [
  '/router            what is on, and the last decision',
  '/router stats      this session and all-time costs and savings',
  '/router report     totals to share: counts and estimates, no message text',
  '/router auto       resume after /router off or force, and forget earlier answers',
  '/router off        stop everything the router does',
  '/router force <haiku|sonnet|opus> [low|medium|high]   pin a model until /router auto',
]
const HELP_SUGGEST = [
  '/router log        the last 15 decisions',
  '/router quality    how each model fared, from your own words and choices',
]

export const register: Register = (on, options) => {
  const cfg = config(options)
  const help = [...HELP, ...(cfg.suggestModels ? HELP_SUGGEST : [])].join('\n')

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'router',
      description: 'Long-chat costs and model choice: status, stats, report, auto, off, force <model> [effort]',
      argumentHint: '[stats|report|auto|off|force <model> [effort]]',
    })
    // Each on its own: one that fails must not stop the next.
    await $.store.get(PRICES).then(loadPriceScales).catch(() => undefined) // else the list prices will do
    await $.store.delete(OLD_FEEDBACK).catch(() => undefined)
    if (!cfg.keepMessageText) await dropStoredText($)
    if (cfg.suggestModels) await registerAgents($)
    if (cfg.badMaxTier !== undefined) $.ui.toast(`Model router: the setting maxTier is "${cfg.badMaxTier}". Use haiku, sonnet or opus. Suggestions are off until then.`, { timeoutMs: 12_000 })
    try {
      const model = await $.session.model()
      const known = await read($, sessionModel)
      if (known === null) await update($, sessionModel, () => model)
    } catch {
      // No model yet; prompt.submit records it.
    }
    return next(e)
  })

  on('prompt.submit', async ($, e, next) => {
    // Slash commands, hidden prompts, and prompts folded into a running turn are not routed:
    // changing the model inside a turn would cost the prompt cache.
    if (e.isMeta || e.turnId !== undefined) return next(e)
    // "Compact after this reply" was about the reply before this one.
    if ((await read($, compactPlan)) === 'once') await update($, compactPlan, () => 'no' as CompactPlan, { lasts: 'transcript' })
    if (e.command) {
      // A command that asks the model runs as you set the session, not on the last message's pick.
      await update($, decision, () => null)
      return next(e)
    }
    // Nobody typed this: a notification, a schedule, another session. There is no one to ask and
    // nothing to judge. Its turn carries on with the model and effort of the work it belongs to.
    const text = ownWords(e.text)
    if (isAutomated(e.origin) || (text === '' && e.text.trim() !== '')) return next(e)

    // The person changed the model themselves: stop overriding it.
    const now = await $.session.model()
    const known = await read($, sessionModel)
    if (known === null) {
      await update($, sessionModel, () => now)
    } else if (known !== now) {
      await update($, sessionModel, () => now)
      // The last model to answer is no longer the one the next message would run on.
      await update($, running, () => null)
      if (cfg.suggestModels && cfg.respectManualSwitch && (await read($, mode)) === 'auto' && (await read($, forced)) === null) {
        await update($, mode, () => 'paused-manual' as RouterMode, { lasts: 'transcript' })
        $.ui.toast(`Model router paused: you switched to ${now}. Run /router auto to resume.`)
      }
    }

    const m = await read($, mode)
    const usage = await $.session.usage()
    const tokens = usage.context.tokens ?? 0
    // A long chat costs the same whoever picks the model: offered while suggestions are paused too.
    if (m !== 'off') {
      const pinned = await read($, forced)
      const last = (await read($, running)) === null ? null : await read($, answering)
      await offerCompact($, {
        model: pinned ? pinned.tier : cfg.suggestModels && last !== null ? last : now,
        session: now,
        tokens,
        ttl: usage.promptCache?.ttl,
        limit: cfg.longChatTokens,
        withAlways: cfg.offerAlwaysCompact,
      })
    }
    if (!cfg.suggestModels) return next(e)

    // Your message is the reaction to the last turn's reply. It is judged once this turn ends,
    // so the judging never delays the work. Kept even while routing is off or paused.
    if (cfg.judgeReactions && (await read($, lastTurn)) !== null) await update($, reaction, () => text)

    const f = await read($, forced)
    if (m !== 'auto' && f === null) {
      $.ui.status(m === 'off' ? 'router: off' : 'router: paused (manual model)')
      return next(e)
    }

    // A model outside Haiku, Sonnet and Opus (Fable, say) was picked on purpose and cannot be ranked
    // against them: leave it alone unless you name a model yourself.
    const selected = tierOf(now)
    const last = await read($, decision)
    const named = f !== null || detectOverride(text)?.tier !== undefined
    const unranked = Boolean(now) && selected === 'other' && !named
    // "yes" with nothing routed before it (after a command, or a reload): no reason to move.
    if (unranked || (f === null && last === null && isFollowUp(text))) {
      await update($, decision, () => null)
      $.ui.status(unranked ? 'router: idle (your model)' : undefined)
      return next(e)
    }

    // What you pasted is material; what you wrote around it says what to do with it.
    const ask = withoutPastes(text)
    const out = decide({
      text: ask,
      last,
      forced: f,
      failStreak: await read($, failStreak),
      maxTier: cfg.maxTier,
      escalateAfter: cfg.escalateAfter,
    })
    let d = out.decision
    const delta: Partial<RouterStats> = {}

    if (out.needsClassifier && cfg.useClassifier && ask.length >= 12) {
      const prev = await read($, lastTurn)
      const label = parseTask(await askHaiku($, TASK_SYSTEM, taskPrompt(prev?.answerTail, ask), cfg.classifierTimeoutMs))
      delta.classifierCalls = 1
      if (label !== undefined) {
        const g = fromClassifier(label, out.guess)
        const tier = minOf(g.tier, cfg.maxTier)
        d = { tier, effort: g.effort, delegate: g.delegate === 'inline' ? out.guess.delegate : g.delegate, reason: g.reason, source: 'classifier' }
      }
    }

    if (cfg.judgeReactions) d = raiseIfTroubled(d, troubledKinds(((await $.store.get(FEEDBACK).catch(() => undefined)) as Feedback[] | undefined) ?? []))

    // Before any reply is seen (new session, reload) nothing is "running" yet: treat the model the person
    // selected as the one holding the cache, so a first message cannot drop a long chat to a cheaper model.
    const baseline = (await read($, running)) ?? (selected === 'other' ? null : selected)
    const guarded = guardSwitch(d, baseline, tokens, cfg.switchContextTokens, usage.promptCache?.ttl)
    if (guarded.held) delta.heldSwitches = 1
    if (d.source === 'escalation') delta.escalations = 1
    if (d.source === 'override' || d.source === 'forced') delta.overrides = 1
    d = guarded

    // The router only suggests a model switch; the person confirms it. Their own picks
    // (/router force, "use opus") are already confirmed.
    if (d.tier !== baseline && d.source !== 'forced' && d.source !== 'override') {
      const current = baseline ? LABEL[baseline] : 'your current model'
      const suggested = d.tier
      const refused = await read($, turnedDown)
      // Two failed fixes are news worth asking about again; a second typo is not.
      const always = await read($, alwaysSwitch)
      const mayAsk = d.source === 'escalation' || !refused.includes(suggested)
      const yes = `Switch to ${LABEL[d.tier]}`
      const no = `Stay on ${current}`
      const everyTime = 'Always switch in this chat'
      let answer: string | undefined
      if (always) answer = yes
      else if (mayAsk) try {
        const saving = baseline ? turnSaving(baseline, d.tier, tokens, d.effort, usage.promptCache?.ttl).usd : 0
        const cost =
          tokens >= 5000
            ? ` Switching re-reads this ${kTokens(tokens)}-token chat without the cache (about ${money(switchCost(d.tier, tokens, usage.promptCache?.ttl))})${saving >= 0.01 ? ` and still saves about ${money(saving)} on a typical turn` : ''}.`
            : ''
        answer = await $.ui.ask(`Model router suggests ${LABEL[d.tier]} at ${d.effort} effort for this message (${d.reason}).${cost} Switch?`, {
          header: 'Model',
          options: [yes, no, everyTime],
        })
        if (answer === everyTime) {
          await update($, alwaysSwitch, () => true, { lasts: 'transcript' })
          answer = yes
        }
      } catch {
        answer = undefined // dismissed, or nobody to ask: keep the current model
      }
      if (answer !== yes) {
        // Record the model that really runs, so a "yes, go on" after this neither moves nor asks again.
        d = { ...d, tier: baseline ?? d.tier, declined: true, held: mayAsk ? `you kept ${current}` : `kept ${current}: you said no to ${LABEL[suggested]} in this chat` }
      }
      if (answer === no) await update($, turnedDown, list => (list.includes(suggested) ? list : [...list, suggested]), { lasts: 'transcript' })
      // A dismissed question says nothing; only a real answer is a signal.
      if (answer !== undefined && !always) {
        await addFeedback($, {
          signal: answer === yes ? 'switch-accepted' : 'switch-declined',
          tier: suggested,
          ...(baseline ? { other: baseline } : {}),
          by: 'you',
          snippet: cfg.keepMessageText ? snip(text) : '',
        })
      }
    }

    await update($, decision, () => d)
    await update($, failStreak, () => out.failStreak)
    if (Object.keys(delta).length) await bumpStats($, delta)
    await logDecision($, cfg.keepMessageText ? snip(text) : '', d)
    $.ui.status(`router: ${LABEL[d.tier]}${d.declined ? '' : ` · ${d.effort}`}${d.delegate !== 'inline' ? ` · ${d.delegate}` : ''}`)

    const note = guidance(d, P)
    return next(note ? { ...e, context: [...(e.context ?? []), note] } : e)
  }).catch(($, e, next) => next(e))

  // Every model request of a turn. The model and effort are locked when the turn starts,
  // so tool steps inside one turn never switch model.
  on('turn.step', async function* ($, e, next) {
    let target: { model?: ModelTier; effort?: Effort } | null = null
    try {
      if (e.agentId === undefined) {
        const m = await read($, mode)
        const f = await read($, forced)
        if (m === 'auto' || f !== null) {
          let l = await read($, lock)
          if (l === null || l.turnId !== e.turnId) {
            // A decision left from before suggestions were turned off counts for nothing.
            const d = cfg.suggestModels ? await read($, decision) : null
            const r = cfg.suggestModels || f !== null ? await read($, running) : null
            // A reload mid-turn: keep the model the turn has been running on.
            // A forced model holds for commands and notifications too, not only routed messages.
            const use = f ?? d
            const tier = e.index === 0 ? (use?.tier ?? null) : r
            // After a declined switch the model stays the one you were on, at your own effort.
            const effort = f !== null || !d?.declined ? (use?.effort ?? null) : null
            l = { turnId: e.turnId, tier, effort: e.index === 0 ? effort : null }
            const fresh = l
            await update($, lock, () => fresh)
          }
          if (l.tier !== null) {
            const sameModel = tierOf(e.model) === l.tier
            // "high" is the router's top level: it never pulls down a session you set higher.
            const above = l.effort === 'high' && (e.effort === 'xhigh' || e.effort === 'max' || typeof e.effort === 'number')
            const sameEffort = l.effort === null || e.effort === undefined || e.effort === l.effort || above
            if (!(sameModel && sameEffort)) {
              // Same family: keep the exact model id (an alias could name a newer version and lose the cache).
              target = sameModel ? {} : { model: l.tier }
              if (!sameEffort && l.effort !== null) target.effort = l.effort
              if (target.model === undefined && target.effort === undefined) target = null
            }
          }
        }
      }
    } catch {
      target = null
    }

    const spent = async () => (e.agentId === undefined ? (await $.session.usage()).cost?.usd : undefined)
    const costBefore = await spent().catch(() => undefined)

    const res = yield* next(target ? { ...e, ...target } : e)

    try {
      if (res.usage) {
        const costAfter = await spent()
        if (costBefore !== undefined && costAfter !== undefined && learnPrice(res.usage.model, res.usage, costAfter - costBefore)) {
          // Only this model's: the others may be newer in another open session.
          const { model } = res.usage
          await change($, PRICES, prev => ({ ...(typeof prev === 'object' && prev !== null ? prev : {}), [model]: priceScales()[model] }))
        }
        const actual = tierOf(res.usage.model)
        const steps = { haiku: 0, sonnet: 0, opus: 0, other: 0 }
        steps[actual] = 1
        await bumpStats($, {
          steps,
          estUsd: estUsd(res.usage.model, res.usage),
          // Only a call the router itself moved can have saved anything: at the price of the model it was moved from.
          // A helper on a cheaper model, or a model you picked, was not the router's doing.
          baselineUsd: estUsd(target?.model === undefined ? res.usage.model : e.model, res.usage),
        })
        if (e.agentId === undefined) {
          const u = res.usage
          const tokens = u.input_tokens + u.cache_read_input_tokens + u.cache_creation_input_tokens + u.output_tokens
          await update($, context, () => tokens)
          await update($, answering, () => u.model)
          await countCompacted($, u.model, tokens)
          if (actual !== 'other') await update($, running, () => actual)
        }
      }
    } catch {
      // Accounting never breaks a turn.
    }
    return res
  })

  on('turn.complete', async ($, e, next) => {
    if (e.agentId !== undefined) return next(e)
    try {
      await bumpStats($, { turns: 1 })
    } catch {
      // ignore
    }
    const res = await next(e)
    try {
      await recordTurn($, e, {
        on: cfg.suggestModels && cfg.judgeReactions,
        timeoutMs: cfg.classifierTimeoutMs,
        keepText: cfg.keepMessageText,
        keepAnswer: cfg.suggestModels && (cfg.judgeReactions || cfg.useClassifier),
      })
    } catch {
      // Recording quality never breaks a turn.
    }
    // Not after a stop or an error: you may want to pick that turn up as it stands.
    if (e.reason === 'answer' && !e.isAborted) await compactIfPlanned($, cfg.longChatTokens, cfg.offerAlwaysCompact)
    return res
  })

  // Whoever compacts, what the router counted against the old chat is over.
  on('session.compact', async ($, e, next) => {
    const res = await next(e)
    if (e.agentId === undefined && e.trigger !== 'precompute' && res.skip === undefined) await forgetSize($).catch(() => undefined)
    return res
  })

  // After /clear or /resume the process goes on with another chat.
  on('session.end', async ($, e, next) => {
    if (e.reason === 'clear' || e.reason === 'resume') {
      try {
        await forgetSize($)
        await update($, compactPlan, () => 'no' as CompactPlan, { lasts: 'transcript' })
        await update($, turnedDown, () => [], { lasts: 'transcript' })
        await update($, alwaysSwitch, () => false, { lasts: 'transcript' })
        await update($, decision, () => null)
        await update($, lastTurn, () => null)
        await update($, reaction, () => null)
        await update($, running, () => null)
      } catch {
        // The next chat asks again; nothing is lost.
      }
    }
    return next(e)
  })

  // You switched models yourself. The engine prices the re-read, at your organization's rates if it has any.
  on('classic.PostModelSwitch', async ($, e, next) => {
    const res = await next(e)
    try {
      const byHand = e.source === 'command' || e.source === 'picker' || e.source === 'sdk'
      if (cfg.switchNotice && byHand && e.prompt_cache_warm && e.estimated_cache_write_usd >= WORTH_SAYING && (await read($, mode)) !== 'off' && (await read($, forced)) === null) {
        $.ui.toast(
          `Your next message re-reads this ${kTokens(e.context_tokens)}-token chat on the new model: about ${money(e.estimated_cache_write_usd)} once. Switching back soon costs little; a new chat costs least.`,
          { timeoutMs: 12_000 },
        )
      }
    } catch {
      // A notice never breaks a switch.
    }
    return res
  })

  on('command.run', { command: 'router' }, async ($, e) => {
    const [sub = '', a = '', b = ''] = e.args.trim().toLowerCase().split(/\s+/)

    if (sub === 'auto' || sub === 'on') {
      await resume($)
      return { text: cfg.suggestModels ? 'Model router: automatic routing on.' : 'Model router: on. It watches long chats; model suggestions are turned off in settings.' }
    }
    if (sub === 'off') {
      await stop($)
      $.ui.status('router: off')
      return { text: 'Model router: off. The session model handles every message until /router auto.' }
    }
    if (sub === 'force') {
      if (!isTier(a)) return { text: `Usage: /router force <haiku|sonnet|opus> [low|medium|high]` }
      const effort: Effort = isEffort(b) ? b : a === 'opus' ? 'high' : a === 'haiku' ? 'low' : 'medium'
      await update($, forced, () => ({ tier: a, effort }), { lasts: 'transcript' })
      return { text: `Model router: pinned to ${LABEL[a]} at ${effort} effort until /router auto.` }
    }
    if (sub === 'stats') {
      const s = await read($, stats)
      const life = ((await $.store.get(LIFETIME)) as RouterStats | undefined) ?? EMPTY_STATS
      const usage = await $.session.usage()
      const real = usage.cost ? `\n  actual session cost (engine): ${money(usage.cost.usd)}` : ''
      return {
        text: `${formatStats(s, 'This session', cfg.suggestModels)}${real}\n\n${formatStats(life, 'All sessions', cfg.suggestModels)}\n\nEstimates, not a bill: list prices, corrected by what the engine charges for each model.`,
      }
    }
    if (sub === 'report') {
      const life = ((await $.store.get(LIFETIME)) as RouterStats | undefined) ?? EMPTY_STATS
      const signals = ((await $.store.get(FEEDBACK)) as Feedback[] | undefined) ?? []
      const settings = { longChatTokens: cfg.longChatTokens, suggestModels: cfg.suggestModels, useClassifier: cfg.useClassifier, judgeReactions: cfg.judgeReactions, offerAlwaysCompact: cfg.offerAlwaysCompact }
      return { text: formatReport(life, signals, settings, await $.clock.now()) }
    }
    if (sub === 'quality') {
      return { text: formatQuality(((await $.store.get(FEEDBACK)) as Feedback[] | undefined) ?? []) }
    }
    if (sub === 'log') {
      const log = ((await $.store.get(LOG)) as LogEntry[] | undefined) ?? []
      if (log.length === 0) return { text: 'Model router: no decisions logged yet.' }
      return {
        text: log
          .slice(-15)
          .map(l => `${LABEL[l.tier].padEnd(6)} ${l.effort.padEnd(6)} ${l.delegate.padEnd(13)} ${l.source.padEnd(10)} ${l.snippet ? `"${l.snippet}" ` : ''}(${l.reason})`)
          .join('\n'),
      }
    }
    if (sub === 'help') return { text: help }

    const d = await read($, decision)
    const m = await read($, mode)
    const f = await read($, forced)
    const state = f ? `forced to ${LABEL[f.tier]} · ${f.effort}` : m
    return {
      text: cfg.suggestModels
        ? `Model router: ${state}\nLast decision: ${d ? describe(d) : 'none yet'}\n\n${help}`
        : `Model router: ${m === 'off' ? 'off' : 'on'}${f ? `, ${state}` : ''}\nLong chats: ${cfg.longChatTokens > 0 ? `offers to compact past ${kTokens(cfg.longChatTokens)} tokens` : 'not watched'}. Model suggestions: off in settings.\n\n${help}`,
    }
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (!cfg.showBand || e.props.hasSurvey) return next(e)
    const d = await read($, decision)
    const m = await read($, mode)
    const f = await read($, forced)
    if (cfg.suggestModels && d === null && m === 'auto') return next(e)
    const s = await read($, stats)
    const saved = cfg.suggestModels ? s.baselineUsd - s.estUsd : 0
    const tokens = await read($, context)
    const long = cfg.longChatTokens > 0 && tokens >= cfg.longChatTokens
    const priced = f ? f.tier : ((await read($, answering)) ?? 'opus')
    // Without suggestions there is something to say only about a long chat, a pinned model or being off.
    if (!cfg.suggestModels && m !== 'off' && f === null && !long) return next(e)
    const { Box, Button, Text } = $.ui.resolve(e)
    const active = m === 'auto' || f !== null || !cfg.suggestModels && m !== 'off'
    const line = !active
      ? m === 'off'
        ? 'Router off'
        : 'Router paused: you picked the model'
      : !cfg.suggestModels
        ? f
          ? `Router: pinned to ${LABEL[f.tier]} · ${f.effort}`
          : 'Long chat'
      : d
        ? `Router: ${describe(d)}${f ? ' (forced)' : ''}`
        : 'Router: waiting for your next message'

    return (
      <Box flexDirection="row" flexWrap="wrap">
        <Text dimColor wrap="truncate-end">
          {line}
          {cfg.suggestModels && s.baselineUsd > 0 ? `  ·  saved ~${money(Math.max(0, saved))}` : ''}
          {long ? `  ·  chat ${kTokens(tokens)}, ~${money(chatCost(priced, tokens).turn)} a message to re-read` : ''}{' '}
        </Text>
        {active ? (
          <Button key="pause" plain label="Pause" onPress={() => stop($)} />
        ) : (
          <Button
            key="resume"
            plain
            label="Resume"
            onPress={() => resume($)}
          />
        )}
      </Box>
    )
  })
}

