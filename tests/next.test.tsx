import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { TurnStepInput } from 'claude-code'

import type { Feedback, ModelTier } from '../types'
import { applyProof, checkResult, compareCheaper, trialOf } from '../hooks/evidence'
import { limitNotice, longChatLimit, readLimits } from '../hooks/limits'
import { highlights, percents, personaOf, postText, posterPage, posterSvg, short } from '../hooks/poster'
import { EMPTY_STATS, addLifetimeStats, asIfStayed, decide, guardSwitch, heuristic, parseSeparate, parseTask } from '../hooks/route'
import { readSetup, usedName } from '../hooks/setup'
import { HARD_TASK, command, finish, step, submit, turn, world } from './world'
import type { World } from './world'

const OPUS = 'claude-opus-5-6'
const START = { cwd: '/', surface: 'desktop', isInteractive: true } as const
const ON = { suggestModels: true }
const HOUR = 3_600_000
const DAY = 24 * HOUR
const NOW = Date.UTC(2026, 11, 23, 9)
const iso = (t: number) => new Date(t).toISOString()

describe('plan limits', () => {
  const week = (percentUsed: number, daysLeft: number) => readLimits([{ kind: 'seven_day', percentUsed, resetsAt: iso(NOW + daysLeft * DAY) }], NOW)[0]!

  test('a pace that will not last is noticed before the limit is near', () => {
    // Half used after two of seven days: gone in two more, five days before... the reset is in five.
    const l = week(50, 5)
    expect(l.level).toBe('watch')
    expect(Math.round((l.runsOutAt! - NOW) / DAY)).toBe(2)
    expect(limitNotice(l, NOW, true)).toMatch(/50% of your weekly limit\. At this pace it runs out in 2 days, and it resets in 5 days\. .*compact them sooner/)
    expect(limitNotice({ ...l, runsOutAt: undefined }, NOW, false)).toBe('You have used 50% of your weekly limit. It resets in 5 days.')
  })
  test('steady use, an early burst and a missing reset time raise no alarm', () => {
    expect(week(50, 3).level).toBe('ok')
    expect(week(20, 6.9).level).toBe('ok')
    expect(readLimits([{ kind: 'seven_day', percentUsed: 30 }], NOW)[0]!.level).toBe('ok')
    expect(readLimits([{ kind: 'five_hour', percentUsed: 30, resetsAt: 'soon' }], NOW)[0]!.level).toBe('ok')
  })
  test('a window that has already reset is not counted', () => {
    expect(readLimits([{ kind: 'five_hour', percentUsed: 93, resetsAt: iso(NOW - HOUR) }], NOW)).toEqual([])
  })
  test('nearly used up is tight whatever the pace, and chats are offered sooner', () => {
    expect(week(92, 0.2).level).toBe('tight')
    expect(longChatLimit(300_000, 'ok', 100_000)).toBe(300_000)
    expect(longChatLimit(300_000, 'watch', 100_000)).toBe(200_000)
    expect(longChatLimit(300_000, 'tight', 100_000)).toBe(100_000)
    expect(longChatLimit(0, 'tight', 100_000)).toBe(0)
  })
})

test('a close limit is said once between sessions, and long chats are offered sooner', async ($, on) => {
  const w: World = { model: OPUS, contextTokens: 120_000, compact: 2, now: NOW, disk: { 'after-compact-1': [60_000] }, limits: [{ kind: 'seven_day', percentUsed: 93, resetsAt: iso(NOW + DAY) }] }
  world(on, w, [], [])
  await $.session.start(START)
  await turn($, w, 't1', 120_000)
  await turn($, w, 't2', 121_000)
  expect(w.toasts?.filter(t => /93% of your weekly limit/.test(t)).length).toBe(1)
  expect(w.asked?.length).toBe(1)
})

describe('Fable, above Opus', () => {
  const base = { last: null, forced: null, failStreak: 0, escalateAfter: 2 }
  const HARDEST = 'design the architecture for a multi-tenant billing system, and fix the race condition in the job queue'

  test('only where maxTier allows it', () => {
    expect(heuristic(HARDEST).tier).toBe('fable')
    expect(decide({ ...base, text: HARDEST, maxTier: 'opus' }).decision.tier).toBe('opus')
    expect(decide({ ...base, text: HARDEST, maxTier: 'fable' }).decision.tier).toBe('fable')
    // One strong sign is Opus work still.
    expect(decide({ ...base, text: 'there is a race condition in the job queue', maxTier: 'fable' }).decision.tier).toBe('opus')
  })
  test('not for moving a long chat, unless fixes keep failing on Opus', () => {
    const d = decide({ ...base, text: HARDEST, maxTier: 'fable' }).decision
    expect(guardSwitch(d, 'opus', 5_000, 20_000).tier).toBe('fable')
    expect(guardSwitch(d, 'opus', 80_000, 20_000).tier).toBe('opus')
    const last = { tier: 'opus', effort: 'high', delegate: 'inline', reason: 'x', source: 'heuristic' } as const
    const up = decide({ ...base, last, failStreak: 1, text: 'still broken', maxTier: 'fable' }).decision
    expect([up.tier, up.source]).toEqual(['fable', 'escalation'])
    expect(guardSwitch(up, 'opus', 80_000, 20_000).tier).toBe('fable')
    expect(decide({ ...base, last, failStreak: 1, text: 'still broken', maxTier: 'opus' }).decision.tier).toBe('opus')
  })
  test('writing is not what Fable is for, and two failures go up one step', () => {
    for (const text of ['polish the wording of this message', 'redesign the landing page copy and summarise the next steps']) expect(heuristic(text).tier).toBe('opus')
    const last = { tier: 'sonnet', effort: 'medium', delegate: 'inline', reason: 'x', source: 'heuristic' } as const
    expect(decide({ ...base, last, failStreak: 1, text: 'still broken, looks like a race condition and a security hole', maxTier: 'fable' }).decision.tier).toBe('opus')
  })
  test('the classifier tells hardest from hard', () => {
    expect(parseTask('hardest')).toBe('hardest')
    expect(parseTask('Hard.')).toBe('hard')
  })
})

