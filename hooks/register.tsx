import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type {
  Board,
  ChatMessage,
  CompactPlan,
  Compacted,
  DashboardView,
  Decision,
  Effort,
  Feedback,
  Forced,
  LastTurn,
  Lifetime,
  LogEntry,
  PosterPrefs,
  RouterMode,
  RouterStats,
  ModelTier,
  TurnLock,
} from '../types'
import {
  COMPACT_KEEP,
  PAYS_FROM,
  addCall,
  addDay,
  compactedSize,
  longFrom,
  routesOf,
  splitCost,
  EMPTY_STATS,
  FRESH_NOTE,
  SEPARATE_SYSTEM,
  TIERS,
  addLifetimeStats,
  asIfStayed,
  parseSeparate,
  rank,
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
import { PANE, drawDashboard } from './dashboard'
import { applyProof, checkResult, recordOf, trialOf } from './evidence'
import { addReadings, drawnLimits, freshest, limitNotice, longChatLimit, readLimits, worst } from './limits'
import type { Readings } from './limits'
import { isMood, posterPage } from './poster'
import { START_TOOL, findStart, isSizable, markOf, startWith, startsOf } from './start'
import type { StartInput } from './start'
import { loadedConnectors, readSetup, usedName } from './setup'
import type { Used } from './setup'

const P = 'model-router'

// What you chose (off, pinned, your answers) is written with `lasts: 'transcript'`, so it holds when the chat is resumed.
// Bump a shape tag when that value's fields change: older stored values are then read as the initial one.
// -2: in a declined decision `tier` became the model kept. Read the old way, a "no" to Sonnet moved a chat to Sonnet.
const decision = atom({ plugin: 'model-router', key: 'decision' } as const, null, { shape: 'decision-2' })
const stats = atom({ plugin: 'model-router', key: 'stats' } as const, EMPTY_STATS, { shape: 'stats-1' })
const mode = atom({ plugin: 'model-router', key: 'mode' } as const, 'auto' as RouterMode)
const forced = atom({ plugin: 'model-router', key: 'forced' } as const, null as Forced | null)
const failStreak = atom({ plugin: 'model-router', key: 'failStreak' } as const, 0)
const sessionModel = atom({ plugin: 'model-router', key: 'sessionModel' } as const, null as string | null)
const running = atom({ plugin: 'model-router', key: 'running' } as const, null as ModelTier | null)
const ownEffort = atom({ plugin: 'model-router', key: 'ownEffort' } as const, null as string | null)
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
// The open chat message by message, and whether its next call is the first since a compaction.
const messages = atom({ plugin: 'model-router', key: 'messages' } as const, [] as readonly ChatMessage[], { shape: 'messages-1' })
const justCompacted = atom({ plugin: 'model-router', key: 'justCompacted' } as const, false)
const compactPlan = atom({ plugin: 'model-router', key: 'compactPlan' } as const, 'no' as CompactPlan)
const compacted = atom({ plugin: 'model-router', key: 'compacted' } as const, null as Compacted | null)

// The full id of the model that answered last, for prices.
const answering = atom({ plugin: 'model-router', key: 'answering' } as const, null as string | null)

// How often you kept a separate task in this chat, and the connectors and skills used since the last save.
const freshNo = atom({ plugin: 'model-router', key: 'freshNo' } as const, 0)
const usedNames = atom({ plugin: 'model-router', key: 'usedNames' } as const, {} as Record<string, number>)
// How the last test run of this turn ended.
const lastCheck = atom({ plugin: 'model-router', key: 'lastCheck' } as const, null as 'passed' | 'failed' | null)
// The dashboard: what it draws, and which of its pages is open (null: closed).
const board = atom({ plugin: 'model-router', key: 'board' } as const, null, { shape: 'board-3' })
const view = atom({ plugin: 'model-router', key: 'view' } as const, null as DashboardView | null)
const poster = atom({ plugin: 'model-router', key: 'poster' } as const, { theme: 'black', name: '' } as PosterPrefs, { shape: 'poster-3' })

// -3: totals under -2 took credit for helper agents Claude ran on cheaper models by itself.
const LIFETIME = 'lifetime-stats-3'
const LOG = 'decision-log-1'
const PRICES = 'price-scales-1'
const LOG_MAX = 300
const USED = 'used-1'
const POSTER = 'poster-1'
const LIMITS_TOLD = 'limits-told-1'
const TRIALS = 'trial-count-1'
const WELCOMED = 'welcomed-1'
const DAYS = 'days-1'
const READINGS = 'limit-readings-1'
const AFTER = 'after-compact-1'
const FEEDBACK = 'quality-signals-2'
/** Chats that were started lately, and the model each was given: a mark of the brief, never its words. */
const STARTS = 'started-chats-1'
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
  suggestFreshChat: boolean
  tryCheaper: boolean
  limitWarnings: boolean
  sharePoster: boolean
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
    suggestFreshChat: b('suggestFreshChat', false),
    tryCheaper: b('tryCheaper', false),
    limitWarnings: b('limitWarnings', true),
    sharePoster: b('sharePoster', true),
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
  await change($, LIFETIME, prev => addLifetimeStats(prev && typeof prev === 'object' && 'turns' in prev ? (prev as Lifetime) : { ...EMPTY_STATS, since: now }, delta, now))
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
    ...(d.wanted ? { wanted: d.wanted } : {}),
  }
  await change($, LOG, append(entry, LOG_MAX)).catch(() => undefined)
}

