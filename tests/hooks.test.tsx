import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { TurnStepInput } from 'claude-code'

import { HARD_TASK, command, finish, step, submit, turn, world } from './world'
import type { World } from './world'

// The trial features, all on. What an organization gets by default is in defaults.test.tsx.
const TRIAL = { options: { suggestModels: true, useClassifier: true, judgeReactions: true, offerAlwaysCompact: true, keepMessageText: true } }

test('a trivial prompt runs on Haiku for every step of its turn', TRIAL, async ($, on) => {
  const steps: TurnStepInput[] = []
  world(on, { model: 'claude-opus-5-5', contextTokens: 2000 }, steps, [])
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  await $.prompt.submit(submit('rename getUser to fetchUser'))
  await step($, 't1', 0)
  await step($, 't1', 1)

  expect(steps.map(s => s.model)).toEqual(['haiku', 'haiku'])
  // At the effort the router said, not the one the session had for Opus.
  expect(steps.map(s => s.effort)).toEqual(['low', 'low'])
})

test('a hard prompt on an Opus session passes through untouched', TRIAL, async ($, on) => {
  const steps: TurnStepInput[] = []
  world(on, { model: 'claude-opus-5-5', contextTokens: 2000 }, steps, [])
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  await $.prompt.submit(submit('there is a race condition in the job queue causing duplicate charges'))
  await step($, 't1', 0)

  expect(steps[0]?.model).toBe('claude-opus-5-5')
  expect(steps[0]?.effort).toBe('high')
})

test('a turn keeps its model even if a new decision lands mid-turn', TRIAL, async ($, on) => {
  const steps: TurnStepInput[] = []
  world(on, { model: 'claude-opus-5-5', contextTokens: 2000 }, steps, [])
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  await $.prompt.submit(submit('fix the typo in the README'))
  await step($, 't1', 0)
  // A prompt typed during the running turn is not routed.
  await $.prompt.submit({ ...submit('design the architecture for billing'), turnId: 't1' })
  await step($, 't1', 1)

  expect(steps.map(s => s.model)).toEqual(['haiku', 'haiku'])
})

test('delegation guidance reaches the model as hidden context', TRIAL, async ($, on) => {
  world(on, { model: 'claude-sonnet-5-5', contextTokens: 2000 }, [], [])
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const out = await $.prompt.submit(submit('find where formatPrice is used across the codebase'))
  expect(out.drop).toBe(undefined)
  expect(String((out as { context?: readonly string[] }).context?.[0])).toMatch(/model-router:scout/)

  const plain = await $.prompt.submit(submit('rename foo to bar'))
  expect((plain as { context?: readonly string[] }).context ?? []).toEqual([])
})

test('the cache guard holds a downgrade on a long conversation', TRIAL, async ($, on) => {
  const steps: TurnStepInput[] = []
  const w = { model: 'claude-opus-5-5', contextTokens: 2000 }
  world(on, w, steps, [])
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  await $.prompt.submit(submit('design the architecture for a multi-tenant billing system'))
  await step($, 't1', 0)
  w.contextTokens = 150_000
  await $.prompt.submit(submit('fix the typo in the README'))
  await step($, 't2', 0, 'claude-opus-5-5')

  // Stayed on Opus (no model rewrite), effort lowered.
  expect(steps[1]?.model).toBe('claude-opus-5-5')
  expect(steps[1]?.effort).toBe('low')
})

test('the cache guard also holds the very first message of a long conversation', TRIAL, async ($, on) => {
  const steps: TurnStepInput[] = []
  // A reload or resume: the chat is already long and no reply has been seen yet.
  world(on, { model: 'claude-opus-5-5', contextTokens: 150_000 }, steps, [])
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  await $.prompt.submit(submit('fix the typo in the README'))
  await step($, 't1', 0, 'claude-opus-5-5')

  // Stayed on the selected Opus (no model rewrite).
  expect(steps[0]?.model).toBe('claude-opus-5-5')
})

