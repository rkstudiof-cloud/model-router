import { mock } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On, SessionContextUsage, TurnStepInput } from 'claude-code'

export type World = { model: string; contextTokens: number; classify?: string; classifyThrows?: boolean; answer?: 'switch' | 'stay' | 'always' | 'dismiss'; asked?: string[]; started?: Record<string, unknown>[]; judge?: string; judgeThrows?: boolean; judged?: string[]; sized?: string[]; toasts?: string[]; compact?: 0 | 1 | 2; commands?: string[]; commandFails?: boolean; cacheRead?: number; spent?: number; callCost?: number; disk?: Record<string, unknown>; diskFails?: boolean; ttl?: '5m' | '1h'; answers?: string; limits?: { kind: string; percentUsed: number; resetsAt?: string }[]; separate?: string; compactAnswer?: RegExp; notes?: string[]; tools?: { name: string; input: unknown }[]; bash?: { stdout: string; stderr?: string; isError?: boolean; text?: string }; ran?: string[][]; files?: Record<string, string>; opened?: string[]; breakdown?: SessionContextUsage['breakdown']; options?: string[][]; now?: number }

// The engine beneath the plugin: each hook answers a call the mod makes on `$`.
export function world(on: On, w: World, steps: TurnStepInput[], statuses: string[]) {
  // The plugin's store, in the open: `w.disk` is exactly what would be on the person's computer.
  const disk = (w.disk ??= {})
  const versions: Record<string, number> = {}
  const versionOf = (key: string) => (key in disk ? (versions[key] ??= 1) : 0)
  on('store.get', (_, e) => {
    if (w.diskFails) throw new Error('disk full')
    return { value: disk[e.key], ...(e.isVersioned ? { version: versionOf(e.key) } : {}) } as never
  })
  on('store.set', (_, e) => {
    const isSet = e.ifVersion === undefined || e.ifVersion === versionOf(e.key)
    if (isSet) {
      versions[e.key] = versionOf(e.key) + 1
      disk[e.key] = JSON.parse(JSON.stringify(e.value))
    }
    return { value: e.ifVersion === undefined ? undefined : { isSet, version: versionOf(e.key) } } as never
  })
  mock.clock(on, { now: w.now ?? 0 })
  on('store.delete', (_, e) => {
    delete disk[e.key]
    return { value: undefined } as never
  })
  on('session.compact', (_, e) => ({ messages: e.messages }) as never)
  on('session.end', (_, e) => ({ sessionId: e.sessionId }) as never)
  on('command.register', () => ({ value: { command: 'router' } }))
  on('tool.register', (_, e) => ({ value: { tool: `mcp__model-router__${e.name}` } }) as never)
  on('tool.call', { tool: 'mcp__ccd_session__start_session' }, (_, e) => {
    ;(w.started ??= []).push(e as never)
    return { result: 'started' } as never
  })
  on('agent.register', (_, e) => ({ value: { agent: `model-router:${e.name}` } }))
  on('session.model', () => ({ value: w.model }))
  on('session.usage', () => ({
    value: { startedAt: 0, context: { tokens: w.contextTokens, window: 200_000, ...(w.breakdown ? { breakdown: w.breakdown } : {}) }, rateLimits: w.limits ?? [], cost: { usd: w.spent ?? 0 }, ...(w.ttl ? { promptCache: { isWarm: true, ttl: w.ttl } } : {}) },
  }))
  on('ui.status', (_, e) => {
    statuses.push(String((e as { text?: string }).text ?? ''))
    return { value: undefined }
  })
  on('classic.PostModelSwitch', () => ({}) as never)
  on('ui.toast', (_, e) => {
    ;(w.toasts ??= []).push(JSON.stringify(e))
    return { value: undefined }
  })
  on('model.complete', (_, e) => {
    if (/same or separate/.test(String(e.system))) return { value: { isAnswered: true, text: w.separate ?? 'same', usage: { input_tokens: 1, output_tokens: 1 } } as never }
    if (/size the next piece of work/.test(String(e.system))) {
      ;(w.sized ??= []).push(e.prompt)
      if (w.classifyThrows) throw new Error('api down')
      return { value: { isAnswered: true, text: w.classify ?? '', usage: { input_tokens: 1, output_tokens: 1 } } as never }
    }
    ;(w.judged ??= []).push(String((e as { prompt?: unknown }).prompt))
    if (w.judgeThrows) throw new Error('api down')
    return { value: { isAnswered: true, text: w.judge ?? '', usage: { input_tokens: 1, output_tokens: 1 } } as never }
  })
  // $.ui.ask is a call of the AskUserQuestion tool: answer it as the person would.
  on('tool.call', { tool: 'AskUserQuestion' }, (_, e) => {
    const q = (e as unknown as { questions: { question: string; options: { label: string }[] }[] }).questions[0]!
    if (/Compact it\?$/.test(q.question)) {
      ;(w.asked ??= []).push(q.question)
      const picked = w.compactAnswer && q.options.find(o => w.compactAnswer!.test(o.label))
      if (picked) return { result: { questions: [q], answers: { [q.question]: picked.label } } }
      if (w.compact === undefined) return { deny: 'dismissed' }
      return { result: { questions: [q], answers: { [q.question]: [q.options[0], q.options.find(o => /^Always/.test(o.label)) ?? q.options.at(-1), q.options.at(-1)][w.compact]!.label } } }
    }
    ;(w.asked ??= []).push(q.question)
    ;(w.options ??= []).push(q.options.map(o => o.label))
    if (w.answer === 'dismiss') return { deny: 'dismissed' }
    const label = q.options[w.answer === 'stay' ? 1 : w.answer === 'always' ? 2 : 0]!.label
    return { result: { questions: [q], answers: { [q.question]: label } } }
  })
  on('command.run', { command: 'compact' }, (_, e) => {
    ;(w.commands ??= []).push(`/${e.command} ${e.args}`)
    if (w.commandFails) throw new Error('busy')
    return {} as never
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('tool.call', { tool: 'Bash' }, () => ({ result: { stdout: w.bash?.stdout ?? '', stderr: w.bash?.stderr ?? '', interrupted: false }, ...(w.bash?.isError ? { isError: true, text: w.bash.text ?? 'Exit code 1' } : {}) }) as never)
  on('ui.open', (_, e) => {
    ;(w.opened ??= []).push(e.id)
    return { value: { isPlaced: true } } as never
  })
  mock.env(on, { HOME: '/home/me' })
  on('fs.write', (_, e) => {
    ;(w.files ??= {})[e.path] = e.text
    return { value: undefined } as never
  })
  on('process.run', (_, e) => {
    ;(w.ran ??= []).push([...e.argv])
    return { value: { exitCode: 0, stdout: '', stderr: '' } } as never
  })
  on('prompt.submit', (_, e) => ({ text: e.text, context: e.context }))
  on('turn.complete', () => ({ text: '' }))
  on('turn.step', async function* (_, e) {
    steps.push(e)
    w.spent = (w.spent ?? 0) + (w.callCost ?? 0)
    return {
      turnId: e.turnId,
      index: e.index,
      answer: '',
      toolUses: (w.tools ?? []) as never,
      stopReason: 'end_turn' as const,
      usage: { model: w.answers ?? e.model, input_tokens: 1000, output_tokens: 200, cache_read_input_tokens: w.cacheRead ?? 0, cache_creation_input_tokens: 0 },
    }
  })
}

export async function step($: Engine, turnId: string, index: number, model = 'claude-opus-5-5') {
  const s = $.turn.step({ turnId, index, model, effort: 'high', messageCount: 3 + index })
  for await (const _ of s) {
    // drain
  }
  return s.result
}

export const submit = (text: string) => ({ text, wait: false, origin: { kind: 'composer' as const } })

export async function finish($: Engine, turnId: string, answer: string, isAborted = false) {
  await $.turn.complete({ turnId, answer, isAborted, durationMs: 10, reason: isAborted ? 'aborted' : 'answer' } as never)
}

export const command = ($: Engine, args: string) =>
  $.command.run({ command: 'router', args, origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } } as never)

export const HARD_TASK = 'there is a race condition in the job queue'

/** One whole turn in a chat of `tokens`, as the engine reports them. */
export async function turn($: Engine, w: World, id: string, tokens: number, isAborted = false) {
  w.contextTokens = tokens
  w.cacheRead = tokens
  await $.prompt.submit(submit(HARD_TASK))
  await step($, id, 0, 'claude-opus-5-6')
  await finish($, id, 'Done.', isAborted)
}