// After a main-loop turn: judge the message that started it against the previous reply, note
// whether you stopped it, and remember this turn for judging your next message.
async function recordTurn(
  $: EngineInterface,
  e: { turnId: string; answer: string; isAborted: boolean },
  judge: { on: boolean; timeoutMs: number; keepText: boolean; keepAnswer: boolean; keepResults: boolean },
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
  // Where the turn's last test run ended is a result, whatever anyone says about it.
  const check = await read($, lastCheck)
  await update($, lastCheck, () => null)
  if (check !== null && judge.keepResults) {
    await addFeedback($, { signal: check === 'passed' ? 'checks-passed' : 'checks-failed', tier: ran, routed: turn.routed, ...(turn.source ? { source: turn.source } : {}), ...(turn.kind ? { kind: turn.kind } : {}), by: 'checks', snippet: '' })
  }
  await update($, lastTurn, () => turn)
}

/**
 * How strong a model a whole task needs, for a chat that has not begun. A brief is long and names many files,
 * which misleads the keyword rules, so Haiku reads it first and the rules only stand in for it.
 */
async function sizeTask($: EngineInterface, cfg: Config, text: string): Promise<Decision> {
  const pinned = await read($, forced)
  const { guess } = decide({ text, last: null, forced: null, failStreak: 0, maxTier: cfg.maxTier, escalateAfter: cfg.escalateAfter })
  if (pinned !== null) return { ...pinned, delegate: 'inline', reason: 'forced with /router force', source: 'forced' }
  const label = cfg.useClassifier ? parseTask(await askHaiku($, TASK_SYSTEM, taskPrompt(undefined, text), 2 * cfg.classifierTimeoutMs)) : undefined
  // "several" is about sharing work out in one chat; a brief of its own is one job.
  const g = label === undefined || label === 'several' ? guess : fromClassifier(label, guess)
  let d: Decision = { tier: minOf(g.tier, cfg.maxTier), effort: g.effort, delegate: 'inline', reason: g.reason, source: g === guess ? (guess.confident ? 'heuristic' : 'default') : 'classifier' }
  const evidence = ((await $.store.get(FEEDBACK).catch(() => undefined)) as Feedback[] | undefined) ?? []
  if (cfg.judgeReactions) d = raiseIfTroubled(d, troubledKinds(evidence))
  if (cfg.tryCheaper) d = applyProof(d, evidence)
  return d
}

/** What this chat would hold once compacted: as seen here before, or its own setup and a summary. */
async function sizeAfter($: EngineInterface): Promise<number> {
  const seen = (await $.store.get(AFTER).catch(() => undefined)) as number[] | undefined
  if (seen?.length) return compactedSize(seen)
  const b = (await $.session.usage({ breakdown: 'summary' })).context.breakdown
  return compactedSize(undefined, b ? readSetup(b, undefined, 0).base : undefined)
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
): Promise<'fresh' | undefined> {
  const { model, tokens, limit } = c
  if (limit <= 0) return undefined
  const told = await read($, longChatTold)
  // Much smaller than when it was last pointed out: compacted since. (The limit itself moves with your plan's.)
  if (told !== 0 && tokens < told / 2) await update($, longChatTold, () => 0, { lasts: 'transcript' })
  if (tokens < limit) return undefined
  if (c.withAlways && (await read($, compactPlan)) === 'always') return undefined
  if (told !== 0 && tokens < told + LONG_CHAT_STEP) return undefined
  const left = await sizeAfter($)
  if (tokens < left * PAYS_FROM) return undefined
  await update($, longChatTold, () => tokens, { lasts: 'transcript' })
  const now = money(chatCost(model, tokens).turn)
  const after = money(chatCost(model, left).turn)
  await bumpStats($, { offers: 1 })
  const once = 'Compact after this reply'
  const always = `Always at ${kTokens(limit)} in this chat`
  const fresh = 'New task: use a fresh chat'
  try {
    const answer = await $.ui.ask(
      `This chat holds ${kTokens(tokens)} tokens, and re-reading them costs about ${now} on every message (an estimate). Compacting it to a summary costs about ${money(compactCost(c.session, tokens, c.ttl, tierOf(c.session) === tierOf(model)))} once, then about ${after} a message. Finer details of earlier work are lost. Compact it?`,
      { header: 'Long chat', options: [once, fresh, ...(c.withAlways ? [always] : []), 'Keep it whole'] },
    )
    if (answer === fresh) return 'fresh'
    if (answer === once) await update($, compactPlan, () => 'once' as CompactPlan, { lasts: 'transcript' })
    if (answer === always) await update($, compactPlan, () => 'always' as CompactPlan, { lasts: 'transcript' })
  } catch {
    // Dismissed, or nobody to ask.
    $.ui.toast(`This chat holds ${kTokens(tokens)} tokens: about ${now} a message to re-read. /compact or a new chat for the next task is much cheaper.`)
  }  return undefined
}