test('a session you put on Fable is left alone while maxTier is Opus', { options: ON }, async ($, on) => {
  const steps: TurnStepInput[] = []
  const w: World = { model: 'claude-fable-5-2', contextTokens: 2000 }
  world(on, w, steps, [])
  await $.session.start(START)
  await $.prompt.submit(submit('rename foo to bar'))
  await step($, 't1', 0, 'claude-fable-5-2')
  expect(w.asked ?? []).toEqual([])
  expect(steps[0]?.model).toBe('claude-fable-5-2')
})

describe('test runs', () => {
  const run = (command: string, out: string, isError = false) => checkResult(command, out, isError)
  const said = (command: string, out: string, isError = false) => [command, run(command, out, isError)]

  test('the runner speaks for itself, even through a pipe', () => {
    expect(run('npm test 2>&1 | tail -5', ' 88 pass\n 0 fail\nRan 88 tests across 2 files. [0.31s]')).toBe('passed')
    expect(run('npx vitest run | tail', ' Test Files  1 failed | 3 passed (4)\n      Tests  2 failed | 40 passed (42)')).toBe('failed')
    expect(run('pytest -q', '============ 12 passed in 0.40s ============')).toBe('passed')
    expect(run('python -m pytest | tail -1', '===== 1 failed, 11 passed, 2 warnings in 3.10s =====')).toBe('failed')
    expect(run('cd app && npx tsc --noEmit | head', 'src/a.ts(3,1): error TS2322: Type "a" is not assignable')).toBe('failed')
    expect(run('cargo test', 'test result: ok. 9 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.02s')).toBe('passed')
    expect(run('npx jest | cat', 'Tests:       1 failed, 3 passed, 4 total')).toBe('failed')
    expect(run('npx eslint . | tail -2', '✖ 3 problems (2 errors, 1 warning)')).toBe('failed')
    expect(run('go test ./... | tail', '--- FAIL: TestX (0.00s)\nFAIL\texample.com/x\t0.01s')).toBe('failed')
    expect(run('node --test | tail', '# pass 3\n# fail 0')).toBe('passed')
  })
  test('the names of tests are not results', () => {
    const out = '✓ handles 404 errors\n✓ retries after 3 failures\n(pass) shows 2 failed uploads\n 88 pass\n 0 fail'
    expect(run('bun test', out)).toBe('passed')
    expect(run('ruff check --fix', 'Found 3 errors (3 fixed, 0 remaining).')).toBe('passed')
  })
  test('an exit code counts for a command that stands alone; silence behind a pipe does not', () => {
    expect(run('npm run lint', '', true)).toBe('failed')
    expect(run('cd app && npm run lint', '')).toBe('passed')
    expect(run('npm run lint | tail -3', '')).toBe(undefined)
    // The push failed, not the tests; and with no totals nobody can say.
    expect(run('npm test && git push', ' 12 pass\n 0 fail\nerror: failed to push some refs', true)).toBe(undefined)
    expect(run('npm run build && npm run deploy', 'deploy: denied', true)).toBe(undefined)
  })
  test('naming a runner is not running it', () => {
    for (const c of ['git status', 'cat test.txt', 'ls tests', 'echo "npm test"', 'grep -n test a.ts', 'npm install --save-dev vitest', 'pip install pytest', 'cat jest.config.js', 'git add jest.config.ts', 'which eslint', 'git commit -m "run npm test in CI"', "cat <<'E' > a.sh\nnpm test\nE"]) expect(said(c, ' 3 failed')).toEqual([c, undefined])
  })
})

test('a call you refused or stopped is not a failed test', async ($, on) => {
  const w: World = { model: OPUS, contextTokens: 2000, now: NOW, bash: { stdout: '', isError: true, text: 'The user does not want to proceed with this tool use.' } }
  world(on, w, [], [])
  await $.session.start(START)
  await $.tool.call({ tool: 'Bash', command: 'npm test' } as never)
  w.bash = { stdout: '', isError: true, text: 'Exit code 1\n 2 fail' }
  await $.tool.call({ tool: 'Bash', command: 'npm test' } as never)
  expect(JSON.parse((await command($, 'report')).text ?? '').testRuns).toEqual({ passed: 0, failed: 1 })
})