test('the router asks before switching and stays put when told to', TRIAL, async ($, on) => {
  const steps: TurnStepInput[] = []
  const w: World = { model: 'claude-opus-5-5', contextTokens: 2000, answer: 'stay' }
  world(on, w, steps, [])
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  await $.prompt.submit(submit('rename getUser to fetchUser'))
  await step($, 't1', 0)

  expect(w.asked?.[0]).toMatch(/suggests Haiku.*Switch\?$/)
  // Declined: no model or effort rewrite.
  expect(steps[0]?.model).toBe('claude-opus-5-5')
  expect(steps[0]?.effort).toBe('high')
})

test('the question shows what a switch costs in a longer chat', TRIAL, async ($, on) => {
  const steps: TurnStepInput[] = []
  const w: World = { model: 'claude-opus-5-5', contextTokens: 12_000, answer: 'stay' }
  world(on, w, steps, [])
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  await $.prompt.submit(submit('rename getUser to fetchUser'))

  expect(w.asked?.[0]).toMatch(/re-reads this 12k-token chat without the cache \(about \$0\.0024\) and still saves about \$0\.08/)
})

test('a downgrade that would not pay for itself is held without asking', TRIAL, async ($, on) => {
  const steps: TurnStepInput[] = []
  const w: World = { model: 'claude-opus-5-5', contextTokens: 60_000, answer: 'switch' }
  world(on, w, steps, [])
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  await $.prompt.submit(submit('write unit tests for the date parser'))
  await step($, 't1', 0, 'claude-opus-5-5')

  expect(w.asked ?? []).toEqual([])
  expect(steps[0]?.model).toBe('claude-opus-5-5')
})

test('a dismissed question keeps the current model', TRIAL, async ($, on) => {
  const steps: TurnStepInput[] = []
  world(on, { model: 'claude-opus-5-5', contextTokens: 2000, answer: 'dismiss' }, steps, [])
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  await $.prompt.submit(submit('rename getUser to fetchUser'))
  await step($, 't1', 0)

  expect(steps[0]?.model).toBe('claude-opus-5-5')
})

test('no question when the person picked the model themselves', TRIAL, async ($, on) => {
  const steps: TurnStepInput[] = []
  const w: World = { model: 'claude-opus-5-5', contextTokens: 2000, answer: 'stay' }
  world(on, w, steps, [])
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  await $.prompt.submit(submit('use haiku: rename getUser to fetchUser'))
  await step($, 't1', 0)

  expect(w.asked ?? []).toEqual([])
  expect(steps[0]?.model).toBe('haiku')
})

const quality = ($: Engine) =>
  $.command.run({ command: 'router', args: 'quality', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } } as never)

test('Haiku judges your next message against the reply it answers', TRIAL, async ($, on) => {
  const steps: TurnStepInput[] = []
  const w: World = { model: 'claude-opus-5-5', contextTokens: 2000, answer: 'switch' }
  world(on, w, steps, [])
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  await $.prompt.submit(submit('rename getUser to fetchUser')) // switched to Haiku
  await step($, 't1', 0)
  await finish($, 't1', 'Renamed getUser to fetchUser in api.ts.')

  w.judge = 'correction'
  await $.prompt.submit(submit('you missed the call sites in the tests'))
  await step($, 't2', 0)
  await finish($, 't2', 'Updated the tests too.')

  // The judge saw both the reply and your words.
  expect(w.judged?.[0]).toMatch(/Renamed getUser to fetchUser/)
  expect(w.judged?.[0]).toMatch(/you missed the call sites/)
  const q = await quality($)
  expect(q.text).toMatch(/Haiku\s+1\s+0%\s+100% \(too few\)/)
  expect(q.text).toMatch(/router changed your model\s+100% \(too few\) of 1/)
  expect(q.text).toMatch(/to Haiku\s+asked 1, you accepted 100%/)
})

