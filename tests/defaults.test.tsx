import { expect, test } from 'claude-code/testing'
import type { TurnStepInput } from 'claude-code'

import { HARD_TASK, command, finish, step, submit, turn, world } from './world'
import type { World } from './world'

// What everyone in an organization gets when nobody has changed a setting.

const OPUS = 'claude-opus-5-6'
const START = { cwd: '/', surface: 'desktop', isInteractive: true } as const
const SECRET = 'rename the payroll export for Asha'

test('by default no message is sized, sent to Haiku, or moved to another model', async ($, on) => {
  const steps: TurnStepInput[] = []
  const w: World = { model: OPUS, contextTokens: 2000 }
  world(on, w, steps, [])
  await $.session.start(START)
  for (const [i, text] of [SECRET, 'use haiku for this', 'hmm, thoughts on this approach overall', 'it still fails'].entries()) {
    const out = await $.prompt.submit(submit(text))
    expect((out as { context?: unknown }).context).toBe(undefined)
    await step($, `t${i}`, 0, OPUS)
    await finish($, `t${i}`, 'Done.')
  }
  expect(steps.map(s => [s.model, s.effort])).toEqual(Array(4).fill([OPUS, 'high']))
  expect(w.asked ?? []).toEqual([])
  expect(w.sized ?? []).toEqual([])
  expect(w.judged ?? []).toEqual([])
})

test('by default nothing you wrote is stored', async ($, on) => {
  const w: World = { model: OPUS, contextTokens: 400_000, compact: 0 }
  world(on, w, [], [])
  await $.session.start(START)
  await $.prompt.submit(submit(SECRET))
  await step($, 't1', 0, OPUS)
  await finish($, 't1', 'Renamed the payroll export.')
  const disk = JSON.stringify(w.disk)
  expect(disk).toMatch(/"turns":1/)
  expect(disk).not.toMatch(/payroll|Asha/)
})

test('with suggestions on, decisions are logged without your words unless you ask to keep them', { options: { suggestModels: true } }, async ($, on) => {
  const w: World = { model: OPUS, contextTokens: 2000, answer: 'stay' }
  world(on, w, [], [])
  await $.session.start(START)
  await $.prompt.submit(submit(SECRET))
  const log = (await command($, 'log')).text ?? ''
  expect(log).toMatch(/mechanical edit|you kept/)
  expect(log).not.toMatch(/payroll/)
  // Haiku was not asked either.
  expect(w.sized ?? []).toEqual([])
})

test('a long chat is offered by default, without the "always" answer', async ($, on) => {
  const w: World = { model: OPUS, contextTokens: 400_000, compact: 1 } // the second of two answers: keep it whole
  world(on, w, [], [])
  await $.session.start(START)
  await turn($, w, 't1', 400_000)
  await turn($, w, 't2', 410_000)
  expect(w.asked?.length).toBe(1)
  expect(w.commands ?? []).toEqual([])
})

test('a compaction is counted at its cost, then at what each later call saves', async ($, on) => {
  const w: World = { model: OPUS, contextTokens: 100_000, compact: 0 }
  world(on, w, [], [])
  await $.session.start(START)
  // The test engine's window is 200k: a chat that size would have been compacted anyway, so nothing is claimed.
  await turn($, w, 't1', 400_000)
  expect(w.commands?.length).toBe(1)
  expect((await command($, 'stats')).text).toMatch(/offered to compact 1   compacted 1   not yet paid back: \$0\.70/)
  await turn($, w, 't2', 58_000)
  expect((await command($, 'stats')).text).toMatch(/not yet paid back: \$0\.70/)
})

test('savings are claimed only below the size the engine compacts at by itself', { options: { longChatTokens: 150_000 } }, async ($, on) => {
  // Chats here come down to 60k: known from earlier compactions.
  const w: World = { model: OPUS, contextTokens: 160_000, compact: 0, disk: { 'after-compact-1': [60_000] } }
  world(on, w, [], [])
  await $.session.start(START)
  await turn($, w, 't1', 160_000)
  const debt = async () => Number(/paid back: \$([\d.]+)/.exec((await command($, 'stats')).text ?? '')?.[1])
  const before = await debt()
  // 60k left, 100k dropped: each call saves 100k x $0.20/M = $0.02.
  await turn($, w, 't2', 60_000)
  await turn($, w, 't3', 61_000)
  expect(Math.round((before - (await debt())) * 100)).toBe(4)
  // 110k + 100k is past the 200k window: the engine would have compacted by now.
  await turn($, w, 't4', 110_000)
  expect(Math.round((before - (await debt())) * 100)).toBe(4)
})

