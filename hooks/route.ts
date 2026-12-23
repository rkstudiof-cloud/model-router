// Pure routing logic: no `$`, so the tests can drive it directly.
import type { ChatMessage, DaySplit, Decision, Delegation, Effort, Feedback, Forced, Lifetime, LogEntry, ModelTier, Route, RouterStats, Signal } from '../types'

export const TIERS: readonly ModelTier[] = ['haiku', 'sonnet', 'opus', 'fable']
export const rank = (t: ModelTier): number => TIERS.indexOf(t)
export const maxOf = (a: ModelTier, b: ModelTier): ModelTier => (rank(a) >= rank(b) ? a : b)
export const minOf = (a: ModelTier, b: ModelTier): ModelTier => (rank(a) <= rank(b) ? a : b)
export const bump = (t: ModelTier): ModelTier => TIERS[Math.min(rank(t) + 1, TIERS.length - 1)] ?? 'fable'

export const LABEL: Record<ModelTier, string> = { haiku: 'Haiku', sonnet: 'Sonnet', opus: 'Opus', fable: 'Fable' }

export function tierOf(model: string | null | undefined): ModelTier | 'other' {
  if (!model) return 'other'
  if (/opus/i.test(model)) return 'opus'
  if (/sonnet/i.test(model)) return 'sonnet'
  if (/haiku/i.test(model)) return 'haiku'
  if (/fable/i.test(model)) return 'fable'
  return 'other'
}

export const isTier = (s: string): s is ModelTier => (TIERS as readonly string[]).includes(s)
export const isEffort = (s: string): s is Effort => s === 'low' || s === 'medium' || s === 'high'

// ---------------------------------------------------------------- whose words are these

// The app wraps notes, notifications and schedules in tags and sends them as prompts, sometimes
// with the person's own words after them. Only those words say what the person wants.
const INJECTED = 'system-reminder|task-notification|scheduled-task|side-sessions-event|ci-monitor-event|local-command-stdout|local-command-stderr|local-command-caveat'
const INJECTED_BLOCK = new RegExp(`<(${INJECTED})\\b[^>]*>[\\s\\S]*?(?:</\\1>|$)`, 'gi')
const INJECTED_START = new RegExp(`^\\s*<(?:${INJECTED})\\b`, 'i')

/** The person's own words in a prompt; empty when all of it came from the app. */
export const ownWords = (text: string): string => text.replace(INJECTED_BLOCK, '').trim()

/** Your words without what you pasted; the paste itself when there is nothing else. */
export const withoutPastes = (text: string): string => text.replace(/<(pasted_content)\b[^>]*>[\s\S]*?(?:<\/\1>|$)/gi, '').trim() || text

export const startsInjected = (text: string): boolean => INJECTED_START.test(text)

const AUTOMATED: readonly string[] = [
  'task-notification',
  'scheduled-trigger',
  'peer',
  'peer-send-message',
  'projects-relay',
  'coordinator',
  'observer',
  'observer-activity',
  'auto-continuation',
  // Written in Slack or Telegram: a question asked here would wait for someone who is not here.
  'channel',
  'slack-ping',
]

/** True for a prompt nobody typed in this session: a notification, a schedule, another session, a channel, a plugin. */
export const isAutomated = (origin: { kind: string; asUser?: boolean } | undefined): boolean =>
  origin !== undefined && (AUTOMATED.includes(origin.kind) || (origin.kind === 'plugin' && origin.asUser !== true))

// ---------------------------------------------------------------- overrides

export type Override = { tier?: ModelTier; effort?: Effort }

export function detectOverride(text: string): Override | null {
  const t = text.toLowerCase()
  const o: Override = {}
  const named = t.match(/\b(?:use|switch to|run (?:this )?on)\s+(?:the\s+)?(haiku|sonnet|opus|fable)\b/)
  if (named?.[1] && isTier(named[1])) o.tier = named[1]
  if (/\b(?:go|be|stay|keep it) cheap\b|\bcheap mode\b|\bsave (?:credits|tokens)\b/.test(t)) {
    o.tier ??= 'haiku'
    o.effort ??= 'low'
  }
  if (/\bmax(?:imum)? effort\b|\bthink (?:really |very )?hard(?:er)?\b|\bultrathink\b/.test(t)) {
    o.effort = 'high'
  }
  if (/\blow effort\b|\bquick and dirty\b/.test(t)) o.effort ??= 'low'
  return o.tier || o.effort ? o : null
}

// ---------------------------------------------------------------- follow-ups and failures

const FOLLOW_UP =
  /^(?:y(?:es|ep|eah|up)?|ok(?:ay)?|k|sure|go(?: ahead| for it)?|do it|yes,? do it|continue|keep going|proceed|next|thanks?(?: you)?|ty|lgtm|sounds good|perfect|great|nice|cool|works|done|👍)[.!\s]*$/i

export const isFollowUp = (text: string): boolean => {
  const s = text.trim()
  return s.length > 0 && s.length <= 40 && FOLLOW_UP.test(s)
}

const FAILURE =
  /\b(?:still (?:fail|broken|not work|wrong|error|crash)|(?:doesn'?t|does not|didn'?t|did not|isn'?t|is not) work|same (?:error|issue|problem|bug)|that'?s (?:wrong|not (?:it|right))|not fixed|wrong again|broke (?:it|again)|didn'?t fix)/i

export const isFailureReport = (text: string): boolean => FAILURE.test(text)

// ---------------------------------------------------------------- quality signals

export const REACTIONS = ['accepted', 'correction', 'doubt', 'none'] as const
export type Reaction = (typeof REACTIONS)[number]

// Checked against 50 real replies from this user's history: Haiku with this prompt agreed with a
// careful human reading on 40; the keyword rules below found none of the 10 corrections or doubts.
export const REACTION_SYSTEM = [
  "You label how a person reacted to an AI coding assistant's previous reply. You see the END of that reply and the person's next message. Answer with one label only:",
  '- accepted: approves the previous work or builds on it (yes, proceed, merge, commit, a next step that relies on it).',
  '- correction: says the previous work was wrong, incomplete, failed or too slow, or that the assistant should have done something itself instead of handing it back.',
  '- doubt: questions whether the previous work is correct, safe or complete, or says the reply was unclear, without saying it is wrong.',
  '- none: a new unrelated request, a status question, or new information; says nothing about the quality of the previous work.',
].join('\n')

export function reactionPrompt(answerTail: string, text: string): string {
  return `PREV (end of the assistant's reply):\n…${answerTail.slice(-1500)}\n\nUSER (the person's next message):\n${text.slice(0, 2000)}\n\nLabel:`
}

export function parseReaction(reply: string | undefined): Reaction | undefined {
  const m = reply?.toLowerCase().match(/\b(accepted|correction|doubt|none)\b/)
  return m ? (m[1] as Reaction) : undefined
}

/** The fallback when no model can judge: the person's words read by rule. It catches little. */
export function ruleReaction(text: string): Reaction {
  if (isFailureReport(text)) return 'correction'
  if (isFollowUp(text)) return 'accepted'
  return 'none'
}

/** Wilson 95% interval for k of n, in whole percents. */
export function wilson(k: number, n: number): [number, number] {
  if (n === 0) return [0, 100]
  const z = 1.96
  const p = k / n
  const d = 1 + (z * z) / n
  const c = p + (z * z) / (2 * n)
  const r = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))
  return [Math.max(0, Math.round((100 * (c - r)) / d)), Math.min(100, Math.round((100 * (c + r)) / d))]
}

