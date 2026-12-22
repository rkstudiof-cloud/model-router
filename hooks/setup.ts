// What loads into every chat before a word is typed, and which of it is never used.
/** `seen`: when each connector was first found loaded, so a new one is not called unused. */
export type Used = { since: number; names: Record<string, { n: number; last: number }>; seen?: Record<string, number> }
export type SetupItem = { name: string; tokens: number; note?: string }
export type Setup = { base: number; items: SetupItem[]; unused: { name: string; tokens: number; days: number }[] }

type Breakdown = {
  categories: readonly { id?: string; name: string; tokens: number; isDeferred: boolean; kind?: string }[]
  mcpTools: readonly { serverName: string; tokens: number; isLoaded: boolean }[]
  memoryFiles: readonly { path: string; tokens: number }[]
  skills?: { includedSkills: number; tokens: number }
}

/** The connector a tool belongs to, or the skill a call runs: what `Used` counts under. */
export function usedName(tool: string, input: unknown): string | undefined {
  if (tool.startsWith('mcp__')) return `connector ${tool.split('__')[1] ?? ''}`
  const skill = (input as { skill?: unknown } | null)?.skill
  return tool === 'Skill' && typeof skill === 'string' ? `skill ${skill}` : undefined
}

const plain = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, '_')
const DAY = 86_400_000
/** Shorter than this, "never used" says little. */
export const UNUSED_AFTER_DAYS = 14

const SKIP = new Set(['messages', 'free_space', 'autocompact_buffer', 'compact_buffer'])

export function readSetup(b: Breakdown, used: Used | undefined, now: number): Setup {
  const items: SetupItem[] = []
  let base = 0
  for (const c of b.categories) {
    if (c.isDeferred || c.tokens <= 0 || (c.id !== undefined && SKIP.has(c.id)) || /^(messages|free space|autocompact|compact)/i.test(c.name)) continue
    base += c.tokens
    const note =
      c.id === 'memory_files'
        ? `${b.memoryFiles.length} instruction file${b.memoryFiles.length === 1 ? '' : 's'}${b.memoryFiles.length ? `, largest ${[...b.memoryFiles].sort((x, y) => y.tokens - x.tokens)[0]!.path.split(/[\\/]/).slice(-2).join('/')}` : ''}`
        : c.id === 'skills' && b.skills
          ? `${b.skills.includedSkills} skills listed`
          : undefined
    // Too small to matter: counted, not listed.
    if (c.tokens < 500) continue
    items.push({ name: c.name, tokens: c.tokens, ...(note ? { note } : {}) })
  }
  items.sort((x, y) => y.tokens - x.tokens)
  const servers = new Map<string, number>()
  for (const t of b.mcpTools) if (t.isLoaded) servers.set(t.serverName, (servers.get(t.serverName) ?? 0) + t.tokens)
  const last = new Map(Object.entries(used?.names ?? {}).map(([name, x]) => [plain(name), x.last]))
  const unused = [...servers].flatMap(([name, tokens]) => {
    const from = Math.max(used?.seen?.[name] ?? now, last.get(plain(`connector ${name}`)) ?? 0)
    const days = Math.floor((now - from) / DAY)
    return tokens > 0 && days >= UNUSED_AFTER_DAYS ? [{ name, tokens, days }] : []
  })
  return { base, items, unused: unused.sort((x, y) => y.tokens - x.tokens) }
}

/** The connectors loaded now, for `Used.seen`. */
export const loadedConnectors = (b: Pick<Breakdown, 'mcpTools'>): string[] => [...new Set(b.mcpTools.filter(t => t.isLoaded).map(t => t.serverName))]