const results = (tier: ModelTier, kind: string, good: number, bad: number): Feedback[] =>
  [...Array(good).fill('accepted'), ...Array(bad).fill('checks-failed')].map(signal => ({ at: 0, signal, tier, kind, by: 'checks', snippet: '' }))

describe('learning which model is good enough', () => {
  const KIND = 'summarise or decide'
  const opus = results('opus', KIND, 14, 6)
  const d = { tier: 'opus', effort: 'high', delegate: 'inline', source: 'heuristic', reason: KIND } as const

  test('a cheaper model takes over once it has proven itself on that very kind of work', () => {
    expect(compareCheaper([...opus, ...results('sonnet', KIND, 24, 1)], 'opus', KIND)).toBe('as good')
    expect(applyProof(d, [...opus, ...results('sonnet', KIND, 24, 1)]).tier).toBe('sonnet')
    expect(compareCheaper([...opus, ...results('sonnet', KIND, 4, 21)], 'opus', KIND)).toBe('worse')
    expect(compareCheaper([...opus, ...results('sonnet', KIND, 15, 10)], 'opus', KIND)).toBe('open')
    expect(compareCheaper([...opus, ...results('sonnet', KIND, 10, 0)], 'opus', KIND)).toBe('open')
  })
  test('how the usual model does on other work is no measure', () => {
    const list = [...results('opus', 'bug fix', 19, 0), ...results('opus', 'tricky debugging', 31, 19), ...results('sonnet', 'bug fix', 17, 3)]
    expect(compareCheaper(list, 'opus', 'bug fix')).toBe('open')
  })
  test('protected work never moves down, whatever the results', () => {
    for (const reason of ['security', 'multi-file refactor or migration', 'architecture', 'tricky debugging', 'classifier: hard task', 'classifier: hardest task', 'retrying a fix on the same model']) {
      const list = [...results('opus', reason, 14, 6), ...results('sonnet', reason, 25, 0)]
      expect(applyProof({ ...d, reason }, list).tier).toBe('opus')
      expect(trialOf({ ...d, reason }, [], 5)).toBe(undefined)
    }
  })
  test('trials come one in five, on fresh work only, until the results settle it', () => {
    expect([1, 2, 3, 4, 5].map(n => trialOf(d, [], n)?.tier)).toEqual([undefined, undefined, undefined, undefined, 'sonnet'])
    expect(trialOf({ ...d, source: 'follow-up', kind: KIND }, [], 5)).toBe(undefined)
    // 0 of 20 against 0 of 40 leaves room for doubt still; 0 of 40 does not.
    const clean = results('opus', KIND, 40, 0)
    expect(trialOf(d, [...clean, ...results('sonnet', KIND, 20, 0)], 5)?.done).toBe(20)
    expect(compareCheaper([...clean, ...results('sonnet', KIND, 40, 0)], 'opus', KIND)).toBe('as good')
  })
})

test('"Always switch" does not cover trials', { options: { ...ON, tryCheaper: true } }, async ($, on) => {
  const w: World = { model: OPUS, contextTokens: 2000, answer: 'always', disk: { 'trial-count-1': 3 } }
  world(on, w, [], [])
  await $.session.start(START)
  await $.prompt.submit(submit('rename getUser to fetchUser'))
  w.disk!['trial-count-1'] = 4
  await $.prompt.submit(submit('summarise what we have done so far'))
  expect(w.asked?.length).toBe(2)
  expect(w.asked?.[1]).toMatch(/a trial/)
})

test('a trial asks first, and its result is filed under the kind of work', { options: { ...ON, tryCheaper: true } }, async ($, on) => {
  const steps: TurnStepInput[] = []
  const w: World = { model: OPUS, contextTokens: 2000, disk: { 'trial-count-1': 4 }, bash: { stdout: '12 passed' }, answers: 'claude-sonnet-5-6' }
  world(on, w, steps, [])
  await $.session.start(START)
  await $.prompt.submit(submit('summarise what we have done so far'))
  expect(w.asked?.[0]).toMatch(/suggests Sonnet.*a trial: is Sonnet good enough for "summarise or decide"\? 0 results so far/)
  await step($, 't1', 0, OPUS)
  expect(steps[0]?.model).toBe('sonnet')
  // A trial is one message's business: there is no "always" to it.
  expect(w.options?.[0]).toEqual(['Switch to Sonnet', 'Stay on Opus'])
  await $.tool.call({ tool: 'Bash', command: 'npm test' } as never)
  await finish($, 't1', 'Done.')
  expect(w.disk?.['quality-signals-2']).toEqual([
    { at: 0, signal: 'switch-accepted', tier: 'sonnet', other: 'opus', by: 'you', snippet: '' },
    { at: 0, signal: 'checks-passed', tier: 'sonnet', routed: true, source: 'trial', kind: 'summarise or decide', by: 'checks', snippet: '' },
  ])
})

test('a declined trial changes nothing, and does not count as turning the model down', { options: { ...ON, tryCheaper: true } }, async ($, on) => {
  const steps: TurnStepInput[] = []
  const w: World = { model: OPUS, contextTokens: 2000, answer: 'stay', disk: { 'trial-count-1': 4 } }
  world(on, w, steps, [])
  await $.session.start(START)
  await $.prompt.submit(submit('summarise what we have done so far'))
  await step($, 't1', 0, OPUS)
  expect([steps[0]?.model, steps[0]?.effort]).toEqual([OPUS, 'high'])
  await $.prompt.submit(submit('write unit tests for the date parser'))
  expect(w.asked?.length).toBe(2)
})