/** Below this many judged replies a rate is shown but called too few to trust. */
export const MIN_JUDGED = 20

/** The kind of task in a decision's reason, without what was only true of that one message. */
export const kindOf = (d: Pick<Decision, 'source' | 'reason' | 'kind'>): string | undefined =>
  d.kind ?? (d.source === 'heuristic' || d.source === 'classifier' ? d.reason.replace(/ \((?:capped at|raised|proven|Fable)[^)]*\)/g, '') : undefined)

/**
 * Kinds of task you correct more often than your work overall, by more than chance would explain:
 * the low end of the kind's 95% range is above the overall rate.
 */
export function troubledKinds(all: readonly Feedback[]): Set<string> {
  const judged = all.filter(f => VERDICTS.includes(f.signal) && !startsInjected(f.snippet))
  const bad = (l: readonly Feedback[]) => l.filter(f => f.signal === 'correction').length
  const overall = judged.length ? (100 * bad(judged)) / judged.length : 0
  const out = new Set<string>()
  for (const kind of new Set(judged.map(f => f.kind))) {
    if (kind === undefined) continue
    const mine = judged.filter(f => f.kind === kind)
    if (mine.length >= MIN_JUDGED && wilson(bad(mine), mine.length)[0] > overall) out.add(kind)
  }
  return out
}

/** One effort level more for a kind of task that keeps being corrected. */
export function raiseIfTroubled(d: Decision, troubled: ReadonlySet<string>): Decision {
  const kind = kindOf(d)
  if (d.effort === 'high' || kind === undefined || !troubled.has(kind)) return d
  return { ...d, effort: d.effort === 'low' ? 'medium' : 'high', reason: `${d.reason} (raised: you often correct these)` }
}

const pct = (n: number, d: number) => (d ? `${Math.round((100 * n) / d)}%` : '-')
const VERDICTS: readonly Signal[] = ['accepted', 'correction', 'doubt']

function rate(list: readonly Feedback[], s: Signal): string {
  const k = list.filter(f => f.signal === s).length
  if (list.length < MIN_JUDGED) return `${pct(k, list.length)} (too few)`
  const [lo, hi] = wilson(k, list.length)
  return `${pct(k, list.length)} (${lo}-${hi}%)`
}

export function formatQuality(all: readonly Feedback[]): string {
  // Before 0.6.0 app notifications were judged as if you had written them: leave those out.
  const list = all.filter(f => !startsInjected(f.snippet))
  if (list.length === 0) return 'Model router: no quality signals yet. They build up as you work.'
  const replies = list.filter(f => (REACTIONS as readonly string[]).includes(f.signal))
  const judged = list.filter(f => VERDICTS.includes(f.signal))
  const lines = ["How each model's work landed with you", '']
  lines.push('Model   judged  accepted  correction          doubt  stopped by you')
  for (const t of TIERS) {
    const mine = judged.filter(f => f.tier === t)
    const stopped = list.filter(f => f.tier === t && f.signal === 'interrupted').length
    if (!mine.length && !stopped) continue
    const n = (s: Signal) => mine.filter(f => f.signal === s).length
    lines.push(
      `${LABEL[t].padEnd(8)}${String(mine.length).padEnd(8)}${pct(n('accepted'), mine.length).padEnd(10)}${rate(mine, 'correction').padEnd(20)}${pct(n('doubt'), mine.length).padEnd(7)}${stopped}`,
    )
  }
  const routed = judged.filter(f => f.routed === true)
  const kept = judged.filter(f => f.routed === false)
  if (routed.length) {
    lines.push('', 'Does routing cost quality? Correction rate on judged replies:')
    lines.push(`  router changed your model  ${rate(routed, 'correction')} of ${routed.length}`)
    lines.push(`  your own model             ${rate(kept, 'correction')} of ${kept.length}`)
  }
  const troubled = troubledKinds(all)
  if (troubled.size) lines.push('', `Given more effort, because you correct them more than the rest: ${[...troubled].join('; ')}`)
  const asked = list.filter(f => f.signal === 'switch-accepted' || f.signal === 'switch-declined')
  if (asked.length) {
    lines.push('', 'Suggested switches:')
    for (const t of TIERS) {
      const to = asked.filter(f => f.tier === t)
      if (to.length) lines.push(`  to ${LABEL[t].padEnd(7)} asked ${to.length}, you accepted ${pct(to.filter(f => f.signal === 'switch-accepted').length, to.length)}`)
    }
  }
  lines.push(
    '',
    `${judged.length} of ${replies.length} replies carried a verdict; the rest were new requests or status questions.`,
    'Read by Haiku from your next message (it matched a careful human reading on 40 of 50 real replies).',
    'Ranges are 95% intervals. Each model gets different kinds of tasks, so compare models with care.',
  )
  return lines.join('\n')
}

// ---------------------------------------------------------------- heuristics

type Rule = { re: RegExp; w: number; why: string }