/** A separate task in a long chat pays for everything said before it. Offer it a chat of its own. */
async function offerFresh($: EngineInterface, c: { model: string; tokens: number; text: string; ms: number }): Promise<boolean> {
  const prev = await read($, lastTurn)
  if (!prev?.answerTail) return false
  const prompt = `PREVIOUS REPLY (its end):\n…${prev.answerTail.slice(-1500)}\n\nNEW MESSAGE:\n${c.text.slice(0, 4000)}\n\nWord:`
  if (!parseSeparate(await askHaiku($, SEPARATE_SYSTEM, prompt, c.ms))) return false
  const yes = 'Use a fresh chat'
  try {
    const answer = await $.ui.ask(
      `This looks like a separate task. In this ${kTokens(c.tokens)}-token chat, every message about it re-reads the rest for about ${money(chatCost(c.model, c.tokens).turn)}. Claude can hand it to a fresh chat with a short brief. Do that?`,
      { header: 'New task', options: [yes, 'Do it here'] },
    )
    if (answer === yes) return true
    await update($, freshNo, n => n + 1, { lasts: 'transcript' })
  } catch {
    // Dismissed, or nobody to ask: do it here.
  }
  return false
}

/** True for the first session to claim `key`, so that several open ones say a thing once between them. */
async function claim($: EngineInterface, store: string, key: string): Promise<boolean> {
  let first = false
  await change($, store, prev => {
    const list = Array.isArray(prev) ? (prev as string[]) : []
    first = !list.includes(key)
    return first ? [...list, key].slice(-20) : list
  })
  return first
}

/** Saves which connectors and skills this session has used since the last time. */
async function saveUsed($: EngineInterface): Promise<void> {
  const names = await read($, usedNames)
  if (Object.keys(names).length === 0) return
  await update($, usedNames, () => ({}))
  const now = await $.clock.now()
  await change($, USED, prev => {
    const old = prev && typeof prev === 'object' && 'names' in prev ? (prev as Used) : { since: now, names: {} }
    const next = { ...old.names }
    for (const [name, n] of Object.entries(names)) next[name] = { n: (next[name]?.n ?? 0) + n, last: now }
    return { ...old, names: next }
  })
}

/** Keeps how far each plan limit has come, for the line the dashboard draws. */
async function noteLimits($: EngineInterface): Promise<Readings | undefined> {
  const now = await $.clock.now()
  const limits = readLimits((await $.session.usage()).rateLimits, now)
  const held = (await $.store.get(READINGS)) as Readings | undefined
  if (addReadings(held, limits, now) === held || limits.length === 0) return held
  let next = held
  await change($, READINGS, prev => (next = addReadings(prev as Readings | undefined, limits, now)))
  return next
}