test('without a judge, the keyword rules are the fallback', TRIAL, async ($, on) => {
  const steps: TurnStepInput[] = []
  const w: World = { model: 'claude-opus-5-5', contextTokens: 2000, judgeThrows: true }
  world(on, w, steps, [])
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  await $.prompt.submit(submit('design the architecture for a multi-tenant billing system'))
  await step($, 't1', 0)
  await finish($, 't1', 'Here is the design.')
  await $.prompt.submit(submit('it still fails on empty carts'))
  await step($, 't2', 0)
  await finish($, 't2', 'Fixed.')

  expect((await quality($)).text).toMatch(/Opus\s+1\s+0%\s+100% \(too few\)/)
})

test('a turn you stop is recorded; a new request carries no verdict', TRIAL, async ($, on) => {
  const steps: TurnStepInput[] = []
  const w: World = { model: 'claude-opus-5-5', contextTokens: 2000, judge: 'none' }
  world(on, w, steps, [])
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  await $.prompt.submit(submit('design the architecture for a multi-tenant billing system'))
  await step($, 't1', 0)
  await finish($, 't1', 'Halfway thr', true)
  await $.prompt.submit(submit('add a dark mode toggle to settings'))
  await step($, 't2', 0)
  await finish($, 't2', 'Added.')

  const q = (await quality($)).text
  expect(q).toMatch(/Opus\s+0\s+-\s+-\s+\(too few\)\s+-\s+1/)
  expect(q).toMatch(/0 of 1 replies carried a verdict/)
})

test('a declined switch is recorded; a dismissed one is not', TRIAL, async ($, on) => {
  const steps: TurnStepInput[] = []
  const w: World = { model: 'claude-opus-5-5', contextTokens: 2000, answer: 'stay' }
  world(on, w, steps, [])
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  await $.prompt.submit(submit('rename getUser to fetchUser'))
  w.answer = 'dismiss'
  await $.prompt.submit(submit('fix the typo in the README'))

  expect((await quality($)).text).toMatch(/to Haiku\s+asked 1, you accepted 0%/)
})

test('a manual model change pauses the router', TRIAL, async ($, on) => {
  const steps: TurnStepInput[] = []
  const w = { model: 'claude-opus-5-5', contextTokens: 2000 }
  world(on, w, steps, [])
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  w.model = 'claude-sonnet-5-5'
  await $.prompt.submit(submit('rename foo to bar'))
  await step($, 't1', 0, 'claude-sonnet-5-5')
  expect(steps[0]?.model).toBe('claude-sonnet-5-5')

  const status = await $.command.run({ command: 'router', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } } as never)
  expect(status.text).toMatch(/paused-manual/)

  await $.command.run({ command: 'router', args: 'auto', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } } as never)
  await $.prompt.submit(submit('rename foo to bar'))
  await step($, 't2', 0, 'claude-sonnet-5-5')
  expect(steps[1]?.model).toBe('haiku')
})

test('a failing classifier falls back to the heuristic guess', TRIAL, async ($, on) => {
  const steps: TurnStepInput[] = []
  world(on, { model: 'claude-opus-5-5', contextTokens: 2000, classifyThrows: true }, steps, [])
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  await $.prompt.submit(submit('hmm, thoughts on this approach overall'))
  await step($, 't1', 0)
  expect(steps[0]?.model).toBe('sonnet')
})

test('/router force pins a model and stats count the savings', TRIAL, async ($, on) => {
  const steps: TurnStepInput[] = []
  world(on, { model: 'claude-opus-5-5', contextTokens: 2000 }, steps, [])
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const run = (args: string) =>
    $.command.run({ command: 'router', args, origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } } as never)

  await run('force sonnet')
  await $.prompt.submit(submit('design the architecture for billing'))
  await step($, 't1', 0)
  expect(steps[0]?.model).toBe('sonnet')

  const stats = await run('stats')
  expect(stats.text).toMatch(/Sonnet 1/)
  expect(stats.text).toMatch(/saved: \$/)
})

