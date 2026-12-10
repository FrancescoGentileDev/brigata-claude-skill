// Modello condiviso tra l'estensione (Node) e la webview (browser): solo tipi, nessuna dipendenza.

export type RunStatus = 'running' | 'completed' | 'killed' | 'failed' | 'stale'
export type AgentState = 'queued' | 'running' | 'done' | 'error' | 'interrupted'

export interface PhaseInfo {
  index: number
  title: string
  detail: string
}

export interface AgentSummary {
  /** id dell'agente nei file su disco (agent-<id>.jsonl). */
  id: string
  index: number
  label: string
  phase: string
  model: string
  agentType: string
  state: AgentState
  startedAt: number
  endedAt: number
  lastActivityAt: number
  tokens: number
  toolCalls: number
  /** ultimo tool chiamato, con un riassunto dell'input */
  lastTool: string
  promptPreview: string
  resultPreview: string
}

export interface RunSummary {
  /** chiave univoca: sessione + runId */
  key: string
  runId: string
  sessionId: string
  project: string
  name: string
  description: string
  status: RunStatus
  error: string
  startedAt: number
  endedAt: number
  lastActivityAt: number
  tokens: number
  toolCalls: number
  phases: PhaseInfo[]
  agents: AgentSummary[]
  logs: string[]
}

export interface Snapshot {
  generatedAt: number
  root: string
  runs: RunSummary[]
}

export type StepKind = 'prompt' | 'thinking' | 'text' | 'tool' | 'handback'

export interface TimelineStep {
  kind: StepKind
  at: number
  /** nome del tool (kind === 'tool') */
  tool?: string
  /** riassunto su una riga */
  title: string
  /** testo completo (pensiero, messaggio, input del tool) */
  body?: string
  /** risultato del tool, accorciato */
  result?: string
  isError?: boolean
  durationMs?: number
}

export interface AgentDetail {
  runKey: string
  agentId: string
  prompt: string
  result: string
  steps: TimelineStep[]
}