const HARD: Rule[] = [
  { re: /\barchitect(?:ure)?\b|\bsystem design\b|\bdesign (?:a|the|an) (?:system|architecture|schema|data model)\b/i, w: 3, why: 'architecture' },
  { re: /\brefactor\b.*\b(?:across|whole|entire|all|every|codebase|modules)\b|\bmigrat(?:e|ion)\b/i, w: 3, why: 'multi-file refactor or migration' },
  { re: /\bsecurity\b|\bvulnerab|\bxss\b|\bsql injection\b|\bcsrf\b|\bauth(?:entication|orization)? (?:bug|flaw|hole|bypass)/i, w: 3, why: 'security' },
  { re: /\brace condition|\bdeadlock|\bmemory leak|\bconcurren|\bflaky\b|\bintermittent|\bheisenbug/i, w: 3, why: 'tricky debugging' },
  { re: /\broot cause\b|\bwhy (?:does|is|isn'?t|doesn'?t|would|did|do)\b/i, w: 2, why: 'root-cause analysis' },
  { re: /\b(?:optimi[sz]e|performance|latency|bottleneck|scalab)/i, w: 2, why: 'performance work' },
  { re: /\btrade-?offs?\b|\bcompare (?:approaches|options|designs)\b|\bpros and cons\b/i, w: 2, why: 'design trade-offs' },
  // From this user's history: design, UX and writing drew the most "not up to the mark"
  // corrections even on Opus, and Sonnet trailed most on summarise-or-decide questions.
  {
    re: /(?<![\w./-])(?:ui|ux)(?![\w./-])|\buser experience\b|\bredesign\b|\blayout\b|\buser flow\b|\blook and feel\b|\bvisual(?:ly)?\b|\blanding page\b|\bonboarding\b|\bcopywriting\b|\bwording\b|\btone of voice\b|\bbrand(?:ing)?\b|\bdesign (?:the|a|an|this|our) (?:page|screen|flow|form|dialog|modal|dashboard|card|section)\b/i,
    w: 3,
    why: 'design, UX or writing',
  },
  {
    re: /\b(?:write|draft|rewrite|reword|polish)\b.*\b(?:copy|description|email|message|post|announcement|proposal|article|blog|release notes?|docs?|readme)\b/i,
    w: 3,
    why: 'design, UX or writing',
  },
  {
    re: /\bwhat (?:should|do|can) (?:we|i) do\b|\bwhat(?:'s| is) (?:next|the plan)\b|\bnext steps?\b|\bwhat (?:have|did) we (?:do|done|change)|\bwhere (?:are we|do we stand)\b|\bsummar(?:y|i[sz]e)\b|\b(?:are|is) (?:you|we|it|this|everything) (?:confident|sure|ready|healthy)\b|\bshould (?:we|i)\b|\brecommend|\bwhich (?:option|approach|one) (?:is|should|would)\b/i,
    w: 3,
    why: 'summarise or decide',
  },
]

const STANDARD: Rule[] = [
  { re: /\b(?:implement|build|create|add|make)\b.*\b(?:feature|endpoint|component|page|api|function|class|module|screen|hook|form|route|script|cli)s?\b/i, w: 2, why: 'feature work' },
  { re: /\bfix\b.*\b(?:bug|error|crash|issue|exception|failing|test)s?\b|\bdebug\b/i, w: 2, why: 'bug fix' },
  { re: /\b(?:write|add|update) (?:some |the )?(?:unit |integration |e2e )?tests?\b/i, w: 2, why: 'tests' },
  { re: /\brefactor\b/i, w: 1, why: 'refactor' },
  { re: /\breview\b|\bexplain how\b/i, w: 1, why: 'review or explanation' },
]

const TRIVIAL: Rule[] = [
  { re: /\b(?:rename|typo|spelling|reformat|format|lint|indent|bump (?:the )?version|add (?:a )?comment|remove (?:unused|dead) (?:imports?|code))\b/i, w: 2, why: 'mechanical edit' },
  { re: /\b(?:git (?:status|log|diff)|run (?:the )?tests?|commit (?:this|it|these))\b/i, w: 2, why: 'routine command' },
]

// Questions go to Sonnet, not Haiku: in a blind head-to-head on 40 of this user's past questions,
// Haiku matched Opus on only about a quarter, Sonnet on half to three-quarters.
const QUESTION: Rule[] = [
  { re: /^(?:what|where|which|who|when|how|is|are|does|do|did|can|could|list|show|explain|tell me)\b|\?\s*$/i, w: 1, why: 'question' },
  { re: /\b(?:translate|tl;?dr|one-liner|regex for)\b/i, w: 1, why: 'small text task' },
]

// "What I want you to do is…", "Can you fix…": a request in the shape of a question.
const REQUEST =
  /^(?:(?:so|ok(?:ay)?|now|and|also|then|hey|hi)[,\s]+)*(?:what (?:i|we)(?:'d| would)? (?:want|need|like)\b|(?:can|could|would|will) you (?:please |now |also |just )*(?!(?:tell|explain|show|list|check|confirm|say|see|find|look)\b)\w+)/i

/** Longer than this without a closing question mark, a message that opens like a question is not taken for one. */
const QUESTION_MAX = 200

const SEARCH =
  /\b(?:find|search|look|grep|locate|trace)\b.*\b(?:across|throughout|in|through) (?:the )?(?:whole |entire )?(?:codebase|repo(?:sitory)?|project|monorepo)\b|\bwhere (?:is|are)\b.*\b(?:used|defined|called|referenced|imported)\b|\ball (?:usages|references|callers|call sites)\b/i

const SIDE =
  /\b(?:separately|in (?:the )?background|meanwhile|side (?:task|quest)|in a (?:new|separate) session)\b/i

const FILES =
  /\b[\w./-]+\.(?:tsx?|jsx?|py|rb|go|rs|java|kt|swift|cs|cpp|c|h|vue|svelte|css|scss|sql|ya?ml|json|md)\b/gi

function score(rules: Rule[], text: string): { w: number; why: string[] } {
  let w = 0
  const why: string[] = []
  for (const r of rules) {
    if (r.re.test(text)) {
      w += r.w
      why.push(r.why)
    }
  }
  return { w, why }
}

export function listItems(text: string): number {
  return text.split('\n').filter(l => /^\s*(?:\d+[.)]|[-*•])\s+\S/.test(l)).length
}

export function fileCount(text: string): number {
  return new Set((text.match(FILES) ?? []).map(f => f.toLowerCase())).size
}

export type Guess = {
  tier: ModelTier
  effort: Effort
  delegate: Delegation
  reason: string
  confident: boolean
}

/** Two different strong signs of hard work in one message: worth the model above Opus, where that is allowed. */
const HARDEST = 6
/** Opus work, but not what Fable is for. */
const SOFT = new Set(['design, UX or writing', 'summarise or decide'])

function hardness(text: string): number {
  const by = new Map<string, number>()
  for (const r of HARD) if (!SOFT.has(r.why) && r.re.test(text)) by.set(r.why, Math.max(by.get(r.why) ?? 0, r.w))
  return [...by.values()].reduce((n, w) => n + w, 0)
}

export function heuristic(text: string): Guess {
  const hard = score(HARD, text)
  const std = score(STANDARD, text)
  const triv = score(TRIVIAL, text)
  const plainQuestion = !REQUEST.test(text.trim()) && (text.length <= QUESTION_MAX || /\?\s*$/.test(text))
  const ask = plainQuestion ? score(QUESTION, text) : { w: 0, why: [] }
  const files = fileCount(text)
  const items = listItems(text)
  const long = text.length > 1500

  let tier: ModelTier
  let effort: Effort
  let why: string[]
  let confident = true

  if (hardness(text) >= HARDEST) {
    tier = 'fable'
    effort = 'high'
    why = hard.why
  } else if (hard.w >= 3 || (hard.w >= 2 && (files >= 2 || long || std.w > 0)) || (hard.w >= 1 && files >= 3)) {
    tier = 'opus'
    effort = hard.w >= 3 ? 'high' : 'medium'
    why = hard.why
  } else if (hard.w >= 2) {
    // One medium-strength hard signal alone, like a "why does" question.
    tier = 'sonnet'
    effort = 'high'
    why = hard.why
    confident = false
  } else if (std.w >= 1 || files >= 2 || long || items >= 3) {
    tier = 'sonnet'
    effort = 'medium'
    why = std.why.length ? std.why : [files >= 2 ? `${files} files` : long ? 'long request' : 'multi-part request']
    if (triv.w >= 2 && std.w <= 1) confident = false
  } else if (triv.w >= 1) {
    tier = 'haiku'
    effort = 'low'
    why = triv.why
  } else if (ask.w >= 1) {
    tier = 'sonnet'
    effort = 'low'
    why = ask.why
  } else {
    tier = 'sonnet'
    effort = 'medium'
    why = ['no strong signal']
    confident = false
  }

  let delegate: Delegation = 'inline'
  if (SIDE.test(text)) delegate = 'split-session'
  else if (SEARCH.test(text)) delegate = 'scout'
  else if (items >= 3 && tier !== 'haiku' && hard.w === 0) delegate = 'parallel'
  else if (rank(tier) >= rank('opus') && hard.why.some(w => w === 'architecture' || w.startsWith('multi-file'))) delegate = 'plan-first'

  if (delegate === 'scout') why = [...why.filter(w => w !== 'no strong signal'), 'broad codebase search']
  // A pure search: the Haiku scout does the reading, so the main thread can be cheap too.
  if (delegate === 'scout' && hard.w === 0 && std.w === 0) {
    tier = 'haiku'
    effort = 'low'
    confident = true
  }

  return { tier, effort, delegate, reason: why.join(', '), confident }
}

// ---------------------------------------------------------------- classifier

export const TASKS = ['routine', 'question', 'normal', 'hard', 'hardest', 'writing', 'search', 'several'] as const
export type Task = (typeof TASKS)[number]

// Two in three of this user's messages only approve something ("yes, start phase 0"), so the
// size of the work is in the reply being approved: the classifier has to see it.
export const TASK_SYSTEM = [
  "You size the next piece of work for an AI coding assistant, to pick how strong a model it needs. You see the end of the assistant's previous reply and the person's new message. Answer with one label only.",
  'When the message approves, picks an option or says to go ahead ("yes", "start it", "build that", "proceed to the next one"), judge the work it sets off, as the previous reply describes it, not the few words that approve it.',
  '- routine: a mechanical edit or a command or two: rename, typo, commit, push, merge, run the tests, close or keep something, send what is already written.',
  '- question: a quick question or a status check that needs little work.',
  '- normal: ordinary building or fixing: a feature, a bug fix, resolving a conflict or failing check, testing something in an app, data changes, working through a list of tickets.',
  '- hard: architecture, a new system or phase of a large project, tricky debugging, security, migrations.',
  '- hardest: only when the work is hard and also very large, or has already beaten several attempts: designing a whole new system, rebuilding the core of a product, a bug that repeated fixes have not solved.',
  '- writing: design, UX, copy, scripts, emails, specs, plans, a summary, or advice on what to do.',
  '- search: finding things across a whole codebase.',
  '- several: three or more separate pieces of work that could run side by side.',
].join('\n')

export function taskPrompt(answerTail: string | undefined, text: string): string {
  const prev = answerTail ? `PREVIOUS REPLY (its end):\n…${answerTail.slice(-1500)}\n\n` : ''
  return `${prev}NEW MESSAGE:\n${text.slice(0, 4000)}\n\nLabel:`
}

export function parseTask(reply: string | undefined): Task | undefined {
  const m = reply?.toLowerCase().match(/\b(routine|question|normal|hardest|hard|writing|search|several)\b/)
  return m ? (m[1] as Task) : undefined
}

export function fromClassifier(label: string | undefined, fallback: Guess): Guess {
  switch (label) {
    case 'routine':
      return { tier: 'haiku', effort: 'low', delegate: 'inline', reason: 'classifier: mechanical edit', confident: true }
    case 'question':
      return { tier: 'sonnet', effort: 'low', delegate: 'inline', reason: 'classifier: question', confident: true }
    case 'writing':
      return { tier: 'opus', effort: 'high', delegate: 'inline', reason: 'classifier: design, writing or decision', confident: true }
    case 'normal':
      return { tier: 'sonnet', effort: 'medium', delegate: 'inline', reason: 'classifier: standard task', confident: true }
    case 'hard':
      return { tier: 'opus', effort: 'high', delegate: 'inline', reason: 'classifier: hard task', confident: true }
    case 'hardest':
      return { tier: 'fable', effort: 'high', delegate: 'inline', reason: 'classifier: hardest task', confident: true }
    case 'search':
      return { tier: 'haiku', effort: 'low', delegate: 'scout', reason: 'classifier: codebase search', confident: true }
    case 'several':
      return { tier: 'sonnet', effort: 'medium', delegate: 'parallel', reason: 'classifier: independent subtasks', confident: true }
    default:
      return fallback
  }
}

// ---------------------------------------------------------------- decision

export type DecideInput = {
  text: string
  last: Decision | null
  forced: Forced | null
  failStreak: number
  maxTier: ModelTier
  escalateAfter: number
}

export type DecideOutput = {
  decision: Decision
  failStreak: number
  /** True when the heuristics were unsure and a classifier call may refine the guess. */
  needsClassifier: boolean
  guess: Guess
}

export function decide(input: DecideInput): DecideOutput {
  const { text, last, forced, maxTier, escalateAfter } = input
  const guess = heuristic(text)

  if (forced) {
    return {
      decision: { ...forced, delegate: guess.delegate, reason: `forced with /router force`, source: 'forced' },
      failStreak: 0,
      needsClassifier: false,
      guess,
    }
  }

  const override = detectOverride(text)
  if (override) {
    const tier = override.tier ?? minOf(guess.tier, maxTier)
    return {
      decision: {
        tier,
        effort: override.effort ?? guess.effort,
        delegate: guess.delegate,
        reason: `you asked for ${override.tier ? LABEL[override.tier] : ''}${override.tier && override.effort ? ', ' : ''}${override.effort ? `${override.effort} effort` : ''}`,
        source: 'override',
      },
      failStreak: 0,
      needsClassifier: false,
      guess,
    }
  }

  if (isFollowUp(text) && last) {
    return {
      decision: { ...last, delegate: 'inline', source: 'follow-up', reason: `follow-up, same as before (${last.reason})`, held: undefined, kind: undefined, wanted: undefined },
      failStreak: input.failStreak,
      needsClassifier: false,
      guess,
    }
  }

  if (isFailureReport(text) && last) {
    const streak = input.failStreak + 1
    if (streak >= escalateAfter) {
      // One step up from what was tried: a guess never skips a model to reach Fable.
      const tier = minOf(maxOf(bump(last.tier), minOf(guess.tier, 'opus')), maxOf(maxTier, last.tier))
      return {
        decision: { tier, effort: 'high', delegate: 'inline', reason: `escalated after ${streak} failed attempts`, source: 'escalation' },
        failStreak: streak,
        needsClassifier: false,
        guess,
      }
    }
    // Mid-fix: never drop below the model already working on it.
    return {
      decision: { tier: maxOf(last.tier, minOf(guess.tier, maxTier)), effort: last.effort === 'low' ? 'medium' : last.effort, delegate: 'inline', reason: 'retrying a fix on the same model', source: 'heuristic' },
      failStreak: streak,
      needsClassifier: false,
      guess,
    }
  }

  const tier = minOf(guess.tier, maxTier)
  return {
    decision: {
      tier,
      effort: guess.effort,
      delegate: guess.delegate,
      reason: guess.reason + (tier !== guess.tier && guess.tier !== 'fable' ? ` (capped at ${LABEL[maxTier]})` : ''),
      source: guess.confident ? 'heuristic' : 'default',
    },
    failStreak: 0,
    needsClassifier: !guess.confident,
    guess,
  }
}

/**
 * Model calls a turn takes and tokens each writes, from 55,995 of this user's calls over 30 days:
 * a turn takes 5 at the median and 11 on average, and a call writes about 750 tokens.
 */
export const TURN_STEPS: Record<Effort, number> = { low: 5, medium: 11, high: 11 }
const STEP_OUTPUT = 750

/** What writing to the cache costs against plain input. It lives an hour on a plan, often five minutes on an API key. */
export type CacheTtl = '5m' | '1h'
const CACHE_WRITE: Record<CacheTtl, number> = { '5m': 1.25, '1h': 2 }

/**
 * Dollars one turn saves by moving a chat of `contextTokens` from one model to another; negative
 * when moving costs more. The new model has none of the chat in its cache, so its first call
 * writes all of it, while staying re-reads it cheaply on every call.
 */
export function turnSaving(from: ModelTier, to: ModelTier, contextTokens: number, effort: Effort, ttl: CacheTtl = '1h'): { usd: number; share: number } {
  const n = TURN_STEPS[effort]
  const a = priceOf(from, contextTokens)
  const b = priceOf(to, contextTokens)
  const stay = (n * (contextTokens * a.read + STEP_OUTPUT * a.output)) / 1e6
  const move = (contextTokens * (b.input * CACHE_WRITE[ttl] + (n - 1) * b.read) + n * STEP_OUTPUT * b.output) / 1e6
  return { usd: stay - move, share: (stay - move) / stay }
}

/** A move has to save this much of the turn's cost: the step count is a guess. */
const MIN_SHARE = 0.25

/**
 * Holds a downgrade that would cost more than it saves. Below `limit` tokens a chat is young and
 * any model may take it. Above, only a move that pays for itself within the turn goes through:
 * at current prices Haiku does up to about 100k tokens, Sonnet never. Upgrades always pass: a
 * hard task is worth the re-read.
 */
export function guardSwitch(d: Decision, running: ModelTier | null, contextTokens: number, limit: number, ttl: CacheTtl = '1h'): Decision {
  if (!running || d.tier === running || contextTokens < limit) return d
  if (d.source === 'forced' || d.source === 'override' || d.source === 'escalation') return d
  // Fable costs the same to re-read as Opus and twice as much to write: worth it from the start of a chat,
  // not for moving a long one. Fixes that keep failing are the exception, above.
  if (d.tier === 'fable') return guardSwitch({ ...d, tier: 'opus', reason: `${d.reason} (Fable only at the start of a chat)` }, running, contextTokens, limit, ttl)
  if (rank(d.tier) > rank(running)) return d
  if (turnSaving(running, d.tier, contextTokens, d.effort, ttl).share >= MIN_SHARE) return d
  const k = Math.round(contextTokens / 1000)
  return { ...d, tier: running, wanted: { tier: d.tier, why: 'size' }, held: `kept ${LABEL[running]}: a switch to ${LABEL[d.tier]} would re-read ~${k}k tokens uncached` }
}

// ---------------------------------------------------------------- long chats

/** What re-reading a chat of this size costs: on each model call, and on an average turn. */
export function chatCost(model: string, contextTokens: number): { call: number; turn: number } {
  const call = (contextTokens * priceOf(model, contextTokens).read) / 1e6
  return { call, turn: call * TURN_STEPS.medium }
}

/** What a compaction writes anew, and the summary it takes to get there: 171 real compactions, median. */
export const COMPACTED = 58_000
/** What is left of the conversation itself. A compacted chat holds this and everything that loads before you type. */
const KEPT = 45_000
/** What loads before you type, where nobody has measured it. */
const SETUP = 75_000

/** Compacting a chat that is hardly bigger than what it would leave costs more than it saves. */
export const PAYS_FROM = 1.4

/** The size a compacted chat starts from: the middle of those seen here, or what loads anyway and the summary. */
export function compactedSize(seen: readonly number[] | undefined, setup?: number): number {
  const list = [...(seen ?? [])].sort((a, b) => a - b)
  return list[list.length >> 1] ?? (setup || SETUP) + KEPT
}
const SUMMARY_OUTPUT = 8_000

/**
 * One compaction: read the chat, write the summary, and cache the short chat. It runs on the
 * session's own model: when another model has been answering, that one has no cache to read from.
 */
export function compactCost(model: string, contextTokens: number, ttl: CacheTtl = '1h', isCached = true): number {
  const p = priceOf(model, contextTokens)
  return (contextTokens * (isCached ? p.read : p.input) + SUMMARY_OUTPUT * p.output + COMPACTED * p.input * CACHE_WRITE[ttl]) / 1e6
}

/**
 * What one call saves in a chat the router compacted, against the same call with the dropped
 * tokens still there. Nothing once the chat would have reached the engine's own compaction.
 */
export function compactedCallSaving(model: string, tokens: number, dropped: number, autoCompactAt: number): number {
  return tokens + dropped >= autoCompactAt ? 0 : (dropped * priceOf(model, tokens + dropped).read) / 1e6
}

/** Asks whether a message starts a job of its own. */
export const SEPARATE_SYSTEM = [
  "You see the end of an assistant's previous reply and the person's new message in the same chat. Answer with one word: same or separate.",
  '- same: approves, corrects, asks about, continues or builds on the work in this chat, or needs what was said here to make sense.',
  '- separate: starts a new job. Someone who has not read this chat could do it from the message alone, and it does not touch the work the previous reply is about.',
  'If you are unsure, answer same.',
].join('\n')

export const parseSeparate = (reply: string | undefined): boolean => /^\W*separate\b/i.test(reply ?? '')

/** What Claude is told when the person sends a task to a chat of its own. */
export const FRESH_NOTE =
  '[model-router] The person chose to do this task in a new chat, to keep it out of this long one. Do not start the work here. If you have a tool that starts a new session, use it now with a brief that stands on its own: their request in their own words, the folder and branch, the files and decisions from this chat that matter for it, and what done looks like. If you have no such tool, write that brief in one code block and tell them to run /clear and paste it; this chat stays available with /resume.'

export const COMPACT_KEEP =
  'Keep every open task, decision and its reason, file path, branch, pull request and issue number, what was checked and how, and any question still waiting for my answer.'

/** The least a long-chat limit can be: well above what a compaction leaves, or it would not pay. */
export const MIN_LONG_CHAT = 100_000

/** After a notice, stay quiet until the chat has grown by this much more. */
export const LONG_CHAT_STEP = 200_000

export const kTokens = (n: number): string => `${Math.round(n / 1000)}k`

// ---------------------------------------------------------------- delegation guidance

export function guidance(d: Decision, plugin: string): string | undefined {
  switch (d.delegate) {
    case 'scout':
      return `[${plugin}] This needs a broad codebase search. Delegate the searching to the \`${plugin}:scout\` subagent (Haiku, read-only) and work from its summary instead of reading many files yourself.`
    case 'parallel':
      return `[${plugin}] This has several independent parts. If each takes more than a few tool calls, run them in parallel as \`${plugin}:builder\` subagents (Sonnet), at most 4, then check their results. Do small parts yourself.`
    case 'plan-first':
      return `[${plugin}] This is design-heavy. Have the \`${plugin}:architect\` subagent (Opus, read-only) produce a short plan first, then implement it.`
    case 'split-session':
      return `[${plugin}] Part of this is a separate side task. Suggest it as its own session rather than doing it inline here.`
    default:
      return undefined
  }
}

// ---------------------------------------------------------------- cost estimates

/** List prices in US dollars per million tokens. Checked 2026-12-22 against platform.claude.com/docs/en/about-claude/pricing. */
export type Price = { input: number; output: number; read: number }
const price = (input: number, output: number, read: number): Price => ({ input, output, read })

/** The version in a model id as major.minor (claude-opus-5-6 -> 5.6), or null for an alias such as "opus". */
function versionOf(model: string): number | null {
  const m = model.match(/(?:opus|sonnet|haiku|fable|mythos)-(\d{1,2})(?:-(\d{1,2})(?!\d))?/i)
  return m ? Number(m[1]) + Number(m[2] ?? 0) / 10 : null
}

/**
 * How far the engine's own prices are from the table below, by model. The engine knows new prices
 * with each release, and the rates an organization has agreed (its managed `modelPricing`).
 */
const scales = new Map<string, number>()
const seen = new Map<string, number[]>()
const SAMPLES = 20

export const priceScales = (): Record<string, number> => Object.fromEntries(scales)

export function loadPriceScales(stored: unknown): void {
  scales.clear()
  seen.clear()
  if (typeof stored !== 'object' || stored === null) return
  for (const [model, k] of Object.entries(stored)) if (typeof k === 'number' && k > 0.02 && k < 50) scales.set(model, k)
}

/**
 * Learns from one call: what the engine's running cost rose by, against the table's price for the
 * same tokens. Anything else that finished meanwhile (a subagent, a Haiku call) only adds to that
 * rise, so the lowest of the recent readings is the call's own price. True when the scale moved.
 */
export function learnPrice(model: string, u: Usage, engineUsd: number): boolean {
  const table = usd(tablePrice(model, promptOf(u)), u)
  if (!(table > 0) || !(engineUsd > 0)) return false
  const k = engineUsd / table
  if (k < 0.02 || k > 50) return false
  const list = [...(seen.get(model) ?? []), k].slice(-SAMPLES)
  seen.set(model, list)
  if (list.length < 3) return false
  const scale = Math.min(...list)
  if (Math.abs(scale / (scales.get(model) ?? 1) - 1) < 0.03) return false
  scales.set(model, scale)
  return true
}

/** The table's price, corrected by what the engine charges for that model. */
export function priceOf(model: string, promptTokens = 0): Price {
  const p = tablePrice(model, promptTokens)
  // An alias ("opus") takes the correction of the newest model of its family seen so far.
  const family = tierOf(model)
  const id = scales.has(model) || versionOf(model) !== null ? model : [...scales.keys()].filter(m => tierOf(m) === family).sort((a, b) => (versionOf(b) ?? 0) - (versionOf(a) ?? 0))[0]
  const k = (id === undefined ? undefined : scales.get(id)) ?? 1
  return k === 1 ? p : { input: p.input * k, output: p.output * k, read: p.read * k }
}

/** List prices. An id without a version is priced as the newest model of its family. */
function tablePrice(model: string, promptTokens = 0): Price {
  const v = versionOf(model) ?? Infinity
  if (/fable|mythos/i.test(model)) return v >= 5.2 ? price(8, 40, 0.2) : v >= 5.1 ? price(10, 50, 0.25) : price(10, 50, 1)
  if (/haiku/i.test(model)) {
    if (v < 5.5) return price(1, 5, 0.1)
    return promptTokens > 100_000 ? price(0.5, 2.5, 0.05) : price(0.1, 0.5, 0.01)
  }
  if (/sonnet/i.test(model)) return v >= 5.5 ? price(2, 10, 0.1) : v >= 5 ? price(2, 10, 0.2) : price(3, 15, 0.3)
  return v >= 5.5 ? price(4, 20, 0.2) : price(5, 25, 0.5)
}

export type Usage = {
  input_tokens: number
  output_tokens: number
  cache_read_input_tokens: number
  cache_creation_input_tokens: number
  /** The part of the cache writes kept for an hour (2x input); the rest are five-minute writes (1.25x). */
  ephemeral_1h_input_tokens?: number
}

const promptOf = (u: Usage): number => u.input_tokens + u.cache_read_input_tokens + u.cache_creation_input_tokens

function usd(p: Price, u: Usage): number {
  const hour = Math.min(u.ephemeral_1h_input_tokens ?? 0, u.cache_creation_input_tokens)
  return (
    (u.input_tokens * p.input +
      (u.cache_creation_input_tokens - hour) * p.input * 1.25 +
      hour * p.input * 2 +
      u.cache_read_input_tokens * p.read +
      u.output_tokens * p.output) /
    1e6
  )
}

export const estUsd = (model: string, u: Usage): number => usd(priceOf(model, promptOf(u)), u)

/**
 * What one call paid for: the chat read again, anything new, and the answer. `had` is the prompt of the
 * call before it: as much of that as had to be stored a second time (after a break, or a switch of model) is re-reading too.
 */
export function splitCost(model: string, u: Usage, had: number): { usd: number; reread: number; fresh: number; reply: number } {
  const p = priceOf(model, promptOf(u))
  const total = usd(p, u)
  const wrote = u.cache_creation_input_tokens
  const again = Math.min(wrote, Math.max(0, had - u.cache_read_input_tokens))
  const stored = usd(p, { ...u, input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0 })
  const reread = (u.cache_read_input_tokens * p.read) / 1e6 + (wrote > 0 ? (stored * again) / wrote : 0)
  const reply = (u.output_tokens * p.output) / 1e6
  return { usd: total, reread, fresh: Math.max(0, total - reread - reply), reply }
}

/** The same call had the chat stayed on one model: the `had` tokens it already held come from the cache, not into it. */
export function asIfStayed(u: Usage, had: number): Usage {
  const back = Math.min(had, u.cache_creation_input_tokens)
  return { ...u, cache_creation_input_tokens: u.cache_creation_input_tokens - back, cache_read_input_tokens: u.cache_read_input_tokens + back, ephemeral_1h_input_tokens: Math.max(0, (u.ephemeral_1h_input_tokens ?? 0) - back) }
}

export const EMPTY_STATS: RouterStats = {
  turns: 0,
  steps: { haiku: 0, sonnet: 0, opus: 0, fable: 0, other: 0 },
  estUsd: 0,
  baselineUsd: 0,
  classifierCalls: 0,
  escalations: 0,
  heldSwitches: 0,
  overrides: 0,
  compactions: 0,
  offers: 0,
  chatSavedUsd: 0,
}

export function addStats(a: RouterStats, b: Partial<RouterStats>): RouterStats {
  const steps = b.steps ?? { haiku: 0, sonnet: 0, opus: 0, fable: 0, other: 0 }
  return {
    turns: a.turns + (b.turns ?? 0),
    steps: {
      haiku: a.steps.haiku + steps.haiku,
      sonnet: a.steps.sonnet + steps.sonnet,
      opus: a.steps.opus + steps.opus,
      fable: (a.steps.fable ?? 0) + (steps.fable ?? 0),
      other: a.steps.other + steps.other,
    },
    estUsd: a.estUsd + (b.estUsd ?? 0),
    baselineUsd: a.baselineUsd + (b.baselineUsd ?? 0),
    classifierCalls: a.classifierCalls + (b.classifierCalls ?? 0),
    escalations: a.escalations + (b.escalations ?? 0),
    heldSwitches: a.heldSwitches + (b.heldSwitches ?? 0),
    overrides: a.overrides + (b.overrides ?? 0),
    // Totals kept by 0.6.0 and 0.7.0 lack some of these.
    compactions: (a.compactions ?? 0) + (b.compactions ?? 0),
    offers: (a.offers ?? 0) + (b.offers ?? 0),
    chatSavedUsd: (a.chatSavedUsd ?? 0) + (b.chatSavedUsd ?? 0),
    sparedTokens: (a.sparedTokens ?? 0) + (b.sparedTokens ?? 0),
    freshStarts: (a.freshStarts ?? 0) + (b.freshStarts ?? 0),
    checksPassed: (a.checksPassed ?? 0) + (b.checksPassed ?? 0),
    checksFailed: (a.checksFailed ?? 0) + (b.checksFailed ?? 0),
    ...(a.since !== undefined || b.since !== undefined ? { since: a.since ?? b.since } : {}),
  }
}

const KEEP_DAYS = 60

/** 2026-12-23, where the person is. */
export function dayKey(t: number): string {
  const d = new Date(t)
  const two = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`
}

const cents = (n: number): number => Math.round(n * 1e4) / 1e4

/** Adds one call to its day. */
export function addDay(prev: unknown, now: number, c: { usd: number; reread: number; fresh: number; reply: number }, isLong: boolean): Record<string, DaySplit> {
  const days = prev && typeof prev === 'object' ? (prev as Record<string, DaySplit>) : {}
  const key = dayKey(now)
  const d = days[key] ?? { usd: 0, calls: 0, reread: 0, fresh: 0, reply: 0, long: 0 }
  const day: DaySplit = { usd: cents(d.usd + c.usd), calls: d.calls + 1, reread: cents(d.reread + c.reread), fresh: cents(d.fresh + c.fresh), reply: cents(d.reply + c.reply), long: cents(d.long + (isLong ? c.reread : 0)) }
  return Object.fromEntries(Object.entries({ ...days, [key]: day }).sort(([a], [b]) => (a < b ? -1 : 1)).slice(-KEEP_DAYS))
}

/** The size from which a chat on this model is long. Haiku's price goes up fivefold past 100k tokens. */
export const longFrom = (tier: ModelTier, limit = 300_000): number => (tier === 'haiku' ? Math.min(100_000, limit) : limit)

const MESSAGES = 150

/** Adds one model call to the message it was made for. */
export function addCall(list: readonly ChatMessage[], c: { id: string; tier: ModelTier; prompt: number; usd: number; isCompacted: boolean }): ChatMessage[] {
  const last = list.at(-1)
  const mills = (n: number) => Math.round(n * 1e3) / 1e3
  const after = c.isCompacted ? { after: c.prompt } : {}
  if (last?.id === c.id) return [...list.slice(0, -1), { ...last, tier: c.tier, ctx: c.prompt, usd: mills(last.usd + c.usd), calls: last.calls + 1, ...after }]
  // Kept with the chat once a turn: what is done needs no id any more.
  const done = list.map(({ id: _, ...m }) => m)
  return [...done, { id: c.id, tier: c.tier, ctx: c.prompt, usd: mills(c.usd), calls: 1, ...after }].slice(-MESSAGES)
}

const NAMED: Record<string, ModelTier> = { Haiku: 'haiku', Sonnet: 'sonnet', Opus: 'opus', Fable: 'fable' }

/** Where messages went against where the router would have sent them. Entries that do not say are left out. */
export function routesOf(log: readonly LogEntry[]): Route[] {
  const out = new Map<string, Route>()
  for (const e of log) {
    // Before 0.10.0 the wanted model was only in the reason's words, and only when size held it.
    const said = e.wanted === undefined ? /^kept \w+: a switch to (\w+) would re-read/.exec(e.reason)?.[1] : undefined
    if (e.wanted === undefined && said === undefined && /^(you kept|kept) /.test(e.reason)) continue
    const wanted = e.wanted ?? (said !== undefined && NAMED[said] ? { tier: NAMED[said], why: 'size' as const } : undefined)
    const route = { needed: wanted?.tier ?? e.tier, ran: e.tier, ...(wanted && wanted.tier !== e.tier ? { why: wanted.why } : {}) }
    const key = `${route.needed} ${route.ran} ${route.why ?? ''}`
    out.set(key, { ...route, n: (out.get(key)?.n ?? 0) + 1 })
  }
  return [...out.values()]
}

/** Adds to the totals and to the day's own, keeping the last 60 days. */
export function addLifetimeStats(prev: Lifetime, delta: Partial<RouterStats>, now: number): Lifetime {
  const key = dayKey(now)
  const day = prev.days?.[key] ?? { usd: 0, calls: 0, saved: 0 }
  const calls = delta.steps ? delta.steps.haiku + delta.steps.sonnet + delta.steps.opus + (delta.steps.fable ?? 0) + delta.steps.other : 0
  const saved = (delta.baselineUsd ?? 0) - (delta.estUsd ?? 0) + (delta.chatSavedUsd ?? 0)
  const days = { ...prev.days, [key]: { usd: day.usd + (delta.estUsd ?? 0), calls: day.calls + calls, saved: day.saved + saved } }
  const kept = Object.fromEntries(Object.entries(days).sort(([a], [b]) => (a < b ? -1 : 1)).slice(-KEEP_DAYS))
  return { ...addStats(prev, delta), days: kept }
}

/**
 * What switching to `tier` costs up front on a chat of `contextTokens`: the new model has no
 * cache for this chat, so its first request writes the whole context to cache.
 * Staying put re-reads it from cache at a small fraction of that. Choosing the model at the start of a chat is cheap;
 * switching in a long one costs more than a few cheaper steps save.
 */
export const switchCost = (tier: ModelTier, contextTokens: number, ttl: CacheTtl = '1h'): number =>
  (contextTokens * priceOf(tier, contextTokens).input * CACHE_WRITE[ttl]) / 1_000_000

export const money = (n: number): string => (n < 0.01 ? `$${n.toFixed(4)}` : `$${n.toFixed(2)}`)

/** `suggests`: whether the router suggests models here; without it there is no switching to report. */
export function formatStats(s: RouterStats, title: string, suggests: boolean): string {
  const saved = s.baselineUsd - s.estUsd
  const pct = s.baselineUsd > 0 ? Math.round((saved / s.baselineUsd) * 100) : 0
  const chat = s.chatSavedUsd ?? 0
  const lines = [
    title,
    `  turns: ${s.turns}   model calls: Haiku ${s.steps.haiku} · Sonnet ${s.steps.sonnet} · Opus ${s.steps.opus}${s.steps.fable ? ` · Fable ${s.steps.fable}` : ''}${s.steps.other ? ` · other ${s.steps.other}` : ''}`,
    `  estimated cost: ${money(s.estUsd)}`,
    `  long chats: offered to compact ${s.offers ?? 0}   compacted ${s.compactions ?? 0}${s.freshStarts ? `   new tasks moved out ${s.freshStarts}` : ''}   ${chat < 0 ? `not yet paid back: ${money(-chat)}` : `saved: ${money(chat)}`}`,
  ]
  if (suggests) {
    lines.push(
      `  on your session model: ${money(s.baselineUsd)}   ${saved < 0 ? `extra for switching up: ${money(-saved)}` : `saved by switching: ${money(saved)} (${pct}%)`}`,
      `  classifier calls: ${s.classifierCalls}   escalations: ${s.escalations}   held switches: ${s.heldSwitches}   overrides: ${s.overrides}`,
    )
  }
  return lines.join('\n')
}

/** Totals to hand to whoever runs a trial. Counts and estimates only: no names, paths or message text. */
export function formatReport(s: RouterStats, f: readonly Feedback[], settings: Record<string, unknown>, now: number): string {
  const count = (signal: Signal) => f.filter(x => x.signal === signal).length
  const day = (t: number) => new Date(t).toISOString().slice(0, 10)
  return JSON.stringify(
    {
      from: s.since === undefined ? null : day(s.since),
      to: day(now),
      turns: s.turns,
      modelCalls: s.steps,
      estimatedUsd: Number(s.estUsd.toFixed(2)),
      longChats: { offered: s.offers ?? 0, compacted: s.compactions ?? 0, freshStarts: s.freshStarts ?? 0, savedUsd: Number((s.chatSavedUsd ?? 0).toFixed(2)) },
      switches: { accepted: count('switch-accepted'), declined: count('switch-declined') },
      replies: { accepted: count('accepted'), corrected: count('correction'), doubted: count('doubt') },
      testRuns: { passed: s.checksPassed ?? 0, failed: s.checksFailed ?? 0 },
      settings,
    },
    null,
    2,
  )
}