test('the band shows the decision on every surface and pauses on press', TRIAL, async ($, on) => {
  world(on, { model: 'claude-opus-5-5', contextTokens: 2000 }, [], [])
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.prompt.submit(submit('rename getUser to fetchUser'))

  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({
      plugin: 'model-router',
      surface,
      component: 'AbovePrompt',
      props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns: 80, scroll: { offset: 0, bodyRows: 10 }, view: {} },
    } as never)
    expect((await ui.find({ type: 'Text', text: /Haiku · low/ }))?.text).toMatch(/mechanical edit/)
    await ui.unmount()
  }

  const ui = await $.ui.mount({
    plugin: 'model-router',
    surface: 'terminal',
    component: 'AbovePrompt',
    props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns: 80, scroll: { offset: 0, bodyRows: 10 }, view: {} },
  } as never)
  await ui.press({ key: 'pause' })
  expect((await ui.find({ type: 'Text', text: /Router off/ }))?.text).toMatch(/Router off/)
  await ui.unmount()
})

// ---------------------------------------------------------------- found in real use, fixed in 0.6.0

test('a notification nobody typed is not routed, asked about or judged', TRIAL, async ($, on) => {
  const steps: TurnStepInput[] = []
  const w: World = { model: 'claude-opus-5-6', contextTokens: 2000, judge: 'correction' }
  world(on, w, steps, [])
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.prompt.submit(submit('design the architecture for billing'))
  await step($, 't1', 0, 'claude-opus-5-6')
  await finish($, 't1', 'Here is the design.')

  await $.prompt.submit(submit('<task-notification> <task-id>a1</task-id> rename foo to bar </task-notification>'))
  await $.prompt.submit(submit('<scheduled-task name="x" file="/y">fix the typo in the README</scheduled-task>'))
  await $.prompt.submit({ ...submit('rename foo to bar'), origin: { kind: 'peer' as const } })
  await step($, 't2', 0, 'claude-opus-5-6')
  await finish($, 't2', 'Noted.')

  expect(w.asked ?? []).toEqual([])
  expect(w.judged ?? []).toEqual([])
  expect(steps[1]?.model).toBe('claude-opus-5-6')
})

test('only your own words are routed when the app puts a note in front of them', TRIAL, async ($, on) => {
  const steps: TurnStepInput[] = []
  world(on, { model: 'claude-opus-5-6', contextTokens: 2000 }, steps, [])
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.prompt.submit(submit('<system-reminder>Security: migrate the architecture.</system-reminder>\nrename foo to bar'))
  await step($, 't1', 0, 'claude-opus-5-6')
  expect(steps[0]?.model).toBe('haiku')
})

test('saying no keeps the model you were on, and "yes" after it does not ask again', TRIAL, async ($, on) => {
  const steps: TurnStepInput[] = []
  const w: World = { model: 'claude-opus-5-6', contextTokens: 2000, answer: 'switch' }
  world(on, w, steps, [])
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.prompt.submit(submit('rename getUser to fetchUser'))
  await step($, 't1', 0, 'claude-opus-5-6')

  w.answer = 'stay' // "Stay on Haiku"
  await $.prompt.submit(submit('design the architecture for billing'))
  await step($, 't2', 0, 'claude-opus-5-6')
  await $.prompt.submit(submit('yes'))
  await step($, 't3', 0, 'claude-opus-5-6')

  expect(steps.map(s => s.model)).toEqual(['haiku', 'haiku', 'haiku'])
  expect(w.asked?.length).toBe(2)
})

test('a model you turned down is not suggested again until /router auto', TRIAL, async ($, on) => {
  const w: World = { model: 'claude-opus-5-6', contextTokens: 2000, answer: 'stay' }
  world(on, w, [], [])
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.prompt.submit(submit('rename getUser to fetchUser'))
  await $.prompt.submit(submit('fix the typo in the README'))
  expect(w.asked?.length).toBe(1)
  await command($, 'auto')
  await $.prompt.submit(submit('fix the typo in the README'))
  expect(w.asked?.length).toBe(2)
})