test('/router off stops the offers too', async ($, on) => {
  const w: World = { model: OPUS, contextTokens: 400_000, compact: 0 }
  world(on, w, [], [])
  await $.session.start(START)
  await command($, 'off')
  await turn($, w, 't1', 400_000)
  expect(w.asked ?? []).toEqual([])
  await command($, 'auto')
  await turn($, w, 't2', 400_000)
  expect(w.asked?.length).toBe(1)
})

test('changing the model by hand does not stop the offers, and says what the switch costs', async ($, on) => {
  const w: World = { model: OPUS, contextTokens: 400_000, compact: 1 }
  world(on, w, [], [])
  await $.session.start(START)
  await turn($, w, 't1', 2000)
  w.model = 'claude-sonnet-5-6'
  const switched = { from_model: OPUS, to_model: w.model, requested_model: 'sonnet', source: 'sdk', context_tokens: 400_000, prompt_cache_warm: true, cache_ttl: '1h', estimated_cache_write_usd: 1.36, pricing: 'configured' } as const
  await $.classic.PostModelSwitch(switched)
  // The engine's own figure, at the organization's rate.
  expect(w.toasts?.[0]).toMatch(/400k-token chat.*\$1\.36/)
  // Nothing to say for a small chat, a cold cache, or a fallback nobody chose.
  await $.classic.PostModelSwitch({ ...switched, estimated_cache_write_usd: 0.15 })
  await $.classic.PostModelSwitch({ ...switched, prompt_cache_warm: false })
  await $.classic.PostModelSwitch({ ...switched, source: 'auto' })
  expect(w.toasts?.length).toBe(1)
  await turn($, w, 't2', 400_000)
  expect(w.asked?.length).toBe(1)
})

test('/router force works with suggestions off, for every kind of turn', async ($, on) => {
  const steps: TurnStepInput[] = []
  world(on, { model: OPUS, contextTokens: 2000 }, steps, [])
  await $.session.start(START)
  await command($, 'force sonnet')
  await $.prompt.submit(submit(HARD_TASK))
  await step($, 't1', 0, OPUS)
  await step($, 't1', 1, OPUS)
  expect(steps.map(s => s.model)).toEqual(['sonnet', 'sonnet'])
})

test('costs follow the engine, at an organization\'s own rate', async ($, on) => {
  // The table makes this call $0.088; the engine charges half.
  const w: World = { model: OPUS, contextTokens: 400_000, cacheRead: 400_000, callCost: 0.044, compact: 1 }
  world(on, w, [], [])
  await $.session.start(START)
  for (let i = 0; i < 3; i++) await step($, `t${i}`, 0, OPUS)
  await $.prompt.submit(submit(HARD_TASK))
  expect(w.asked?.[0]).toMatch(/about \$0\.44 on every message/)
})

test('the report carries counts and settings, and no words', { options: { suggestModels: true, keepMessageText: true } }, async ($, on) => {
  const w: World = { model: OPUS, contextTokens: 2000, answer: 'stay' }
  world(on, w, [], [])
  await $.session.start(START)
  await $.prompt.submit(submit(SECRET))
  await step($, 't1', 0, OPUS)
  await finish($, 't1', 'Done.')
  const text = (await command($, 'report')).text ?? ''
  const report = JSON.parse(text)
  expect(report.turns).toBe(1)
  expect(report.switches).toEqual({ accepted: 0, declined: 1 })
  expect(text).not.toMatch(/payroll|Asha/)
})

test('text kept by an earlier version is removed, and its notifications with it', async ($, on) => {
  const signal = { signal: 'correction', tier: 'opus', by: 'haiku' }
  const decision = { at: 1, tier: 'opus', effort: 'low', delegate: 'inline', source: 'heuristic', reason: 'question' }
  const w: World = {
    model: OPUS,
    contextTokens: 2000,
    disk: {
      'quality-signals-2': [{ at: 1, ...signal, snippet: SECRET }, { at: 2, ...signal, snippet: '<task-notification> x' }],
      'decision-log-1': [{ ...decision, snippet: SECRET }],
      'quality-signals-1': [{ snippet: SECRET }], // 0.3.0
    },
  }
  world(on, w, [], [])
  await $.session.start(START)
  expect(w.disk?.['quality-signals-2']).toEqual([{ at: 1, ...signal, snippet: '' }])
  expect(w.disk?.['decision-log-1']).toEqual([{ ...decision, snippet: '' }])
  expect(JSON.stringify(w.disk)).not.toMatch(/payroll/)
})

test('a store that fails costs the counts, not the offer', async ($, on) => {
  const w: World = { model: OPUS, contextTokens: 400_000, compact: 0, diskFails: true }
  world(on, w, [], [])
  await $.session.start(START)
  await turn($, w, 't1', 400_000)
  expect(w.asked?.length).toBe(1)
  expect(w.commands?.length).toBe(1)
})

