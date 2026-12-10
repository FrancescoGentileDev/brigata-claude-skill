// Legge dal disco i file che Claude Code scrive per ogni workflow e ne ricava il modello.
// Solo lettura: non modifica mai nulla sotto ~/.claude.
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'

import type {
  AgentDetail,
  AgentState,
  AgentSummary,
  PhaseInfo,
  RunStatus,
  RunSummary,
  Snapshot,
  TimelineStep,
} from './model'

const MAX_RUNS = 40
const MAX_AGE_MS = 7 * 24 * 3600 * 1000
/** Un run senza stato finale e fermo da più di così è considerato interrotto. */
const STALE_MS = 20 * 60 * 1000
const PREVIEW = 400

export function claudeRoot(): string {
  return process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude')
}

// ---------- utilità file con cache per mtime/size ----------

type Stamp = { mtimeMs: number; size: number }
const cache = new Map<string, { stamp: Stamp; value: unknown }>()

function stat(p: string): Stamp | null {
  try {
    const s = fs.statSync(p)
    return { mtimeMs: s.mtimeMs, size: s.size }
  } catch {
    return null
  }
}

function cached<T>(p: string, parse: (text: string) => T): T | null {
  const s = stat(p)
  if (!s) return null
  const hit = cache.get(p)
  if (hit && hit.stamp.mtimeMs === s.mtimeMs && hit.stamp.size === s.size) return hit.value as T
  let value: T
  try {
    value = parse(fs.readFileSync(p, 'utf8'))
  } catch {
    return null
  }
  cache.set(p, { stamp: s, value })
  return value
}

function readJson<T>(p: string): T | null {
  return cached(p, t => JSON.parse(t) as T)
}

function readJsonl(p: string): Record<string, unknown>[] {
  return (
    cached(p, t => {
      const out: Record<string, unknown>[] = []
      for (const line of t.split('\n')) {
        if (!line.trim()) continue
        try {
          out.push(JSON.parse(line))
        } catch {
          // riga a metà mentre il file viene scritto: la si legge al giro dopo
        }
      }
      return out
    }) ?? []
  )
}

function list(dir: string): string[] {
  try {
    return fs.readdirSync(dir)
  } catch {
    return []
  }
}

const short = (s: string, n = PREVIEW) => (s.length > n ? s.slice(0, n - 1) + '…' : s)
const str = (v: unknown) => (typeof v === 'string' ? v : v == null ? '' : JSON.stringify(v))
const num = (v: unknown) => (typeof v === 'number' ? v : Number(v) || 0)
const ts = (v: unknown) => (typeof v === 'string' ? Date.parse(v) || 0 : num(v))

// ---------- meta dello script ----------