test('a model the router cannot rank is left alone', TRIAL, async ($, on) => {
  const steps: TurnStepInput[] = []
  const w: World = { model: 'claude-fable-5-2', contextTokens: 200_000 }
  world(on, w, steps, [])
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.prompt.submit(submit('fix the typo in the README'))
  await step($, 't1', 0, 'claude-fable-5-2')
  expect(w.asked ?? []).toEqual([])
  expect(steps[0]?.model).toBe('claude-fable-5-2')
  expect(steps[0]?.effort).toBe('high')
})

test('a hard task never lowers a session set to max effort', TRIAL, async ($, on) => {
  const steps: TurnStepInput[] = []
  world(on, { model: 'claude-opus-5-6', contextTokens: 2000 }, steps, [])
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.prompt.submit(submit('design the architecture for billing'))
  for await (const _ of $.turn.step({ turnId: 't1', index: 0, model: 'claude-opus-5-6', effort: 'max', messageCount: 3 })) {
    // drain
  }
  expect(steps[0]?.effort).toBe('max')
})

test('a slash command does not inherit the last message\'s cheap pick', TRIAL, async ($, on) => {
  const steps: TurnStepInput[] = []
  world(on, { model: 'claude-opus-5-6', contextTokens: 2000 }, steps, [])
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.prompt.submit(submit('rename getUser to fetchUser'))
  await step($, 't1', 0, 'claude-opus-5-6')
  await $.prompt.submit({ ...submit('/code-review high'), command: { name: 'code-review', args: 'high' } })
  await step($, 't2', 0, 'claude-opus-5-6')
  expect(steps.map(s => s.model)).toEqual(['haiku', 'claude-opus-5-6'])
})

test('/router force also holds for a command', TRIAL, async ($, on) => {
  const steps: TurnStepInput[] = []
  world(on, { model: 'claude-opus-5-6', contextTokens: 2000 }, steps, [])
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await command($, 'force sonnet')
  await $.prompt.submit({ ...submit('/code-review'), command: { name: 'code-review', args: '' } })
  await step($, 't1', 0, 'claude-opus-5-6')
  expect(steps[0]?.model).toBe('sonnet')
})

test('a classifier answer respects maxTier', { options: { ...TRIAL.options, maxTier: 'haiku' } }, async ($, on) => {
  const steps: TurnStepInput[] = []
  world(on, { model: 'claude-haiku-5-5', contextTokens: 2000, classify: 'normal' }, steps, [])
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.prompt.submit(submit('hmm, thoughts on this approach overall'))
  await step($, 't1', 0, 'claude-haiku-5-5')
  expect(steps[0]?.model).toBe('claude-haiku-5-5')
})

test('steps that finish together are all counted in the lifetime totals', TRIAL, async ($, on) => {
  world(on, { model: 'claude-opus-5-6', contextTokens: 2000 }, [], [])
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await Promise.all([0, 1, 2, 3, 4].map(i => step($, `p${i}`, 0, 'claude-opus-5-6')))
  expect((await command($, 'stats')).text).toMatch(/All sessions\n.*Opus 5/)
})

test('the classifier sees the reply that a go-ahead approves', TRIAL, async ($, on) => {
  const steps: TurnStepInput[] = []
  const w: World = { model: 'claude-opus-5-6', contextTokens: 2000, classify: 'hard' }
  world(on, w, steps, [])
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.prompt.submit(submit('design the architecture for billing'))
  await step($, 't1', 0, 'claude-opus-5-6')
  await finish($, 't1', 'Phase 0 rebuilds the ledger. Should I start it?')
  await $.prompt.submit(submit('Yes, start Phase 0'))
  await step($, 't2', 0, 'claude-opus-5-6')
  expect(w.sized?.[0]).toMatch(/Phase 0 rebuilds the ledger[\s\S]*Yes, start Phase 0/)
  expect(steps[1]?.effort).toBe('high')
})

test('Haiku is suggested in a longer chat when it still pays for itself', TRIAL, async ($, on) => {
  const w: World = { model: 'claude-opus-5-6', contextTokens: 80_000, answer: 'stay' }
  world(on, w, [], [])
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.prompt.submit(submit('commit this'))
  expect(w.asked?.[0]).toMatch(/still saves about \$0\.1/)
})