test('the compact estimate follows how long this session keeps its cache', async ($, on) => {
  const w: World = { model: OPUS, contextTokens: 400_000, compact: 1, ttl: '5m' }
  world(on, w, [], [])
  await $.session.start(START)
  await $.prompt.submit(submit(HARD_TASK))
  // 400k read $0.08 + summary $0.16 + 58k written at 1.25x $0.29
  expect(w.asked?.[0]).toMatch(/costs about \$0\.53 once/)
})

// ---------------------------------------------------------------- found by the independent review of 0.8.0

const BAND = { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns: 80, scroll: { offset: 0, bodyRows: 10 }, view: {} }

test('a yes is for that reply only: stopped, it does not compact a later one', async ($, on) => {
  const w: World = { model: OPUS, contextTokens: 400_000, compact: 0 }
  world(on, w, [], [])
  await $.session.start(START)
  await turn($, w, 't1', 400_000, true) // said yes, then stopped the turn
  await turn($, w, 't2', 60_000)
  w.compact = 1 // from here on: keep it whole
  await turn($, w, 't3', 350_000)
  expect(w.asked?.length).toBe(2)
  expect(w.commands ?? []).toEqual([])
})

test('Pause lets go of a pinned model, and Resume starts clean', async ($, on) => {
  const steps: TurnStepInput[] = []
  world(on, { model: OPUS, contextTokens: 2000 }, steps, [])
  await $.session.start(START)
  await command($, 'force sonnet')
  const ui = await $.ui.mount({ plugin: 'model-router', surface: 'desktop', component: 'AbovePrompt', props: BAND } as never)
  expect((await ui.find({ type: 'Text', text: /pinned to Sonnet/ }))?.text).toMatch(/pinned/)
  await ui.press({ key: 'pause' })
  await step($, 't1', 0, OPUS)
  expect(steps[0]?.model).toBe(OPUS)
  await ui.press({ key: 'resume' })
  expect((await command($, '')).text).toMatch(/Model router: on\n/)
  await ui.unmount()
})

test('a compaction by hand ends the savings count', { options: { longChatTokens: 150_000 } }, async ($, on) => {
  const w: World = { model: OPUS, contextTokens: 160_000, compact: 0, disk: { 'after-compact-1': [60_000] } }
  world(on, w, [], [])
  await $.session.start(START)
  await turn($, w, 't1', 160_000)
  await turn($, w, 't2', 60_000)
  const debt = async () => (await command($, 'stats')).text?.match(/paid back: \$[\d.]+/)?.[0]
  const before = await debt()
  await $.session.compact({ trigger: 'manual', messages: [{ role: 'user', text: 'Summary.', toolUses: [] }] } as never)
  await turn($, w, 't3', 40_000)
  expect(await debt()).toBe(before)
})

test('after /clear nothing carries over to the new chat', { options: { longChatTokens: 150_000 } }, async ($, on) => {
  const w: World = { model: OPUS, contextTokens: 160_000, compact: 0, disk: { 'after-compact-1': [60_000] } }
  world(on, w, [], [])
  await $.session.start(START)
  await turn($, w, 't1', 160_000)
  await turn($, w, 't2', 60_000)
  const debt = async () => (await command($, 'stats')).text?.match(/paid back: \$[\d.]+/)?.[0]
  const before = await debt()
  await $.session.end({ reason: 'clear', sessionId: 's1' } as never)
  await turn($, w, 't3', 35_000)
  expect(await debt()).toBe(before)
  // And the new chat is asked about in its own right.
  await turn($, w, 't4', 160_000)
  expect(w.asked?.length).toBe(2)
})

test('learning one model leaves prices another session stored alone', async ($, on) => {
  const w: World = { model: 'claude-sonnet-5-6', contextTokens: 2000, cacheRead: 400_000, callCost: 0.022, disk: { 'price-scales-1': { [OPUS]: 1.5 } } }
  world(on, w, [], [])
  await $.session.start(START)
  w.disk!['price-scales-1'] = { [OPUS]: 0.5 } // learned elsewhere meanwhile
  for (let i = 0; i < 3; i++) await step($, `t${i}`, 0, 'claude-sonnet-5-6')
  const kept = w.disk!['price-scales-1'] as Record<string, number>
  expect(kept[OPUS]).toBe(0.5)
  expect(Math.round(kept['claude-sonnet-5-6']! * 100)).toBe(50)
})

test('the question and the band price the model that really answers', async ($, on) => {
  const w: World = { model: 'claude-opus-4-8', contextTokens: 400_000, compact: 1 }
  world(on, w, [], [])
  await $.session.start(START)
  w.cacheRead = 398_800 // with the call's own 1,200: a 400k chat
  await $.prompt.submit(submit(HARD_TASK))
  await step($, 't1', 0, 'claude-opus-4-8')
  expect(w.asked?.[0]).toMatch(/\$2\.20 on every message/)
  const ui = await $.ui.mount({ plugin: 'model-router', surface: 'desktop', component: 'AbovePrompt', props: BAND } as never)
  expect((await ui.find({ type: 'Text', text: /Long chat/ }))?.text).toMatch(/400k, ~\$2\.20 a message/)
  await ui.unmount()
})