/** Reads everything the dashboard draws. */
async function refreshBoard($: EngineInterface): Promise<void> {
  const now = await $.clock.now()
  const readings = await noteLimits($).catch(() => undefined)
  const usage = await $.session.usage({ breakdown: 'summary' })
  const total = ((await $.store.get(LIFETIME)) as Lifetime | undefined) ?? { ...EMPTY_STATS, since: now }
  const list = ((await $.store.get(FEEDBACK)) as Feedback[] | undefined) ?? []
  const used = (await $.store.get(USED)) as Used | undefined
  const kept = (await $.store.get(POSTER)) as PosterPrefs | undefined
  if (kept) await update($, poster, () => ({ ...kept, theme: isMood(kept.theme) ? kept.theme : 'black' }))
  const b = usage.context.breakdown
  const models = TIERS.map(tier => {
    const mine = list.filter(f => f.tier === tier && !startsInjected(f.snippet))
    const count = (...signals: Feedback['signal'][]) => mine.filter(f => signals.includes(f.signal)).length
    // A reply you simply moved on from counts too: leaving those out would make every model look worse.
    return { tier, replies: count('accepted', 'correction', 'doubt', 'none'), pushed: count('correction') }
  }).filter(m => m.replies > 0)
  if (b) {
    // Remember since when each connector has been loaded, to tell a new one from an unused one.
    const loaded = loadedConnectors(b)
    if (loaded.some(name => used?.seen?.[name] === undefined)) {
      await change($, USED, prev => {
        const old = prev && typeof prev === 'object' && 'names' in prev ? (prev as Used) : { since: now, names: {} }
        return { ...old, seen: { ...Object.fromEntries(loaded.map(name => [name, now])), ...old.seen } }
      })
    }
  }
  const setup = b ? readSetup(b, used, now) : null
  const log = ((await $.store.get(LOG)) as LogEntry[] | undefined) ?? []
  const after = compactedSize((await $.store.get(AFTER)) as number[] | undefined, setup?.base)
  const { tokens = 0, window } = usage.context
  const chat = await read($, messages)
  // Right after a compaction nothing has been read yet: chats here usually start again from `after`.
  const size = (await read($, justCompacted)) ? Math.min(after, chat.at(-1)?.ctx ?? after) : tokens
  const next: Board = {
    at: now,
    total,
    limits: drawnLimits(readLimits(freshest(usage.rateLimits, readings), now), readings),
    days: ((await $.store.get(DAYS)) as Board['days'] | undefined) ?? {},
    routes: routesOf(log),
    ...(log[0] ? { since: log[0].at } : {}),
    chat,
    ...(size > 0 ? { size } : {}),
    ...(window ? { window } : {}),
    after,
    models,
    setup,
  }
  await update($, board, () => next)
}

async function openDashboard($: EngineInterface, page: DashboardView): Promise<boolean> {
  await update($, view, () => page)
  await refreshBoard($)
  const opened = await $.ui.open({ id: PANE, title: 'Model router' })
  return opened.isPlaced
}

