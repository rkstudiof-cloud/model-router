import { describe, expect, test } from 'claude-code/testing'

import type { Decision } from '../types'
import { decide, detectOverride, estUsd, learnPrice, loadPriceScales, ownWords, priceOf, priceScales, raiseIfTroubled, troubledKinds, turnSaving, formatQuality, fromClassifier, guardSwitch, heuristic, isFollowUp, parseReaction, reactionPrompt, ruleReaction, switchCost, wilson } from '../hooks/route'

const base = { last: null, forced: null, failStreak: 0, maxTier: 'opus' as const, escalateAfter: 2 }

// [prompt, expected tier, expected delegation]
const CASES: ReadonlyArray<readonly [string, 'haiku' | 'sonnet' | 'opus', string]> = [
  ['rename getUser to fetchUser in api.ts', 'haiku', 'inline'],
  ['fix the typo in the README', 'haiku', 'inline'],
  ['what does this function return?', 'sonnet', 'inline'],
  ['is the build passing?', 'sonnet', 'inline'],
  ['translate this error message into plain English', 'sonnet', 'inline'],
  ['rename Button in src/components/ui/button.tsx', 'haiku', 'inline'],
  ['run the tests', 'haiku', 'inline'],
  ['remove unused imports from utils.ts', 'haiku', 'inline'],
  ['add a login form component with email and password validation', 'sonnet', 'inline'],
  ['fix the bug where the cart total crashes on empty carts', 'sonnet', 'inline'],
  ['write unit tests for the date parser', 'sonnet', 'inline'],
  ['update header.tsx and footer.tsx to use the new theme tokens', 'sonnet', 'inline'],
  ['find where formatPrice is used across the codebase', 'haiku', 'scout'],
  ['where is the auth middleware defined and called?', 'haiku', 'scout'],
  ['find all callers of chargeCard across the repo and fix the bug in each', 'sonnet', 'scout'],
  ['design the architecture for a multi-tenant billing system', 'opus', 'plan-first'],
  ['refactor the data layer across all modules to use the repository pattern', 'opus', 'plan-first'],
  ['there is a race condition in the job queue that causes intermittent duplicate charges', 'opus', 'inline'],
  ['audit the upload endpoint for security vulnerabilities like XSS and SQL injection', 'opus', 'inline'],
  ['migrate the app from webpack to vite', 'opus', 'plan-first'],
  ['please do these:\n1. add a dark mode toggle component\n2. add a settings page\n3. write tests for the settings page', 'sonnet', 'parallel'],
  ['add an export button to the report page, and separately in the background look into the CI cache', 'sonnet', 'split-session'],
  // Kept on Opus: design, UX and writing, and summarise-or-decide questions.
  ['the checkout UI feels clunky, improve the flow', 'opus', 'inline'],
  ['redesign the settings page layout', 'opus', 'inline'],
  ['write a launch announcement email for the new feature', 'opus', 'inline'],
  ['okay, so what should we do now?', 'opus', 'inline'],
  ['summarise what we have done so far', 'opus', 'inline'],
  ['are you confident this is ready for production?', 'opus', 'inline'],
]

describe('routing table', () => {
  for (const [prompt, tier, delegate] of CASES) {
    test(`${tier}/${delegate}: ${prompt.split('\n')[0]}`, () => {
      const { decision } = decide({ ...base, text: prompt })
      expect(decision.tier).toBe(tier)
      expect(decision.delegate).toBe(delegate)
    })
  }
})

describe('overrides and follow-ups', () => {
  test('"use opus" wins over the heuristic', () => {
    const { decision } = decide({ ...base, text: 'use opus to rename this variable' })
    expect(decision.tier).toBe('opus')
    expect(decision.source).toBe('override')
  })

  test('"go cheap" picks Haiku at low effort', () => {
    expect(detectOverride('go cheap on this one')).toEqual({ tier: 'haiku', effort: 'low' })
  })

  test('"max effort" raises effort and keeps the guessed model', () => {
    const { decision } = decide({ ...base, text: 'add a settings page component, max effort' })
    expect(decision.tier).toBe('sonnet')
    expect(decision.effort).toBe('high')
  })

  test('a forced model beats everything', () => {
    const { decision } = decide({ ...base, text: 'design the architecture', forced: { tier: 'haiku', effort: 'low' } })
    expect(decision.tier).toBe('haiku')
    expect(decision.source).toBe('forced')
  })

  test('a follow-up reuses the last decision with no classifier call', () => {
    const last: Decision = { tier: 'opus', effort: 'high', delegate: 'plan-first', reason: 'architecture', source: 'heuristic' }
    const out = decide({ ...base, text: 'yes, do it', last })
    expect(isFollowUp('yes, do it')).toBe(true)
    expect(out.decision.tier).toBe('opus')
    expect(out.decision.delegate).toBe('inline')
    expect(out.needsClassifier).toBe(false)
  })

  test('the router never goes above maxTier on its own', () => {
    const { decision } = decide({ ...base, maxTier: 'sonnet', text: 'design the architecture for the billing system' })
    expect(decision.tier).toBe('sonnet')
  })

  test('an unclear prompt asks for the classifier', () => {
    expect(decide({ ...base, text: 'hmm, thoughts on this approach overall' }).needsClassifier).toBe(true)
    expect(heuristic('rename foo to bar').confident).toBe(true)
  })
})