test('pinned to Sonnet, the question prices Sonnet, and the compaction on the model you selected', async ($, on) => {
  const w: World = { model: OPUS, contextTokens: 400_000, compact: 1 }
  world(on, w, [], [])
  await $.session.start(START)
  await command($, 'force sonnet')
  await $.prompt.submit(submit(HARD_TASK))
  // Opus reads 400k with no cache of its own: $1.60 + $0.16 + $0.46.
  expect(w.asked?.[0]).toMatch(/\$0\.44 on every message.*about \$2\.22 once/)
})

test('a limit too low to pay is raised to 100k', { options: { longChatTokens: 300 } }, async ($, on) => {
  const w: World = { model: OPUS, contextTokens: 25_000, compact: 1, disk: { 'after-compact-1': [60_000] } }
  world(on, w, [], [])
  await $.session.start(START)
  await turn($, w, 't1', 25_000)
  expect(w.asked ?? []).toEqual([])
  await turn($, w, 't2', 101_000)
  expect(w.asked?.length).toBe(1)
})

test('maxTier is read in any case', { options: { suggestModels: true, maxTier: ' Sonnet ' } }, async ($, on) => {
  const w: World = { model: 'claude-sonnet-5-6', contextTokens: 2000 }
  world(on, w, [], [])
  await $.session.start(START)
  await $.prompt.submit(submit('design the architecture for billing'))
  expect(w.asked ?? []).toEqual([])
  expect(w.toasts ?? []).toEqual([])
})

test('a maxTier that names no model turns suggestions off and says so', { options: { suggestModels: true, maxTier: 'gpt' } }, async ($, on) => {
  const w: World = { model: OPUS, contextTokens: 2000 }
  world(on, w, [], [])
  await $.session.start(START)
  await $.prompt.submit(submit('rename foo to bar'))
  expect(w.asked ?? []).toEqual([])
  expect(w.toasts?.[0]).toMatch(/maxTier.*gpt.*haiku, sonnet, opus or fable/)
})

test('a message from Slack or Telegram is never held up by a question', async ($, on) => {
  const w: World = { model: OPUS, contextTokens: 400_000, compact: 0 }
  world(on, w, [], [])
  await $.session.start(START)
  await $.prompt.submit({ ...submit(HARD_TASK), origin: { kind: 'channel', server: 'slack' } } as never)
  expect(w.asked ?? []).toEqual([])
})

test('switching the selected model while another is pinned says nothing', async ($, on) => {
  const w: World = { model: OPUS, contextTokens: 400_000 }
  world(on, w, [], [])
  await $.session.start(START)
  await command($, 'force haiku')
  await $.classic.PostModelSwitch({ from_model: OPUS, to_model: 'claude-sonnet-5-6', requested_model: 'sonnet', source: 'sdk', context_tokens: 400_000, prompt_cache_warm: true, cache_ttl: '1h', estimated_cache_write_usd: 1.6, pricing: 'catalog' })
  expect(w.toasts ?? []).toEqual([])
})

test('savings count only what the router moved, not helpers Claude ran on a cheaper model', { options: { suggestModels: true } }, async ($, on) => {
  const w: World = { model: OPUS, contextTokens: 2000, cacheRead: 400_000 }
  world(on, w, [], [])
  await $.session.start(START)
  const saved = async () => (await command($, 'stats')).text?.match(/saved by switching: \$([\d.]+)/)?.[1]
  for await (const _ of $.turn.step({ turnId: 'a1', index: 0, model: 'claude-haiku-5-5', effort: 'low', messageCount: 1, agentId: 'agent-1' })) {
    // a helper, on the model Claude gave it
  }
  expect(await saved()).toBe('0.0000')
  // Moved by the router, at your word: 401.2k tokens on Opus against Haiku.
  w.answers = 'claude-haiku-5-5'
  await $.prompt.submit(submit('rename foo to bar'))
  await step($, 't1', 0, OPUS)
  expect(Number(await saved()) > 0.05).toBe(true)
})

test('totals say when they began', async ($, on) => {
  const w: World = { model: OPUS, contextTokens: 2000, disk: { 'lifetime-stats-2': { turns: 999 } } }
  world(on, w, [], [])
  await $.session.start(START)
  await turn($, w, 't1', 2000)
  const report = JSON.parse((await command($, 'report')).text ?? '')
  expect(report.turns).toBe(1)
  expect(report.from).toBe('1970-01-01') // the test clock starts at zero
})
