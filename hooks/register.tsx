import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type {
  CompactPlan,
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
  TASK_SYSTEM,
  chatCost,
  compactCost,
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

const P = 'model-router'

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

// -2: the totals under -1 were priced with the wrong table and lost writes between sessions.
const LIFETIME = 'lifetime-stats-2'
const LOG = 'decision-log-1'
const LOG_MAX = 300
const FEEDBACK = 'quality-signals-2'
const FEEDBACK_MAX = 2000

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
  switchContextTokens: number
  useClassifier: boolean
  respectManualSwitch: boolean
  showBand: boolean
  escalateAfter: number
  judgeReactions: boolean
  longChatTokens: number
  classifierTimeoutMs: number
}

function config(options: Readonly<Record<string, unknown>>): Config {
  const s = (k: string) => (typeof options[k] === 'string' ? (options[k] as string) : undefined)
  const n = (k: string, d: number) => (typeof options[k] === 'number' && Number.isFinite(options[k]) ? (options[k] as number) : d)
  const b = (k: string, d: boolean) => (typeof options[k] === 'boolean' ? (options[k] as boolean) : d)
  const maxTier = s('maxTier')
  return {
    maxTier: maxTier && isTier(maxTier) ? maxTier : 'opus',
    switchContextTokens: n('switchContextTokens', 20000),
    useClassifier: b('useClassifier', true),
    respectManualSwitch: b('respectManualSwitch', true),
    showBand: b('showBand', true),
    escalateAfter: Math.max(1, Math.round(n('escalateAfter', 2))),
    judgeReactions: b('judgeReactions', true),
    longChatTokens: n('longChatTokens', 300000),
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
  await change($, LIFETIME, prev => addStats(prev && typeof prev === 'object' && 'turns' in prev ? (prev as RouterStats) : EMPTY_STATS, delta))
}

async function bumpStats($: EngineInterface, delta: Partial<RouterStats>): Promise<void> {
  await update($, stats, s => addStats(s ?? EMPTY_STATS, delta))
  await addLifetime($, delta)
}

async function logDecision($: EngineInterface, text: string, d: Decision): Promise<void> {
  const entry: LogEntry = {
    at: await $.clock.now(),
    snippet: text.replace(/\s+/g, ' ').slice(0, 60),
    tier: d.tier,
    effort: d.effort,
    delegate: d.delegate,
    source: d.source,
    reason: d.held ?? d.reason,
  }
  await change($, LOG, append(entry, LOG_MAX))
}

// After a main-loop turn: judge the message that started it against the previous reply, note
// whether you stopped it, and remember this turn for judging your next message.
async function recordTurn(
  $: EngineInterface,
  e: { turnId: string; answer: string; isAborted: boolean },
  judge: { on: boolean; timeoutMs: number },
): Promise<void> {
  const prev = await read($, lastTurn)
  const text = await read($, reaction)
  await update($, reaction, () => null)
  if (prev && text !== null) {
    const judged = judge.on ? parseReaction(await askHaiku($, REACTION_SYSTEM, reactionPrompt(prev.answerTail, text), judge.timeoutMs)) : undefined
    await addFeedback($, {
      signal: judged ?? ruleReaction(text),
      tier: prev.tier,
      routed: prev.routed,
      ...(prev.effort ? { effort: prev.effort } : {}),
      ...(prev.source ? { source: prev.source } : {}),
      ...(prev.kind ? { kind: prev.kind } : {}),
      by: judged ? 'haiku' : 'rules',
      snippet: snip(text),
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
    answerTail: (e.answer ?? '').slice(-1500),
    ...(chose ? { effort: d.effort, source: d.source } : {}),
    ...(kind ? { kind } : {}),
  }
  if (e.isAborted) {
    await addFeedback($, { signal: 'interrupted', tier: ran, routed: turn.routed, ...(turn.source ? { source: turn.source } : {}), by: 'you', snippet: '' })
  }
  await update($, lastTurn, () => turn)
}

/**
 * Most of what a long chat costs is re-reading it on every model call, whichever model answers.
 * Ask once when it passes the limit, and again each time it has grown a good deal more, whether
 * to compact it. The compaction waits for the reply: the engine refuses one under a prompt.
 */
async function offerCompact($: EngineInterface, model: string, tokens: number, limit: number): Promise<void> {
  if (limit <= 0) return
  const told = await read($, longChatTold)
  if (tokens < limit) {
    if (told !== 0) await update($, longChatTold, () => 0) // compacted
    return
  }
  if ((await read($, compactPlan)) !== 'no') return
  if (told !== 0 && tokens < told + LONG_CHAT_STEP) return
  await update($, longChatTold, () => tokens)
  const now = money(chatCost(model, tokens).turn)
  const after = money(chatCost(model, COMPACTED).turn)
  const once = 'Compact after this reply'
  const always = `Always at ${kTokens(limit)} in this chat`
  try {
    const answer = await $.ui.ask(
      `This chat holds ${kTokens(tokens)} tokens, and re-reading them costs about ${now} on every message. Compacting it to a summary costs about ${money(compactCost(model, tokens))} once, then about ${after} a message. Finer details of earlier work are lost. Compact it?`,
      { header: 'Long chat', options: [once, always, 'Keep it whole'] },
    )
    if (answer === once) await update($, compactPlan, () => 'once' as CompactPlan)
    if (answer === always) await update($, compactPlan, () => 'always' as CompactPlan)
  } catch {
    // Dismissed, or nobody to ask.
    $.ui.toast(`This chat holds ${kTokens(tokens)} tokens: about ${now} a message to re-read. /compact or a new chat for the next task is much cheaper.`)
  }
}

/** Compacts at the end of a turn when you asked for it. `/compact` is the one way that works in every kind of session. */
async function compactIfPlanned($: EngineInterface, limit: number): Promise<void> {
  const plan = await read($, compactPlan)
  if (plan === 'no' || (await read($, context)) < limit) return
  // First, so the compaction's own turn cannot start another.
  await update($, context, () => 0)
  if (plan === 'once') await update($, compactPlan, () => 'no' as CompactPlan)
  try {
    await $.command.run({ command: 'compact', args: COMPACT_KEEP })
    await bumpStats($, { compactions: 1 })
  } catch {
    $.ui.toast('Model router could not compact this chat. Run /compact yourself.')
  }
}

export const describe = (d: Decision): string =>
  `${LABEL[d.tier]} · ${d.declined ? 'your effort' : d.effort} · ${d.delegate}: ${d.held ?? d.reason}`

const HELP = [
  '/router            current mode and last decision',
  '/router stats      this session and all-time savings',
  '/router log        the last 15 decisions',
  '/router quality    how each model fared, from your own words and choices',
  '/router auto       resume automatic routing (clears a force)',
  '/router off        stop routing; the session model handles everything',
  '/router force <haiku|sonnet|opus> [low|medium|high]   pin a model until /router auto',
].join('\n')

export const register: Register = (on, options) => {
  const cfg = config(options)

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'router',
      description: 'Model router: status, stats, log, quality, auto, off, force <model> [effort]',
      argumentHint: '[stats|log|quality|auto|off|force <model> [effort]]',
    })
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
      if (cfg.respectManualSwitch && (await read($, mode)) === 'auto' && (await read($, forced)) === null) {
        await update($, mode, () => 'paused-manual' as RouterMode)
        $.ui.toast(`Model router paused: you switched to ${now}. Run /router auto to resume.`)
      }
    }

    // Your message is the reaction to the last turn's reply. It is judged once this turn ends,
    // so the judging never delays the work. Kept even while routing is off or paused.
    if ((await read($, lastTurn)) !== null) await update($, reaction, () => text)

    const m = await read($, mode)
    const f = await read($, forced)
    if (m !== 'auto' && f === null) {
      $.ui.status(m === 'off' ? 'router: off' : 'router: paused (manual model)')
      return next(e)
    }

    const usage = await $.session.usage()
    const tokens = usage.context.tokens ?? 0
    await offerCompact($, now, tokens, cfg.longChatTokens)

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

    d = raiseIfTroubled(d, troubledKinds(((await $.store.get(FEEDBACK)) as Feedback[] | undefined) ?? []))

    // Before any reply is seen (new session, reload) nothing is "running" yet: treat the model the person
    // selected as the one holding the cache, so a first message cannot drop a long chat to a cheaper model.
    const baseline = (await read($, running)) ?? (selected === 'other' ? null : selected)
    const guarded = guardSwitch(d, baseline, tokens, cfg.switchContextTokens)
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
        const saving = baseline ? turnSaving(baseline, d.tier, tokens, d.effort).usd : 0
        const cost =
          tokens >= 5000
            ? ` Switching re-reads this ${kTokens(tokens)}-token chat without the cache (about ${money(switchCost(d.tier, tokens))})${saving >= 0.01 ? ` and still saves about ${money(saving)} on a typical turn` : ''}.`
            : ''
        answer = await $.ui.ask(`Model router suggests ${LABEL[d.tier]} at ${d.effort} effort for this message (${d.reason}).${cost} Switch?`, {
          header: 'Model',
          options: [yes, no, everyTime],
        })
        if (answer === everyTime) {
          await update($, alwaysSwitch, () => true)
          answer = yes
        }
      } catch {
        answer = undefined // dismissed, or nobody to ask: keep the current model
      }
      if (answer !== yes) {
        // Record the model that really runs, so a "yes, go on" after this neither moves nor asks again.
        d = { ...d, tier: baseline ?? d.tier, declined: true, held: mayAsk ? `you kept ${current}` : `kept ${current}: you said no to ${LABEL[suggested]} in this chat` }
      }
      if (answer === no) await update($, turnedDown, list => (list.includes(suggested) ? list : [...list, suggested]))
      // A dismissed question says nothing; only a real answer is a signal.
      if (answer !== undefined && !always) {
        await addFeedback($, {
          signal: answer === yes ? 'switch-accepted' : 'switch-declined',
          tier: suggested,
          ...(baseline ? { other: baseline } : {}),
          by: 'you',
          snippet: snip(text),
        })
      }
    }

    await update($, decision, () => d)
    await update($, failStreak, () => out.failStreak)
    if (Object.keys(delta).length) await bumpStats($, delta)
    await logDecision($, text, d)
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
            const d = await read($, decision)
            const r = await read($, running)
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

    const res = yield* next(target ? { ...e, ...target } : e)

    try {
      if (res.usage) {
        const actual = tierOf(res.usage.model)
        const base = await read($, sessionModel)
        const steps = { haiku: 0, sonnet: 0, opus: 0, other: 0 }
        steps[actual] = 1
        await bumpStats($, {
          steps,
          estUsd: estUsd(res.usage.model, res.usage),
          // A subagent's calls are counted at the session model's price too: that is what it would have cost inline.
          baselineUsd: estUsd(!base || tierOf(base) === actual ? res.usage.model : base, res.usage),
        })
        if (e.agentId === undefined) {
          const u = res.usage
          await update($, context, () => u.input_tokens + u.cache_read_input_tokens + u.cache_creation_input_tokens + u.output_tokens)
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
      await recordTurn($, e, { on: cfg.judgeReactions, timeoutMs: cfg.classifierTimeoutMs })
    } catch {
      // Recording quality never breaks a turn.
    }
    // Not after a stop or an error: you may want to pick that turn up as it stands.
    if (e.reason === 'answer' && !e.isAborted) await compactIfPlanned($, cfg.longChatTokens)
    return res
  })

  on('command.run', { command: 'router' }, async ($, e) => {
    const [sub = '', a = '', b = ''] = e.args.trim().toLowerCase().split(/\s+/)

    if (sub === 'auto' || sub === 'on') {
      await update($, mode, () => 'auto' as RouterMode)
      await update($, forced, () => null)
      await update($, turnedDown, () => [])
      await update($, alwaysSwitch, () => false)
      await update($, compactPlan, () => 'no' as CompactPlan)
      // Take whatever model is selected now as the new baseline.
      await update($, sessionModel, () => null)
      return { text: 'Model router: automatic routing on.' }
    }
    if (sub === 'off') {
      await update($, mode, () => 'off' as RouterMode)
      await update($, forced, () => null)
      $.ui.status('router: off')
      return { text: 'Model router: off. The session model handles every message until /router auto.' }
    }
    if (sub === 'force') {
      if (!isTier(a)) return { text: `Usage: /router force <haiku|sonnet|opus> [low|medium|high]` }
      const effort: Effort = isEffort(b) ? b : a === 'opus' ? 'high' : a === 'haiku' ? 'low' : 'medium'
      await update($, forced, () => ({ tier: a, effort }))
      return { text: `Model router: pinned to ${LABEL[a]} at ${effort} effort until /router auto.` }
    }
    if (sub === 'stats') {
      const s = await read($, stats)
      const life = ((await $.store.get(LIFETIME)) as RouterStats | undefined) ?? EMPTY_STATS
      const usage = await $.session.usage()
      const real = usage.cost ? `\n  actual session cost (engine): ${money(usage.cost.usd)}` : ''
      return {
        text: `${formatStats(s, 'This session')}${real}\n\n${formatStats(life, 'All sessions')}\n\nCosts are estimates from the price table in hooks/route.ts.`,
      }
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
          .map(l => `${LABEL[l.tier].padEnd(6)} ${l.effort.padEnd(6)} ${l.delegate.padEnd(13)} ${l.source.padEnd(10)} "${l.snippet}" (${l.reason})`)
          .join('\n'),
      }
    }
    if (sub === 'help') return { text: HELP }

    const d = await read($, decision)
    const m = await read($, mode)
    const f = await read($, forced)
    const state = f ? `forced to ${LABEL[f.tier]} · ${f.effort}` : m
    return {
      text: `Model router: ${state}\nLast decision: ${d ? describe(d) : 'none yet'}\n\n${HELP}`,
    }
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (!cfg.showBand || e.props.hasSurvey) return next(e)
    const d = await read($, decision)
    const m = await read($, mode)
    const f = await read($, forced)
    if (d === null && m === 'auto') return next(e)
    const s = await read($, stats)
    const saved = s.baselineUsd - s.estUsd
    const tokens = await read($, context)
    const long = cfg.longChatTokens > 0 && tokens >= cfg.longChatTokens
    const answering = (await read($, running)) ?? 'opus'
    const { Box, Button, Text } = $.ui.resolve(e)
    const active = m === 'auto' || f !== null
    const line = !active
      ? m === 'off'
        ? 'Router off'
        : 'Router paused: you picked the model'
      : d
        ? `Router: ${describe(d)}${f ? ' (forced)' : ''}`
        : 'Router: waiting for your next message'

    return (
      <Box flexDirection="row" flexWrap="wrap">
        <Text dimColor wrap="truncate-end">
          {line}
          {s.baselineUsd > 0 ? `  ·  saved ~${money(Math.max(0, saved))}` : ''}
          {long ? `  ·  chat ${kTokens(tokens)}, ~${money(chatCost(answering, tokens).turn)} a message to re-read` : ''}{' '}
        </Text>
        {active ? (
          <Button key="pause" plain label="Pause" onPress={() => update($, mode, () => 'off' as RouterMode)} />
        ) : (
          <Button
            key="resume"
            plain
            label="Resume"
            onPress={async () => {
              await update($, mode, () => 'auto' as RouterMode)
              await update($, sessionModel, () => null)
            }}
          />
        )}
      </Box>
    )
  })
}

export { HELP }