describe('escalation', () => {
  const last: Decision = { tier: 'sonnet', effort: 'medium', delegate: 'inline', reason: 'bug fix', source: 'heuristic' }

  test('the first failure stays on the same model', () => {
    const out = decide({ ...base, text: 'still failing', last })
    expect(out.decision.tier).toBe('sonnet')
    expect(out.failStreak).toBe(1)
  })

  test('the second failure in a row moves up a model at high effort', () => {
    const out = decide({ ...base, text: 'same error again', last, failStreak: 1 })
    expect(out.decision.tier).toBe('opus')
    expect(out.decision.effort).toBe('high')
    expect(out.decision.source).toBe('escalation')
  })

  test('a failure while on Haiku never drops further and resets after success', () => {
    const haikuLast: Decision = { ...last, tier: 'haiku', effort: 'low' }
    expect(decide({ ...base, text: "that's wrong", last: haikuLast }).decision.effort).toBe('medium')
    expect(decide({ ...base, text: 'add a footer component', last, failStreak: 1 }).failStreak).toBe(0)
  })
})

describe('cache guard', () => {
  const cheap: Decision = { tier: 'haiku', effort: 'low', delegate: 'inline', reason: 'mechanical edit', source: 'heuristic' }

  test('a downgrade on a long context keeps the running model', () => {
    const d = guardSwitch(cheap, 'opus', 120_000, 40_000)
    expect(d.tier).toBe('opus')
    expect(d.effort).toBe('low')
    expect(d.held).toMatch(/120k tokens/)
  })

  test('a downgrade on a short context goes through', () => {
    expect(guardSwitch(cheap, 'opus', 5_000, 40_000).tier).toBe('haiku')
  })

  test('an upgrade always goes through', () => {
    expect(guardSwitch({ ...cheap, tier: 'opus' }, 'haiku', 120_000, 40_000).tier).toBe('opus')
  })

  test('an explicit override is never held', () => {
    expect(guardSwitch({ ...cheap, source: 'override' }, 'opus', 120_000, 40_000).tier).toBe('haiku')
  })
})

describe('quality signals', () => {
  test('the judge reply is read leniently', () => {
    expect(parseReaction('Correction.')).toBe('correction')
    expect(parseReaction(' accepted\n')).toBe('accepted')
    expect(parseReaction('I am not sure')).toBeUndefined()
  })
  test('the judge prompt carries the end of the reply and your message', () => {
    const p = reactionPrompt('x'.repeat(3000) + 'END OF REPLY', 'that is wrong')
    expect(p).toMatch(/END OF REPLY/)
    expect(p).toMatch(/that is wrong/)
    expect(p.length).toBeLessThan(1700)
  })
  test('the rule fallback reads only the obvious cases', () => {
    expect(ruleReaction('still broken')).toBe('correction')
    expect(ruleReaction('thanks')).toBe('accepted')
    expect(ruleReaction('I am not satisfied with it, you can do better')).toBe('none')
  })
  test('wilson ranges narrow as evidence grows', () => {
    expect(wilson(1, 10)).toEqual([2, 40])
    expect(wilson(10, 100)).toEqual([6, 17])
  })
  test('an empty history says so', () => {
    expect(formatQuality([])).toMatch(/no quality signals yet/)
  })
})

describe('evidence-based routing', () => {
  test('the classifier never sends a question to Haiku', () => {
    const g = heuristic('hmm')
    expect(fromClassifier('question', g).tier).toBe('sonnet')
    expect(fromClassifier('routine', g).tier).toBe('haiku')
    expect(fromClassifier('writing', g).tier).toBe('opus')
  })
  test('a switch in a long chat costs a full uncached re-read', () => {
    // 150k tokens to Sonnet at $2/M input, written to the one-hour cache at 2x.
    expect(Math.round(switchCost('sonnet', 150_000) * 10000)).toBe(6000)
    // Haiku costs five times as much once the prompt passes 100k tokens.
    expect(Math.round(switchCost('haiku', 80_000) * 10000)).toBe(160)
    expect(Math.round(switchCost('haiku', 200_000) * 10000)).toBe(2000)
  })
})