test('near a plan limit, a yes to compacting a smaller chat still compacts it', async ($, on) => {
  const w: World = { model: OPUS, contextTokens: 150_000, compact: 0, now: NOW, disk: { 'after-compact-1': [60_000] }, limits: [{ kind: 'seven_day', percentUsed: 93, resetsAt: iso(NOW + DAY) }] }
  world(on, w, [], [])
  await $.session.start(START)
  await turn($, w, 't1', 150_000)
  expect(w.asked?.length).toBe(1)
  expect(w.commands?.length).toBe(1)
})

test('a chat is asked about once while the pace moves in and out of trouble', async ($, on) => {
  const w: World = { model: OPUS, contextTokens: 250_000, compact: 2, now: NOW }
  world(on, w, [], [])
  await $.session.start(START)
  for (const [i, used] of [60, 10, 60, 10, 60].entries()) {
    w.limits = [{ kind: 'seven_day', percentUsed: used, resetsAt: iso(NOW + 4 * DAY) }]
    await turn($, w, `t${i}`, 250_000 + i)
  }
  expect(w.asked?.length).toBe(1)
})

test('staying put would have read the chat from the cache: a move is charged for taking it in', () => {
  const u = { input_tokens: 10, output_tokens: 300, cache_read_input_tokens: 0, cache_creation_input_tokens: 16_000, ephemeral_1h_input_tokens: 16_000 }
  expect(asIfStayed(u, 15_000)).toEqual({ ...u, cache_read_input_tokens: 15_000, cache_creation_input_tokens: 1000, ephemeral_1h_input_tokens: 1000 })
  expect(asIfStayed(u, 0)).toEqual(u)
})

describe('a separate task in a long chat', () => {
  const LONG = 'write a landing page for the bakery next door, nothing to do with this'
  const start = async ($: Engine, w: World) => {
    await $.session.start(START)
    await turn($, w, 't1', 160_000)
  }
  test('is read strictly', () => {
    expect(['separate', 'Separate.', 'same', 'not separate', '', undefined].map(parseSeparate)).toEqual([true, true, false, false, false, false])
  })
  test('is offered a chat of its own, and Claude is told not to start it here', { options: { suggestFreshChat: true } }, async ($, on) => {
    const w: World = { model: OPUS, contextTokens: 160_000, separate: 'separate' }
    world(on, w, [], [])
    await start($, w)
    const out = await $.prompt.submit(submit(LONG))
    expect(w.asked?.[0]).toMatch(/separate task.*160k-token chat/)
    expect(String((out as { context?: readonly string[] }).context?.[0])).toMatch(/Do not start the work here/)
    expect((await command($, 'stats')).text).toMatch(/new tasks moved out 1/)
  })
  test('is not asked about in a short chat, for a follow-up, or with the trial off', async ($, on) => {
    const w: World = { model: OPUS, contextTokens: 160_000, separate: 'separate' }
    world(on, w, [], [])
    await start($, w)
    await $.prompt.submit(submit(LONG))
    expect(w.asked ?? []).toEqual([])
  })
  test('can be said by the person when a long chat is offered', async ($, on) => {
    const w: World = { model: OPUS, contextTokens: 400_000, compactAnswer: /^New task/ }
    world(on, w, [], [])
    await $.session.start(START)
    const out = await $.prompt.submit(submit(LONG))
    expect(String((out as { context?: readonly string[] }).context?.[0])).toMatch(/new chat/)
    await step($, 't1', 0, OPUS)
    await finish($, 't1', 'Handed over.')
    expect(w.commands ?? []).toEqual([])
  })
})

describe('what loads into every chat', () => {
  const category = (id: string, name: string, tokens: number, isDeferred = false) => ({ id, name, tokens, isDeferred })
  const b = {
    categories: [category('system_tools', 'System tools', 30_000), category('memory_files', 'Memory files', 17_000), category('messages', 'Messages', 90_000), category('mcp_tools_deferred', 'MCP tools (deferred)', 50_000, true), category('free_space', 'Free space', 700_000)],
    mcpTools: [{ serverName: 'claude.ai Gmail', tokens: 4000, isLoaded: true }, { serverName: 'docs', tokens: 2000, isLoaded: true }],
    memoryFiles: [{ path: '/a/b/CLAUDE.md', tokens: 15_000 }, { path: '/c/MEMORY.md', tokens: 2000 }],
  }
  test('counts what is there before a word is typed, and nothing else', () => {
    const s = readSetup(b, undefined, NOW)
    expect(s.base).toBe(47_000)
    expect(s.items[1]).toEqual({ name: 'Memory files', tokens: 17_000, note: '2 instruction files, largest b/CLAUDE.md' })
    expect(s.unused).toEqual([])
  })
  test('names an unused connector only after two weeks of watching', () => {
    const names = { 'connector claude_ai_Gmail': { n: 3, last: NOW } }
    const seen = (days: number) => ({ 'claude.ai Gmail': NOW - days * DAY, docs: NOW - days * DAY })
    expect(readSetup(b, { since: 0, names, seen: seen(5) }, NOW).unused).toEqual([])
    expect(readSetup(b, { since: 0, names, seen: seen(20) }, NOW).unused).toEqual([{ name: 'docs', tokens: 2000, days: 20 }])
    // New since yesterday; and one last used long ago.
    expect(readSetup(b, { since: 0, names, seen: { ...seen(60), docs: NOW - DAY } }, NOW).unused).toEqual([])
    expect(readSetup(b, { since: 0, names: { 'connector docs': { n: 9, last: NOW - 30 * DAY }, ...names }, seen: seen(60) }, NOW).unused).toEqual([{ name: 'docs', tokens: 2000, days: 30 }])
  })
  test('knows a connector and a skill by the call', () => {
    expect([usedName('mcp__claude_ai_Gmail__send', {}), usedName('Skill', { skill: 'dataviz' }), usedName('Bash', { command: 'ls' })]).toEqual(['connector claude_ai_Gmail', 'skill dataviz', undefined])
  })
})

