// What the results say about each model: test runs beside your own reactions.
import type { Decision, Feedback, ModelTier } from '../types'
import { LABEL, MIN_JUDGED, TIERS, kindOf, rank, wilson } from './route'

const RUNNER =
  /^(?:(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:test|lint|typecheck|type-check|check|build)(?![\w.-])|(?:vitest|jest|mocha|pytest|playwright\s+test|tsc|eslint|ruff\s+check|mypy|rspec|phpunit)(?![\w.-])|(?:cargo|go|swift|deno|dotnet|mix|gradle|\.\/gradlew|mvn)\s+(?:test|check|vet|build|clippy|verify)(?![\w.-])|make\s+(?:test|check|lint)(?![\w.-])|node\s+--test\b|xcodebuild\b.*\btest\b)/
/** What may stand in front of a runner without being the command itself. */
const LEAD = /^(?:(?:[A-Z_][A-Z0-9_]*=\S*|time|command|npx|bunx|(?:pnpm|yarn)\s+(?:exec|dlx)|uv\s+run|poetry\s+run|python3?\s+-m)\s+)+/

type Part = { command: string; before: string; after: string }

/** The commands of a line, with what joins them. What stands in quotes is no command. */
function partsOf(line: string): Part[] {
  const bare = line.replace(/<<-?\s*(['"]?)(\w+)\1[\s\S]*?\n\s*\2\b/g, '').replace(/"(?:[^"\\]|\\.)*"|'[^']*'/g, '""').replace(/\d?>&\d|&>/g, '')
  const out: Part[] = []
  let before = ''
  for (const piece of bare.split(/(&&|\|\||;|\||\n)/)) {
    if (/^(?:&&|\|\||;|\||\n)$/.test(piece)) {
      if (out.length) out.at(-1)!.after = piece
      before = piece
    } else if (piece.trim()) out.push({ command: piece.trim().replace(LEAD, ''), before, after: '' })
  }
  return out
}

export const isCheck = (command: string): boolean => partsOf(command).some(p => RUNNER.test(p.command))

const COUNT = String.raw`\d+\s+(?:tests?\s+|examples?\s*|problems?\s*)?(?:passed|failed|passing|failing|pass|fail|failures?|errors?|skipped|todo|pending|ignored|total|warnings?|measured|filtered out|xfailed|xpassed|deselected|flaky|examples|problems)`
/** A line that is nothing but a runner's totals: "Tests: 1 failed, 3 passed", "== 12 passed in 0.4s ==", " 0 fail". */
const TOTALS = new RegExp(String.raw`^[\s=|✓✔✗✘✖×#ℹ*-]*(?:(?:Tests?|Test Files|Test Suites|Suites|Checks|test result)\b[:\s]*(?:ok\.|FAILED\.)?\s*)?${COUNT}\b(?:[\s,;.|(]+(?:${COUNT}|\d+|(?:finished\s+)?in\s+[\d.]+\s*\w+|[\d.]+\s*m?s)\b)*[\s,;.|)=]*$`, 'i')

/**
 * Whether a run of tests, a linter or a build passed. The runner's own totals come first, since a
 * pipe hides its exit code. Undefined when nothing says so for sure: a guess would teach nonsense.
 */
export function checkResult(command: string, output: string, isError: boolean): 'passed' | 'failed' | undefined {
  const parts = partsOf(command)
  const at = parts.findIndex(p => RUNNER.test(p.command))
  if (at < 0) return undefined
  let passed = false
  let failed = false
  for (const raw of output.replace(/\x1b\[[0-9;]*m/g, '').split('\n').slice(-120)) {
    const line = raw.trimEnd()
    if (TOTALS.test(line)) {
      for (const m of line.matchAll(/(\d+)\s+(?:tests?\s+)?(failed|failures?|failing|fail|errors?)\b/gi)) if (Number(m[1]) > 0) failed = true
      if (/[1-9]\d*\s+(?:tests?\s+)?(?:passed|passing|pass)\b|\d+\s+examples?\b/i.test(line)) passed = true
    } else if (/^(?:#|ℹ)\s+fail\s+[1-9]/.test(line) || /\bFound [1-9]\d* errors?\b(?!.*\b0 remaining\b)/.test(line)) failed = true
    else if (/^(?:#|ℹ)\s+pass\s+[1-9]|^All checks passed|^Found 0 errors|\b0 remaining\)|^ok\s+\S+\s+(?:[\d.]+s|\(cached\))|^OK \(\d+ tests?|\*\* TEST SUCCEEDED \*\*|^BUILD SUCCESS|\bwith 0 failures\b/.test(line)) passed = true
    else if (/(?:^|[):]\s*)error TS\d+:|^error\[E\d+\]|^--- FAIL|^FAIL\s+\S+\s+[\d.]+s|^FAILURES!|\*\* TEST FAILED \*\*|^BUILD FAILED|\bwith [1-9]\d* failures?\b/.test(line)) failed = true
  }
  if (failed) return 'failed'
  const rest = parts.slice(at + 1)
  const alone = parts.slice(0, at).every(p => /^(?:cd|export|source|\.|set)\b/.test(p.command)) && rest.length === 0
  // An error in a chain may be another command's: with clean totals, or none, it says nothing of this one.
  if (isError) return alone ? 'failed' : undefined
  return passed || alone || (rest.length > 0 && parts[at]!.after === '&&') ? 'passed' : undefined
}

export type Tally = { n: number; bad: number }

/** Verdicts on one model, for one kind of task or for all: your reactions and the test runs of its turns. */
export function recordOf(list: readonly Feedback[], tier: ModelTier, kind?: string): Tally {
  let n = 0
  let bad = 0
  for (const f of list) {
    if (f.tier !== tier || (kind !== undefined && f.kind !== kind)) continue
    if (f.signal === 'accepted' || f.signal === 'doubt' || f.signal === 'checks-passed') n++
    else if (f.signal === 'correction' || f.signal === 'checks-failed') {
      n++
      bad++
    }
  }
  return { n, bad }
}

const below = (t: ModelTier): ModelTier | undefined => TIERS[rank(t) - 1]
const MARGIN = 10

/** Work no cheaper model should be tried on: a miss there costs more than the lesson is worth. */
const PROTECTED = /security|migration|architecture|debugging|hard task|hardest|retrying/

const SETTLED = 60

/**
 * What the results say about the next cheaper model on one kind of task. "as good" once its 95%
 * range sits within 10 points of the usual model's rate; "worse" once it sits wholly above that.
 * Both need 20 results on this very kind: another kind of work is no measure.
 */
export function compareCheaper(list: readonly Feedback[], tier: ModelTier, kind: string): 'as good' | 'worse' | 'open' {
  const cheaper = below(tier)
  if (cheaper === undefined) return 'worse'
  const c = recordOf(list, cheaper, kind)
  const own = recordOf(list, tier, kind)
  if (c.n < MIN_JUDGED || own.n < MIN_JUDGED) return 'open'
  const bar = (100 * own.bad) / own.n + MARGIN
  const [low, high] = wilson(c.bad, c.n)
  return high <= bar ? 'as good' : low > bar || c.n >= SETTLED ? 'worse' : 'open'
}

const isFresh = (d: Decision): boolean => d.source === 'heuristic' || d.source === 'classifier'

/** Moves a decision to the cheaper model its kind of task has proven, if any. */
export function applyProof(d: Decision, list: readonly Feedback[]): Decision {
  const kind = kindOf(d)
  if (kind === undefined || !isFresh(d) || PROTECTED.test(kind) || compareCheaper(list, d.tier, kind) !== 'as good') return d
  const cheaper = below(d.tier)!
  return { ...d, tier: cheaper, reason: `${d.reason} (proven: ${LABEL[cheaper]} does as well on these)` }
}

export const TRIAL_EVERY = 5

/** The model to try on this message, if it is one to learn from. `turn` counts the messages that could be. */
export function trialOf(d: Decision, list: readonly Feedback[], turn: number): { tier: ModelTier; kind: string; done: number } | undefined {
  const kind = kindOf(d)
  const cheaper = below(d.tier)
  if (kind === undefined || cheaper === undefined || !isFresh(d) || d.tier === 'fable' || PROTECTED.test(kind)) return undefined
  if (turn % TRIAL_EVERY !== 0 || compareCheaper(list, d.tier, kind) !== 'open') return undefined
  return { tier: cheaper, kind, done: recordOf(list, cheaper, kind).n }
}