test('"Always switch in this chat" stops the questions', TRIAL, async ($, on) => {
  const steps: TurnStepInput[] = []
  const w: World = { model: 'claude-opus-5-6', contextTokens: 2000, answer: 'always' }
  world(on, w, steps, [])
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.prompt.submit(submit('rename getUser to fetchUser'))
  await step($, 't1', 0, 'claude-opus-5-6')
  await $.prompt.submit(submit('design the architecture for billing'))
  await step($, 't2', 0, 'claude-opus-5-6')
  expect(w.asked?.length).toBe(1)
  expect(steps[0]?.model).toBe('haiku')
  expect(steps[1]?.model).toBe('claude-opus-5-6')
})

test('a long chat is offered once, then again only after it has grown', TRIAL, async ($, on) => {
  const w: World = { model: 'claude-opus-5-6', contextTokens: 400_000, compact: 2 }
  world(on, w, [], [])
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await turn($, w, 't1', 400_000)
  await turn($, w, 't2', 420_000)
  expect(w.asked?.length).toBe(1)
  // 400k x $0.20/M x 11 calls, then 120k: a summary, and what loads into every chat.
  expect(w.asked?.[0]).toMatch(/400k tokens.*\$0\.88 on every message.*about \$0\.70 once, then about \$0\.26 a message/)
  await turn($, w, 't3', 610_000)
  expect(w.asked?.length).toBe(2)
  // "Keep it whole"
  expect(w.commands ?? []).toEqual([])
})

test('"Compact after this reply" compacts once, when the reply is done', TRIAL, async ($, on) => {
  const w: World = { model: 'claude-opus-5-6', contextTokens: 400_000, cacheRead: 400_000, compact: 0 }
  world(on, w, [], [])
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.prompt.submit(submit(HARD_TASK))
  await step($, 't1', 0, 'claude-opus-5-6')
  expect(w.commands ?? []).toEqual([])
  await finish($, 't1', 'Done.')
  expect(w.commands?.length).toBe(1)
  expect(w.commands?.[0]).toMatch(/^\/compact Keep every open task/)
  // The compaction's own turn, and later turns, start no other.
  await finish($, 't1b', '')
  await turn($, w, 't2', 60_000)
  await turn($, w, 't3', 420_000, true)
  expect(w.commands?.length).toBe(1)
})

test('"Always" compacts every time without asking again, but not a turn you stopped', TRIAL, async ($, on) => {
  const w: World = { model: 'claude-opus-5-6', contextTokens: 400_000, compact: 1 }
  world(on, w, [], [])
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await turn($, w, 't1', 400_000)
  await turn($, w, 't2', 60_000)
  await turn($, w, 't3', 310_000, true)
  expect(w.commands?.length).toBe(1)
  await turn($, w, 't4', 320_000)
  expect(w.commands?.length).toBe(2)
  expect(w.asked?.length).toBe(1)
})

test('a dismissed offer or a failed compaction says what to do instead', TRIAL, async ($, on) => {
  const w: World = { model: 'claude-opus-5-6', contextTokens: 400_000 }
  world(on, w, [], [])
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await turn($, w, 't1', 400_000)
  expect(w.toasts?.[0]).toMatch(/\/compact or a new chat/)
  w.compact = 0
  w.commandFails = true
  await turn($, w, 't2', 700_000)
  expect(w.toasts?.[1]).toMatch(/could not compact/)
})

test('a pasted list is not taken for several tasks', TRIAL, async ($, on) => {
  world(on, { model: 'claude-sonnet-5-6', contextTokens: 2000, classify: 'question' }, [], [])
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const out = await $.prompt.submit(submit('what do you make of this? <pasted_content id="1">\n1. add a page\n2. add a form\n3. add tests\n</pasted_content>'))
  expect((out as { context?: readonly string[] }).context ?? []).toEqual([])
})
