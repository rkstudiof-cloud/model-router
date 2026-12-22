export type ModelTier = 'haiku' | 'sonnet' | 'opus' | 'fable'
export type Effort = 'low' | 'medium' | 'high'
export type Delegation = 'inline' | 'scout' | 'parallel' | 'plan-first' | 'split-session'
export type RouterMode = 'auto' | 'off' | 'paused-manual'
export type DecisionSource =
  | 'heuristic'
  | 'classifier'
  | 'override'
  | 'follow-up'
  | 'forced'
  | 'escalation'
  | 'trial'
  | 'default'

export type Decision = {
  tier: ModelTier
  effort: Effort
  delegate: Delegation
  reason: string
  source: DecisionSource
  /** The kind of task, where `reason` says something else (a trial). */
  kind?: string
  /** Set when the cache guard kept the previous model instead of switching. */
  held?: string
  /** Set when the person turned down the suggested switch: `tier` is the model kept, its effort untouched. */
  declined?: boolean
}

export type Forced = { tier: ModelTier; effort: Effort }

/** The model a running turn is locked to, so a turn never switches mid-way. */
export type TurnLock = { turnId: string; tier: ModelTier | null; effort: Effort | null }

/** `fable` is absent in totals kept before 0.9.0, which counted it under `other`. */
export type TierTally = { haiku: number; sonnet: number; opus: number; fable?: number; other: number }

export type RouterStats = {
  turns: number
  steps: TierTally
  /** Estimated dollars spent on the models the router picked. */
  estUsd: number
  /** The same, with each call the router moved priced on the model it was moved from. */
  baselineUsd: number
  classifierCalls: number
  escalations: number
  heldSwitches: number
  overrides: number
  /** Chats compacted at your word; absent in totals kept by 0.6.0. */
  compactions?: number
  /** Times the router offered to compact a long chat. */
  offers?: number
  /** Estimated dollars those compactions saved, less what they cost: below zero until they pay back. */
  chatSavedUsd?: number
  /** Tokens later calls did not re-read because a chat was compacted. */
  sparedTokens?: number
  /** Separate tasks sent to a chat of their own. */
  freshStarts?: number
  /** Test, lint and build runs seen in the main chat. */
  checksPassed?: number
  checksFailed?: number
  /** When these totals began. */
  since?: number
}

export type DayTotal = { usd: number; calls: number; saved: number }
/** All-time totals with the last days one by one, by UTC date. */
export type Lifetime = RouterStats & { days?: Record<string, DayTotal> }

export type PosterPrefs = { theme: 'night' | 'ember' | 'aurora'; headline?: 'saved' | 'spared' | 'calls'; name: string }

/** Everything the dashboard draws, read once and kept until it is refreshed. */
export type Board = {
  at: number
  total: Lifetime
  limits: { kind: string; name: string; used: number; resetsAt?: number; runsOutAt?: number; level: 'ok' | 'watch' | 'tight' }[]
  models: { tier: ModelTier; judged: number; corrected: number; passed: number; failed: number }[]
  setup: { base: number; items: { name: string; tokens: number; note?: string }[]; unused: { name: string; tokens: number; days: number }[] } | null
}

/** A chat the router compacted: its size before, then the tokens dropped once the next call shows them. */
export type Compacted = { before: number; dropped?: number; autoCompactAt: number }

/** What you answered when a chat got long: compact it after this reply (that turn only), every time, or not. */
export type CompactPlan = 'no' | 'once' | 'always'

/**
 * A quality signal about one turn of work, or about a suggested switch.
 * accepted / correction / doubt / none: your next message, read in the light of the reply it
 * answers (none: a new request or status question, no verdict). interrupted: you stopped the
 * turn. switch-accepted / switch-declined: your answer to a suggested model switch.
 */
export type Signal =
  | 'accepted'
  | 'correction'
  | 'doubt'
  | 'none'
  | 'interrupted'
  | 'switch-accepted'
  | 'switch-declined'
  | 'checks-passed'
  | 'checks-failed'

export type Feedback = {
  at: number
  signal: Signal
  /** The model the signal is about: the one that did the judged turn, or the suggested one. */
  tier: ModelTier
  /** switch-*: the model you were on. */
  other?: ModelTier
  /** How the router chose for the judged turn, when it chose. */
  effort?: Effort
  source?: DecisionSource
  /** The kind of task the router took it for, so kinds that go wrong can be given more effort. */
  kind?: string
  /** True when the judged turn ran on a different model than the one you selected. */
  routed?: boolean
  /** Who read the signal: Haiku, the fallback rules, or your own action. */
  by: 'haiku' | 'rules' | 'you' | 'checks'
  snippet: string
}

/** The last finished main-loop turn, kept so the reply to it can be judged. */
export type LastTurn = {
  turnId: string
  tier: ModelTier
  effort?: Effort
  source?: DecisionSource
  /** The kind of task the router took it for, so kinds that go wrong can be given more effort. */
  kind?: string
  routed: boolean
  answerTail: string
}

export type LogEntry = {
  at: number
  snippet: string
  tier: ModelTier
  effort: Effort
  delegate: Delegation
  source: DecisionSource
  reason: string
}

declare module 'claude-code' {
  interface PluginState {
    'model-router': {
      decision: Shaped<Decision | null>
      mode: RouterMode
      forced: Forced | null
      stats: Shaped<RouterStats>
      failStreak: number
      sessionModel: string | null
      running: ModelTier | null
      lock: TurnLock | null
      lastTurn: LastTurn | null
      reaction: string | null
      turnedDown: readonly ModelTier[]
      alwaysSwitch: boolean
      context: number
      longChatTold: number
      compactPlan: CompactPlan
      compacted: Compacted | null
      answering: string | null
      freshNo: number
      usedNames: Record<string, number>
      lastCheck: 'passed' | 'failed' | null
      board: Shaped<Board | null>
      view: 'home' | 'poster' | null
      poster: PosterPrefs
    }
  }
}