/** Estrae nome, descrizione e fasi dal letterale `export const meta = {...}` senza eseguirlo. */
export function parseMeta(script: string): { name: string; description: string; phases: PhaseInfo[] } {
  const start = script.indexOf('export const meta')
  const res = { name: '', description: '', phases: [] as PhaseInfo[] }
  if (start < 0) return res
  // il letterale finisce alla graffa che chiude quella aperta dopo '='
  const open = script.indexOf('{', start)
  let depth = 0
  let end = open
  let quote = ''
  for (let i = open; i < script.length; i++) {
    const c = script[i]
    if (quote) {
      if (c === '\\') i++
      else if (c === quote) quote = ''
      continue
    }
    if (c === "'" || c === '"' || c === '`') quote = c
    else if (c === '{') depth++
    else if (c === '}' && --depth === 0) {
      end = i
      break
    }
  }
  const lit = script.slice(open, end + 1)
  const field = (src: string, key: string) => {
    const m = new RegExp(`\\b${key}\\s*:\\s*(['"\`])((?:\\\\.|(?!\\1).)*)\\1`, 's').exec(src)
    return m ? m[2].replace(/\\(['"`\\])/g, '$1') : ''
  }
  res.name = field(lit, 'name')
  res.description = field(lit, 'description')
  const ph = /phases\s*:\s*\[([\s\S]*)\]/.exec(lit)
  if (ph) {
    const items = ph[1].match(/\{[^{}]*\}/g) ?? []
    res.phases = items.map((it, i) => ({ index: i + 1, title: field(it, 'title'), detail: field(it, 'detail') }))
  }
  return res
}

// ---------- agenti ----------

type AgentFileInfo = {
  firstAt: number
  lastAt: number
  tokens: number
  toolCalls: number
  lastTool: string
  cwd: string
  model: string
  finished: boolean
}

function toolLine(name: string, input: unknown): string {
  const i = (input ?? {}) as Record<string, unknown>
  for (const k of ['description', 'file_path', 'path', 'pattern', 'command', 'query', 'url', 'skill', 'prompt']) {
    const v = i[k]
    if (typeof v === 'string' && v) {
      const t = k.endsWith('path') ? v.replace(/\\/g, '/').split('/').slice(-2).join('/') : v
      return `${name} · ${short(t.replace(/\s+/g, ' '), 90)}`
    }
  }
  return name
}

function agentFileInfo(file: string): AgentFileInfo | null {
  const rows = readJsonl(file)
  if (!rows.length) return null
  const info: AgentFileInfo = { firstAt: 0, lastAt: 0, tokens: 0, toolCalls: 0, lastTool: '', cwd: '', model: '', finished: false }
  const seen = new Set<string>()
  for (const r of rows) {
    const at = ts(r.timestamp)
    if (at) {
      if (!info.firstAt) info.firstAt = at
      info.lastAt = at
    }
    if (!info.cwd && typeof r.cwd === 'string') info.cwd = r.cwd
    if (r.type !== 'assistant') continue
    const m = r.message as { id?: string; model?: string; usage?: { output_tokens?: number }; content?: unknown }
    if (m?.model) info.model = m.model
    if (m?.id && !seen.has(m.id)) {
      seen.add(m.id)
      info.tokens += num(m.usage?.output_tokens)
    }
    if (Array.isArray(m?.content)) {
      for (const c of m.content as { type: string; name?: string; input?: unknown }[]) {
        if (c.type !== 'tool_use') continue
        info.toolCalls++
        info.lastTool = toolLine(c.name ?? 'tool', c.input)
        if (c.name === 'SubagentHandback' || c.name === 'StructuredOutput') info.finished = true
      }
    }
  }
  return info
}

const modelShort = (m: string) => {
  const l = m.toLowerCase()
  for (const k of ['opus', 'sonnet', 'haiku', 'fable']) if (l.includes(k)) return k
  return m
}

// ---------- run ----------

type StateFile = {
  runId: string
  status?: string
  error?: string
  startTime?: number
  durationMs?: number
  totalTokens?: number
  totalToolCalls?: number
  workflowName?: string
  summary?: string
  phases?: { title: string; detail?: string }[]
  logs?: string[]
  workflowProgress?: Record<string, unknown>[]
}

type RunLocation = { sessionDir: string; sessionId: string; runId: string; scriptFile: string; stateFile: string; agentsDir: string }

function findRuns(root: string): RunLocation[] {
  const out: RunLocation[] = []
  const projects = path.join(root, 'projects')
  const now = Date.now()
  for (const proj of list(projects)) {
    const pdir = path.join(projects, proj)
    for (const sess of list(pdir)) {
      const sdir = path.join(pdir, sess)
      const wdir = path.join(sdir, 'workflows')
      const adir = path.join(sdir, 'subagents', 'workflows')
      const ids = new Map<string, RunLocation>()
      const get = (runId: string) => {
        let r = ids.get(runId)
        if (!r) {
          r = { sessionDir: sdir, sessionId: sess, runId, scriptFile: '', stateFile: '', agentsDir: path.join(adir, runId) }
          ids.set(runId, r)
        }
        return r
      }
      for (const f of list(path.join(wdir, 'scripts'))) {
        const m = /(wf_[\w-]+)\.js$/.exec(f)
        if (m) get(m[1]).scriptFile = path.join(wdir, 'scripts', f)
      }
      for (const f of list(wdir)) {
        const m = /^(wf_[\w-]+)\.json$/.exec(f)
        if (m) get(m[1]).stateFile = path.join(wdir, f)
      }
      for (const f of list(adir)) if (f.startsWith('wf_')) get(f)
      for (const r of ids.values()) {
        const s = stat(path.join(r.agentsDir, 'journal.jsonl')) ?? stat(r.stateFile) ?? stat(r.scriptFile)
        if (s && now - s.mtimeMs < MAX_AGE_MS) out.push(r)
      }
    }
  }
  return out
}

function buildRun(loc: RunLocation): RunSummary {
  const state = loc.stateFile ? readJson<StateFile>(loc.stateFile) : null
  const script = loc.scriptFile ? cached(loc.scriptFile, t => parseMeta(t)) : null
  const journal = readJsonl(path.join(loc.agentsDir, 'journal.jsonl'))

  // fasi: meta dello script (ha il dettaglio), poi stato finale
  const phases: PhaseInfo[] = (script?.phases.length ? script.phases : (state?.phases ?? []).map((p, i) => ({ index: i + 1, title: p.title, detail: p.detail ?? '' })))
  const phaseOf = new Map<string, string>()

  // agenti dal journal (dal vivo)
  const agents = new Map<string, AgentSummary>()
  let index = 0
  for (const j of journal) {
    const id = str(j.agentId)
    if (!id) continue
    if (j.type === 'started') {
      const a = agents.get(id) ?? blankAgent(id, ++index)
      a.label = str(j.label) || a.label
      a.phase = str(j.phase) || a.phase
      a.state = 'running'
      agents.set(id, a)
      if (a.phase) phaseOf.set(id, a.phase)
    } else if (j.type === 'result') {
      const a = agents.get(id) ?? blankAgent(id, ++index)
      a.state = 'done'
      a.resultPreview = short(str(j.result))
      agents.set(id, a)
    } else if (j.type === 'error' || j.type === 'failed') {
      const a = agents.get(id) ?? blankAgent(id, ++index)
      a.state = 'error'
      a.resultPreview = short(str(j.error ?? j.message ?? j.result))
      agents.set(id, a)
    }
  }

  // agenti dallo stato finale: statistiche esatte e stato
  for (const p of state?.workflowProgress ?? []) {
    if (p.type !== 'workflow_agent') continue
    const id = str(p.agentId)
    const a = agents.get(id) ?? blankAgent(id, num(p.index))
    a.index = num(p.index) || a.index
    a.label = str(p.label) || a.label
    a.phase = str(p.phaseTitle) || a.phase
    a.model = modelShort(str(p.model)) || a.model
    a.agentType = str(p.agentType) || a.agentType
    a.startedAt = num(p.startedAt) || a.startedAt
    a.endedAt = a.startedAt && num(p.durationMs) ? a.startedAt + num(p.durationMs) : a.endedAt
    a.tokens = num(p.tokens) || a.tokens
    a.toolCalls = num(p.toolCalls) || a.toolCalls
    a.promptPreview = str(p.promptPreview) || a.promptPreview
    a.resultPreview = a.resultPreview || str(p.resultPreview)
    const st = str(p.state)
    a.state = st === 'done' ? 'done' : st === 'error' || st === 'failed' ? 'error' : st === 'queued' ? 'queued' : a.state
    agents.set(id, a)
  }

  // dettagli dai file dell'agente
  let project = ''
  let lastActivity = 0
  for (const a of agents.values()) {
    const meta = readJson<Record<string, unknown>>(path.join(loc.agentsDir, `agent-${a.id}.meta.json`))
    if (meta) {
      a.agentType = a.agentType || (str(meta.agentType) === 'workflow-subagent' ? '' : str(meta.agentType))
      a.phase = a.phase || str(meta.workflowPhase)
      a.label = a.label || str(meta.description)
      a.model = a.model || modelShort(str(meta.model))
    }
    const info = agentFileInfo(path.join(loc.agentsDir, `agent-${a.id}.jsonl`))
    if (info) {
      a.startedAt = a.startedAt || info.firstAt
      a.lastActivityAt = info.lastAt
      if (!state) {
        a.tokens = info.tokens
        a.toolCalls = info.toolCalls
      }
      a.lastTool = info.lastTool
      a.model = a.model || modelShort(info.model)
      if (a.state === 'done' && !a.endedAt) a.endedAt = info.lastAt
      if (!project && info.cwd) project = path.basename(info.cwd)
      lastActivity = Math.max(lastActivity, info.lastAt)
    }
  }

  // stato del run
  const journalStat = stat(path.join(loc.agentsDir, 'journal.jsonl'))
  lastActivity = Math.max(lastActivity, journalStat?.mtimeMs ?? 0)
  let status: RunStatus = 'running'
  if (state?.status === 'completed') status = 'completed'
  else if (state?.status === 'killed') status = 'killed'
  else if (state?.status) status = 'failed'
  else if (lastActivity && Date.now() - lastActivity > STALE_MS) status = 'stale'

  const list = [...agents.values()].sort((x, y) => x.index - y.index)
  if (status !== 'running') for (const a of list) if (a.state === 'running' || a.state === 'queued') a.state = 'interrupted'

  const startedAt = num(state?.startTime) || Math.min(...list.map(a => a.startedAt || Infinity), journalStat?.mtimeMs ?? Infinity)
  const endedAt = state?.durationMs && startedAt ? startedAt + state.durationMs : status === 'running' ? 0 : lastActivity

  // fasi viste solo negli agenti (script senza meta.phases)
  for (const a of list) {
    if (a.phase && !phases.some(p => p.title === a.phase)) phases.push({ index: phases.length + 1, title: a.phase, detail: '' })
  }

  return {
    key: `${loc.sessionId}/${loc.runId}`,
    runId: loc.runId,
    sessionId: loc.sessionId,
    project: project || path.basename(path.dirname(loc.sessionDir)),
    name: script?.name || state?.workflowName || loc.runId,
    description: script?.description || state?.summary || '',
    status,
    error: state?.error ? short(state.error.split('\n')[0], 200) : '',
    startedAt: Number.isFinite(startedAt) ? startedAt : 0,
    endedAt,
    lastActivityAt: lastActivity,
    tokens: num(state?.totalTokens) || list.reduce((s, a) => s + a.tokens, 0),
    toolCalls: num(state?.totalToolCalls) || list.reduce((s, a) => s + a.toolCalls, 0),
    phases,
    agents: list,
    logs: state?.logs ?? [],
  }
}

function blankAgent(id: string, index: number): AgentSummary {
  return {
    id,
    index,
    label: '',
    phase: '',
    model: '',
    agentType: '',
    state: 'queued',
    startedAt: 0,
    endedAt: 0,
    lastActivityAt: 0,
    tokens: 0,
    toolCalls: 0,
    lastTool: '',
    promptPreview: '',
    resultPreview: '',
  }
}

const locations = new Map<string, RunLocation>()

export function readSnapshot(root = claudeRoot()): Snapshot {
  const runs = findRuns(root).map(loc => {
    locations.set(`${loc.sessionId}/${loc.runId}`, loc)
    return buildRun(loc)
  })
  runs.sort((a, b) => (b.status === 'running' ? 1 : 0) - (a.status === 'running' ? 1 : 0) || b.lastActivityAt - a.lastActivityAt)
  return { generatedAt: Date.now(), root, runs: runs.slice(0, MAX_RUNS) }
}

// ---------- dettaglio di un agente ----------

const MAX_BODY = 6000
const MAX_RESULT = 3000

export function readAgentDetail(runKey: string, agentId: string, root = claudeRoot()): AgentDetail | null {
  if (!locations.size) readSnapshot(root)
  const loc = locations.get(runKey)
  if (!loc || !/^[\w-]+$/.test(agentId)) return null
  const rows = readJsonl(path.join(loc.agentsDir, `agent-${agentId}.jsonl`))
  const journal = readJsonl(path.join(loc.agentsDir, 'journal.jsonl'))
  const res = journal.find(j => j.type === 'result' && j.agentId === agentId)

  const steps: TimelineStep[] = []
  const pending = new Map<string, TimelineStep>()
  const prompts: string[] = []
  let sawAssistant = false

  for (const r of rows) {
    const at = ts(r.timestamp)
    const m = r.message as { content?: unknown } | undefined
    if (r.type === 'user' && m) {
      if (typeof m.content === 'string') {
        if (!sawAssistant && !m.content.startsWith('<system-reminder>') && !(r as { isMeta?: boolean }).isMeta) prompts.push(m.content)
        continue
      }
      if (Array.isArray(m.content)) {
        for (const c of m.content as { type: string; tool_use_id?: string; content?: unknown; is_error?: boolean; text?: string }[]) {
          if (c.type === 'tool_result' && c.tool_use_id) {
            const step = pending.get(c.tool_use_id)
            if (!step) continue
            const text = Array.isArray(c.content)
              ? (c.content as { type: string; text?: string }[]).map(x => x.text ?? '').join('\n')
              : str(c.content)
            step.result = short(text, MAX_RESULT)
            step.isError = Boolean(c.is_error)
            step.durationMs = at && step.at ? at - step.at : undefined
            pending.delete(c.tool_use_id)
          } else if (c.type === 'text' && !sawAssistant && c.text) prompts.push(c.text)
        }
      }
      continue
    }
    if (r.type !== 'assistant' || !m || !Array.isArray(m.content)) continue
    sawAssistant = true
    for (const c of m.content as { type: string; id?: string; name?: string; input?: unknown; text?: string; thinking?: string }[]) {
      if (c.type === 'thinking' && c.thinking) {
        steps.push({ kind: 'thinking', at, title: short(c.thinking.replace(/\s+/g, ' '), 140), body: short(c.thinking, MAX_BODY) })
      } else if (c.type === 'text' && c.text?.trim()) {
        steps.push({ kind: 'text', at, title: short(c.text.replace(/\s+/g, ' '), 140), body: short(c.text, MAX_BODY) })
      } else if (c.type === 'tool_use') {
        const name = c.name ?? 'tool'
        const step: TimelineStep = {
          kind: name === 'SubagentHandback' || name === 'StructuredOutput' ? 'handback' : 'tool',
          at,
          tool: name,
          title: toolLine(name, c.input),
          body: short(JSON.stringify(c.input, null, 2), MAX_BODY),
        }
        steps.push(step)
        if (c.id) pending.set(c.id, step)
      }
    }
  }

  return {
    runKey,
    agentId,
    prompt: short(prompts.join('\n\n---\n\n'), 20000),
    result: res ? short(str(res.result), 20000) : '',
    steps,
  }
}