describe('prices', () => {
  test('each model version has its own price', () => {
    expect(priceOf('claude-opus-5-6')).toEqual({ input: 4, output: 20, read: 0.2 })
    expect(priceOf('claude-opus-5')).toEqual({ input: 5, output: 25, read: 0.5 })
    expect(priceOf('claude-opus-4-20250514').read).toBe(0.5)
    expect(priceOf('claude-haiku-4-5-20251001')).toEqual({ input: 1, output: 5, read: 0.1 })
    expect(priceOf('claude-fable-5-2[1m]').output).toBe(40)
    expect(priceOf('opus')).toEqual(priceOf('claude-opus-5-6'))
  })
  test('one-hour cache writes cost 2x input, five-minute ones 1.25x', () => {
    const u = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 1_000_000 }
    expect(estUsd('claude-opus-5-6', u)).toBe(5)
    expect(estUsd('claude-opus-5-6', { ...u, ephemeral_1h_input_tokens: 1_000_000 })).toBe(8)
  })
})

describe('whose words', () => {
  test('app notes are dropped and your words kept', () => {
    expect(ownWords('<system-reminder>a</system-reminder> fix it <system-reminder>b</system-reminder>')).toBe('fix it')
    expect(ownWords('<task-notification> cut off')).toBe('')
    expect(ownWords('why does <div> overflow?')).toBe('why does <div> overflow?')
  })
  test('/router quality leaves out notifications judged by older versions', () => {
    expect(formatQuality([{ at: 0, signal: 'correction', tier: 'opus', by: 'haiku', snippet: '<task-notification> x' }])).toMatch(/no quality signals yet/)
  })
})

describe('requests shaped like questions', () => {
  for (const text of [
    'What I want you to do now is update the model router version by first analyzing it and fixing major issues',
    'Can you wire the export button to the report?',
    'ok, could you please sort out the billing emails',
  ]) {
    test(`asks the classifier: ${text.slice(0, 40)}`, () => expect(decide({ ...base, text }).needsClassifier).toBe(true))
  }
  for (const text of ['can you explain this config?', 'what does this function return?', 'which port does it use'])
    test(`stays a question: ${text}`, () => expect(heuristic(text).effort).toBe('low'))
})

describe('does a switch pay for itself', () => {
  test('Haiku does in a mid-sized chat, not a huge one; Sonnet does not', () => {
    expect(turnSaving('opus', 'haiku', 80_000, 'low').usd).toBeGreaterThan(0.1)
    expect(turnSaving('opus', 'haiku', 900_000, 'low').usd).toBeLessThan(0)
    expect(turnSaving('opus', 'sonnet', 60_000, 'medium').usd).toBeLessThan(0)
  })
})

describe('learning from corrections', () => {
  const f = (kind: string, signal: 'correction' | 'accepted', n: number) =>
    Array.from({ length: n }, () => ({ at: 0, signal, tier: 'opus' as const, by: 'haiku' as const, snippet: 'x', kind }))
  const d: Decision = { tier: 'opus', effort: 'low', delegate: 'inline', reason: 'question', source: 'heuristic' }

  test('a kind of task corrected far more than the rest gets more effort', () => {
    const troubled = troubledKinds([...f('question', 'correction', 20), ...f('question', 'accepted', 10), ...f('bug fix', 'accepted', 60)])
    expect([...troubled]).toEqual(['question'])
    expect(raiseIfTroubled(d, troubled).effort).toBe('medium')
    expect(raiseIfTroubled({ ...d, reason: 'bug fix' }, troubled).effort).toBe('low')
  })
  test('a few corrections prove nothing', () => {
    expect(troubledKinds([...f('question', 'correction', 8), ...f('bug fix', 'accepted', 60)]).size).toBe(0)
  })
})

describe('prices follow the engine', () => {
  const u = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 1_000_000, cache_creation_input_tokens: 0 } // $0.20 at the table's Opus price
  const M = 'claude-opus-5-6'

  test('an agreed rate is picked up after three calls, and used for the family alias too', () => {
    loadPriceScales({})
    expect([0.1, 0.1, 0.1].map(x => learnPrice(M, u, x))).toEqual([false, false, true])
    expect(Math.round(priceOf(M).read * 1000)).toBe(0.1 * 1000)
    expect(Math.round(priceOf('opus').input * 1000)).toBe(2 * 1000)
    expect(priceOf('claude-sonnet-5-6').input).toBe(2)
    loadPriceScales({})
  })
  test('other work finishing meanwhile does not raise the price', () => {
    loadPriceScales({})
    for (const x of [0.9, 0.2, 0.5, 0.2]) learnPrice(M, u, x)
    expect(Math.round(priceOf(M).read * 1000)).toBe(0.2 * 1000)
    expect(priceScales()).toEqual({})
  })
  test('a price rise is followed once the older calls are out of sight', () => {
    loadPriceScales({})
    for (let i = 0; i < 20; i++) learnPrice(M, u, 0.2)
    for (let i = 0; i < 20; i++) learnPrice(M, u, 0.3)
    expect(Math.round(priceOf(M).read * 1000)).toBe(0.3 * 1000)
    loadPriceScales({})
  })
  test('nonsense from the engine or the store is ignored', () => {
    loadPriceScales({ a: 'x', b: 0, c: 1e9 })
    expect(priceScales()).toEqual({})
    for (const x of [0, -1, NaN, 500]) expect(learnPrice(M, u, x)).toBe(false)
    loadPriceScales(null)
  })
})