/** Writes the poster page to the Claude folder and opens it in the browser. Returns where it is. */
async function sharePosterPage($: EngineInterface): Promise<string> {
  const b = await read($, board)
  if (b === null) throw new Error('nothing read yet')
  const windows = (await $.env.get('OS')) === 'Windows_NT'
  const home = (windows ? await $.env.get('USERPROFILE') : await $.env.get('HOME')) ?? '.'
  const folder = (await $.env.get('CLAUDE_CONFIG_DIR')) ?? `${home}/.claude`
  const path = `${folder}/model-router-poster.html`
  await $.fs.write(path, posterPage(b.total, b.at, await read($, poster)))
  const openers = windows ? [['cmd', '/c', 'start', '', path.replace(/\//g, '\\')]] : [['open', path], ['xdg-open', path]]
  for (const argv of openers) {
    try {
      if ((await $.process.run(argv, { timeoutMs: 8000 })).exitCode === 0) return path
    } catch {
      // Not this system's opener.
    }
  }
  $.ui.toast(`Your card is ready to share: open ${path} in a browser.`, { timeoutMs: 12_000 })
  return path
}

/** Compacts at the end of a turn when you asked for it. `/compact` is the one way that works in every kind of session. */
async function compactIfPlanned($: EngineInterface, c: { longChat: number; warns: boolean; mayAlways: boolean }): Promise<void> {
  const plan = await read($, compactPlan)
  if (plan === 'always' && !c.mayAlways) return
  const before = await read($, context)
  if (plan === 'no' || c.longChat <= 0 || (await read($, mode)) === 'off') return
  const { context: window, promptCache, rateLimits } = await $.session.usage({ breakdown: 'summary' })
  // A yes stands for the chat it was asked about, whatever the limit was then. "Always" goes by the limit of now.
  const level = c.warns ? (worst(readLimits(rateLimits, await $.clock.now()))?.level ?? 'ok') : 'ok'
  if (before < (plan === 'once' ? MIN_LONG_CHAT : Math.max(longChatLimit(c.longChat, level, MIN_LONG_CHAT), (await sizeAfter($)) * PAYS_FROM))) return
  // First, so the compaction's own turn cannot start another.
  await update($, context, () => 0)
  if (plan === 'once') await update($, compactPlan, () => 'no' as CompactPlan, { lasts: 'transcript' })
  try {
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
    const saved = dropped > 0 ? compactedCallSaving(model, tokens, dropped, c.autoCompactAt) : 0
    if (saved > 0) await bumpStats($, { chatSavedUsd: saved, sparedTokens: dropped })
    return
  }
  const saved = compactedCallSaving(model, tokens, c.dropped, c.autoCompactAt)
  if (saved > 0) await bumpStats($, { chatSavedUsd: saved, sparedTokens: c.dropped })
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
  await update($, freshNo, () => 0, { lasts: 'transcript' })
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
  '/router dashboard  your costs, limits and models, in a pane',
  '/router poster     a card of your results to share',
  '/router            what is on, and the last decision',
  '/router stats      this session and all-time costs and savings',
  '/router report     totals to share: counts and estimates, no message text',
  '/router auto       resume after /router off or force, and forget earlier answers',
  '/router off        stop everything the router does',
  '/router force <haiku|sonnet|opus|fable> [low|medium|high]   pin a model until /router auto',
]
const HELP_SUGGEST = [
  '/router log        the last 15 decisions',
  '/router quality    how each model fared, from your own words and choices',
]

export const register: Register = (on, options) => {
  const cfg = config(options)
  const help = [...HELP.filter(l => cfg.sharePoster || !l.startsWith('/router poster')), ...(cfg.suggestModels ? HELP_SUGGEST : [])].join('\n')

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'router',
      description: `Long-chat costs and model choice: dashboard, ${cfg.sharePoster ? 'poster, ' : ''}stats, report, auto, off, force <model> [effort]`,
      argumentHint: `[dashboard|${cfg.sharePoster ? 'poster|' : ''}stats|report|auto|off|force <model> [effort]]`,
    })
    // Each on its own: one that fails must not stop the next.
    await $.store.get(PRICES).then(loadPriceScales).catch(() => undefined) // else the list prices will do
    await $.store.delete(OLD_FEEDBACK).catch(() => undefined)
    if (!cfg.keepMessageText) await dropStoredText($)
    if (cfg.suggestModels) {
      await registerAgents($)
      await $.tool.register({
        name: 'size_tasks',
        description:
          'Says which model and effort the model router would give a chat for each task, before it is started. Use it to show the level of planned work. A chat you start gets its level from the router anyway: leave model and effort out of the start unless the person chose them.',
        inputSchema: {
          type: 'object',
          properties: { tasks: { type: 'array', maxItems: 20, items: { type: 'object', properties: { id: { type: 'string' }, text: { type: 'string', description: 'The whole brief, or its first 4,000 characters' } }, required: ['id', 'text'] } } },
          required: ['tasks'],
        },
        isReadOnly: true,
        isConcurrencySafe: true,
      })
    }
    if (cfg.badMaxTier !== undefined) $.ui.toast(`Model router: the setting maxTier is "${cfg.badMaxTier}". Use haiku, sonnet, opus or fable. Suggestions are off until then.`, { timeoutMs: 12_000 })
    try {
      const model = await $.session.model()
      const known = await read($, sessionModel)
      if (known === null) await update($, sessionModel, () => model)
    } catch {
      // No model yet; prompt.submit records it.
    }
    const res = await next(e)
    try {
      // Once ever, in the first session with someone at it: show where the numbers live.
      // Where there was no room to draw it, a later session tries again.
      if (e.surface !== null && (await claim($, WELCOMED, 'dashboard'))) {
        if (!(await openDashboard($, 'home'))) await $.store.delete(WELCOMED)
      }
      else if ((await read($, view)) !== null) await refreshBoard($)
    } catch {
      // /router dashboard opens it.
    }
    return res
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
    // The first message of a chat that Claude started: its level was settled when it was. Nobody may be there to ask.
    if (cfg.suggestModels && (await read($, decision)) === null && (await read($, messages)).length === 0) {
      const given = findStart(await $.store.get(STARTS).catch(() => undefined), e.text, await $.clock.now())
      if (given !== undefined) {
        const now = await $.session.model()
        await update($, sessionModel, () => now)
        await update($, decision, () => given)
        await logDecision($, '', given)
        $.ui.status(`router: ${LABEL[given.tier]} · ${given.effort}`)
        return next(e)
      }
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
    const clock = await $.clock.now()
    const limit = worst(readLimits(usage.rateLimits, clock))
    const level = cfg.limitWarnings ? (limit?.level ?? 'ok') : 'ok'
    // A long chat costs the same whoever picks the model: offered while suggestions are paused too.
    if (m !== 'off') {
      if (limit && level !== 'ok') {
        // Each window and level once, whichever session gets there first.
        const key = `${limit.kind} ${level} ${Math.round((limit.resetsAt ?? 0) / 3_600_000)}`
        if (await claim($, LIMITS_TOLD, key).catch(() => false)) $.ui.toast(limitNotice(limit, clock, cfg.longChatTokens > 0), { timeoutMs: 15_000 })
      }
      const pinned = await read($, forced)
      const lastModel = (await read($, running)) === null ? null : await read($, answering)
      const model = pinned ? pinned.tier : cfg.suggestModels && lastModel !== null ? lastModel : now
      const longAt = longChatLimit(cfg.longChatTokens, level, MIN_LONG_CHAT)
      let isFresh = false
      if (cfg.suggestFreshChat && longAt > 0 && tokens >= longAt / 2 && text.length >= 20 && !isFollowUp(text) && (await read($, freshNo)) < 2) {
        isFresh = await offerFresh($, { model, tokens, text: withoutPastes(text), ms: cfg.classifierTimeoutMs })
      }
      isFresh ||= (await offerCompact($, { model, session: now, tokens, ttl: usage.promptCache?.ttl, limit: longAt, withAlways: cfg.offerAlwaysCompact })) === 'fresh'
      if (isFresh) {
        // Handing over takes a call or two: on the model that holds this chat, not back on yours uncached.
        const holds = cfg.suggestModels ? await read($, running) : null
        const handover: Decision | null = holds === null ? null : { tier: holds, effort: 'medium', delegate: 'inline', reason: 'handing a new task over', source: 'follow-up', declined: true }
        await update($, decision, () => handover)
        await bumpStats($, { freshStarts: 1 })
        return next({ ...e, context: [...(e.context ?? []), FRESH_NOTE] })
      }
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

    // A model the router cannot rank, or Fable where maxTier stops below it, was picked on purpose:
    // leave it alone unless you name a model yourself.
    const selected = tierOf(now)
    const last = await read($, decision)
    const named = f !== null || detectOverride(text)?.tier !== undefined
    const unranked = Boolean(now) && (selected === 'other' || rank(selected) > Math.max(rank('opus'), rank(cfg.maxTier))) && !named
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

    const evidence = ((await $.store.get(FEEDBACK).catch(() => undefined)) as Feedback[] | undefined) ?? []
    if (cfg.judgeReactions) d = raiseIfTroubled(d, troubledKinds(evidence))
    if (cfg.tryCheaper) d = applyProof(d, evidence)
    // With a plan limit nearly gone Fable is not worth suggesting: it writes at twice the price of Opus.
    if (level === 'tight' && d.tier === 'fable' && (d.source === 'heuristic' || d.source === 'classifier')) d = { ...d, tier: 'opus', reason: `${d.reason} (Fable waits until your ${limit?.name ?? 'limit'} resets)` }

    // Before any reply is seen (new session, reload) nothing is "running" yet: treat the model the person
    // selected as the one holding the cache, so a first message cannot drop a long chat to a cheaper model.
    const baseline = (await read($, running)) ?? (selected === 'other' ? null : selected)
    // Now and then, early in a chat, ask to try the cheaper model on work it has no record on yet.
    if (cfg.tryCheaper && baseline !== null && tokens < cfg.switchContextTokens && trialOf(d, evidence, 0)) {
      let turn = 0
      await change($, TRIALS, prev => (turn = (typeof prev === 'number' ? prev : 0) + 1)).catch(() => undefined)
      const t = trialOf(d, evidence, turn)
      if (t) d = { ...d, tier: t.tier, source: 'trial', kind: t.kind, reason: `a trial: is ${LABEL[t.tier]} good enough for "${t.kind}"? ${t.done} result${t.done === 1 ? '' : 's'} so far` }
    }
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
      // A trial is always asked about, whatever was agreed on suggestions.
      if (always && d.source !== 'trial') answer = yes
      else if (mayAsk) try {
        const saving = baseline ? turnSaving(baseline, d.tier, tokens, d.effort, usage.promptCache?.ttl).usd : 0
        const cost =
          tokens >= 5000
            ? ` Switching re-reads this ${kTokens(tokens)}-token chat without the cache (about ${money(switchCost(d.tier, tokens, usage.promptCache?.ttl))})${saving >= 0.01 ? ` and still saves about ${money(saving)} on a typical turn` : ''}.`
            : ''
        answer = await $.ui.ask(`Model router suggests ${LABEL[d.tier]} at ${d.effort} effort for this message (${d.reason}).${cost} Switch?`, {
          header: 'Model',
          options: d.source === 'trial' ? [yes, no] : [yes, no, everyTime],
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
        d = { ...d, tier: baseline ?? d.tier, declined: true, ...(d.source === 'trial' ? {} : { wanted: { tier: suggested, why: 'you' as const } }), held: mayAsk ? `you kept ${current}` : `kept ${current}: you said no to ${LABEL[suggested]} in this chat` }
      }
      if (answer === no && d.source !== 'trial') await update($, turnedDown, list => (list.includes(suggested) ? list : [...list, suggested]), { lasts: 'transcript' })
      // A dismissed question says nothing; only a real answer is a signal.
      if (answer !== undefined && !(always && d.source !== 'trial')) {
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
        // What you set the chat to, before the router touches it: no chat it starts can go above that.
        const own = typeof e.effort === 'string' ? e.effort : null
        if ((await read($, ownEffort)) !== own) await update($, ownEffort, () => own)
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
        const ranLast = e.agentId === undefined && cfg.suggestModels ? await read($, running) : null
        const had = ranLast !== null && ranLast !== actual ? await read($, context) : 0
        const steps = { haiku: 0, sonnet: 0, opus: 0, fable: 0, other: 0 }
        steps[actual] = 1
        await bumpStats($, {
          steps,
          estUsd: estUsd(res.usage.model, res.usage),
          // Only a call the router itself moved can have saved anything: at the price of the model it was moved from.
          // A helper on a cheaper model, or a model you picked, was not the router's doing. Where a move made
          // this model take in the chat afresh, staying put would have read it from the cache.
          baselineUsd: estUsd(target?.model === undefined ? res.usage.model : e.model, had > 0 ? asIfStayed(res.usage, had) : res.usage),
        })
        const names = res.toolUses.flatMap(t => usedName(t.name, t.input) ?? [])
        if (names.length) await update($, usedNames, had => names.reduce((all, name) => ({ ...all, [name]: (all[name] ?? 0) + 1 }), had))
        // What the call paid for goes to its day; the main chat's calls also to the message they answer.
        const prompt = res.usage.input_tokens + res.usage.cache_read_input_tokens + res.usage.cache_creation_input_tokens
        const isMain = e.agentId === undefined
        const isCompacted = isMain && (await read($, justCompacted))
        const before = isMain && !isCompacted ? ((await read($, messages)).at(-1)?.ctx ?? 0) : 0
        const split = splitCost(res.usage.model, res.usage, before)
        const at = await $.clock.now()
        await change($, DAYS, prev => addDay(prev, at, split, isMain && actual !== 'other' && prompt >= longFrom(actual))).catch(() => undefined)
        if (isMain && actual !== 'other') {
          await update($, messages, list => addCall(list, { id: e.turnId, tier: actual, prompt, usd: split.usd, isCompacted }), { lasts: 'transcript' })
          if (isCompacted) {
            await update($, justCompacted, () => false)
            await change($, AFTER, append(prompt, 20)).catch(() => undefined)
          }
        }
        if (e.agentId === undefined) {
          const u = res.usage
          const tokens = u.input_tokens + u.cache_read_input_tokens + u.cache_creation_input_tokens + u.output_tokens
          await update($, context, () => tokens)
          await update($, answering, () => u.model)
          await countCompacted($, u.model, tokens)
          // The chat's own model is the one you selected or the router moved it to at your word. A skill or a
          // fallback that ran on another for a turn does not make that one the chat's.
          const selected = tierOf(await read($, sessionModel))
          if (actual !== 'other' && (target?.model !== undefined || selected === 'other' || actual === selected)) await update($, running, () => actual)
        }
      }
    } catch {
      // Accounting never breaks a turn.
    }
    return res
  })

  // A tool for planned work: the same sizing a started chat gets.
  on('tool.run', { tool: `mcp__${P}__size_tasks` }, async ($, e) => {
    const tasks = ((e as unknown as { tasks?: { id: string; text: string }[] }).tasks ?? []).slice(0, 20)
    const sized = await Promise.all(
      tasks.map(async t => {
        const d = await sizeTask($, cfg, String(t.text ?? ''))
        return { id: t.id, model: d.tier, effort: d.effort, why: d.reason, level: `${LABEL[d.tier]}, ${d.effort}` }
      }),
    )
    return { result: JSON.stringify(sized) } as never
  })

  // A chat that Claude starts: the router fills in the model and effort nobody named, and remembers them for that chat.
  on('tool.call', { tool: START_TOOL }, async ($, e, next) => {
    const call = e as unknown as StartInput
    let add = {}
    try {
      if (cfg.suggestModels && isSizable(call) && (await read($, mode)) !== 'off') {
        const text = String(call.prompt)
        const start = startWith(await sizeTask($, cfg, text), call, { model: await $.session.model(), effort: (await read($, ownEffort)) ?? undefined })
        add = start.add
        const at = await $.clock.now()
        await change($, STARTS, prev => [...startsOf(prev, at), { at, mark: markOf(text), decision: start.decision }].slice(-40))
        $.ui.toast(`Model router: "${String(call.title ?? 'New chat').slice(0, 60)}" goes to ${LABEL[start.decision.tier]} at ${start.decision.effort} effort (${start.decision.reason}).`)
      }
    } catch {
      add = {} // Sizing never stands in the way of a start.
    }
    return next({ ...e, ...add })
  })

  // How test, lint and build runs of the main chat ended. The call and its result pass through untouched.
  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const ran = await next(e)
    try {
      const out = ran.result as { stdout?: string; stderr?: string; interrupted?: boolean; backgroundTaskId?: string } | undefined
      // An error counts only as the command's own exit code: a refused or stopped call says nothing about the tests.
      const said = ran.isError ? (ran.text ?? '') : ''
      const isOver = ran.isError ? /\bexit(?:ed with)? code [1-9]/i.test(said) : !out?.interrupted && out?.backgroundTaskId === undefined
      if (e.agentId === undefined && ran.deny === undefined && isOver) {
        const check = checkResult(e.command, `${out?.stdout ?? ''}\n${out?.stderr ?? ''}\n${said}`, ran.isError === true)
        if (check !== undefined) {
          await update($, lastCheck, () => check)
          await bumpStats($, check === 'passed' ? { checksPassed: 1 } : { checksFailed: 1 })
        }
      }
    } catch {
      // Watching never breaks a tool.
    }
    return ran
  }).catch(($, e, next) => next(e))

  on('turn.complete', async ($, e, next) => {
    await saveUsed($).catch(() => undefined)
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
        keepAnswer: cfg.suggestFreshChat || (cfg.suggestModels && (cfg.judgeReactions || cfg.useClassifier)),
        keepResults: cfg.suggestModels,
      })
    } catch {
      // Recording quality never breaks a turn.
    }
    if ((await read($, view)) !== null) await refreshBoard($).catch(() => undefined)
    else await noteLimits($).catch(() => undefined)
    // Not after a stop or an error: you may want to pick that turn up as it stands.
    if (e.reason === 'answer' && !e.isAborted) await compactIfPlanned($, { longChat: cfg.longChatTokens, warns: cfg.limitWarnings, mayAlways: cfg.offerAlwaysCompact }).catch(() => undefined)
    return res
  })

  // Whoever compacts, what the router counted against the old chat is over.
  on('session.compact', async ($, e, next) => {
    const res = await next(e)
    if (e.agentId === undefined && e.trigger !== 'precompute' && res.skip === undefined) {
      await forgetSize($).catch(() => undefined)
      await update($, justCompacted, () => true).catch(() => undefined)
    }
    return res
  })

  // After /clear or /resume the process goes on with another chat.
  on('session.end', async ($, e, next) => {
    if (e.reason === 'clear' || e.reason === 'resume') {
      try {
        await forgetSize($)
        await update($, messages, () => [], { lasts: 'transcript' })
        await update($, justCompacted, () => false)
        await update($, compactPlan, () => 'no' as CompactPlan, { lasts: 'transcript' })
        await update($, turnedDown, () => [], { lasts: 'transcript' })
        await update($, alwaysSwitch, () => false, { lasts: 'transcript' })
        await update($, decision, () => null)
        await update($, lastTurn, () => null)
        await update($, freshNo, () => 0, { lasts: 'transcript' })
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
      if (!isTier(a)) return { text: `Usage: /router force <haiku|sonnet|opus|fable> [low|medium|high]` }
      const effort: Effort = isEffort(b) ? b : rank(a) >= rank('opus') ? 'high' : a === 'haiku' ? 'low' : 'medium'
      await update($, forced, () => ({ tier: a, effort }), { lasts: 'transcript' })
      return { text: `Model router: pinned to ${LABEL[a]} at ${effort} effort until /router auto.` }
    }
    if (sub === 'dashboard' || (sub === 'poster' && cfg.sharePoster)) {
      try {
        if (await openDashboard($, sub === 'poster' ? 'poster' : 'home')) return { text: sub === 'poster' ? 'Your card is in the Model router pane.' : 'The dashboard is open.' }
        if (sub === 'poster') return { text: `Your card, ready to share: ${await sharePosterPage($)}` }
      } catch {
        // No pane here: the figures follow as text.
      }
    }
    if (sub === 'stats' || sub === 'dashboard') {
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
        <Button key="dashboard" plain label="Dashboard" onPress={() => openDashboard($, 'home')} />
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

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const page = (await read($, view)) ?? 'home'
    return drawDashboard(
      $.ui.resolve(e),
      {
        board: await read($, board),
        view: page === 'poster' && !cfg.sharePoster ? 'home' : page,
        prefs: await read($, poster),
        longAt: cfg.longChatTokens,
        columns: e.props.bodyColumns,
        // Measured in the desktop app: 86 cells in 766 pixels.
        cell: e.surface === 'desktop' ? 8.8 : 8,
        surface: e.props.placement === 'widget' ? 'widget' : e.surface,
        canShare: cfg.sharePoster,
        suggests: cfg.suggestModels,
      },
      {
        compact: async () => {
          try {
            await $.command.run({ command: 'compact', args: COMPACT_KEEP })
            await refreshBoard($)
          } catch {
            $.ui.toast('Claude is busy. Try again when the reply is done.')
          }
        },
        // There is no refresh to press: every page opens on fresh numbers, and each reply brings new ones.
        view: async v => {
          await update($, view, () => v)
          await refreshBoard($).catch(() => undefined)
        },
        prefs: async p => {
          const next = { ...(await read($, poster)), ...p }
          await update($, poster, () => next)
          await $.store.set(POSTER, next)
        },
        share: async () => {
          try {
            await sharePosterPage($)
          } catch {
            $.ui.toast('The page for your card could not be written.')
          }
        },
      },
    )
  })

  on('ui.close', { id: PANE }, async ($, e, next) => {
    await update($, view, () => null)
    return next(e)
  })
}