const TOTALS = { ...EMPTY_STATS, steps: { haiku: 40, sonnet: 160, opus: 500, fable: 0, other: 0 }, turns: 120, estUsd: 80, baselineUsd: 84, chatSavedUsd: 31, sparedTokens: 9_400_000, compactions: 3, since: NOW - 20 * DAY }

describe('the poster', () => {
  test('adds money only when it is worth saying, and never claims more than an estimate', () => {
    const ids = (o: object) => highlights({ ...TOTALS, ...o }).map(h => h.id)
    expect(ids({})).toEqual(['saved', 'spared', 'none'])
    // $9 is there to choose, and not what a card opens with.
    expect(ids({ chatSavedUsd: 5 })).toEqual(['spared', 'none', 'saved'])
    expect(ids({ chatSavedUsd: 5, sparedTokens: 0 })).toEqual(['none', 'saved'])
    expect(ids({ chatSavedUsd: -10, sparedTokens: 0 })).toEqual(['none'])
    const card = posterSvg(TOTALS, NOW, { theme: 'black' })
    expect(card).toMatch(/about \$35<\/tspan> of usage saved, at API prices/)
    expect(posterSvg(TOTALS, NOW, { theme: 'black', highlight: 'spared' })).toMatch(/about 9\.4M<\/tspan> tokens of re-reading skipped/)
    expect(posterSvg(TOTALS, NOW, { theme: 'black', highlight: 'none' })).not.toMatch(/about/)
    expect(postText(TOTALS, NOW, 'saved')).toMatch(/^700 Claude Code calls in 21 days\. Apparently I'm a Strategist: .* I saved about \$35 of usage, at API prices\./)
  })
  test('says what the ring counts, inside it, and what model-router is, under it', () => {
    const card = posterSvg(TOTALS, NOW, { theme: 'white' })
    expect(card).toMatch(/>700<[^]*>Claude Code calls<[^]*>in 21 days</)
    expect(card).toMatch(/>How I use Claude Code</)
    expect(card).toMatch(/model-router, a free dashboard for Claude Code/)
    expect(posterSvg(TOTALS, NOW, { theme: 'white', name: 'Asha Rao' })).not.toMatch(/How I use/)
  })
  test('shares add up to 100, and a trace is said as one', () => {
    expect(percents([260, 2100, 3300, 1400])).toEqual(['3%', '30%', '47%', '20%'])
    expect(percents([4169, 65, 3])).toEqual(['98%', '2%', '<1%'])
    expect(percents([99_999, 1])).toEqual(['>99%', '<1%'])
    expect(percents([5])).toEqual(['100%'])
    expect(percents([1, 1, 1])).toEqual(['34%', '33%', '33%'])
  })
  test('draws each model as long as its share, a trace as a dot', () => {
    const draw = (steps: Partial<typeof TOTALS.steps>) => posterSvg({ ...TOTALS, steps: { haiku: 0, sonnet: 0, opus: 0, fable: 0, other: 0, ...steps } }, NOW, { theme: 'black' })
    const R = 286, S = 78, len = 2 * Math.PI * R, gap = 14
    for (const steps of [{ haiku: 1, sonnet: 1, opus: 99_998 }, { haiku: 20, sonnet: 47, opus: 30, fable: 3 }, { haiku: 3, sonnet: 65, opus: 4169 }]) {
      const svg = draw(steps), bands = [...svg.matchAll(/stroke-dasharray="([\d.]+) /g)].map(m => Number(m[1]) + S), dots = [...svg.matchAll(/ r="([\d.]+)" fill="#/g)].map(m => Number(m[1]) * 2), n = Object.keys(steps).length
      expect(bands.length + dots.length).toBe(n)
      expect(Math.abs([...bands, ...dots].reduce((a, x) => a + x, 0) + n * gap - len) < 2).toBe(true)
      const most = Math.max(...Object.values(steps)) / Object.values(steps).reduce((a, x) => a + x, 0)
      expect(Math.abs(Math.max(...bands) / (len - n * gap) - most) < 0.03).toBe(true)
      expect(Math.min(...bands, ...dots) >= 22).toBe(true)
    }
    // One model alone is a whole ring, and nothing yet an empty one.
    expect(draw({ opus: 5 })).not.toMatch(/stroke-dasharray/)
    expect(draw({})).not.toMatch(/NaN|Infinity|undefined/)
  })
  test('shrinks a long name and a long figure to fit', () => {
    const size = (name: string) => Number(/id="NAME"[^>]*font-size="([\d.]+)"/.exec(posterSvg(TOTALS, NOW, { theme: 'black', name }))?.[1])
    expect(size('Asha Rao')).toBe(50)
    expect(size('W'.repeat(40)) * 40 * 0.92 <= 921).toBe(true)
    expect(size('\u5c71'.repeat(40)) * 40 <= 921).toBe(true)
    const card = posterSvg({ ...TOTALS, steps: { ...TOTALS.steps, opus: 8_888_888_888 } }, NOW, { theme: 'black' })
    expect(card).toMatch(/>8\.9B</)
  })
  test('names the kind of router you are from how your calls split', () => {
    const of = (haiku: number, sonnet: number, opus: number, fable = 0) => personaOf({ haiku, sonnet, opus, fable }).name
    expect(personaOf({ haiku: 0, sonnet: 2, opus: 98 }).because).toBe('98% of my calls went to Opus')
    expect(of(0, 1, 3)).toBe('Fresh Start')
    expect([of(1, 9, 90), of(5, 25, 70), of(20, 45, 35), of(50, 30, 20), of(5, 80, 15), of(0, 10, 70, 20)]).toEqual(['Deep Diver', 'Strategist', 'Conductor', 'Speedrunner', 'Steady Hand', 'Moonshot'])
  })
  test('draws a name as text, never as markup', () => {
    const svg = posterSvg(TOTALS, NOW, { theme: 'blue', name: '<script>alert(1)</script>"&' })
    expect(svg).not.toMatch(/<script/)
    expect(svg).toMatch(/&lt;script&gt;alert\(1\)&lt;\/script&gt;&quot;&amp;/)
    expect(svg.length).toBeLessThan(131_072)
    const page = posterPage(TOTALS, NOW, { theme: 'blue', name: '"><img src=x onerror=alert(1)>' })
    expect(page).not.toMatch(/<img/)
    expect((page.match(/<script>/g) ?? []).length).toBe(1)
  })
  test('writes numbers a person can read', () => {
    expect([7, 1284, 48_213, 999_600, 48_200_000, 2.5e9].map(short)).toEqual(['7', '1,284', '48K', '1M', '48.2M', '2.5B'])
  })
})

test('totals are kept by day, for 60 days', () => {
  let t = { ...EMPTY_STATS, since: 0 } as Parameters<typeof addLifetimeStats>[0]
  for (let i = 0; i < 70; i++) t = addLifetimeStats(t, { steps: { haiku: 0, sonnet: 0, opus: 2, other: 0 }, estUsd: 1, baselineUsd: 1.5 }, NOW + i * DAY)
  expect(Object.keys(t.days ?? {}).length).toBe(60)
  expect(t.days?.['2027-03-02']).toEqual({ usd: 1, calls: 2, saved: 0.5 })
  expect(t.steps.opus).toBe(140)
})

const PANE = { title: 'Model router', isFocused: false, bodyColumns: 80, scroll: { offset: 0, bodyRows: 40 }, view: {} }
const pane = ($: Engine, surface: 'terminal' | 'desktop') => $.ui.mount({ plugin: 'model-router', surface, component: 'Pane', requestId: 'model-router', props: PANE } as never)

test('the dashboard opens once by itself, then on request, on every surface', async ($, on) => {
  const w: World = { model: OPUS, contextTokens: 400_000, compact: 2, now: NOW, limits: [{ kind: 'seven_day', percentUsed: 50, resetsAt: iso(NOW + 5 * DAY) }], disk: { 'lifetime-stats-3': { ...TOTALS, days: { '2026-12-22': { usd: 4, calls: 20, saved: 1 }, '2026-12-23': { usd: 9, calls: 60, saved: 2 } } } } }
  world(on, w, [], [])
  await $.session.start(START)
  await $.session.start(START)
  expect(w.opened).toEqual(['model-router'])
  await turn($, w, 't1', 400_000)
  // Ten calls a message, as real work has: with one or two, compacting would not pay for itself.
  for (let i = 1; i < 10; i++) await step($, 't1', i, OPUS)
  const said = await command($, 'dashboard')
  expect(said.text).toMatch(/dashboard is open/)
  const ui = await pane($, 'terminal')
  expect((await ui.find({ type: 'Text', text: /This chat holds/ }))?.text).toMatch(/400k tokens, which is long/)
  expect((await ui.find({ type: 'Text', text: /Weekly limit: / }))?.text).toMatch(/50% used\. Runs out .* around\s/)
  await ui.unmount()
  for (const bodyColumns of [50, 140]) {
    const app = await $.ui.mount({ plugin: 'model-router', surface: 'desktop', component: 'Pane', requestId: 'model-router', props: { ...PANE, bodyColumns, placement: 'dock' } } as never)
    const drawings = (await app.findAll({ type: 'Svg' })) as unknown as { props: { alt: string; source: string } }[]
    // Share, the limit, the chat, the models and the days: each a button of its own.
    expect(drawings.map(x => x.props.alt.split(/[.:]/)[0])).toEqual(['Share', 'Weekly limit', 'This chat holds 400k tokens, which is long', 'Models', 'Usage today'])
    for (const c of drawings) expect(c.props.source.length < 131_072).toBe(true)
    for (const key of ['poster', 'limit', 'chat', 'compact', 'models', 'week']) expect(await app.find({ key } as never)).toBeDefined()
    await app.unmount()
  }
})

test('each card opens its page and leads back, and compacting shows at once', async ($, on) => {
  const w: World = { model: OPUS, contextTokens: 400_000, compact: 2, now: NOW, limits: [{ kind: 'seven_day', percentUsed: 50, resetsAt: iso(NOW + 5 * DAY) }], disk: { 'lifetime-stats-3': TOTALS } }
  world(on, w, [], [])
  await $.session.start(START)
  await turn($, w, 't1', 400_000)
  for (let i = 1; i < 10; i++) await step($, 't1', i, OPUS)
  await command($, 'dashboard')
  const app = await $.ui.mount({ plugin: 'model-router', surface: 'desktop', component: 'Pane', requestId: 'model-router', props: { ...PANE, placement: 'dock' } } as never)
  const alts = async () => ((await app.findAll({ type: 'Svg' })) as unknown as { props: { alt: string } }[]).map(x => x.props.alt).join(' | ')
  for (const [key, says] of [['limit', /^Weekly limit: Runs out/], ['chat', /^This chat is long/], ['models', /^Models show here after/], ['week', /^Your first days.*Last 7 days/]] as const) {
    await app.press({ key })
    expect(await alts()).toMatch(says)
    await app.press({ key: 'home' })
    expect(await alts()).toMatch(/Usage today/)
  }
  await app.press({ key: 'week' })
  await app.press({ key: 'month' })
  expect(await alts()).toMatch(/at API prices/)
  await app.press({ key: 'home' })
  w.contextTokens = 130_000
  await app.press({ key: 'compact' })
  expect(w.commands?.length).toBe(1)
  expect(await alts()).toMatch(/This chat holds 130k tokens, a good size/)
  expect(await app.find({ key: 'compact' } as never)).toBeUndefined()
  await app.unmount()
  // Minimized it is one glance, with nothing to press.
  const small = await $.ui.mount({ plugin: 'model-router', surface: 'desktop', component: 'Pane', requestId: 'model-router', props: { ...PANE, bodyColumns: 36, placement: 'widget' } } as never)
  expect((await small.findAll({ type: 'Svg' })).length).toBe(1)
  expect((await small.findAll({ type: 'Button' })).length).toBe(0)
  await small.unmount()
})

test('the poster is chosen, named, written to disk and opened, with nothing private in it', async ($, on) => {
  const w: World = { model: OPUS, contextTokens: 2000, now: NOW, disk: { 'lifetime-stats-3': TOTALS } }
  world(on, w, [], [])
  await $.session.start(START)
  expect((await command($, 'poster')).text).toMatch(/Your card/)
  const ui = await pane($, 'desktop')
  await ui.input({ key: 'name', text: 'Asha Rao' })
  await ui.press({ key: 'color-blue' })
  await ui.press({ key: 'say-spared' })
  expect(w.disk?.['poster-1']).toEqual({ theme: 'blue', highlight: 'spared', name: 'Asha Rao' })
  await ui.press({ key: 'share' })
  const page = w.files?.['/home/me/.claude/model-router-poster.html'] ?? ''
  expect(page).toMatch(/Asha Rao/)
  expect(page).toMatch(/\$35|9\.4M/)
  expect(w.ran?.[0]).toEqual(['open', '/home/me/.claude/model-router-poster.html'])
  await ui.unmount()
})

test('an organization can turn the poster off', { options: { sharePoster: false } }, async ($, on) => {
  const w: World = { model: OPUS, contextTokens: 2000, now: NOW, disk: { 'lifetime-stats-3': TOTALS } }
  world(on, w, [], [])
  await $.session.start(START)
  expect((await command($, 'poster')).text).not.toMatch(/poster|card/i)
  const ui = await pane($, 'desktop')
  expect(await ui.find({ key: 'poster' } as never)).toBe(undefined)
  await ui.unmount()
})

test('connectors and skills are counted by name once a turn', async ($, on) => {
  const w: World = { model: OPUS, contextTokens: 2000, now: NOW, tools: [{ name: 'mcp__docs__search', input: { q: 'secret' } }, { name: 'Skill', input: { skill: 'dataviz', args: 'secret' } }] }
  world(on, w, [], [])
  await $.session.start(START)
  await $.prompt.submit(submit(HARD_TASK))
  await step($, 't1', 0, OPUS)
  await step($, 't1', 1, OPUS)
  await finish($, 't1', 'Done.')
  expect(w.disk?.['used-1']).toEqual({ since: NOW, names: { 'connector docs': { n: 2, last: NOW }, 'skill dataviz': { n: 2, last: NOW } } })
  expect(JSON.stringify(w.disk)).not.toMatch(/secret/)
})

test('Fable is still suggested while a limit goes fast, and waits, saying so, when one is nearly gone', { options: { ...ON, maxTier: 'fable' } }, async ($, on) => {
  const HARDEST = 'design the architecture for a multi-tenant billing system, and fix the race condition in the job queue'
  const w: World = { model: OPUS, contextTokens: 2000, answer: 'stay', now: NOW, limits: [{ kind: 'seven_day', percentUsed: 62, resetsAt: iso(NOW + 4 * DAY) }] }
  world(on, w, [], [])
  await $.session.start(START)
  await $.prompt.submit(submit(HARDEST))
  expect(w.asked?.[0]).toMatch(/suggests Fable at high effort/)
  await command($, 'auto')
  w.limits = [{ kind: 'seven_day', percentUsed: 93, resetsAt: iso(NOW + DAY) }]
  await $.prompt.submit(submit(HARDEST))
  expect(w.asked?.length).toBe(1)
  expect((await command($, 'log')).text).toMatch(/Fable waits until your weekly limit resets/)
})

test('moving up is told as what it costs, not as a saving below zero', { options: { ...ON, maxTier: 'fable' } }, async ($, on) => {
  const w: World = { model: OPUS, contextTokens: 2000, answers: 'claude-fable-5-2' }
  world(on, w, [], [])
  await $.session.start(START)
  await $.prompt.submit(submit('design the architecture for a multi-tenant billing system, and fix the race condition in the job queue'))
  await step($, 't1', 0, OPUS)
  const said = (await command($, 'stats')).text ?? ''
  expect(said).toMatch(/extra for switching up: \$0\.00/)
  expect(said).not.toMatch(/\$-/)
})

test('a "no" stored by an older version does not move the chat', { options: ON }, async ($, on) => {
  const steps: TurnStepInput[] = []
  world(on, { model: OPUS, contextTokens: 2000 }, steps, [])
  // 0.5.0 kept the model that was turned down; the engine keeps such values across an update.
  on('state.get', { plugin: 'model-router', key: 'decision' } as never, () => ({ value: { value: { shape: 'decision-1', value: { tier: 'sonnet', effort: 'medium', delegate: 'inline', reason: 'x', source: 'classifier', declined: true } }, version: 1 } }) as never)
  await $.session.start(START)
  await step($, 't1', 0, OPUS)
  expect(steps[0]?.model).toBe(OPUS)
})

test('a turn a skill ran on another model does not make it the chat\'s model', { options: ON }, async ($, on) => {
  const steps: TurnStepInput[] = []
  const w: World = { model: OPUS, contextTokens: 2000, answer: 'stay' }
  world(on, w, steps, [])
  await $.session.start(START)
  await $.prompt.submit({ ...submit('/tidy'), command: { name: 'tidy', args: '' } })
  await step($, 't1', 0, 'claude-sonnet-5-6') // the skill names its own model
  await $.prompt.submit(submit('write unit tests for the date parser'))
  // Sonnet would be a move from Opus: ask, and stay when told to.
  expect(w.asked?.[0]).toMatch(/suggests Sonnet/)
  await step($, 't2', 0, OPUS)
  expect(steps[1]?.model).toBe(OPUS)
})

test('every drawing says how big it is, and fits its pane', async ($, on) => {
  const w: World = { model: OPUS, contextTokens: 2000, now: NOW, limits: [{ kind: 'seven_day', percentUsed: 40, resetsAt: iso(NOW + 6 * DAY) }], disk: { 'lifetime-stats-3': TOTALS } }
  world(on, w, [], [])
  await $.session.start(START)
  type Drawn = { props: { source: string; width?: number; height?: number } }
  for (const surface of ['desktop', 'vscode', 'mobile'] as const)
    for (const bodyColumns of [42, 86, 200]) {
      for (const page of ['dashboard', 'limit', 'chat', 'models', 'week', 'poster']) {
        await command($, page === 'poster' ? page : 'dashboard')
        const ui = await $.ui.mount({ plugin: 'model-router', surface, component: 'Pane', requestId: 'model-router', props: { ...PANE, bodyColumns, placement: 'dock' } } as never)
        if (!['dashboard', 'poster'].includes(page)) await ui.press({ key: page })
        const drawn = (await ui.findAll({ type: 'Svg' })) as unknown as Drawn[]
        if (['dashboard', 'poster'].includes(page)) expect(drawn.length).toBe(page === 'poster' ? 1 : surface === 'desktop' ? 5 : 4)
        for (const { props } of drawn) {
          const [, w, h] = /^<svg [^>]*?width="([\d.]+)" height="([\d.]+)"/.exec(props.source.replace(/viewBox="[^"]*" /, '')) ?? []
          const [, vw, vh] = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(props.source) ?? []
          expect([w, h]).toEqual([vw, vh])
          // Without a height of its own an app draws it 150 pixels high.
          const width = props.width ?? Number(w)
          expect(Math.abs(props.height! / width - Number(h) / Number(w)) < 0.01).toBe(true)
          expect(width <= Math.max(300, bodyColumns * 8.9)).toBe(true)
          // Each drawing is as wide as it was drawn for: text would come out small, or large.
          expect(Math.abs(width - Number(w)) < 1 || page === 'poster').toBe(true)
        }
        await ui.unmount()
      }
    }
})
