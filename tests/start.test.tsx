import { describe, expect, mock, test } from 'claude-code/testing'
import type { Decision } from '../types'
import { briefsIn, findStart, isSizable, markOf, startWith } from '../hooks/start'
import { register } from '../hooks/register'
import { finish, step, submit, world } from './world'
import type { World } from './world'

const NOW = 1_800_000_000_000
const d = (tier: Decision['tier'], effort: Decision['effort']): Decision => ({ tier, effort, delegate: 'inline', reason: 'classifier: standard task', source: 'classifier' })
const BRIEF = 'Repair the bell of the back door. Look at door.txt and say when it rings again.'
const start = (more: Record<string, unknown> = {}) => ({ tool: 'mcp__ccd_session__start_session', initiation: 'user_asked', title: 'Bell', prompt: BRIEF, background: 'b', ...more }) as never
const first = (brief: string) => `<system-reminder>\nnote\n</system-reminder>\nBackground (from the session that started this one):\nA shop.\n\nTask:\n${brief}`

describe('the level of a started chat', () => {
  test('fills in what nobody named, never above the chat that starts it', () => {
    const own = { model: 'claude-opus-5-6', effort: 'max' }
    expect(startWith(d('sonnet', 'medium'), {}, own).add).toEqual({ model: 'claude-sonnet-5-6', effort: 'medium' })
    expect(startWith(d('opus', 'high'), {}, own).add).toEqual({ effort: 'high' })
    expect(startWith(d('fable', 'high'), {}, own).decision.tier).toBe('opus')
    expect(startWith(d('opus', 'high'), {}, { model: 'claude-sonnet-5-6', effort: 'low' }).add).toEqual({ effort: 'low' })
    expect(startWith(d('sonnet', 'medium'), { model: 'claude-haiku-5-5', effort: 'xhigh' }, own)).toMatchObject({ add: {}, decision: { tier: 'haiku', effort: 'high' } })
  })
  test('leaves forks, the cloud and cards alone', () => {
    expect([{ prompt: 'x' }, { prompt: 'x', context: 'fork' }, { prompt: 'x', target: 'cloud' }, { proposal_id: 'task_1' }, { title: 'offer' }].map(isSizable)).toEqual([true, false, false, false, false])
  })
  test('knows a brief again behind what the app puts in front of it', () => {
    const stored = [{ at: NOW, mark: markOf(BRIEF), decision: d('sonnet', 'medium') }]
    expect(briefsIn(first(BRIEF)).length).toBe(2)
    expect(findStart(stored, first(BRIEF), NOW)?.tier).toBe('sonnet')
    expect(findStart(stored, first('Another task'), NOW)).toBe(undefined)
    expect(findStart(stored, first(BRIEF), NOW + 3 * 86_400_000)).toBe(undefined)
    expect(findStart('nonsense', first(BRIEF), NOW)).toBe(undefined)
  })
})

const ON = { suggestModels: true, useClassifier: true, maxTier: 'fable' }

test('a start gets its level, and the new chat keeps it without a question', { options: ON }, async ($, on) => {
  const w: World = { model: 'claude-opus-5-6', contextTokens: 2000, now: NOW, classify: 'normal' }
  world(on, w, [], [])
  await $.session.start({ cwd: '/x', surface: null } as never)
  await $.tool.call(start())
  expect(w.started?.[0]).toMatchObject({ model: 'claude-sonnet-5-6', effort: 'medium', prompt: BRIEF })
  expect(JSON.stringify(w.disk)).not.toContain('back door')
})

test('the new chat runs its first task as it was started', { options: ON }, async ($, on) => {
  const steps: never[] = []
  const w: World = { model: 'claude-sonnet-5-6', contextTokens: 0, now: NOW, classify: 'hard', disk: { 'started-chats-1': [{ at: NOW, mark: markOf(BRIEF), decision: d('sonnet', 'medium') }] } }
  world(on, w, steps, [])
  await $.session.start({ cwd: '/x', surface: null } as never)
  await $.prompt.submit(submit(first(BRIEF)) as never)
  await step($, 't1', 0, 'claude-sonnet-5-6')
  await finish($, 't1', 'Done.')
  expect(w.asked ?? []).toEqual([])
  expect(steps[0]).toMatchObject({ effort: 'medium' })
})

test('switched off, a start passes untouched', async ($, on) => {
  const w: World = { model: 'claude-opus-5-6', contextTokens: 0, now: NOW }
  world(on, w, [], [])
  await $.tool.call(start())
  expect(w.started?.[0]).not.toHaveProperty('model')
})
